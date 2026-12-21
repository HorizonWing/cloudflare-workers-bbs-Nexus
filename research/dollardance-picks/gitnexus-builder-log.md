# gitnexus / GitNexus 实现日志 — picks-builder（task-3）

- 仓库：`cloudflare-workers-bbs-Nexus`
- 角色：picks-builder（数据层 + 路由 + SSR 视图）
- 写入范围（仅这 4 个文件）：`src/lib/picks.ts`、`src/routes/picks.ts`、`src/views/picks.ts`、`research/dollardance-picks/gitnexus-builder-log.md`
- 执行方式：`node .gitnexus/run.cjs <query|context|impact|cypher|detect-changes> ... --repo cloudflare-workers-bbs-Nexus`（任务允许 CLI 或 MCP 二选一；全部显式带 `--repo cloudflare-workers-bbs-Nexus`）。
- 先读技能：`.claude/skills/gitnexus/gitnexus-exploring/SKILL.md`、`.claude/skills/gitnexus/gitnexus-impact-analysis/SKILL.md`，并参考 `picks-architect` 的 `gitnexus-architecture-log.md`（只读）。
- 结论先行：**三个文件全部为新增，未修改任何既有符号、未改 `src/index.ts` / `layout.ts` / `feeds.ts` / `public/*` / 数据 JSON；新符号在索引里不存在同名冲突，因此对既有符号零 impact；`detect_changes` 报告的 4 个 changed symbol 全部来自 Lead 的 `src/routes/feeds.ts`、`src/views/layout.ts`，与本任务写入范围无关。**

---

## 1. gitnexus 调用流水（按时间顺序）

| # | 工具 | 参数（repo 均为 cloudflare-workers-bbs-Nexus） | 关键结论 |
|---|------|-----------------------------------------------|----------|
| 1 | CLI `query` | `"SSR view rendering layout page" -l 8` | processes 命中 `ConversationPage → NormalizeHeadingLevels/RenderMarkdown`、`BookmarksPage → SiteTagline/MailConfigured`、`AboutPage → Icon` 等 → 每个页面视图都是「route 收集数据 → xxxPage(ctx,data) → layout(ctx,{...})」的同步纯函数范式；`renderMarkdown` 是正文清洗的既有入口。 |
| 2 | CLI `context` | `layout -l 10` | `layout` = `Function:src/views/layout.ts:layout`（181–265）。incoming：20 个视图（`shell`、`messagesPage`、`conversationPage`、`homePage`、`categoriesPage`、`categoryPage`、`topicPage`、`composePage`、`editPage`、`authPage`、…）。→ picks 只「新增调用方」，不改 `layout()` 本体。 |
| 3 | CLI `context` | `errorPage -l 8` | `Function:src/views/pages.ts:errorPage`（1778–1791）。incoming：`guard`、`visibilityDenied`、`replyHandler`、`fetch(src/index.ts)`、多个 routes 文件；outgoing：`escapeHtml`、`layout`。→ 未知 slug 直接 `ctx.html(errorPage(ctx,404),404)`，与既有路由 404 语义一致。 |
| 4 | CLI `context` | `icon -l 8` | `Function:src/views/ui.ts:icon`（63–66）。incoming：45 个直接调用者（admin/layout/messages/pages/tags…）。→ 只读复用 `icon(name,size)`；未知键会静默回退 `ICONS.chat`，所以视图里只用已存在键（heart/share/reply/bookmark/eye/clock/search/link/arrowLeft/chevronRight/listIcon/quote/sparkles/check）。 |
| 5 | CLI `context` | `sanitizeHtml -l 8` | **`{"error":"Symbol 'sanitizeHtml' not found"}`** → `sanitize-html` 是 npm 依赖，不在 GitNexus 代码图里（只在 `src/lib/markdown.ts` 以 `import sanitizeHtml from 'sanitize-html'` 使用）。改为精读 `src/lib/markdown.ts` 的 `SANITIZE_OPTIONS`（238–272）与 `getPickBodyHtml` 采用同一套 `sanitizeHtml.IOptions` 写法（`allowedTags` / `allowedAttributes` / `allowedSchemes` / `allowedSchemesByTag` / `transformTags` / `exclusiveFilter`）。 |
| 6 | CLI `context` | `renderMarkdown -l 8`（补充确认清洗入口） | `Function:src/lib/markdown.ts:renderMarkdown`（275–280）；incoming：`createTopic`、`createPost`、`sendMessage`、`editPost`、`renderCached`、`home.ts`、`api.ts`。→ `renderMarkdown` 面向「用户手写 Markdown」，picks 的 `readingHtml` 已是 HTML，因此 picks 自建只读的 `getPickBodyHtml()`（独立白名单），不动 `markdown.ts`。 |
| 7 | CLI `impact` | `get -f src/router.ts --direction upstream --depth 1 --summary-only` | `risk MEDIUM`，`{direct:11, processes_affected:0, modules_affected:0}`，`impactedCount:11`（11 个既有路由文件）。→ 不修改 `get()`；新增 `src/routes/picks.ts` 只是第 12 个调用方、第 13 个路由文件。 |
| 8 | CLI `impact` | `layout -f src/views/layout.ts --direction upstream --depth 1 --summary-only` | `risk CRITICAL`，`{direct:20, processes_affected:17, modules_affected:2}`；受影响流程含 `back`、`guard`、`adminSettings` 等。→ **不修改 `layout()`**；`picksListPage` / `pickDetailPage` 作为新增调用方复用其 `title/description/active/wide/article/jsonLd` 既有能力。 |
| 9 | CLI `impact` | `icon -f src/views/ui.ts --direction upstream --depth 1 --summary-only` | `risk CRITICAL`，`{direct:45, processes_affected:29, modules_affected:2}`。→ 只读调用，不改 `ui.ts`。 |
| 10 | CLI `impact` | `escapeHtml -f src/lib/utils.ts --direction upstream --depth 1 --summary-only` | `risk CRITICAL`，`{direct:70, processes_affected:31, modules_affected:6}`。→ 只读 `import { escapeHtml as e } from './utils'`，不改 `utils.ts`。 |
| 11 | CLI `cypher` | `MATCH (n) WHERE n.name CONTAINS 'pick' OR n.name CONTAINS 'Pick' RETURN labels(n) AS l, n.name AS name, n.filePath AS file LIMIT 25` | 仅 2 行：`pickImages`（public/app.js）、`pickSrc`（src/lib/imgbed.ts）。→ **索引中没有 picks 模块/路由/符号，无命名冲突**；新符号统一用 `Pick*` / `pick*` / `picks*` 前缀。 |
| 12 | CLI `detect-changes` | `--repo cloudflare-workers-bbs-Nexus`（默认 unstaged） | 见 §4。 |
| 13 | CLI `detect-changes` | `--scope compare --base-ref main --repo cloudflare-workers-bbs-Nexus` | 同 §4（两轮调用结果一致）。 |

> 说明：`query` / `impact` 的完整 JSON 只在终端摘要，节选写入本日志（遵守写入范围）。`impact` 的 CRITICAL/MEDIUM 数字均指「既有符号的既有调用图」，本任务对这些符号只读不改，因此不产生破坏面。

---

## 2. 源码核对（在 GitNexus 定位之后逐行读过的文件）

- `src/router.ts`（49 行）：`route()` push 到模块级数组；`dispatch()` 按段数严格匹配、`:param` 做 `decodeURIComponent`、先匹配先赢 → `/picks`（1 段）与 `/picks/:slug`（2 段）互不冲突；`/picks/` 由 `src/index.ts` 统一 301 到无斜杠形态。
- `src/types.ts`（61 行）：`Ctx` 字段 `url / params / query(URLSearchParams) / locale / siteName / html(body,status?)`。
- `src/views/layout.ts`（387 行）：`LayoutOptions` 的 `title/description/body/active/wide/article{url,publishedAt,modifiedAt,author,section,image,tags}/jsonLd`；`layout()` 自行把 JSON-LD 的 `<` 转义为 `\u003c`；`active='picks'` 时 Lead 已在 `header()` 里高亮 `/picks` 导航。
- `src/views/ui.ts`（200 行）：`ICONS` 可用键 + `icon(name,size,cls)`；未复用 `pagination()`（其类名 `.pagination/.page-btn` 与 picks 约定的 `.picks-pagination` 不同），picks 自渲染分页。
- `src/lib/utils.ts`（253 行）：`escapeHtml(input: unknown)` 转义 `& < > " '`；`parseIntParam`。
- `src/lib/markdown.ts`（308 行）：`sanitize-html` 的 `IOptions` 写法、`allowedSchemes` / `allowedSchemesAppliedToAttributes` / `allowProtocolRelative` / 外链 `target="_blank" rel="nofollow noopener noreferrer"` 的既有口径。
- `src/views/pages.ts` 选段：`homePage`（JSON-LD `@graph` + `WebSite @id=${origin}/#website` 约定）、`topicPage`（`article{...}` + `Article` 结构化数据 + `breadcrumb`）、`searchPage`（GET 筛选表单 + 隐藏域 + `visually-hidden` 标签惯例）、`errorPage(ctx,status)`。
- `src/routes/home.ts` 选段：`get('/', async (ctx) => { const page = parseIntParam(ctx.query.get('page'), 1); ... return ctx.html(view(ctx, data)); })` 的取参/回写范式。
- `src/index.ts`：路由注册是副作用导入（Lead 已追加 `import './routes/picks';`）；CSP `script-src 'self'` 无 `unsafe-inline` → 视图不写任何内联脚本，只用 `data-*` 钩子 + `/picks.js`（`defer`）。
- `public/picks.js`（Lead 已实现，只读核对钩子）：`[data-picks-autosubmit]`、`.picks-detail`、`[data-picks-progress] .picks-progress-bar`、`[data-picks-font="dec|reset|inc"]`、`[data-picks-reader-status]`、`[data-picks-copy]` + `[data-copy-text]`、`.picks-toc-link`、`.picks-prose h2[id], .picks-prose h3[id]`、`.picks-mobile-toc a` —— 与视图输出逐一对应（额外输出了 `data-picks-reader-status` 隐藏状态位供其播报字号变化）。
- `src/data/dollardance-picks.json`（Lead 于 00:01 落盘，2,368,034 bytes）：`meta.total=76`、`picks.length=76`、slug 全唯一；`contentFormat` 分布 `article 52 / thread 4 / post 20`；`language` `zh 36 / en 40`；`category` 6 类（`growth_seo 36 / monetization 14 / product_build 12 / launch_story 9 / pitfalls 4 / indie_mindset 1`）。

---

## 3. 实现摘要（三个新文件）

### 3.1 `src/lib/picks.ts`（813 行）

- 依赖：`sanitize-html`（既有依赖）、`import picksData from '../data/dollardance-picks.json'`、`escapeHtml as e` from `./utils`。无新增依赖。
- 导出类型：`PickMetrics`、`PickAuthor`、`PickTocItem`、`PickItem`、`PickLanguage`、`PickFormat`（`article | thread | post`）、`PickSort`、`PickListQuery`、`PickListInput`、`PickListResult`、`PickFacet`、`PickTagCount`、`PickAuthorStat`、`PickStats`。
- 导出函数：
  - `allPicks()`：publishedAt 降序稳定排序（同分保持 JSON 原序），返回副本；重复/缺 slug 的脏条目跳过。
  - `getPickBySlug(slug)`：空串/未知 → `null`。
  - `listPicks(query)`：`q` trim + 截 80；大小写不敏感搜索 `title/summary/keyPoints/takeaways/tags/author.displayName/author.handle/categoryLabel`；`category` 仅接受数据中存在的 code；`language ∈ {zh,en}`；`format ∈ {article,thread,post}`；非法值视为未筛选；`sort ∈ {latest,popular,bookmarks}`（popular = `likes + bookmarks*2 + retweets` desc；bookmarks = `bookmarks` desc；同分回落 latest 顺序）；`page` 从 1 起并 clamp 到 `[1,totalPages]`；`pageSize` 默认 12、非正数回落 12、范围 clamp 6–24；无结果 `totalPages=1`；返回 `{items,total,page,totalPages,pageSize,query:{q,category,language,format,sort}}`。
  - `pickStats()`：`total`、`authorCount`、`categories`（count desc，同数按 code）、`languages`、`formats`（均从数据动态生成，label 优先 `meta.categoryLabels/languageLabels/formatLabels`，缺失时回落条目自带 `categoryLabel` 或内置默认）、`topTags`（前 14，pick 内按小写去重计数）、`topAuthors`（前 6，count desc → likes desc → name）、`updatedAt`（`meta.scrapedAt`，缺省取最新 `modifiedAt/publishedAt`）。
  - `getPickBodyHtml(pick)`：按 slug `Map` 记忆化；`sanitize-html` 白名单（tags：h2/h3/h4,p,ul,ol,li,strong,b,em,i,blockquote,a,img,figure,figcaption,table,thead,tbody,tr,th,td,hr,br,code,pre,span）；保留 h2/h3/h4 `id`；`a` 仅 `href/title/target/rel`，外链（http/https）自动 `target="_blank" rel="noopener noreferrer nofollow"`，非安全协议（如 `javascript:`）或空 href 的 `<a>` 降级为 `<span>` 保留文字；`img` 仅 https `src` + `alt/title`，自动 `loading="lazy" decoding="async"`，非 https 图片经 `exclusiveFilter` 整枚移除；`th/td` 允许 `colspan/rowspan`；`code` 仅保留首个 `language-*` 类；`allowedSchemes:['http','https','mailto']`、`allowedSchemesByTag:{img:['https']}`、`allowProtocolRelative:false`；`style/script/iframe/on*` 全部剥除（script/iframe 内容整体丢弃）；清洗结果为空 → `<p>${escapeHtml(pick.summary)}</p>`。
  - `pickToc(pick)`：优先 `pick.toc`，只取 `level 2/3`、`id` 非空且 **该 id 在清洗后的正文里真实存在**（见 §5 偏差 2）、text 非空；否则从清洗后的正文 HTML 用正则提取 `h2/h3`（含实体解码，反向剥离标签）；最多 14 项。
  - `relatedPicks(pick, limit=3)`：排除自身；同 category +5、每个共同 tag +2、同作者 +3、同语言 +1；分高者先、同分按 publishedAt desc；不足用最新其他文章补齐；去重。
  - `adjacentPicks(slug)`：在 allPicks 顺序（publishedAt desc）中 `prev` = 更新的一篇（索引 −1）、`next` = 更旧的一篇（索引 +1）；边界与未知 slug 返回 `null`。
  - `pickPath(slug)` = `/picks/${encodeURIComponent(slug)}`；`formatPickDate(iso, _locale='zh-CN')` UTC → `YYYY/MM/DD`（非法返回空串）；`formatPickCount(n)` 优先 `Intl.NumberFormat('zh-CN',{notation:'compact',maximumFractionDigits:1})`、异常时回落 亿/万/K，`0 → '0'`、负数/NaN → 0；`pickInitials(name)` 取 `Array.from(trim)[0]` 并大写、空名 `'?'`。
- 原始 JSON 用 `as unknown as RawPicksFile` 后逐字段 `unknown → 安全类型` 规范化（无 `any`、无 `@ts-ignore`）；总计/阅读分钟/互动数取非负整数；`modifiedAt` 缺失回落 `publishedAt`。

### 3.2 `src/routes/picks.ts`（108 行）

- 只 import `get` from `../router`、数据层（`adjacentPicks/getPickBodyHtml/getPickBySlug/listPicks/pickStats/pickToc/relatedPicks` + 类型）、视图（`picksListPage/pickDetailPage`）、`errorPage` from `../views/pages`。
- `get('/picks')`：读取并规范化 `ctx.query` 的 `q/category/language/format/sort/page` → `listPicks({...,pageSize:12})` + `pickStats()`；`isLanding` = 无 q/category/language/format、sort=latest、page=1（以规范化后的 `result.query` / `result.page` 判定，非法参数不会误判）；landing 时 `hot = listPicks({sort:'popular',pageSize:4}).items`，`featured = hot[0]`（互动分最高，标签「编辑热读」），`trending = hot.slice(1)` 排除 featured 取 3 篇；返回 `picksListPage(ctx,{result,stats,featured,trending,isLanding})`。
- `get('/picks/:slug')`：`getPickBySlug(ctx.params.slug)`，不存在 → `ctx.html(errorPage(ctx,404),404)`；否则 `pickDetailPage(ctx,{pick,related: relatedPicks(pick,3),prev,next,stats,bodyHtml: getPickBodyHtml(pick),toc: pickToc(pick)})`。

### 3.3 `src/views/picks.ts`（1042 行）

- 导出 `picksListPage(ctx,data)`、`pickDetailPage(ctx,data)` 及数据类型 `PicksListData`、`PickDetailData`；本地 `zh` / `en` copy（`en: typeof zh`，不加 i18n 键）；`L = ctx.locale === 'zh-CN' ? zh : en`。
- 列表：`.picks-page` → `.picks-masthead`（eyebrow / copy / h1 / deck / stats / note）→ landing `.picks-feature`（`.picks-feature-main` 主卡 `.picks-feature-card--lead` + `.picks-feature-side` 侧卡）→ `.picks-controls` 表单（`data-picks-filter-form`、`picks-search-row`、`picks-q` 的 `visually-hidden` label、提交按钮 `.btn.btn-primary.picks-submit`、category hidden、三个 `.picks-select` 带 `data-picks-autosubmit`、`.picks-clear`）→ `.picks-category-row` 链接型 chips（`is-active` + `aria-current="page"`，切换保留 q/language/format/sort、清 page）→ `.picks-active-summary` → `.picks-layout`（`.picks-main`：`.picks-index-head` + `.picks-list` 的 `article.pick-card`（`data-category`、`style="--pick-tone:n"` 0–7、两位数序号 `.pick-card-num`、`.pick-card-kicker/.picks-cat/.pick-card-title/.pick-card-summary/.pick-card-point/.pick-card-tags/.pick-tag/.pick-card-foot/.pick-card-author/.pick-card-meta/.pick-card-arrow`）+ `.picks-pagination`（`.picks-page-link`/`.is-disabled`、`.picks-page-num`/`.is-active`、`.picks-page-ellipsis`）或 `.picks-empty`；`.picks-rail`：`.picks-rail-card/.picks-rail-title/.picks-tag-cloud/.picks-author-list/.picks-author-row/.picks-author-meta`）→ `<script src="/picks.js" defer></script>`。
- 详情：`<article class="picks-detail">` + `.picks-progress[data-picks-progress] > .picks-progress-bar` → `.picks-toolbar`（`.picks-back`、`.picks-tools`：`data-picks-font="dec|reset|inc"` 带 aria-label/title、`data-picks-reader-status` 隐藏状态位、`data-picks-copy` + `data-copy-label` + `<span data-copy-text>`、外链原帖 `.picks-tool-btn`）→ `.picks-detail-grid`（`.picks-article`：`.picks-header`（`.picks-breadcrumb`、`.picks-kicker` 含 `.picks-cat`、h1 `.picks-title`、`.picks-deck`、`.picks-meta` 含 `.picks-byline/.picks-monogram/.picks-meta-item/.picks-statline`）、`.picks-tldr`（`.picks-tldr-label/.picks-tldr-text/.picks-keypoints`，takeaways 复用 `.picks-keypoints.picks-takeaways`）、`.picks-mobile-toc`（details + `.picks-toc-list`）、`.picks-prose`（直接插入 `bodyHtml`）、`.picks-original`（仅 originalText 非空；纯文本 escape）、`.picks-source-card`（`.picks-author-avatar` 首字母、姓名、@handle、bio、`去 X 关注 @handle`、`查看 DollarDance 原页面`、`.picks-source-note` 版权说明）、`.picks-detail-tags`（`.pick-tag` → `/picks?q=标签`）、`.picks-prevnext`（`a.picks-navcard` 上一篇/下一篇）、`.picks-related` > `.picks-related-grid` > `.picks-related-card`；`<aside class="picks-detail-rail"><div class="picks-rail-sticky">`：`.picks-author-card`（`.picks-author-avatar/.picks-author-bio`）、`.picks-toc/.picks-toc-list/.picks-toc-link`（h3 → `is-sub`，`href="#${e(id)}"`）、`.picks-rail-card`「数据快照」阅读分钟/点赞/收藏/回复/浏览/采集时间）。
- 三角色转义：`bodyHtml` 直接插入；其余所有动态字段 `escapeHtml`；`href` 外链先过 `safeHttpUrl()`（仅 http/https，否则不出链接）。
- 日期 `<time datetime="${iso}">${formatPickDate}</time>`；互动数字 `title="${原始数字}"` + 文本 `formatPickCount`；分类 tone = `stats.categories` 下标 `% 8`；列表格式下拉/语言下拉由 `stats.formats` / `stats.languages` 动态渲染（含 `post`）。
- SEO：列表 `layout(ctx,{body,title: 出海精选|Picks,description,active:'picks',wide:true,jsonLd})`，`@graph` = `CollectionPage`（name/description/url/inLanguage/isPartOf WebSite `@id=${origin}/#website`/mainEntity `ItemList` numberOfItems=`result.total`、itemListElement=当前页 `ListItem{position,url,name}`）+ `BreadcrumbList`（首页 > 出海精选）。详情 `layout(ctx,{body,title:pick.title,description:pick.summary,active:'picks',wide:true,article:{url:origin+pickPath,publishedAt:Date.parse,modifiedAt:Date.parse,author,section:categoryLabel,image:coverImageUrl||undefined,tags},jsonLd})`，`@graph` = `Article`（headline/description/datePublished/dateModified/inLanguage:'zh-CN'/url/mainEntityOfPage/image(若有)/articleSection/keywords/author Person{name,url}/publisher Organization{name:ctx.siteName,url:origin}/isBasedOn:pick.sourceUrl/isAccessibleForFree:true）+ `BreadcrumbList`（首页 > 出海精选 > pick.title）。JSON-LD 全部交给 `layout()` 序列化并转义 `<`。

---

## 4. detect_changes 复核结果（结束前）

`node .gitnexus/run.cjs detect-changes --repo cloudflare-workers-bbs-Nexus`（以及 `--scope compare --base-ref main`，两者输出相同）：

```
Changes: 4 files, 4 symbols
Affected processes: 6
Risk level: high

Changed symbols:
  Symbol xmlEscape → src/routes/feeds.ts
  Symbol header → src/views/layout.ts
  Symbol navItem → src/views/layout.ts
  Symbol footer → src/views/layout.ts

Affected execution flows:
  • CategoryFeed → XmlEscape (4 steps) — changed: xmlEscape
  • SiteFeed → XmlEscape (4 steps) — changed: xmlEscape
  • TagFeed → XmlEscape (4 steps) — changed: xmlEscape
  • Header → EscapeHtml (3 steps) — changed: header
  • Header → HueOf (3 steps) — changed: header
  • Footer → Icon (3 steps) — changed: footer
```

解读与边界：

1. `detect_changes` 只映射 **已跟踪文件的 git diff hunk**；我的三个文件是新增未跟踪文件（`git status --short` 显示 `?? src/lib/picks.ts`、`?? src/routes/picks.ts`、`?? src/views/picks.ts`），不出现在 diff 里，也不在本次 analyze 的索引里 → **本任务的 3 个文件贡献 0 个 changed symbol、0 条 affected flow**。
2. 上面 4 个 changed symbol（`xmlEscape`、`header`、`navItem`、`footer`）全部来自 Lead 对 `src/routes/feeds.ts`、`src/views/layout.ts` 的修改（`git status` 标为 `M`），不在 picks-builder 的写入范围内，未被我触碰。
3. 回归对照：`impact` 显示 `get`(direct 11) / `layout`(direct 20) / `icon`(direct 45) / `escapeHtml`(direct 70) 的既有调用图数字与 `picks-architect` 日志基线一致；picks 仅新增调用方，不改这些符号的定义。新文件重新 `analyze` 后，预期只会新增 `picks.ts` 相关符号与 `get('/', 'picks')` 的新入边，不会改变任何既有符号的行为。
4. 未执行 `git add` / `git commit` / `git push`。

---

## 5. 验收记录

- **真实 typecheck**：`src/data/dollardance-picks.json` 落盘后运行 `npm run typecheck`（`tsc --noEmit`）→ **exit 0，无输出错误**（约 4.9s）。补齐 `post` 格式与 `pickToc` 补丁后复跑仍为 exit 0。
- **数据到达前**：为避免伪造数据，先在工作区外的临时副本 `/tmp/picks-typecheck`（复制 `src/`，仅在该副本放一份最小契约 stub JSON）做严格类型检查与行为 smoke，修复两处类型问题（未使用的 `isoValue`；`transformTags.code` 返回的 `attribs` 联合类型需显式 `Record<string,string>`）。
- **真实数据（76 篇）行为验证**（esbuild 打包 /tmp 测试脚本，只读工作区源码与真实 JSON，不写工作区）：
  - `allPicks().length = 76`，严格 publishedAt 降序；`pickStats()`：`total 76 / authorCount 59 / categories 6 / languages zh 36·en 40 / formats article 52·thread 4·post 20（label 均来自 meta.formatLabels 等）/ topTags 14 项 / topAuthors 6 位 / updatedAt = meta.scrapedAt 2026-12-21T16:00:18.307Z`。
  - `listPicks`：默认 12 条 / total 76 / totalPages 7；`format` 过滤 article=52、thread=4、post=20；`language` zh=36、en=40；各 category 过滤数与统计一致；`q=Claude` → 24；组合筛选 `q=ai&category=growth_seo&language=en&format=article&sort=bookmarks` → 15 篇、`query` 回显规范化值；`page=9999` clamp 到 7；非法 category/language/format/sort 视为未筛选。
  - `popular` 前 3：`suraj_sharma14-79130948(16127)`、`lievancool-affiliate-site-google-ads-6-steps-25495390(10779)`、`addyosmani-96353512(8835)`；`bookmarks` 前 3 与之同序（6538/4273/3385），手算互动分一致。
  - 全部 76 篇：`getPickBodyHtml` 非空且无 `<script>/<iframe>/on*/style=/javascript:` 残留；`relatedPicks(p,3)` 恒为 3 篇、去重、不含自身；toc 中每个 id 都能在清洗后的正文中找到同名 `id="..."`（0 偏差）。
  - 渲染 76 篇详情 × zh 文案 + 列表 7 页 × zh/en 文案：输出中无 `undefined` / `NaN` / `[object Object]`；每页 JSON-LD 可 `JSON.parse`，`CollectionPage`/`ItemList` 条目数 = 当前页条数，`Article.headline/isBasedOn/datePublished` 正确；最大列表 HTML ≈ 61 KB、最大详情 HTML ≈ 101 KB。
  - 格式抽样：`2026-12-21T01:33:05.000Z → 2026/12/21`；`formatPickCount`：`0→0`、`25→25`、`284→284`、`1672→1672`、`5742→5742`、`128051→12.8万`；`pickInitials`：`Trans86 API→T`、`leopardracer→L`、`蛋黄堡→蛋`、`MX狗哥→M`、`珂米→珂`。
- **端到端（Lead 已在 8791 端口运行的本地 workerd，热加载到最新源码）**：
  - `GET /picks` → 200，`<title>出海精选 · Nexus</title>`，masthead 标题、12 张 `.pick-card`（序号 01 起）、lead 推荐卡、`"@type":"CollectionPage"` 均在。
  - `GET /picks?page=2` → 200，`.picks-page-num.is-active`=2，首卡序号 `13`。
  - `GET /picks?q=Claude&format=article&language=en&sort=bookmarks` → 200，摘要「找到 11 篇 · “Claude” · 英文精读 · X 长文 · 收藏最多」，无推荐区。
  - `GET /picks?q=zzzz-no-such-pick` → 200，`.picks-empty` + 清除链接；`GET /picks?q=<script>alert(1)</script>` → 200，无原样脚本，`value` 已转义为 `&lt;script&gt;…`。
  - `GET /picks/suraj_sharma14-79130948` → 200，标题/`"@type":"Article"`/`picks-prose`/`data-picks-progress`/`article:published_time`/canonical 正常；`GET /picks/definitely-not-a-pick` → **404** + `.error-code 404`。
  - 英文 cookie 下 `GET /picks` → `<title>Picks · Nexus</title>`、`picks-masthead-title`=Picks、`All picks`/`Most popular` 等英文 UI。
  - `/picks.js` 200（`text/javascript`）；`/app.css` 已含 386 处 `picks-` 规则（Lead 负责）。

### 假设 / 偏差（均在约定范围内的小幅增强）

1. **`format` 增加 `post`**：按 Lead 补充契约，`PickFormat = 'article' | 'thread' | 'post'`，`normalizeFormat` 同时接受三者，`post` 默认标签「单帖精选」；`pickStats().formats` 与列表格式下拉完全由数据动态生成（实际 `article 52 / thread 4 / post 20`）。
2. **`pickToc` 的锚点完整性**：仍优先 `pick.toc`，但额外要求 id 在清洗后的正文里真实存在。真实数据里 `trans86_api-ai-api-relay-58-days-21068997` 的 `toc` 有 2 项（`️-重要声明`、`️-赞助商`）对应的原 `<h3>` 只有内嵌 `<a href="#…">` 而没有 `id` 属性，若照单全收会产生死锚点，因此被过滤掉；其余合法项保留。另有 3 篇 `post`（`leopardracer-ai-agents-dead-saas-turnaround-41115606`、`starter_story-ugc-creator-farm-growth-playbook-02535601`、`tibo_maker-ai-visibility-audit-prompts-83109031`）正文没有任何 h2/h3，目录为空 → 视图不渲染目录块（不伪造标题）。
3. **q 搜索包含 `categoryLabel`**：按 brief，`q=seo` 也会命中分类标签「SEO 与获客」的文章（所以真实数据中 q=Claude 等命中数包含摘要/要点/分类标签匹配）。
4. **`formatPickCount`**：采用 brief 首选的 `Intl.NumberFormat('zh-CN',{notation:'compact',maximumFractionDigits:1})`（实测 1000 仍输出 `1000`、10000 起用「万」），仅在运行时异常时回落 亿/万/K 逻辑。
5. **数据规模**：brief 示例写 83 篇，实际落盘 JSON 为 76 篇（`meta.total=76`，slug 全部唯一）；视图/统计全部以实际数据为准，无硬编码数字。
6. **详情 `bodyHtml`**：严格信任 `getPickBodyHtml()` 的输出并原样插入 `.picks-prose`；其余字段（含标题、摘要、keyPoints、takeaways、tags、bio、originalText、q、目录文字）统一 `escapeHtml`。`<a>` 降级为 `<span>` 属于对「仅保留 href/title/target/rel」的落地方式（避免留下无地址或带 `javascript:` 的可点击标签），文字内容保留。
7. **`data-picks-reader-status`**：为配合 Lead 的 `picks.js` 字号播报，额外在 `.picks-tools` 放了 `<span class="visually-hidden" role="status" aria-live="polite" data-picks-reader-status></span>`（不影响视觉，不新增 CSS/JS）。
8. 视图里有少量 brief 未列出的辅助类名（如 `.picks-feature-kicker-note`、`.pick-card-kicker-item`、`.picks-chip-count`、`.picks-metric-num`、`.picks-related-heading`、`.picks-related-kicker`、`.picks-related-summary`、`.picks-related-meta`、`.picks-related-author`、`.picks-navcard-label`、`.picks-navcard-title`、`.picks-navcard-meta`、`.picks-kicker-sep`、`.picks-snapshot`、`.picks-snapshot-row`、`.picks-source-head`、`.picks-source-who`、`.picks-source-name`、`.picks-source-handle`、`.picks-source-followers`、`.picks-source-actions`、`.picks-verified`、`.picks-author-link`、`.picks-author-card-who`、`.picks-author-card-name`、`.picks-author-handle`、`.picks-author-name`、`.picks-author-sub`、`.picks-rail-text`、`.picks-byline-text`、`.picks-byline-name`、`.picks-byline-handle`、`.pick-card-point-label`、`.pick-card-author-name`、`.pick-card-handle`、`.pick-tag-count`、`.picks-tldr-sub`、`.picks-takeaways`、`.picks-empty-title`、`.picks-empty-desc`、`.picks-navcard--prev/--next`）只作为语义/钩子，brief 要求的全部类名均已输出；未写任何 CSS。
9. 不新增依赖、不改 `i18n.ts`、不改 `src/index.ts`（Lead 已追加路由注册）、不改 `layout.ts`/`feeds.ts`/`public/*`/数据 JSON；未执行任何 git 写操作。
