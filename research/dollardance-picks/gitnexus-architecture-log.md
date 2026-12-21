# gitnexus / GitNexus 架构调研日志 — picks-architect（task-2）

- 仓库：`cloudflare-workers-bbs-Nexus`（索引：2,272 symbols / 4,655 relationships / 181 processes；schema v5；FTS 可用；vector 不可用）
- 角色：picks-architect（只读分析；本日志与 `docs/picks-pages-design.md` 是仅有的两份写入）
- 执行方式：`mcp__magpie__run_code` → `tools["gitnexus__query"]`（MCP），以及 CLI `node .gitnexus/run.cjs <query|context|impact|cypher>`，全部带 `-r cloudflare-workers-bbs-Nexus`。
- 先读技能：`.claude/skills/gitnexus/gitnexus-exploring/SKILL.md`、`.claude/skills/gitnexus/gitnexus-impact-analysis/SKILL.md`（工作流：query → context → 源码核对 → impact upstream）。
- 结论先行：**路由/布局/图标/分页/转义等既有符号影响面被 GitNexus 判为 CRITICAL 或 MEDIUM，因此本设计只在 `header`、`footer`、`icon`、`zh`/`en` 词典上做「纯追加」修改，不改动 `router.ts`、`layout()`、`pagination()`、`escapeHtml()` 的任何现有行为；/picks 全部为新增文件与新增路由。**

---

## 1. 调用流水（按时间顺序）

| # | 工具 | 参数（repo 均为 cloudflare-workers-bbs-Nexus） | 关键结论 |
|---|------|-----------------------------------------------|----------|
| 1 | `gitnexus__query`（MCP） | `search_query: "route get dispatch route registration mechanism"`, `limit: 5` | 返回的 processes 多为 `AdminSettings → …` 噪声；definitions 命中 `Function:src/router.ts:post`、`Function:src/router.ts:dispatch`（25–48）、`File:src/router.ts`、`Const:src/index.ts:SECURITY_HEADERS`（36–45）。→ 语义 query 只用于「发现符号」，精确结论改用 context/impact + 源码。 |
| 2 | CLI `query` | `"home page topic list pagination rendering" -l 5` | processes：`ConversationPage → NormalizeHeadingLevels/RenderMarkdown` 等；definitions 命中 `src/views/ui.ts:pageHref`(106–112)、`pagination`(114–142)、`src/lib/i18n.ts` 的 `zh`(9–601)/`en`(603–1193)、`src/views/pages.ts`、`src/views/ui.ts`。→ 分页组件在 `ui.ts`，中英词典是两张大 Record。 |
| 3 | CLI `query` | `"sitemap.xml generation feeds SEO" -l 4` | definitions 命中 `File:src/routes/feeds.ts`、`LayoutOptions`（layout.ts 10–36）、`TOPIC_SEO_DESC`；processes 为 `Footer → Icon`、`ReplyHandler → MailConfigured…`。→ sitemap 没有命名符号（匿名 handler），只能按文件区域修改。 |
| 4 | CLI `query` | `"i18n locale translator detection cookie language" -l 4` | 命中 `translator`(i18n.ts 1213–1221)、`detectLocale`、流程 `BuildContext → IsLocale`、`BuildContext → ParseCookies`、`langSwitch → Footer`。→ 所有页面文案经 `buildContext` 注入 `ctx.t`。 |
| 5 | CLI `context` | `route -f src/router.ts -l 40` | incoming.calls：`get`、`post`；outgoing：{}。→ `route()` 只被 `get`/`post` 调用。 |
| 6 | CLI `context` | `get -f src/router.ts -l 40` | incoming.calls：11 个路由文件（user/topic/tags/messages/home/feeds/email/dev/auth/api/admin）；outgoing：`route`。→ 新路由文件只要被 `src/index.ts` 副作用导入即可完成注册。 |
| 7 | CLI `context` | `dispatch -f src/router.ts -l 40` | incoming.calls：`Method:src/index.ts:fetch#3`；outgoing：{}（动态 handler 调用不被调用图追踪）。→ 新增路由不改变 `dispatch` 自身。 |
| 8 | CLI `context` | `header -f src/views/layout.ts` | incoming：`layout`；outgoing：`escapeHtml`、`navItem`、`icon`、`avatar`；processes：`Header → HueOf`、`Header → EscapeHtml`。 |
| 9 | CLI `context` | `footer -f src/views/layout.ts` | incoming：`layout`；outgoing：`escapeHtml`、`langSwitch`、`icon`；process：`Footer → Icon`。 |
| 10 | CLI `context` | `layout -f src/views/layout.ts` | incoming：20 个调用方（`shell`、`messagesPage`、`conversationPage`、`homePage`、`categoriesPage`、`categoryPage`、`topicPage`、`composePage`、`editPage`、`authPage`、`profilePage`、`settingsPage`、`notificationsPage`、`bookmarksPage`、`draftsPage`、`searchPage`、`errorPage`、`aboutPage`、`tagsPage`、`tagPage`）；outgoing：`siteTagline`、`turnstileScript`、`escapeHtml`、`header`、`flashBanner`、`emailBanner`、`footer`；28 条 process（全部页面渲染流）。 |
| 11 | CLI `context` | `buildSidebar -f src/views/layout.ts` | incoming：`renderTopicPage`、`home.ts`；outgoing：`topMembers`、`stats`、`categoryName`、`categoryDesc`、`escapeHtml`、`topicPath`、`icon`、`avatar`。 |
| 12 | CLI `context` | `pagination -f src/views/ui.ts` | incoming：`adminUsers`、`adminTopics`、`conversationPage`、`homePage`、`categoryPage`、`topicPage`、`searchPage`、`tagPage`（8 个）；outgoing：`icon`、`pageHref`。 |
| 13 | CLI `context` | `icon -f src/views/ui.ts` | incoming：45 个直接调用者（adminViews、layout、messages、pages 全量、tags…）；30 条 process。 |
| 14 | CLI `context` | `avatar -f src/views/ui.ts` | incoming：13 个；outgoing：`escapeHtml`、`hueOf`。 |
| 15 | CLI `context` | `emptyState -f src/views/ui.ts` | incoming：13 个；outgoing：`escapeHtml`、`icon`；processes：`BookmarksPage → Icon` 等。 |
| 16 | CLI `context` | `homePage -f src/views/pages.ts` | incoming：`home.ts`；outgoing：`siteTagline`、`escapeHtml`、`layout`、`icon`、`pagination`、`topicRow`、`emptyState`（29–129）。 |
| 17 | CLI `context` | `topicPage -f src/views/pages.ts` | incoming：`renderTopicPage`；outgoing 30 个（`layout`、`pagination`、`plainText`、`renderCached`…）（262–532）。 |
| 18 | CLI `context` | `errorPage -f src/views/pages.ts` | incoming：`guard`、`visibilityDenied`、`replyHandler`、`fetch(src/index.ts)`、各路由文件；outgoing：`escapeHtml`、`layout`（1778–1791）。→ 未知 slug 直接复用 `errorPage(ctx, 404)`。 |
| 19 | CLI `context` | `renderMarkdown -f src/lib/markdown.ts` | incoming：`createTopic`、`createPost`、`sendMessage`、`editPost`、`renderCached`、`home.ts`、`api.ts`；outgoing：{}（内部 marked+sanitize-html 不在图内）。（275–280） |
| 20 | CLI `context` | `translator -f src/lib/i18n.ts` | incoming：`buildContext`；outgoing：{}。 |
| 21 | CLI `context` | `detectLocale -f src/lib/i18n.ts` | incoming：`buildContext`；outgoing：`isLocale`；process `BuildContext → IsLocale`。 |
| 22 | CLI `context` | `escapeHtml -f src/lib/utils.ts` | incoming：约 30 个直接符号（markdown、turnstile、admin、layout、pages/views 全部）；34 条 process。 |
| 23 | CLI `context` | `parseIntParam -f src/lib/utils.ts` | incoming：`renderTopicPage`、`replyHandler`、`topic.ts`、`home.ts`、`admin.ts`。 |
| 24 | CLI `impact` | `header -f src/views/layout.ts --direction upstream --depth 2 --limit 60` | **risk CRITICAL**；summary `{direct:1, processes_affected:17, modules_affected:2}`；d=1 `layout`；d=2 20 个视图（`shell`…`tagPage`）。 |
| 25 | CLI `impact` | `footer -f src/views/layout.ts --direction upstream --depth 2 --limit 60` | **risk CRITICAL**；`{direct:1, processes_affected:17, modules_affected:2}`；d=1 `layout`；d=2 同 20 个视图。 |
| 26 | CLI `impact` | `layout -f src/views/layout.ts --direction upstream --depth 2 --limit 60` | **risk CRITICAL**；`{direct:20, processes_affected:24, modules_affected:2}`；d=2 含 `guard`、`fail`、`visibilityDenied`、`renderTopicPage`、`back`、`replyHandler`、admin 各视图、`fetch(src/index.ts)` 与各 routes 文件。 |
| 27 | CLI `impact` | `get -f src/router.ts --direction upstream --depth 2 --limit 60` | **risk MEDIUM**；`{direct:11, processes_affected:0}`；d=1 = 11 个路由文件；d=2 `index.ts`（100%）。→ 不修改 `get()` 本身，只新增调用方。 |
| 28 | CLI `impact` | `pagination -f src/views/ui.ts --direction upstream --depth 2 --limit 60` | **risk CRITICAL**；`{direct:8, processes_affected:7, modules_affected:2}`；d=1 8 个列表视图；d=2 对应 routes。 |
| 29 | CLI `impact` | `icon -f src/views/ui.ts --direction upstream --depth 2 --limit 60` | **risk CRITICAL**；`{direct:45, processes_affected:30, modules_affected:2}`。 |
| 30 | CLI `impact` | `escapeHtml -f src/lib/utils.ts --summary-only` | **risk CRITICAL**；`{direct:70, processes_affected:34, modules_affected:6}`。只读复用，不改。 |
| 31 | CLI `impact` | `buildSidebar -f src/views/layout.ts --summary-only` | **risk LOW**；`{direct:2, processes_affected:1, modules_affected:1}`。不复用、不修改。 |
| 32 | CLI `impact` | `emptyState -f src/views/ui.ts --summary-only` | **risk CRITICAL**；`{direct:13, processes_affected:11, modules_affected:1}`。只读复用（或 picks 自渲染空状态）。 |
| 33 | CLI `impact` | `translator -f src/lib/i18n.ts --direction upstream --depth 2 --summary-only` | **risk LOW**；impactedCount 2（direct 1 = `buildContext`；processes：`buildContext`、`fetch`）。→ 给 `zh`/`en` 追加键不改变 `translator()`。 |
| 34 | CLI `cypher` | `MATCH (n) WHERE n.name CONTAINS 'pick' OR n.name CONTAINS 'Pick' RETURN labels(n) AS l, n.name AS name, n.filePath AS file LIMIT 25` | 仅 2 个结果：`pickImages`（public/app.js）、`pickSrc`（src/lib/imgbed.ts）。→ **不存在任何 picks 模块/路由/符号，无命名冲突**；新符号建议用 `picksListPage`/`picksDetailPage`/`pickCard` 等带前缀名。 |
| 35 | CLI `cypher` | `MATCH (n:Function) WHERE n.filePath = 'src/views/layout.ts' RETURN n.name AS name, n.startLine AS line ORDER BY line` | `langSwitch 42`、`header 49`、`navItem 52`、`flashBanner 132`、`emailBanner 140`、`footer 151`、`layout 181`、`buildSidebar 276`。 |
| 36 | CLI `cypher` | `MATCH (n:Function) WHERE n.filePath = 'src/views/ui.ts' RETURN n.name AS name, n.startLine AS line ORDER BY line` | `icon 63`、`avatar 68`、`roleBadge 89`、`catChip 95`、`csrfField 102`、`pageHref 106`、`pagination 114`、`push 117`、`highlightText 145`、`topicRow 165`、`emptyState 192`。 |
| 37 | CLI `cypher` | `MATCH (f:File) WHERE f.filePath STARTS WITH 'src/routes/' RETURN f.filePath AS file ORDER BY file` | 12 个路由文件：admin、api、auth、dev、email、feeds、home、media、messages、tags、topic、user。（`media.ts` 由 index.ts 直接调用 `serveMedia`，不走 router。） |
| 38 | CLI `cypher` | `MATCH (n) WHERE n.filePath = 'src/routes/feeds.ts' RETURN labels(n) AS l, n.name AS name, n.startLine AS line ORDER BY line` | `xmlEscape 13`、`FeedInfo 22`、`FEED_CACHE 35`、`feedResponse 37`、`rss 46`、`atom 76`、`renderFeed 112`、`siteInfo 119`、`siteFeed 129`、`categoryFeed 139`、`tagFeed 161`、`origin 184`（sitemap handler 内局部常量）、`securityTxt 229`… → `/sitemap.xml` handler 是匿名闭包（184–227），无符号名。 |
| 39 | CLI `cypher` | `MATCH (n) WHERE n.filePath = 'src/lib/i18n.ts' AND n.startLine < 10 RETURN labels(n) AS l, n.name AS name, n.startLine AS line` | `LOCALES 4`、`zh 9`（`en` 起点在 query #2 中为 603）。 |
| 40 | CLI `detect-changes --help` | — | 仅查看用法（`--scope unstaged|staged|all|compare`）。本次为只读设计，不改源码，**未运行 detect-changes**；实现者提交前必须跑 `detect-changes --scope compare --base-ref main`。 |

> 说明：CLI 输出经本地 node 摘要（只取 symbol/incoming/outgoing/processes/risk/byDepth），完整 JSON 未落盘（遵守写入范围）。

---

## 2. 源码核对结论（GitNexus 之外的落地细节，均逐行读过）

### 2.1 路由机制 `src/router.ts`
- `route(method, pattern, handler)` 把 `pattern.split('/').filter(Boolean)` 存入**模块级数组 `routes`**（顺序 = 注册顺序）。
- `dispatch(method, pathname)`：`pathname.split('/').filter(Boolean)` 后**严格按段数相等**匹配；`:param` 段做 `decodeURIComponent`（失败回退原串）；**先匹配先赢**；无匹配返回 `null`。
- 后果：`/picks`（1 段）与 `/picks/:slug`（2 段）互不冲突；`/picks/a/b`（3 段）必为 null → 404；`/picks/` 不会进 router（见 2.2）。

### 2.2 `src/index.ts`（318 行）
- L24–35：路由注册是**副作用导入**（`import './routes/home'` … `'./routes/feeds'`、`'./routes/dev'`）。新增 `import './routes/picks';` 即完成注册。
- L154–168：`path = url.pathname.replace(/\/+$/, '') || '/'`，非根且带尾斜杠 → `301` 到无斜杠形态（保留 search）→ **`/picks/` 301 `/picks`；`/picks/foo/` 301 `/picks/foo` 已由入口统一处理，路由内无需再处理**。http→https 301、www→apex 301 也在此时。
- L227：`HEAD` 按 `GET` 分发（自动支持 HEAD）。
- L250–254：`dispatch` 返回 null → `buildContext` + `errorPage(ctx, 404)`，状态码 404。
- L37–46：`SECURITY_HEADERS`，CSP：`script-src 'self' https://static.cloudflareinsights.com https://challenges.cloudflare.com`（**无 `unsafe-inline`**）→ **禁止内联 `<script>`/`onclick=`**；交互只能放 `public/*.js`（`'self'`）或纯 HTML/CSS。`img-src 'self' data: https:` → 外链 https 图片可显示。`form-action 'self'` → GET 表单只能提交站内。`style-src 'self' 'unsafe-inline'`（内联 style 属性可用）。
- L183–211：`/picks*` 命中 `page` 限流桶（匿名 40/min、登录 180/min）。
- L278–305：`ctx.html` → `htmlResponse`，默认 `cache-control: private, no-cache`（页面头部含登录态，picks 不要改成 public 缓存）。

### 2.3 布局 `src/views/layout.ts`（387 行）
- `LayoutOptions`（L10–36）：`title/description/body/active/sidebar/noindex/bodyClass/wide/feed/turnstile/article{url,publishedAt,modifiedAt,author,image,section,tags}/jsonLd`。
- `layout()`（L181–266）：
  - `title = opts.title ? "${title} · ${siteName}" : "${siteName} · ${siteTagline}"`；
  - `canonicalUrl`（L188）= `article?.url || (pathname === '/' ? origin : origin + pathname)` → **忽略查询串**：`/picks?page=2&...` 的 canonical 自动是 `/picks`；详情页传 `article.url` 得 `/picks/:slug`。
  - `og:type` 由 `article` 是否存在决定（article→`article` + `article:published_time/modified_time/author/section/tag`；否则 `website`）；无 `article.image` 时用 `${origin}/og-default.png`（1200×630、`twitter:card=summary_large_image`）。
  - `noindex` → `<meta name="robots" content="noindex,nofollow" />`（无 `follow` 变体；picks 的搜索态可用它）。
  - `jsonLd` 支持单个对象，输出时 `<` → `\u003c` 转义（L248）→ 调用方传 `{'@context','@graph':[…]}` 即可承载多节点。
  - `<html lang="${ctx.locale}">`；`script src="/theme.js"`（head 同步）；`<script src="/app.js" defer>`；`main id="main"` 带 `container-wide`（`wide` 时）；有 `sidebar` 时外层 `.container.shell.has-sidebar`，`<aside class="sidebar">` 在 `main` 之后。
- `header()`（L49–131）：`navItem(href,label,key)`，`active === key` 才加 `is-active`。桌面 `.main-nav` 当前 3 项（`/` home、`/?sort=hot` hot、`/categories` categories）；`.mobile-menu#mobileMenu` 由 `[data-nav-toggle]` 按钮控制（app.js L84–96 切换 `hidden` 与 `aria-expanded`）；移动菜单含 `mobile-search`、`mobile-link` 若干。
- `footer()`（L151–179）：3 列 `.footer-col`（社区/链接/语言）。社区列现有 首页、板块、搜索、标签；链接列有 RSS、Sitemap、关于；语言列有 `langSwitch`、主题切换、版权。
- `buildSidebar()`（L276–386）：home/topic 共用；依赖 DB；**picks 不复用它**（impact LOW 但语义是论坛板块/热门主题，会重复且要查 D1）。

### 2.4 视图组件 `src/views/ui.ts`（200 行）
- `ICONS` 是 `Record<string,string>`（纯 SVG path 字符串），`icon(name, size=18, cls='')` 遇到未知键**静默回退 `ICONS.chat`** → 新增图标必须真的把键加进 `ICONS`（纯追加，不改 `icon()` 函数体）。现有可用图标：`search, clock, tag, sparkles, globe, link, share, eye, heart, bookmark, message, chat, fire, arrowLeft, chevronLeft, chevronRight, chevronDown, listIcon, quote, code, file, user, users, check, alert, plus, send, edit, more, image, link2, table, menu, close, sun, moon…`。
- `avatar({name, username?, url?, size?, className?})`：有 url 且 `/^https?:\/\/|\//` 才出 `<img loading="lazy">`；否则按 `hueOf` 生成 `.avatar-letter`。→ picks 作者头像可直接用 `avatar({name: author.name, username: author.handle, url: author.avatarUrl, size: 36})`（X 头像 `pbs.twimg.com` 是 https，CSP img-src 允许；加载失败会显示 alt 文本，建议同时保留字母底）。
- `pagination(ctx, page, totalPages, pathname, query)` → `<nav class="pagination" aria-label="Pagination">`，用 `pageHref()` 复制 `query` 并设置/删除 `page`（page ≤ 1 删除参数）；`totalPages ≤ 1` 返回空串；含 `rel="prev"/"next"` 与 `.page-btn.is-active`。→ **picks 列表直接复用**（不改 `pagination`/`pageHref`）。
- `emptyState(title, desc?, action?)`、`topicRow`、`catChip`、`csrfField` 可复用；`highlightText` 未导出（搜索高亮 picks 自实现）。

### 2.5 页面 `src/views/pages.ts` 参考范式
- `homePage`（L29–129）：先算 JSON-LD（WebSite+Organization `@graph`，`#website`/`#organization` @id 锚点、`inLanguage: ctx.locale`、`publisher: {'@id': orgId}`）再 `layout(ctx,{body,sidebar,title,description,active,jsonLd})`。
- `topicPage`（L262–532）：`breadcrumb` 导航（`<nav class="breadcrumb topic-breadcrumb">`）、`layout({... article:{url,publishedAt,modifiedAt,author,section,tags,image}, jsonLd})`；`@type: DiscussionForumPosting`，`isPartOf: {'@id': origin+'/#website'}`，`interactionStatistic` 用 `InteractionCounter`。→ picks 详情沿用同一套 `@id` 约定。
- `errorPage(ctx, status, message?)`（L1778–1791）：404/403/500，带 `noindex`，用 `layout` 渲染。
- `searchPage`（L1640–1776）：GET 表单 + `.filter-field/.select-sm/.input-sm` + `.filter-chip` 激活条件 chip + `pagination(..., '/search', query)`（noindex: true）。→ picks 筛选表单沿用同一套表单与 chip 样式语言。
- `/about` 路由（home.ts L120–200）正文含「版权与转载」段落，可被 picks 版权说明引用口径。

### 2.6 信息流与 SEO 文件 `src/routes/feeds.ts`（296 行）
- `/sitemap.xml`（L184–227，匿名 handler）：`origin = ctx.url.origin`；`urls` 数组拼 `<url><loc>…</loc>…</url>`；现有条目：首页(hourly,1.0)、/categories(weekly,.6)、/tags(daily,.5)、/about(monthly,.3)、板块 `/c/:slug`(daily,.7)、标签(weekly,.4)、最新 500 帖(priority .8 + lastmod)。`content-type: application/xml; charset=utf-8`，`cache-control: public, max-age=600`。**没有用 `xmlEscape` 处理 loc**（slug 受限字符集安全）→ picks 的 slug 也必须限定 `[a-z0-9-]`。
- `/robots.txt`（L247–270）：`Allow: /`，仅 Disallow `/admin /settings /api/ /search /new /notifications /bookmarks /login /register /messages /post/ /lang/` → `/picks` 默认可抓。
- `/llms.txt`（L276–296）：静态文本，核心页面列表 + 说明 → picks 上线后追加 `/picks` 一行。
- feed 缓存 300s；rss/atom 与 picks 无关。

### 2.7 i18n `src/lib/i18n.ts`（1278 行）
- `zh: Record<string,string>`（9–601）、`en: Record<string,string>`（603–1193），键扁平点号（`nav.*`、`footer.*`、`theme.*`）。`translator(locale)` 取 `dict[locale][key] ?? dict['en-US'][key] ?? key`，支持 `{var}` 替换。`detectLocale(req, userLocale, cookieLocale)` 顺序：cookie `bbs_lang` → 用户设置 → `Accept-Language` → `zh-CN`。
- `ctx.t(key, vars)` 来自 buildContext；追加键必须 zh/en 成对，否则缺键时回退到 en，再缺则**原样输出 key**。
- `formatDate(ts, locale)`、`formatDateTime(ts, locale)` 已导出（`Intl.DateTimeFormat`）；`formatRelative` 需要 `t`。

### 2.8 CSS `public/app.css`（5,318 行）
- 设计令牌（L6–79 `:root`，L81–125 `@media (prefers-color-scheme: dark) :root:not([data-theme='light'])`，L127–180 `:root[data-theme='dark']`）：暖珊瑚 `--primary #cc785c / --primary-deep #b45c3c / --primary-soft #f8ece4 / --primary-text #9c4d30 / --on-primary #fffdf8`；表面 `--bg #faf9f5 / --surface #fffdf8 / --surface-2 #f4eee4 / --surface-3 #ece5d8`；墨色 `--text #141413 / --text-2 #3d3d3a / --text-3 #67655e`；`--border #e6dfd8 / --border-strong #cfc6b8 / --hover`；`--radius 12 / --radius-sm 8 / --radius-lg 16`；`--shadow-xs/sm/md`；`--header-bg`；`--cta-bg/fg/btn-bg/btn-fg`；`--code-bg #181715 / --code-text / --code-muted`；`--font`、**`--font-display`（已存在，Iowan Old Style/Palatino/Songti/Noto Serif → 天然「刊物感」）**、`--mono`；`--chart-1..8`。暗色下 primary 变为 `#e8a184`、bg `#121110` 等。
- `html { scroll-behavior: smooth; scroll-padding-top: 84px; overflow-y: scroll }`（sticky header 64px + 余量，锚点跳转已留位）；全局 `:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px }`；`h1–h4` 默认 `--font-display` 400 字重负字距；`@media (prefers-reduced-motion: reduce)` 全局压低动画（L4567）。
- 布局：`.container { max-width:1160px; padding:0 20px }`；`.shell { flex:1; padding: 28px 0 64px }`；`.shell.has-sidebar { grid-template-columns: minmax(0,1fr) 296px; gap:26px; align-items:start }`；`.sidebar { position: sticky; top:84px; display:flex; flex-direction:column; gap:16px }`；≤1080px 侧栏 264px；**≤900px `.shell.has-sidebar` 单列，`.sidebar` 变 static 两列网格**。
- 头部：`.site-header` sticky、`--header-bg` 毛玻璃；`.header-inner` 高 64px；`.main-nav-link`（`is-active` 用 `--primary-text` + `--primary-soft`）；**≤900px `.main-nav, .header-search, .header-login { display:none }`，`.mobile-only { display:inline-flex }`**（新导航项必须同时进 `.main-nav` 与 `.mobile-menu`，否则移动端丢失）。
- 组件类：`.btn/.btn-primary/.btn-outline/.btn-ghost/.btn-sm/.btn-xs/.btn-lg/.btn-block`、`.cat-chip`（`--c` 色）、`.pill/.badge`、`.avatar/.avatar-letter`（`--h` 色相）、`.topic-row*`、`.feed-head/.tabs/.tab(.is-active)`、`.side-card/.side-head`、`.breadcrumb`（12.5px，gap 6px，`a` 用 `--text-2`）、`.filter-chip`（圆角胶囊，`--primary-soft` 底 / `--primary-text` 字）、`.search-filters/.filter-field/.select-sm/.input-sm`、`.pagination/.page-btn(.is-active)/.page-gap`、`.empty-state/.empty-icon`、`.flash`、`.toast(.is-visible/.toast-error)`、`.announcement`、`.page-head`、`.error-wrap/.error-code`、`.article-card { padding:28px 32px }`、`.visually-hidden`、`.skip-link`。
- 正文排版 `.md`（L2422–2650）：`h2 24px / h3 19px`（display 字体）、`p` 行高 1.75、`a` 用 `--primary-text` 下划线、`blockquote` 左 3px `--border-strong`、`.inline-code`（surface-3 底）、`.code-block`（`--code-bg` 暗面，`[data-lang]::before` 显示语言）、`.table-wrap`（横向滚动 + `overscroll-behavior-x: contain`）、`.md-table`（`td/th min-width:9em`、表头 surface-3）、`img` 圆角 + `cursor: zoom-in`（配合 app.js 原生 `<dialog>` lightbox：`.lightbox`）。
- 响应式断点：1080 / 900 / 720 / 640 / 520 / 420。
- `color-mix()` 已被使用（如 `.filter-chip:hover`、`::selection`），可安全用于派生 picks 令牌。

### 2.9 渐进增强脚本 `public/app.js`
- 全局 `document.addEventListener('click', …)` 委托：`[data-theme-toggle]`（L64）、`[data-nav-toggle]`（L84）、**`[data-copy-link]`（L545–575：优先 `navigator.clipboard` + `isSecureContext`，否则 textarea + `execCommand('copy')`，用 `data-copied-label` / `data-failed-label` 属性做本地化 toast）**、**`[data-share]`（L581–600：`navigator.share({url})`，否则 clipboard 复制 + 固定双语 toast）**、`details.dropdown` 外点关闭。
- → picks 详情页的「复制链接 / 分享」**不需要新增 JS、不需要改 app.js**：输出 `<button type="button" data-copy-link="绝对 URL" data-copied-label="…" data-failed-label="…">` 与 `<button type="button" data-share="绝对 URL">` 即自动生效；无 JS 时只是普通按钮，主 CTA「查看原帖」是 `<a href>` 不受影响。
- 图片 lightbox：`<dialog>` 由 app.js 对 `.md img` 装载（`.md` 容器即可继承；picks 正文容器同时加 `md` 类以复用全套排版，再叠加 `.pick-prose` 微调）。

### 2.10 数据与契约来源（task-1 采集中，参考已落盘样本 `_detail1_loaderData.json`）
- 原站 loaderData 字段：`slug, sourceUrl, language, contentFormat, category, titleZh, tldrZh, keyPoints[], takeaways[], tags[], mediaUrls[], metrics{likes,retweets,replies,bookmarks,views}, valueScore, featured, tweetPublishedAtIso, author{handle,displayName,avatarUrl,profileUrl,bio,verified,followersCount}, readingMdZh, renderedReadingHtml, originalText, toc[{id,text,level}], readingStats{charCount,readTimeMinutes}, updatedAtIso, relatedPicks[], moreFromAuthor[]`。
- 样本枚举：category ∈ `{product_build, growth_seo, launch_story, monetization, pitfalls, …}`；contentFormat ∈ `{article, thread, post}`；language ∈ `{zh, en}`；`renderedReadingHtml` 的标题形如 `<h2 id="…"><a class="anchor" href="#…">…</a></h2>`（→ sanitize 时须剥离 `.anchor` 包裹并重配自有 id）。文章正文体积单篇 5–15KB 级 → 83 篇 JSON 预计 1–2MB，需在实现蓝图里给出体积预算与拆分方案。
- `valueScore`（1–5）与 `featured` 是原站编辑字段：若采集到必须原样保存，作为「编辑精选」的第一手客观依据；缺失时由本设计的内生质量分兜底。

### 2.11 工作区中与 picks 无关但需避让的文件
- `research/dollardance-picks/` 下的 `_*.html/_*.json/_probe*.cjs` 为 task-1 采集中间产物；task-1 最终产物将写同目录（或 `src/data/`）。
- `scripts/shot-mobile.cjs` 硬编码 Windows 的 Chrome 路径，macOS 上不可直接用于 picks 截图验收 → 用 Playwright（task-1 已装）或系统 Chrome/Chromium 的 `--headless --screenshot`。

---

## 3. 影响分析结论汇总（写代码前必读）

| 符号 | 文件:行 | upstream 风险 | 直接调用者/受影响 | 本设计的处置 |
|------|---------|---------------|-------------------|--------------|
| `header` | src/views/layout.ts:49 | **CRITICAL**（d1×1, 17 flows, 2 modules） | `layout` → 20 个页面视图 | **仅追加** 1 个 `navItem('/picks', …)`（桌面）与 1 个 `.mobile-link`（移动菜单）；不改签名、不改既有项顺序（放在「热门」之后、「板块」之前；`active='picks'` 高亮）。回归：首页/板块/帖子/搜索/登录页头部截图。 |
| `footer` | src/views/layout.ts:151 | **CRITICAL**（d1×1, 17 flows, 2 modules） | `layout` → 20 个视图 | **仅追加** 社区列 1 条 `<a class="footer-link" href="/picks">`；不改列结构。 |
| `layout` | src/views/layout.ts:181 | **CRITICAL**（direct 20, 24 flows） | 全部 20 个视图 + 24 条执行流 | **不修改**。picks 复用其 `article`/`jsonLd`/`noindex`/`wide`/`active` 既有能力；不加 `canonical` 选项（列表页 canonical=origin+pathname 已符合需要）。 |
| `pagination` | src/views/ui.ts:114 | **CRITICAL**（direct 8, 7 flows） | home/category/topic/search/tag/admin/messages | **不修改**，picks 直接调用。 |
| `icon` | src/views/ui.ts:63 | **CRITICAL**（direct 45, 30 flows） | 几乎全部视图 | **只向 `ICONS` 追加新键**（`bookOpen`, `arrowRight`, `external` 等），不改 `icon()` 函数体与既有键。 |
| `escapeHtml` | src/lib/utils.ts:6 | **CRITICAL**（direct 70, 34 flows, 6 modules） | 全站 | 只读复用。 |
| `emptyState` | src/views/ui.ts:192 | **CRITICAL**（direct 13, 11 flows） | 13 个视图 | 只读复用或 picks 自渲染（推荐复用保持语气一致）。 |
| `get` | src/router.ts:17 | **MEDIUM**（direct 11, 0 flows；d2 index.ts） | 11 个路由文件 | 不修改；新增 `routes/picks.ts` 作为第 12 个调用方 + `index.ts` 副作用导入。 |
| `route` / `dispatch` | src/router.ts:14 / 26 | 未单独跑（`route` 仅被 get/post 调用；`dispatch` 仅被 `fetch` 调用） | — | 不修改。 |
| `translator` | src/lib/i18n.ts:1213 | **LOW**（direct 1 = `buildContext`，2 flows） | `buildContext`、`fetch` | 不修改；只向 `zh`/`en` 追加 `nav.picks`、`picks.*`、`seo.picks*` 键。 |
| `buildSidebar` | src/views/layout.ts:276 | **LOW**（direct 2） | home、renderTopicPage | 不复用（依赖 D1 论坛数据）；picks 自建 `picks-*` 侧栏模块。 |
| `topicRow` / `highlightText` | src/views/ui.ts:165 / 145 | — | `topicRow` 被 home/category/search/tag 使用 | 不复用（版式完全不同）；picks 搜索高亮自写并统一走 `escapeHtml`。 |

**风险声明（按 AGENTS.md：HIGH/CRITICAL 必须点名）**：`header`、`footer`、`layout`、`pagination`、`icon`、`escapeHtml`、`emptyState` 在本仓库的 GitNexus 上游影响分析中均为 **CRITICAL**；`get` 为 **MEDIUM**。其中本方案实际会编辑的只有 `header`、`footer`、`icon`（以及 i18n 的 `zh`/`en` 常量），全部为追加式、无签名/无行为变更；实现者编辑前仍需按流程重新 `impact`（因为索引可能随他人提交变化）并在提交前 `detect-changes --scope compare --base-ref main`。任何对 `layout()`、`pagination()`、`escapeHtml()`、`dispatch()` 的「顺手重构」都不在本轮范围内。
