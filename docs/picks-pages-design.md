# 出海精选（Picks）列表页与详情页 · 设计规范 + 实现蓝图

> **落地说明（2026-12-22）**：本文是设计阶段的完整方案与备选蓝图（含较多 P1/P2 构想）。最终落地采用了同一「编辑刊物」方向下更精简的实现（GET 筛选、独立 `/picks.js` 渐进增强、`src/lib/picks.ts` + `src/routes/picks.ts` + `src/views/picks.ts`）；实际交付、数据校验与验收结果以 [picks-pages-delivery.md](./picks-pages-delivery.md) 为准。
>
> 状态：设计定稿（task-2）。配套调研日志见 [`research/dollardance-picks/gitnexus-architecture-log.md`](../research/dollardance-picks/gitnexus-architecture-log.md)。
> 适用仓库：`cloudflare-workers-bbs-Nexus`（Cloudflare Workers + D1 论坛，服务端直出 HTML、无前端框架）。
> 数据来源：`https://dollardance.app/picks` 的 83 条出海精选，由 task-1 采集为静态 JSON/TS 随 Worker 打包；**不新增 D1 表、不新增运行期依赖**（`sanitize-html` 已是现有依赖）。
> 写入范围：本文件 + 日志文件。本文只描述实现，不改任何现有源码。

---

## 0. 设计亮点摘要（给评审与实现者的 60 秒版）

1. **「出海精选 · 编辑刊物」而不是原站复刻**：复用仓库已有的 `--font-display`（Iowan/Palatino/宋体）做刊头与标题，12 栏杂志网格 + 双细线刊头 + 编号（No.01…）+ 主推大卡「编辑精选」+ 左栏日期章，整体是「一本可翻阅的周刊」，视觉语言严格落在暖珊瑚 `--primary-*` + 米色 `--surface-*` 既有令牌上，明暗主题自动跟随。
2. **排名可审计、不造热度**：所有排序与「编辑精选」都由既有字段确定性推导——`editorScore = 原站 valueScore/featured（若有）+ 要点密度 + 长文投入 + 摘要/配图完整度 + 标签完整度 + 收藏信号（对数归一）`；热度排序只用 `bookmarks / likes / views` 快照原值，页面明示「互动数据为采集时快照」。并列一律用 `publishedAt desc → slug asc` 稳定裁决，任何请求结果可复现。
3. **无 JS 全功能**：搜索与三类筛选是一个 `GET /picks` 表单（`q/category/language/format/sort`），分页是真实 `<a>`，目录是原生 `<details open>` + 锚点，复制/分享用现有 `public/app.js` 已委托的 `[data-copy-link]` / `[data-share]` 做渐进增强——**零新增脚本、零内联脚本**（CSP `script-src 'self'` 不允许内联）。
4. **既有符号零行为改动**：`header`、`footer`、`icon` 只做追加（新导航项、新页脚链接、新图标键），不碰 `layout()`、`pagination()`、`escapeHtml()`、`dispatch()`。GitNexus impact：`header/footer/layout/pagination/icon/escapeHtml/emptyState` 均为 **CRITICAL**、`get` 为 **MEDIUM**——所以全部复用、绝不重构。
5. **SSR 内容可被 AI 与搜索引擎直接引用**：列表页 `CollectionPage + ItemList + BreadcrumbList`，详情页 `Article + BreadcrumbList`（`isBasedOn` 指向 X 原帖、`interactionStatistic` 如实给快照），语义化 `<article>/<nav>/<time>/<ol>`，TL;DR 与要点在首屏纯文本可读，sitemap 收录 `/picks` + 全部 83 个详情 URL，`/llms.txt` 增加一行导览。
6. **安全默认**：`articleHtml` 视为不可信输入，进入 `sanitizePickArticle()` 二次白名单清洗（仅 http/https 链接、仅 https 图片、强制 `rel="noopener noreferrer nofollow ugc"`、去光秃秃的 `style`/`class`/`id`，剥离原站 `.anchor` 包裹并重发 `sec-N` 锚点）；其余一切字段经 `escapeHtml`。

---

## 1. 设计原则与视觉定位

| 维度 | 现有论坛页（home/topic） | 出海精选（新） |
|------|--------------------------|----------------|
| 气质 | 社区信息流，紧凑、工具感 | 编辑刊物（Editorial Journal）：留白、衬线大标题、编号、日期章 |
| 布局 | 单列 `.topic-list` + 296px 侧栏 | 12 栏杂志网格：主推大卡跨 12 栏、标准卡跨 4 栏；侧栏是「编辑手记/主题索引/作者/标签」 |
| 排版 | 15px 无衬线 + `.md` 正文 15px | 刊头 `clamp(34px, 5vw, 56px)` 衬线；卡片标题 20–22px 衬线；详情正文 16.5px / 行高 1.85，`h2` 带珊瑚色小节标 |
| 色彩 | `--primary-*` 珊瑚 + 米色 | 完全沿用；**新增令牌全部是既有变量的 `color-mix()` 派生**（见 §6.3），暗色下自动切换，无需重复暗色块 |
| 交互 | 主题切换、移动菜单、复制链接 | 同款；并复用 `app.js` 的 `[data-copy-link]` / `[data-share]` / `.md` 图片 lightbox |

**不照搬原站**：原站是卡片流 + 站内详情阅读器；本站版本是「刊头 + 本期主推 + 主题分区 + 可筛选索引」，详情页提供 TL;DR、核心要点、可跳转目录、来源作者卡、上下篇与相关阅读，并外链回 X 原帖。

**硬约束（来自源码核对，务必遵守）**
- `src/index.ts` CSP：`script-src 'self' …`（无 `unsafe-inline`）→ 不能写内联 `<script>` 或 `onclick=`；`img-src 'self' data: https:` → 外链 https 图可显示；`form-action 'self'` → 表单只能打站内。
- `src/index.ts` 入口统一 `301` 去掉尾斜杠、`HEAD→GET`、无匹配 → `errorPage(ctx,404)` 404；新路由**不需要**处理尾斜杠。
- `src/router.ts` 按**段数严格相等**匹配、先注册先赢、`:param` 自动 `decodeURIComponent`。
- `src/views/layout.ts` 的 `canonical` 只取 `article?.url || origin+pathname`（忽略查询串）；`jsonLd` 只接受**单个对象**（多节点用 `{'@context','@graph':[…]}`）；`noindex` 输出 `noindex,nofollow`。
- `src/views/ui.ts` 的 `icon()` 对未知键**静默回退 `chat` 图标** → 新图标必须真的往 `ICONS` 里加键。

---

## 2. 信息架构与路由

### 2.1 URL 表

| 方法与路径 | 处理 | 状态码 | 说明 |
|---|---|---|---|
| `GET /picks` | `picks.ts` 路由 → `picksListPage` | 200 | 列表；带任意查询参数同一 handler |
| `GET /picks?q=&category=&language=&format=&sort=&page=` | 同上 | 200 | 所有筛选/排序/分页都是 GET，无 JS 可用 |
| `GET /picks/:slug` | `picks.ts` 路由 → `getPickDetail` → `picksDetailPage` | 200 | 详情；`:slug` 已由 `dispatch` 解码 |
| `GET /picks/:slug`（未知 slug） | `ctx.html(errorPage(ctx, 404), 404)` | 404 | 与 `/c/:slug` 不存在时同口径，不泄漏存在性 |
| `GET /picks/`、`/picks/:slug/` | 入口 `index.ts` L166–168 统一 `301` 到去斜杠 URL（保留 search） | 301 | 路由内不再处理 |
| `GET /picks/a/b` | `dispatch` 无匹配 → `errorPage(ctx,404)` | 404 | 段数不等 |
| `HEAD` 任意上述路径 | `index.ts` L227 按 `GET` 分发 | 同 GET | 自动支持 |
| `GET /picks/:slug` 含 `%2F` 等非法编码 | 解码后查不到 → 404 | 404 | slug 字符集限定 `[a-z0-9-]` |

### 2.2 查询参数契约

| 参数 | 取值 | 默认 | 校验/规范化（`normalizePickQuery`） |
|---|---|---|---|
| `q` | 任意文本 | 空 | `trim()` → 去控制字符 → `slice(0, 80)`；多词按空白拆成 AND 词项 |
| `category` | 数据集里出现过的 category（如 `growth_seo`） | 空=全部 | 命中现有 facet 才生效；未知值**忽略**（视同未传） |
| `language` | `zh` / `en` / … | 空=全部 | 小写；未知值忽略 |
| `format` | `article` / `thread` / `post` / … | 空=全部 | 小写；未知值忽略 |
| `sort` | `editor` `latest` `bookmarks` `likes` `views` | `editor` | 不在白名单 → `editor` |
| `page` | 正整数 | `1` | `parseIntParam` 语义；`page > totalPages` → **钳制到 totalPages**；非数字/≤0 → 1 |

**规范化后的链接生成**：`picksListHref(filter)` 固定参数顺序 `q, category, language, format, sort, page`，缺省值不写入（`sort=editor`、`page=1` 省略；空值省略）；`encodeURIComponent` 由 `URLSearchParams` 负责。所有筛选 chip、主题索引、分页链接都用它，保证同一状态只有一种 URL 形态。

**规范化是否跳转 301**：不做。未知/非法参数被忽略后直接 200 渲染（与 `home.ts` 的 `sort` 处理一致）；canonical 始终指向 `/picks`，不产生重复索引问题。

### 2.3 索引策略（canonical / robots / OG）

| 页面状态 | `<title>` | `noindex` | canonical |
|---|---|---|---|
| `/picks` 无筛选 | `出海精选 · {siteName}` | 否 | `${origin}/picks`（`layout` 自动） |
| `/picks` 仅分页/筛选/排序（`q` 为空） | `出海精选 · {siteName}`（`page>1` 可加「· 第 N 页」可选 P2） | 否 | `${origin}/picks`（忽略查询串，由 `layout` L188 自动得出） |
| `/picks?q=…` 搜索态 | `搜索「{q}」· 出海精选 · {siteName}` | **是**（`layout({noindex:true})` → `noindex,nofollow`） | `${origin}/picks` |
| `/picks/:slug` | `{pick.title} · {siteName}` | 否 | `${origin}/picks/${slug}`（传 `article.url`） |
| 未知 slug | — | — | `errorPage(ctx,404)`（自带 noindex） |

- 列表页传 `description = ctx.t('seo.picksDesc', { site: ctx.siteName, count, authors })`；详情页传 `description = pickPlainSummary(pick, 155)`（TL;DR 折叠空白截断）。
- 列表页**不传** `article` → `og:type=website`，`og:image` 用默认 `${origin}/og-default.png`。
- 详情页传 `article` → `og:type=article` + `article:published_time`（`publishedAt`）/ `article:modified_time`（`updatedAt||publishedAt`）/ `author` / `section`（分类标签）/ `article:tag`；`article.image` **只在页面实际渲染了 `mediaUrls[0]` 主图时才传**（`layout.ts` 注释的约定），否则用默认分享图。

---

## 3. 数据契约

### 3.1 数据文件：`src/data/dollardance-picks.json`

- 单一 JSON（`tsconfig.json` 已开 `resolveJsonModule: true`）。顶层：

```jsonc
{
  "version": 1,
  "generatedAt": "2026-12-21T16:00:00.000Z",   // 采集/生成时间（ISO UTC）→ 作 ItemList/Article 的 dateModified 与「更新至」日期
  "source": "https://dollardance.app/picks",
  "count": 83,
  "picks": [ /* Pick[]，见 §3.2，按 slug 唯一 */ ]
}
```

- **体积预算**：83 篇 × 正文 5–15KB → 预计 0.8–1.8MB 原始 JSON，gzip 后约 0.25–0.6MB，在 Workers 免费版 3MB 压缩包体限制内可接受，但必须在实现时实测 `ls -lh` / `npx wrangler deploy --dry-run --outdir dist` 后检查包体。若超预算，**首选拆分**：`dollardance-picks.json` 只留列表元数据（无 `articleHtml`/`sourceText`），正文放 `src/data/dollardance-picks-bodies.json` 以 `slug → {articleHtml, sourceText}` 映射，由 `getPickDetail()` 按需读取（同一 bundle 内，两文件静态 import，仍然只在读过某篇时 sanitize）。路由与类型不变。
- 采集器（task-1）若产出的是原站 loaderData 风格字段，**无需改采集器**：`normalizePick()` 负责别名归一（§3.4）。最终落盘前建议先跑 `normalizePick` 的等价脚本产出规范形态，让 JSON 自带文档性。

### 3.2 `Pick` 规范类型（写入 `src/lib/picks.ts`）

```ts
export interface PickAuthor {
  handle: string;          // X handle，不含 @，如 "addyosmani"；缺失时由 profileUrl 末段或 "unknown" 推导
  name: string;            // 显示名（displayName）
  avatarUrl?: string;      // https://pbs.twimg.com/...（仅 https 才保留）
  profileUrl?: string;     // https://x.com/<handle>（仅 https 才保留）
  bio?: string;
  verified?: boolean;
}

export interface Pick {
  slug: string;            // ^[a-z0-9]+(?:-[a-z0-9]+)*$，唯一，≤80
  title: string;           // ≤200 字
  summary: string;         // TL;DR，≤600 字
  bullets: string[];       // 核心要点，≤12 条 × 每条 ≤400 字
  author: PickAuthor;
  publishedAt: string;     // ISO 8601（UTC），必填；非法日期回退 generatedAt
  updatedAt?: string;      // ISO 8601，可选
  language: string;        // 小写短码：'zh' | 'en' | 'ja' | …
  format: string;          // 'article' | 'thread' | 'post' | …
  category: string;        // 'growth_seo' | 'product_build' | 'launch_story' | 'monetization' | 'pitfalls' | …
  tags: string[];          // ≤10，去重（大小写不敏感）
  likes: number;           // 非负整数（快照）
  bookmarks: number;
  views: number;
  originalPostUrl: string; // https://x.com/... 或 https://twitter.com/...；其他协议/域名 → 置空字符串（视图隐藏外链）
  articleHtml: string;     // 未净化的阅读正文 HTML（原站 renderedReadingHtml）——只在 getPickDetail 时清洗并缓存
  sourceText?: string;     // 原文/Markdown 文本；articleHtml 为空时的降级来源
  mediaUrls: string[];     // 仅 https；[0] 作详情主图与 og:image（仅当渲染）
  readingMinutes: number;  // 正整数；缺省按 sourceText 字符数 /500 估算，最少 1
  // —— 可选：原站编辑字段（采集到就原样保留，是「编辑精选」第一手客观依据）——
  valueScore?: number;     // 1–5，原站价值分
  featured?: boolean;      // 原站推荐标记
}

export interface PicksDataset {
  version: number;
  generatedAt: string;
  source: string;
  count: number;
  picks: Pick[];
}
```

### 3.3 别名归一表（`normalizePick(raw)`，兼容 task-1 的两种产物形态）

| 规范字段 | 可接受的别名（按优先级） | 缺省/清洗 |
|---|---|---|
| `slug` | `slug` | 必须匹配正则；否则丢弃该条并在 console.warn 计数（不抛错） |
| `title` | `title` → `titleZh` | 必填；空则跳过该条 |
| `summary` | `summary` → `tldrZh` → `tldr` | 空则用 `bullets[0]` 或 `sourceText` 前 200 字 |
| `bullets` | `bullets` → `keyPoints`（非空优先）否则 `takeaways` | 过滤空串、`trim`、截断 |
| `author` | `author`（对象或字符串）；对象字段 `handle` → `username`；`name` → `displayName`；`avatarUrl` → `avatar`；`profileUrl` | 字符串时按 `@handle` 解析；全缺省 `{handle:'unknown', name:'X'}` |
| `publishedAt` | `publishedAt` → `tweetPublishedAtIso` → `publishedAtIso` | `new Date(x)` 可解析才用，否则 `generatedAt` |
| `updatedAt` | `updatedAt` → `updatedAtIso` | 可解析才保留 |
| `language` | `language` | 小写；`zh-cn/zh-hans` → `zh`，`en-us` → `en` |
| `format` | `format` → `contentFormat` | 小写；空 → `'post'` |
| `category` | `category` | 小写蛇形；空 → `'other'` |
| `tags` | `tags`（数组或逗号串） | trim、去重、≤10 |
| `likes` / `bookmarks` / `views` | 顶层同名字段 → `metrics.likes` / `metrics.bookmarks` / `metrics.views` → `metrics.retweets` 不折算 | `toCount(n)=Number.isFinite?Math.max(0,Math.floor(n)):0` |
| `originalPostUrl` | `originalPostUrl` → `sourceUrl` → `originalUrl` | 仅 `https://x.com/…` / `https://twitter.com/…` 保留，否则 `''` |
| `articleHtml` | `articleHtml` → `renderedReadingHtml` → `readingHtml` | 字符串；不做正则「洗白」，交给 §5.6 sanitize |
| `sourceText` | `sourceText` → `readingMdZh` → `originalText` → `content` | 截断到 60,000 字符（对齐 `markdown.ts` MAX_INPUT） |
| `mediaUrls` | `mediaUrls` → `inlineImageUrls` | 仅 `https://` 去重；≤12 |
| `readingMinutes` | `readingMinutes` → `readingStats.readTimeMinutes` → `readTimeMinutes` | 否则 `Math.max(1, Math.round((sourceText||bullets.join('')+summary).length / 500))` |
| `valueScore` | `valueScore` | 数值 clamp 到 0–5；非数值则 undefined |
| `featured` | `featured` | 仅 `=== true` 才为 true |

`parseDataset(raw)` 额外校验：`picks` 非空；slug 唯一（后出现者跳过）；构建 `bySlug: Map<string, Pick>`；排序前不改动原数组。模块级缓存：`let _ds` 懒加载一次；`detailCache: Map<string, PickDetail>` 按 slug 缓存 sanitize 结果（isolate 生命周期内有效）。

### 3.4 枚举与显示标签（未知值必须有兜底，不硬编码死列表）

| 维度 | 已知值（采集样本） | 中文 | English | 兜底 |
|---|---|---|---|---|
| category | `growth_seo` | 增长与 SEO | Growth & SEO | 原值把 `_` 换空格并首字母大写 |
| | `product_build` | 产品与构建 | Product & Build | |
| | `launch_story` | 发布故事 | Launch Stories | |
| | `monetization` | 商业化 | Monetization | |
| | `pitfalls` | 踩坑复盘 | Pitfalls & Lessons | |
| | `other` | 其他 | Other | |
| format | `article` | 长文 | Article | 原值大写 |
| | `thread` | 推文串 | Thread | |
| | `post` | 短帖 | Post | |
| language | `zh` | 中文 | 中文（界面语言不译） | 原值大写（`ja`→日本語、`ko`→한국어 可加） |
| | `en` | English | English | |

- 标签走 i18n：`ctx.t('picks.category.' + value)` / `ctx.t('picks.format.' + value)` / `ctx.t('picks.lang.' + value)`；实现时先判断 `key !== t(key)`（`translator` 缺键返回 key 本身），否则用兜底 humanize。**分类以最终 83 条数据的实际取值为准**，若出现新值，同时补 i18n 两语键和 `PICK_CATEGORY_TONE` 映射。
- 分类色相：`PICK_CATEGORY_TONE: Record<string,string>` → CSS 变量引用 `--chart-1`…`--chart-8`（`growth_seo→--chart-1`、`product_build→--chart-3`、`launch_story→--chart-4`、`monetization→--chart-2`、`pitfalls→--chart-6`、`other→--chart-7`；未知值 `hueOf(value) % 8 + 1`）。只用于小圆点/左边线等装饰，承载文字时用 `--text-*`/`--primary-text`（对比度已由设计系统保证）。

---

## 4. 排名与「编辑精选」的客观推导（不伪造热度）

### 4.1 `editorScore(pick): number`（0–100，纯函数、确定性）

| 项 | 公式 | 上限 | 依据字段 |
|---|---|---|---|
| 原站价值 | `typeof valueScore==='number' ? clamp(valueScore,0,5)*8 : 0` | 40 | `valueScore`（原站编辑分，若有） |
| 原站推荐 | `featured ? 15 : 0` | 15 | `featured`（原站推荐标记，若有） |
| 要点密度 | `Math.min(bullets.length, 6) * 3` | 18 | `bullets` |
| 长文投入 | `Math.min(readingMinutes, 12) / 12 * 12` | 12 | `readingMinutes` |
| 摘要完整 | `summary.trim().length >= 60 ? 5 : 0` | 5 | `summary` |
| 有原帖配图 | `mediaUrls.length > 0 ? 4 : 0` | 4 | `mediaUrls` |
| 标注完整 | `Math.min(tags.length, 4) * 1.5` | 6 | `tags` |
| 收藏信号 | `Math.min(1, Math.log10(bookmarks + 1) / 3.7) * 10` | 10 | `bookmarks`（约 5,000 收藏封顶） |

`return Math.round(Math.min(100, base) * 10) / 10;`
> 说明：没有 `valueScore`/`featured` 时，编辑分完全由内容完整度（要点、时长、摘要、配图、标签）与收藏信号决定；两者都存在时它们是权重最高的两项。**不引入时间衰减、不引入随机数、不补造任何计数**。

### 4.2 其它信号

- `engagementScore(pick) = bookmarks * 2 + likes`（收藏权重 2×，体现「值得留存」；只用于并列裁决）。
- `heat` 不单独造名称：排序菜单直接叫「收藏最多 / 点赞最多 / 浏览最多」，展示的就是快照原值；列表底部/侧栏注明「互动数据为采集时快照」（`picks.result.snapshot`）。

### 4.3 排序（`sortPicks(picks, sort)` 返回新数组，不改原数组）

| sort | 主键 | 并列裁决（依次） |
|---|---|---|
| `editor`（默认） | `editorScore` desc | `engagementScore` desc → `publishedAt` desc → `slug` asc |
| `latest` | `publishedAt` desc | `slug` asc |
| `bookmarks` | `bookmarks` desc | `likes` desc → `publishedAt` desc → `slug` asc |
| `likes` | `likes` desc | `bookmarks` desc → `publishedAt` desc → `slug` asc |
| `views` | `views` desc | `bookmarks` desc → `publishedAt` desc → `slug` asc |

`slug` 比较用 `a < b ? -1 : a > b ? 1 : 0`（码点序，**不要 `localeCompare`**，避免 ICU 差异导致排序不稳定）。

### 4.4 精选位

- **编辑精选（主推大卡）**：`sortPicks(all,'editor')[0]`。仅当「默认视图」时展示：`page===1 && !q && !category && !language && !format && sort==='editor'`。
- **编辑推荐（次推 2–3 张）**：默认视图中 `sortPicks(all,'editor').slice(1, 4)`（P1；实现时建议做，成本极低）。
- 任何筛选/搜索/非默认排序下：**不展示**主推位与推荐位，直接进入结果网格与结果计数，避免「精选」与结果语境冲突。

### 4.5 列表派生数据（`listPicks` 返回 `PickListResult`）

- `filter`：规范化后的 `PickFilter`；`hasActiveFilter = !!(q||category||language||format)`。
- `total` = 过滤后总数；`totalPages = Math.max(1, Math.ceil(total / perPage))`；`page = clamp(page,1,totalPages)`；`items` = 排序后切片 `[(page-1)*perPage, page*perPage)`。
- `facets`（始终基于**全量数据集**统计，数字稳定、不随筛选跳动）：`{categories, languages, formats}`，每项 `{value,label,count}`，按 `count desc → value asc` 排序；label 在视图层用 `ctx.t` 本地化（或 `listPicks` 接收 `locale` 也可，推荐视图层调用 `categoryLabel(value, ctx.locale)`）。
- `stats`（全量）：`{total, authors, categories, languages, totalReadingMinutes, latestPublishedAt, totalBookmarks}`；`authors` = 去重 handle 数；`latestPublishedAt` = max(publishedAt)。
- `editorsPick` = §4.4 的那一条（始终返回，由视图决定是否展示）；`recommended` = 次推 3 条（可选字段）。

### 4.6 作者 / 标签 / 相关阅读 / 上下篇

- `topAuthors(limit=5)`：按 handle 聚合 → `{author, count, totalBookmarks}`；排序 `count desc → totalBookmarks desc → handle asc`。侧栏「本期作者」展示前 5。
- `topTags(limit=12)`：按 tag（大小写不敏感合并，保留首次出现写法）计数 → `{name, count}`；排序 `count desc → name asc`。
- `relatedPicks(pick, limit=3)`：候选 = 除自身外全部；`score = (同 category ? 3 : 0) + Math.min(共享 tags 数, 4) * 1.5 + (同 author ? 1 : 0) + (同 format ? 0.5 : 0) + (同 language ? 0.5 : 0) + editorScore/1000`；按 `score desc → editorScore desc → publishedAt desc → slug asc`；取前 `limit`（不足时用编辑分最高的其它条目补足，始终返回 `limit` 条当数据集足够）。
- `moreFromAuthor`：同 handle 的其它条目，按 `editorScore desc → publishedAt desc`，最多 3 条。
- **上一篇 / 下一篇**：在 `sortPicks(all,'editor')` 的全局编辑序里取相邻项；`index` 为该条在该序列中的 1-based 位置（同时可作为「No.」显示依据）。序列两端 `prev/next` 为 `null`，视图只渲染存在的一侧。

### 4.7 统计口径

- `stats.authors`、`stats.categories`、`stats.languages`、`stats.totalReadingMinutes`、`stats.latestPublishedAt` 都是全量数据集口径；刊头「更新至 {date}」用 `generatedAt` 的日期（数据快照日），而不是某篇文章日期。
- 所有展示计数原样来自字段，不四舍五入、不加「+」、不显示未采集的转发/评论。

---

## 5. 列表页 `/picks` 规格

### 5.1 桌面线框（≥1024px，`layout` 的 `sidebar` 槽放 picks 侧栏）

```
┌─ main ───────────────────────────────────────────────────────────┐ ┌─ aside（296px）─┐
│ NEXUS · EDITOR'S PICKS                              [kicker]     │ │ 怎么选           │
│ 出海精选                                             [H1 衬线]   │ │ （方法说明）      │
│ 从出海一线打捞值得精读的实战长文与推文串……            [deck]      │ │ ─────────────   │
│ 83 篇精选 · 41 位作者 · 5 个主题 · 更新至 2026-12-21              │ │ 主题索引         │
│ ═══════════════════════════════════════════════════════════════ │ │ ● 增长与 SEO 24 │
│                                                                   │ │ ● 产品与构建 18 │
│ ┌ EDITOR'S PICK ────────────────────────────┐ ┌ 为什么选它 ───┐  │ │ ● 发布故事 12   │
│ │ 12/18   [增长与 SEO] [长文] [EN]           │ │ 收藏 2,052    │  │ │ …               │
│ │ Claude Code 工程指南：用 6 层自动化……     │ │ 点赞 1,196    │  │ │ ─────────────   │
│ │ [摘要 3 行]                                │ │ 核心要点 5 条 │  │ │ 本期作者         │
│ │ ① 要点一  ② 要点二                        │ │ 长文 6 分钟   │  │ │ (A) Addy… 3 篇  │
│ │ (A) Addy Osmani · @addyosmani · 6 分钟 · 收藏 2,052 · 阅读全文 →│ └───────────────┘  │ │ …               │
│ └───────────────────────────────────────────┘                   │ │ ─────────────   │
│ 编辑推荐 ───────────────────────────────────────                │ │ 热门标签         │
│ ┌ feature ┐ ┌ feature ┐ ┌ feature ┐                             │ │ [Claude Code]…  │
│ └─────────┘ └─────────┘ └─────────┘                             │ └─────────────────┘
│                                                                   │
│ ┌ 搜索框 q ────────────────────────────────────────────────────┐ │
│ │ [主题▾] [语言▾] [形式▾] [排序▾]  [筛选]  [重置]               │ │
│ │ (已选 chip ×) (已选 chip ×)                                   │ │
│ └───────────────────────────────────────────────────────────────┘ │
│ 共 83 篇 · 第 1 / 7 页                       互动数据为采集时快照  │
│ ┌ No.04 卡 ─────┐ ┌ No.05 卡 ─────┐ ┌ No.06 卡 ─────┐            │
│ └───────────────┘ └───────────────┘ └───────────────┘            │
│ …（3 列 × 4 行 = 12 张）                                          │
│                    ‹ 1 2 3 … 7 ›        [复用 .pagination]        │
└───────────────────────────────────────────────────────────────────┘
```

### 5.2 区块逐条说明（自上而下，全部服务端渲染）

**(A) 刊头 `.picks-masthead`**
- `<p class="picks-kicker">NEXUS · EDITOR'S PICKS</p>`（英文小标，`letter-spacing: var(--picks-kicker-tracking)`，`--picks-accent`）。
- `<h1 class="picks-title">出海精选</h1>`（全页唯一 h1；`--font-display`，`clamp(34px, 5vw, 56px)`，`font-weight:400`，负字距）。
- `<p class="picks-deck">` deck 文案（`picks.deck`，最大 62ch）。
- 统计条 `<ul class="picks-stats">`：`83 篇精选` / `41 位作者` / `5 个主题` / `共约 X 分钟阅读` / `更新至 2026年12月21日`；每项 `<li class="picks-stat"><strong>{n}</strong><span>{label}</span></li>`。屏幕阅读器顺序即 DOM 顺序，无需 `aria-label`。
- 双细线：`.picks-masthead::after` 或 `.picks-rule`（`border-top: 2px solid var(--picks-rule); box-shadow: 0 4px 0 -3px var(--picks-rule)` 或上下两条 `border`）。

**(B) 编辑精选主推 `.picks-lead`（仅默认视图）**
- 外框 `<article class="pick-card pick-card--lead">`，`position: relative`；左列（≥1024 约 1.55fr）依次：
  - `.pick-bar`：日期章 `.pick-datestamp`（两行：`12月` 小字 + `18` 大号衬线；`<time datetime="2026-12-18T07:07:02.000Z">`）+ `.pick-cat`（分类 chip，色点用 `--chart-*`）+ `.pick-format` + `.pick-lang`（`lang="en"` 属性）+ `No.01`。
  - `<h2 class="pick-title"><a href="/picks/{slug}">标题</a></h2>`（`clamp(26px, 3vw, 38px)` 衬线；标题链接 `::after` 拉伸覆盖整卡）。
  - `<p class="pick-summary">`（最多 3 行 `-webkit-line-clamp`，`display:-webkit-box` 之外提供普通块级降级）。
  - `<ul class="pick-points-mini">` 前 2 条要点（只读文本，`escapeHtml`）。
  - `.pick-meta`：`avatar()` 字母头像（`pick-avatar` 覆盖尺寸 32–36px）+ 作者名 + `@handle` + `·` + 阅读时长（`clock` 图标）+ 收藏数（`bookmark` 图标）+ `<span class="pick-cta">阅读全文 →</span>`。
- 右列 `.pick-why`（`<aside aria-label="为什么选它">` 或 `<div>`）：标题「为什么选它」（kicker 样式），4 行事实：`收藏 2,052` / `点赞 1,196` / `核心要点 5 条` / `长文 6 分钟`；底部小字 `picks.result.snapshot`。**不展示 editorScore 数字**（避免伪精确）。
- 小屏（<1024）：两列变单列，`.pick-why` 变底部横向 2×2 指标条。

**(C) 编辑推荐次推 `.picks-featured`（P1，默认视图）**
- `<div class="picks-section-head"><h2>编辑推荐</h2><span class="picks-section-rule"></span></div>`；内部 12 栏网格，3 张 `.pick-card.pick-card--feature`（各跨 4 栏；≤1023 跨 6 栏两列；≤719 跨 12 栏）。编号 `No.02`–`No.04`。

**(D) 搜索与筛选 `.picks-toolbar`（核心：GET 表单，无 JS 可用）**

```html
<form class="picks-filters" action="/picks" method="get" role="search" aria-label="筛选与排序出海精选">
  <div class="pick-field picks-field-search">
    <label for="picks-q">搜索精选</label>
    <input id="picks-q" class="input-sm picks-input" type="search" name="q" value="{e(q)}"
           placeholder="搜标题、摘要、要点、标签或作者" maxlength="80" autocomplete="off" />
  </div>
  <div class="pick-field"><label for="picks-category">主题</label>
    <select id="picks-category" class="select-sm picks-select" name="category">
      <option value="">全部</option>
      <option value="growth_seo" {selected}>增长与 SEO（24）</option>…
    </select></div>
  <div class="pick-field"><label for="picks-language">语言</label><select … name="language">…</select></div>
  <div class="pick-field"><label for="picks-format">形式</label><select … name="format">…</select></div>
  <div class="pick-field"><label for="picks-sort">排序</label><select … name="sort">
      <option value="editor">编辑推荐</option><option value="latest">最新发布</option>
      <option value="bookmarks">收藏最多</option><option value="likes">点赞最多</option>
      <option value="views">浏览最多</option></select></div>
  <div class="picks-filter-actions">
    <button class="btn btn-primary btn-sm" type="submit">筛选</button>
    <a class="btn btn-ghost btn-sm" href="/picks">重置</a>
  </div>
</form>
```

- 不传 `page`（提交即回到第 1 页）。`selected` 用 `selected` 布尔属性输出。
- **激活筛选 chip** `.picks-chips`（仅当有激活条件）：每个 chip 复用 `.filter-chip` 外观，`<a href="{picksListHref(filter minus 该项)}" aria-label="移除筛选：{label}">{label} {icon('close',12)}</a>`；另加「清除全部」链接到 `/picks`（保留排序？不保留，全部清除）。
- 结果栏 `.picks-resultbar`：左「共 N 篇 · 第 x / y 页」（`aria-live="polite"` 可选，无需）；右 `picks.result.snapshot`。

**(E) 结果网格 `.picks-grid`**
- 过滤后为空 → 不渲染网格，渲染 `emptyState(t('picks.empty.title'), t('picks.empty.desc',{count: stats.total}), '<a class="btn btn-primary btn-sm" href="/picks">清除筛选</a>')`（复用 `ui.ts` 的 `emptyState`，只读调用）。
- `items.map((p, i) => pickCard(ctx, p, (page-1)*perPage + i + 1))`，编号 = 全局序号（当前排序下的 1-based 排名）。
- 网格规则：`.picks-grid { display:grid; grid-template-columns: repeat(12, minmax(0,1fr)); gap: 22px }`；`.pick-card { grid-column: span 4 }`；`@media (max-width:1023px){ .pick-card{grid-column:span 6} }`；`@media (max-width:719px){ .pick-card{grid-column:span 12} }`。

**(F) 分页**：`pagination(ctx, page, totalPages, '/picks', buildQueryForPager)`——`query` 只放非默认的 `q/category/language/format/sort`（**不放 page**），由现有 `pageHref` 复制并设置 `page`。`totalPages<=1` 时组件返回空串。当前页 `.page-btn.is-active` 已由组件处理；如需 `aria-current="page"` 可在 P2 给 `pagination` 增加（会改动 CRITICAL 符号，先不做）。

**(G) picks 侧栏 `picksSidebar(ctx, data)`**（传给 `layout` 的 `sidebar`；每个模块 `class="side-card picks-side"`，沿用 `.side-card/.side-head` 外观；≤900px 时 layout 把 sidebar 变两列网格，方法卡用 `.picks-side--wide{grid-column:span 2}` 跨两列）
1. **怎么选**（方法透明化，`picks-side--wide`）：`picks.rail.method` 标题 + `picks.rail.methodBody` 文案 + 快照提示。
2. **主题索引**：facets.categories 逐项 `<a class="pick-cat-link" href="{picksListHref({category:value})}" style="--c:var(--chart-N)">● 标签 <span>count</span></a>`；当前激活分类加 `is-active`。
3. **本期作者**：`topAuthors(5)`；`avatar()` 字母头像（32px）+ 名字 + `{count} 篇`；名字链到作者 X 主页（`target="_blank" rel="noopener noreferrer nofollow"`）或纯文本（无 profileUrl 时）。
4. **热门标签**：`topTags(12)` → `<a class="side-tag" href="{picksListHref({q: tag})}">{tag}<span>{count}</span></a>`（复用 `.side-tags/.side-tag` 外观，picks 里命名 `.picks-tagcloud` 防止被首页样式耦合）。

### 5.3 移动端（<720px）
- 刊头：kicker 保留，H1 降到 `clamp(32px, 9vw, 40px)`；deck 2–3 行；统计条 2×2 网格（`.picks-stats{display:grid;grid-template-columns:repeat(2,1fr)}`）。
- 主推卡单列堆叠：日期章与 chips 同行、标题 24–28px、摘要 clamp 2 行、要点 mini 隐藏第 2 条以后（CSS `:nth-child(n+3){display:none}`）。
- 筛选表单：搜索占整行；4 个 select 两列网格（`.picks-filters{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}`），动作按钮整行；标签位于控件上方，`font-size:12px`。
- 卡片：单列；`.pick-summary` clamp 2 行；隐藏 `.pick-tags`、`.pick-likes`、`.pick-views`（保留收藏数、阅读时长、日期）；编号缩小到 `12px`；点击整卡（标题拉伸链接）。
- 分页居中；touch 目标 `.page-btn` 维持 34px 最小（现有），移动端可加 `.picks-page .page-btn{min-width:38px;height:38px}`。
- 侧栏：DOM 在 main 之后（layout 决定），移动端自然落到列表下方；4 个模块按「怎么选 → 主题索引 → 本期作者 → 热门标签」两列排布。

### 5.4 卡片组件（`.pick-card`）通用解剖

| 部位 | 类名 | 规则 |
|---|---|---|
| 序号 | `.pick-no` | 等宽数字（`font-variant-numeric: tabular-nums`），`No.04`；`--pick-accent`，`12px`，`letter-spacing:.08em` |
| 顶栏 | `.pick-bar` | `display:flex;align-items:center;gap:8px;flex-wrap:wrap`；底边 `1px solid var(--picks-rule-soft)`，`padding-bottom:10px` |
| 分类 | `.pick-cat` | `<a>` 小胶囊，白底/透明 + `--c` 色 6px 圆点 + 文字 `--text-2`；hover 文字 `--primary-text` |
| 形式/语言 | `.pick-format` / `.pick-lang` | 纯文字小标（`11.5px`，大写英文 + 字距）；`--text-3`；语言带 `lang` 属性 |
| 标题 | `.pick-title` | 衬线 `clamp(19px, 1.6vw, 22px)`，`line-height:1.3`，`letter-spacing:-.015em`；`a` 继承色、hover `--primary-text`；`a::after{content:'';position:absolute;inset:0}` 整卡热区 |
| 摘要 | `.pick-summary` | `14px`，`--text-2`，`line-height:1.65`，clamp 3 行（移动 2 行） |
| 标签行 | `.pick-tags` | 仅 feature/lead 卡与详情页展示；`.pick-tag` 文本链接 `11.5px` `--text-3`，hover `--primary-text`，带 `position:relative;z-index:1`（浮在拉伸链接之上） |
| 元信息 | `.pick-meta` | `13px`，`--text-3`，`display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center`；头像 `.pick-avatar`（28px 圆，`hueOf(handle)` 底色：`background: hsl(var(--h) 42% 88%)` 浅色 / 深色下用 `color-mix` 与 `--surface-3` 混合，文字 `--text` 或 `--primary-text`，`aria-hidden="true"`） |
| 统计 | `.pick-bookmarks` / `.pick-likes` | 图标 13–14px + 数字；`tabular-nums` |
| 悬停/聚焦 | `.pick-card:hover`、`.pick-card:focus-within` | `border-color: var(--primary)`；`box-shadow: var(--picks-shadow-lift)`；`transform: translateY(-2px)`（reduced-motion 下全局禁用）；`:focus-within` 外描边 `2px solid var(--primary)` |
| 变体 | `.pick-card--lead` / `--feature` / `--compact` | lead：12 栏两列；feature：与标准卡同构但标题大一号、显示标签；compact：详情页相关阅读/上下篇用，横向小卡（序号+标题+日期） |

卡片背景 `var(--surface)`，边框 `1px solid var(--picks-rule-soft)`，圆角 `var(--radius-lg)`，内边距 `18px 20px 16px`；feature/lead 内边距 `22–28px`。

### 5.5 可访问性（列表页）
- 一个 `h1`（刊头）→ 区块 `h2`（编辑精选 / 编辑推荐 / 筛选标题可 vi）→ 卡片 `h3`（标准卡）/`h2`（主推卡也可 `h2`，因为主推是独立区块，注意主推标题用 `h2` 时「编辑推荐」区块标题也是 `h2`，卡片标题降为 `h3` 以保持层级）。
- 图标全为 `aria-hidden="true"`（`icon()` 已内建）；纯图标控件必须有 `aria-label`。
- 标题拉伸链接保证每卡只有一个主要 tab 停留点；卡内分类/标签链接 `position:relative;z-index:1` 可单独聚焦。
- 焦点态：依赖全局 `:focus-visible`（`outline: 2px solid var(--primary); outline-offset: 2px`）+ `.pick-card:focus-within`。
- 图片：作者头像 `alt=""`（装饰，名字在旁边）或 `alt="{author.name}"`；`loading="lazy" decoding="async"` 由 `avatar()` 自带。
- 语言标注：卡片标题与正文若与界面语言不同，给标题容器加 `lang="{bcp47(pick.language)}"`，避免读屏用错语音。
- 颜色对比：正文 `--text/--text-2`、次要 `--text-3`（设计系统已保证 ≥4.5:1）；`--primary` 只做装饰底色/描边/圆点，不承载小字；承载文字用 `--primary-text` 或 `--primary-deep`。

---

## 6. 视觉系统与 CSS 规范（`public/app.css` 追加）

### 6.1 命名空间
- 页面级结构：`.picks-*`（`.picks-masthead .picks-title .picks-deck .picks-stats .picks-stat .picks-toolbar .picks-filters .picks-filter-actions .picks-chips .picks-resultbar .picks-grid .picks-lead .picks-featured .picks-section-head .picks-section-rule .picks-rail .picks-side .picks-tags .picks-tagcloud .picks-empty`）。
- 组件级：`.pick-*`（`.pick-card` 系列、`.pick-no .pick-bar .pick-datestamp .pick-cat .pick-format .pick-lang .pick-title .pick-summary .pick-points-mini .pick-why .pick-meta .pick-avatar .pick-author .pick-handle .pick-date .pick-time .pick-bookmarks .pick-likes .pick-cta .pick-tag .pick-tags` 与详情页 `.pick-layout .pick-rail .pick-toc .pick-article .pick-head .pick-chips .pick-byline .pick-stats .pick-tldr .pick-points .pick-prose .pick-hero-media .pick-source .pick-source-actions .pick-taglist .pick-copyright .pick-pager .pick-pager-item .pick-related .pick-back`）。
- 追加位置：`public/app.css` 文件末尾新增 `/* ==== Picks (editorial) ==== */` 大段；`:root` 扩展令牌直接写在段首的 `:root{…}` 块（CSS 允许重复 `:root`）。

### 6.2 扩展令牌（唯一新增块；暗色**不需要**重复定义，因为全部是 `var()`/`color-mix()` 派生）

```css
:root {
  --picks-rule: var(--border-strong);
  --picks-rule-soft: var(--border);
  --picks-paper: color-mix(in srgb, var(--surface) 76%, var(--bg));
  --picks-paper-2: color-mix(in srgb, var(--surface-2) 82%, var(--surface));
  --picks-accent: var(--primary-text);
  --picks-accent-bg: var(--primary-soft);
  --picks-accent-strong: var(--primary-deep);
  --picks-on-accent: var(--on-primary);
  --picks-ink: var(--text);
  --picks-ink-soft: var(--text-2);
  --picks-ink-faint: var(--text-3);
  --picks-shadow: var(--shadow-sm);
  --picks-shadow-lift: var(--shadow-md);
  --picks-grid-gap: 22px;
  --picks-rail-w: 248px;
  --picks-prose-w: 720px;
  --picks-kicker-tracking: 0.14em;
}
```

> 若未来确需字面色（例如刊头印刷感底纹），必须同时加到 `:root`、`@media (prefers-color-scheme: dark) :root:not([data-theme='light'])`、`:root[data-theme='dark']` 三处（现有文件结构 L6 / L81 / L127），不得只写浅色值。

### 6.3 关键 CSS 片段（可直接落地，细节可按视觉走查微调）

```css
/* ---- masthead ---- */
.picks-masthead { padding: 6px 0 0; }
.picks-kicker { font-size: 11.5px; font-weight: 700; letter-spacing: var(--picks-kicker-tracking);
  text-transform: uppercase; color: var(--picks-accent); margin: 0 0 10px; }
.picks-title { font-family: var(--font-display); font-weight: 400; letter-spacing: -0.03em; line-height: 1.05;
  font-size: clamp(34px, 5vw, 56px); margin: 0 0 12px; }
.picks-deck { max-width: 62ch; color: var(--picks-ink-soft); font-size: 15.5px; line-height: 1.7; margin: 0 0 18px; }
.picks-stats { display: flex; flex-wrap: wrap; gap: 8px 22px; list-style: none; margin: 0 0 16px; padding: 0;
  color: var(--picks-ink-faint); font-size: 12.5px; }
.picks-stat strong { color: var(--picks-ink); font-weight: 600; font-variant-numeric: tabular-nums; margin-right: 4px; }
.picks-masthead::after { content: ""; display: block; height: 5px; margin: 0 0 26px;
  border-top: 2px solid var(--picks-rule); border-bottom: 1px solid var(--picks-rule); }

/* ---- grid & cards ---- */
.picks-grid { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: var(--picks-grid-gap); }
.pick-card { grid-column: span 4; position: relative; display: flex; flex-direction: column; gap: 10px;
  background: var(--surface); border: 1px solid var(--picks-rule-soft); border-radius: var(--radius-lg);
  padding: 18px 20px 16px; box-shadow: var(--shadow-xs);
  transition: border-color .16s, box-shadow .16s, transform .16s; }
.pick-card:hover { border-color: var(--primary); box-shadow: var(--picks-shadow-lift); transform: translateY(-2px); }
.pick-card:focus-within { outline: 2px solid var(--primary); outline-offset: 3px; }
.pick-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding-bottom: 10px;
  border-bottom: 1px solid var(--picks-rule-soft); font-size: 11.5px; color: var(--picks-ink-faint); }
.pick-no { margin-left: auto; font-variant-numeric: tabular-nums; letter-spacing: .08em; color: var(--picks-accent); font-weight: 600; }
.pick-title { font-family: var(--font-display); font-weight: 400; letter-spacing: -0.015em; line-height: 1.3;
  font-size: clamp(19px, 1.6vw, 22px); margin: 0; }
.pick-title a { color: inherit; }
.pick-title a::after { content: ""; position: absolute; inset: 0; border-radius: inherit; }
.pick-card:hover .pick-title a { color: var(--picks-accent); }
.pick-summary { color: var(--picks-ink-soft); font-size: 14px; line-height: 1.65; margin: 0;
  display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.pick-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; margin-top: auto;
  padding-top: 8px; font-size: 12.5px; color: var(--picks-ink-faint); }
.pick-meta .icon { vertical-align: -2px; }
.pick-tag, .pick-cat, .pick-meta a { position: relative; z-index: 1; }

/* ---- lead ---- */
.pick-card--lead { grid-column: span 12; display: grid; grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr);
  gap: 24px 34px; padding: 26px 30px 24px; background: var(--picks-paper); }
.pick-card--lead .pick-title { font-size: clamp(26px, 3.1vw, 38px); letter-spacing: -0.025em; }
.pick-card--lead .pick-summary { -webkit-line-clamp: 4; font-size: 15px; }
.pick-datestamp { display: inline-flex; flex-direction: column; align-items: center; line-height: 1;
  padding: 6px 10px; border: 1px solid var(--picks-rule); border-radius: 8px; min-width: 46px; }
.pick-datestamp .d { font-family: var(--font-display); font-size: 22px; }
.pick-datestamp .m { font-size: 10px; letter-spacing: .1em; text-transform: uppercase; color: var(--picks-ink-faint); }
.pick-why { border-left: 1px solid var(--picks-rule-soft); padding-left: 22px; }
.pick-why dl { display: grid; grid-template-columns: auto 1fr; gap: 8px 14px; margin: 0; font-size: 13px; }
.pick-why dt { color: var(--picks-ink-faint); } .pick-why dd { margin: 0; color: var(--picks-ink); font-weight: 600; font-variant-numeric: tabular-nums; }

/* ---- prose (detail) ---- */
.pick-prose { max-width: var(--picks-prose-w); font-size: 16.5px; line-height: 1.85; }
.pick-prose h2 { font-family: var(--font-display); font-weight: 400; font-size: 25px; line-height: 1.3;
  letter-spacing: -0.02em; margin: 40px 0 14px; padding-top: 16px; border-top: 1px solid var(--picks-rule-soft); }
.pick-prose h3 { font-family: var(--font-display); font-weight: 400; font-size: 20px; margin: 26px 0 10px; }
.pick-prose p { margin: 0 0 16px; }
.pick-prose a { color: var(--primary-text); text-decoration: underline;
  text-decoration-color: color-mix(in srgb, var(--primary) 40%, transparent); text-underline-offset: 3px; }
.pick-prose blockquote { margin: 22px 0; padding: 10px 0 10px 20px; border-left: 3px solid var(--primary);
  color: var(--picks-ink-soft); font-family: var(--font-display); font-size: 18px; line-height: 1.6; }
.pick-prose code { font-family: var(--mono); font-size: .86em; background: var(--surface-3);
  border: 1px solid var(--border); border-radius: 5px; padding: 1px 5px; }
.pick-prose pre.code-block { margin: 0 0 18px; padding: 16px 18px; background: var(--code-bg); color: var(--code-text);
  border-radius: var(--radius); overflow-x: auto; }
.pick-prose pre.code-block code { background: none; border: 0; padding: 0; font-size: 12.8px; line-height: 1.7;
  color: var(--code-text); white-space: pre; }
.pick-prose .table-wrap { margin: 0 0 18px; overflow-x: auto; overscroll-behavior-x: contain; }
.pick-prose .md-table { width: 100%; border-collapse: collapse; font-size: 14px; border: 1px solid var(--border); }
.pick-prose .md-table th, .pick-prose .md-table td { min-width: 8em; padding: 8px 12px; text-align: left;
  border-bottom: 1px solid var(--border); border-right: 1px solid var(--border); overflow-wrap: break-word; }
.pick-prose .md-table thead th { background: var(--surface-3); font-weight: 600; }
.pick-prose img { border-radius: 10px; border: 1px solid var(--border); margin: 10px 0; height: auto; cursor: zoom-in; }

/* ---- detail layout ---- */
.pick-layout { display: grid; grid-template-columns: var(--picks-rail-w) minmax(0, 1fr); gap: 36px; align-items: start; }
.pick-rail { position: sticky; top: 84px; display: flex; flex-direction: column; gap: 14px; }
.pick-toc { border: 1px solid var(--picks-rule-soft); border-radius: var(--radius); background: var(--surface);
  padding: 12px 14px; font-size: 13px; }
.pick-toc summary { cursor: pointer; font-weight: 600; color: var(--picks-ink-soft); }
.pick-toc ol { list-style: none; margin: 10px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.pick-toc a { color: var(--picks-ink-soft); display: block; padding: 2px 0 2px 10px; border-left: 2px solid transparent; }
.pick-toc a:hover, .pick-toc a:focus-visible { color: var(--picks-accent); border-left-color: var(--primary); }
.pick-toc .lv3 { padding-left: 22px; font-size: 12.5px; }

/* ---- responsive ---- */
@media (max-width: 1023px) {
  .pick-card { grid-column: span 6; }
  .pick-card--lead { grid-column: span 12; grid-template-columns: minmax(0, 1fr); }
  .pick-why { border-left: 0; border-top: 1px solid var(--picks-rule-soft); padding: 14px 0 0; }
  .pick-layout { grid-template-columns: minmax(0, 1fr); gap: 22px; }
  .pick-rail { position: static; }
}
@media (max-width: 719px) {
  .pick-card { grid-column: span 12; padding: 16px 16px 14px; }
  .pick-summary { -webkit-line-clamp: 2; }
  .pick-tags, .pick-likes, .pick-views { display: none; }
  .pick-points-mini li:nth-child(n+3) { display: none; }
  .picks-stats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 14px; }
  .picks-filters { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .picks-field-search { grid-column: 1 / -1; }
}
@media (max-width: 900px) { .picks-side--wide { grid-column: span 2; } }
```

### 6.4 暗色主题走查要点
- 所有 picks 令牌均为派生值，暗色下自动变：`--picks-paper` ≈ 暗色 surface 与 bg 混合、`--picks-accent` = `#f0b79c`、`--picks-rule` = `#443f38`、`--code-bg` 不变。
- 不使用纯白/纯黑字面量；`box-shadow` 用 `var(--shadow-*)`（暗色已加深）；头像字母圆：`background: color-mix(in srgb, hsl(var(--h) 45% 55%) 28%, var(--surface-3))`，文字 `var(--text)`，两种主题都过对比。
- 截图验收：`colorScheme: 'dark'` 下 `/picks`、`/picks/[slug]`、筛选空态、移动 390px 各一张。

### 6.5 动效与打印
- 过渡仅 `border-color/box-shadow/transform .16s` 与链接色；`@media (prefers-reduced-motion: reduce)` 已有全局抑制。
- 打印（P2，可后补）：`@media print { .picks-rail,.picks-toolbar,.pick-pager,.pick-related{display:none} }`。

---

## 7. 详情页 `/picks/:slug` 规格

### 7.1 线框（≥1024px；`layout` 不传 `sidebar`，TOC 在 main 内的 `.pick-layout` 左栏）

```
┌ main（container 1160）───────────────────────────────────────────────────────────┐
│ 首页 › 出海精选 › 增长与 SEO                                   [.breadcrumb]    │
│ ┌ pick-rail (sticky 248px) ┐ ┌ pick-article ──────────────────────────────────┐ │
│ │ ▸ 目录 (details open)    │ │ [增长与 SEO] [长文] [EN] [2026年12月18日] [6分钟]│ │
│ │   核心洞察：……       h2  │ │ Claude Code 工程指南：用 6 层自动化测试护栏……   │ │
│ │   一、什么样的检查…  h2  │ │ (A) Addy Osmani @addyosmani · 原帖发布于 …      │ │
│ │     1. 类型检查…     h3  │ │ ♥ 1,196 赞 · ⛁ 2,052 收藏 · ◉ 81,115 浏览（快照）│ │
│ │   …                      │ │ ─────────────────────────────────────────────── │ │
│ │ ─────────────────────    │ │ ┌ TL;DR ──────────────────────────────────────┐ │ │
│ │ [← 返回列表]             │ │ │ 摘要文字……（左 3px 珊瑚竖线，纸色底）         │ │ │
│ │ [复制链接] [分享]        │ │ └──────────────────────────────────────────────┘ │ │
│ └──────────────────────────┘ │ 核心要点  ① …… ② …… ③ ……（大号珊瑚序号）        │ │
│                              │ ┌ 原帖配图（若有）─────────────────────────────┐ │ │
│                              │ └──────────────────────────────────────────────┘ │ │
│                              │ <div class="pick-prose md"> 净化后的正文 HTML    │ │
│                              │   h2 / h3 / p / ul / blockquote / pre / table…  │ │
│                              │ </div>                                           │ │
│                              │ ┌ 来源与原作者 ───────────────────────────────┐ │ │
│                              │ │ (A) Addy Osmani @addyosmani · bio            │ │ │
│                              │ │ [查看 X 原帖 ↗]  原帖发布于 2026-12-18        │ │ │
│                              │ └──────────────────────────────────────────────┘ │ │
│                              │ 标签：#Claude Code #AI编程 …                     │ │
│                              │ 版权与来源（小字说明）                            │ │
│                              │ ┌ 上一篇 ◀ … ┐      ┌ 下一篇 ▶ … ┐                │ │
│                              │ 相关阅读 ···  [compact ×3]                       │ │
│                              │ ← 返回出海精选                                   │ │
│                              └──────────────────────────────────────────────────┘ │
└───────────────────────────────────────────────────────────────────────────────────┘
```

### 7.2 模块规格（自上而下）

1. **面包屑** `<nav class="breadcrumb pick-breadcrumb" aria-label="Breadcrumb">`：`首页 › 出海精选 › {分类标签}`（3 级，最后一项为当前分类的纯文本或链接到 `/picks?category=…`；可再加第 4 级当前标题但会过长，选 3 级；`aria-current="page"` 放最后一项）。JSON-LD 的 BreadcrumbList 与之保持一致（Home → 出海精选 → 当前文章）。
2. **文章头部** `<header class="pick-head">`
   - `.pick-chips`：分类 chip（链接 `/picks?category=…`）、形式、语言（`lang` 属性）、`<time datetime>` 发布日期、`clock` 图标 + 阅读时长。
   - `<h1 class="pick-title">`（`clamp(30px, 4.4vw, 46px)`，衬线，负字距，`word-break: break-word`）。
   - `.pick-byline`：`avatar()`（36px 字母头像）+ `<span class="pick-author">{author.name}</span>` + `@handle` + `原帖发布于 {date}`。
   - `.pick-stats`：`likes`（heart）、`bookmarks`（bookmark）、`views`（eye），每项 `<span class="stat"><strong>{n}</strong>{label}</span>`，`tabular-nums`，末尾小字 `picks.result.snapshot`。只列有采集值的项（均为 0 时整行省略）。
3. **TL;DR 摘要框** `<section class="pick-tldr" aria-labelledby="pick-tldr-h">`：`<h2 id="pick-tldr-h" class="pick-tldr-label">TL;DR</h2>` + `<p>{summary}</p>`；底色 `var(--picks-accent-bg)`，左 3px `var(--primary)`，圆角 `var(--radius)`；`summary` 为空则整块省略。
4. **核心要点** `<section class="pick-points" aria-labelledby="pick-points-h">`：`<h2 id="pick-points-h">核心要点</h2>` + `<ol>`（每条 `<li>{bullet}</li>`；序号用 CSS 计数器大号衬线 `--picks-accent`，`li::before` 输出 `01/02/…`）。`bullets` 为空则省略。
5. **原帖配图（P1）**：仅当 `mediaUrls[0]` 存在：`<figure class="pick-hero-media"><img src="{https url}" alt="{pick.title}（原帖配图）" loading="lazy" decoding="async" referrerpolicy="no-referrer"><figcaption>原帖配图</figcaption></figure>`；同时在 `layout.article.image` 传同一 URL。图片外链失败不破版（固定 `aspect-ratio` 或 `max-height: 520px; object-fit: cover` 可选）。
6. **正文** `<div class="pick-prose md">{bodyHtml}</div>`：`bodyHtml` 来自 `getPickDetail()` 的 `sanitizePickArticle()`（§8.3）。同时带 `md` 类以继承现有 `.md` 排版与该仓库的图片 lightbox（`app.js` 对 `.md img` 绑定原生 `<dialog>`）。`h2/h3` 由 sanitize 后处理注入 `id="sec-N"` 供目录锚点。
7. **来源与原作者卡** `<section class="pick-source" aria-labelledby="pick-source-h">`：`avatar()`（48px）+ 名字 + `@handle` + 可选 bio；右侧/下方主 CTA `<a class="btn btn-primary btn-sm" href="{originalPostUrl}" target="_blank" rel="noopener noreferrer nofollow">查看 X 原帖 {icon('external',14)}</a>`（`originalPostUrl` 为空时不渲染按钮，只显示作者）。再列「原帖发布于 {长日期}」与「原文互动：likes / bookmarks / views」。
8. **标签** `<section class="pick-taglist" aria-label="标签">`：每个 tag → `<a class="pick-tag-chip" href="{picksListHref({q: tag})}">#{tag}</a>`（站内搜索该标签，不是站外）。
9. **版权与来源说明** `<section class="pick-copyright">`：`picks.detail.copyrightTitle` 小标题 + `picks.detail.copyright` 文案（见 §11 i18n）；`<p>` 小字 `--text-3`，上方细线。
10. **上一篇 / 下一篇** `<nav class="pick-pager" aria-label="上一篇与下一篇">`：两张 `.pick-pager-item`：左侧「← 上一篇」+ 标题（链接 `/picks/{prev.slug}`）；右侧「下一篇 →」。`prev/next` 为 null 时该侧渲染空的占位 `<span class="pick-pager-item is-empty" aria-hidden="true"></span>` 保持网格对齐（或只渲染存在的一侧）。
11. **相关阅读** `<section class="pick-related" aria-labelledby="pick-related-h">`：`<h2 id="pick-related-h">相关阅读</h2>` + 3 张 `.pick-card.pick-card--compact`（序号、标题、分类+日期；复用 `pickCard` 的 compact 变体）。若 `moreFromAuthor.length>0`，先来一小节「该作者的其他精选」（P1）。
12. **返回列表** `<a class="pick-back" href="/picks">{icon('arrowLeft',14)} 返回出海精选</a>`（同时左侧 rail 里有一个）。页脚前还有相关阅读后的返回链接，避免长文读完后无出口。
13. **渐进增强操作**（左 rail 底部，正文头部也可重复一组）：
    - `<button type="button" class="btn btn-outline btn-sm" data-copy-link="{absUrl}" data-copied-label="{t('picks.detail.copied')}" data-failed-label="{t('picks.detail.copyFailed')}">{icon('link',14)}{t('picks.detail.copy')}</button>`
    - `<button type="button" class="btn btn-outline btn-sm" data-share="{absUrl}">{icon('share',14)}{t('picks.detail.share')}</button>`
    - `absUrl = ${ctx.url.origin}/picks/${slug}`（ASCII 安全）。无 JS：按钮无动作，但主 CTA 原帖链接、返回列表、上下篇都是真实 `<a>`；`<noscript>` 不必加。
14. JSON-LD：见 §9.2。`layout` 传参：

```ts
return layout(ctx, {
  body, title: pick.title, description: pickPlainSummary(pick, 155), active: 'picks',
  bodyClass: 'picks-page picks-detail',
  noindex: false,
  article: {
    url: absUrl,
    publishedAt: Date.parse(pick.publishedAt),
    modifiedAt: Date.parse(pick.updatedAt || pick.publishedAt),
    author: pick.author.name,
    section: categoryLabel(pick.category, ctx.locale),
    tags: pick.tags.slice(0, 8),
    ...(pick.mediaUrls[0] ? { image: pick.mediaUrls[0] } : {}),   // 只有页面上真的渲染了主图才传
  },
  jsonLd,
});
```

### 7.3 目录（无 JS）
- `pickToc(headings, ctx)` 输出 `<details class="pick-toc" open><summary>{t('picks.detail.toc')}</summary><ol>…</ol></details>`；`level===2` 的项直接 `<li><a href="#sec-N">text</a></li>`，紧随其后的 `level===3` 项放进同一 `li` 内的 `<ol class="toc-sub">`（或简单扁平整列并加 `.lv3` 缩进——两者皆可，推荐嵌套 `<ol>` 更语义化）。
- 锚点跳转依赖全局 `html { scroll-behavior:smooth; scroll-padding-top:84px }`（已有），无需额外 JS。
- `headings.length === 0` 时不渲染目录（例如纯短帖降级正文）。

---

## 8. 数据层与实现蓝图

### 8.1 文件清单（新增 / 修改）

| 文件 | 动作 | 职责 |
|---|---|---|
| `src/data/dollardance-picks.json` | 新增（task-1 产出/整理） | 83 条规范化数据，顶层 `PicksDataset` |
| `src/lib/picks.ts` | 新增 | 类型、归一、索引、查询/过滤/排序/分页、统计、facets、作者/标签/相关/上下篇、sanitize、URL 与标签函数（零 DB 依赖，不 import router/views） |
| `src/routes/picks.ts` | 新增 | `get('/picks')`、`get('/picks/:slug')` 两个 handler |
| `src/views/picks.ts` | 新增 | `picksListPage`、`picksDetailPage` 及卡片/筛选/侧栏/目录/上下篇/相关组件 |
| `src/index.ts` | 改 1 行 | 副作用导入 `import './routes/picks';`（放在 `./routes/tags` 之后） |
| `src/views/layout.ts` | 改（追加） | `header()`：桌面 `.main-nav` 增 `picks` 项 + 移动 `.mobile-menu` 增 `.mobile-link`；`footer()`：社区列增 1 条 `/picks` 链接 |
| `src/views/ui.ts` | 改（追加 ICONS 键） | `bookOpen`、`arrowRight`、`external`（`link`/`share`/`clock`/`bookmark`/`heart`/`eye`/`tag`/`sparkles`/`globe`/`arrowLeft`/`chevronRight`/`close`/`search`/`quote`/`code`/`check` 已存在，直接复用） |
| `src/lib/i18n.ts` | 改（追加键） | `zh`、`en` 各加 `nav.picks`、`picks.*`、`seo.picksDesc`（§11） |
| `src/routes/feeds.ts` | 改（追加） | 顶部 `import { allPickStaticPaths } from '../lib/picks';`；`/sitemap.xml` 的 `urls` 数组插入 `/picks` 与全部详情 URL；`/llms.txt` 核心页面增一行（P1） |
| `public/app.css` | 改（追加） | `:root` picks 令牌 + `/* Picks editorial */` 整段（§6） |
| `public/app.js` | **不改** | 复用 `[data-copy-link]`、`[data-share]`、主题/移动菜单、`.md` lightbox |
| `scripts/verify-picks-data.mjs`（P1，可选） | 新增 | 校验 JSON 不变量（仅 Node，无依赖） |

### 8.2 `src/lib/picks.ts` 精确导出签名

```ts
import type { Locale } from './i18n';
import type { Pick } from './picks'; // 自引用省略；以下均在本文件

/* ---------- 常量 ---------- */
export const PICKS_PER_PAGE = 12;
export const PICK_SORTS: readonly ['editor', 'latest', 'bookmarks', 'likes', 'views'];
export type PickSort = 'editor' | 'latest' | 'bookmarks' | 'likes' | 'views';

/* ---------- 类型 ---------- */
export interface PickAuthor { handle: string; name: string; avatarUrl?: string; profileUrl?: string; bio?: string; verified?: boolean; }
export interface Pick { /* §3.2 */ }
export interface PicksDataset { version: number; generatedAt: string; source: string; count: number; picks: Pick[]; }
export interface PickFilter { q: string; category: string; language: string; format: string; sort: PickSort; page: number; }
export interface PickFacet { value: string; label: string; count: number; }
export interface PickStats { total: number; authors: number; categories: number; languages: number; totalReadingMinutes: number; latestPublishedAt: string; totalBookmarks: number; }
export interface PickAuthorSpot { author: PickAuthor; count: number; totalBookmarks: number; }
export interface PickTagCount { name: string; count: number; }
export interface PickHeading { id: string; text: string; level: 2 | 3; }
export interface PickListResult {
  items: Pick[]; total: number; page: number; totalPages: number; perPage: number;
  filter: PickFilter; hasActiveFilter: boolean;
  facets: { categories: PickFacet[]; languages: PickFacet[]; formats: PickFacet[] };
  stats: PickStats; editorsPick: Pick | null; recommended: Pick[];
}
export interface PickDetail {
  pick: Pick; index: number; total: number;
  prev: Pick | null; next: Pick | null;
  related: Pick[]; moreFromAuthor: Pick[];
  headings: PickHeading[]; bodyHtml: string; authorPicks: number;
}

/* ---------- 数据装载与归一 ---------- */
export function normalizePick(raw: unknown, fallbackDate: string): Pick | null;   // 无效 slug/title → null
export function getPicksDataset(): PicksDataset;                                  // 懒加载 + 模块级缓存 + bySlug Map
export function findPickBySlug(slug: string): Pick | null;
export function allPickStaticPaths(): { slug: string; updatedAt: string }[];      // sitemap 用；去重、过滤非法 slug

/* ---------- 信号与排序 ---------- */
export function editorScore(pick: Pick): number;                                  // 0–100，§4.1
export function engagementScore(pick: Pick): number;                              // bookmarks*2 + likes
export function sortPicks(picks: Pick[], sort: PickSort): Pick[];                 // 新数组；稳定裁决 §4.3

/* ---------- 查询 ---------- */
export function normalizePickQuery(query: URLSearchParams | Record<string, string | string[] | undefined>): PickFilter;
export function filterPicks(picks: Pick[], filter: PickFilter): Pick[];           // q(多词 AND，覆盖 title/summary/bullets/tags/author.name/handle/category 标签/format) + category/language/format
export function buildPickFacets(picks: Pick[]): PickListResult['facets'];
export function getPicksStats(picks?: Pick[]): PickStats;
export function listPicks(query: URLSearchParams | Record<string, string | undefined>, perPage?: number): PickListResult;
export function getPickDetail(slug: string): PickDetail | null;                   // 内部 detailCache；未知 slug → null

/* ---------- 派生集合 ---------- */
export function relatedPicks(pick: Pick, limit?: number): Pick[];                 // §4.6
export function moreFromAuthor(pick: Pick, limit?: number): Pick[];
export function topAuthors(limit?: number): PickAuthorSpot[];
export function topTags(limit?: number): PickTagCount[];

/* ---------- 净化 ---------- */
export function sanitizePickArticle(rawHtml: string): { html: string; headings: PickHeading[] };  // §8.3；纯函数，自包含（不缓存）
export function plainFallbackHtml(pick: Pick): string;                            // articleHtml 为空时：sourceText 段落 或 bullets 列表，全部 escapeHtml

/* ---------- URL 与显示辅助 ---------- */
export function pickPath(pick: Pick | { slug: string }): string;                  // `/picks/${encodeURIComponent(slug)}`
export function picksListHref(filter: Partial<PickFilter>, base?: string): string; // 固定顺序、去默认值、无 page 参数时省略
export function categoryLabel(value: string, locale: Locale): string;            // picks.category.* → humanize 兜底
export function formatLabel(value: string, locale: Locale): string;
export function languageLabel(value: string, locale: Locale): string;
export function pickBcp47(language: string): string;                              // zh→zh-CN, en→en, 其它→原值
export function formatPickDate(iso: string, locale: Locale, style?: 'long' | 'short'): string;
export function readingTimeLabel(minutes: number, locale: Locale): string;
export function pickPlainSummary(pick: Pick, max?: number): string;               // 单行折叠空白 + 截断加 …
export function pickInitials(name: string, handle?: string): string;              // 取首字母（拉丁取词首大写，CJK 取首字）
```

实现要点：
- `label` 类函数不依赖 `ctx.t`（`lib` 无 ctx），内部做双语字典；视图优先用 `ctx.t('picks.category.' + v)`，`t` 返回 key 本身时再回落 `categoryLabel`。两者只保留一套实现即可（推荐：**标签函数为唯一实现**，i18n 只放 UI 文案键，减少双份维护）。
- `filterPicks` 的搜索：`const norm = (s:string)=>s.normalize('NFKC').toLowerCase()`；`terms = norm(q).split(/\s+/).filter(Boolean)`；haystack = `[title, summary, ...bullets, ...tags, author.name, author.handle, categoryLabel(category,'zh-CN'), categoryLabel(category,'en-US'), format, language].join('\n')` 归一后 `terms.every(t => hay.includes(t))`。中文子串直接 `includes` 可用（无需分词）。
- `import raw from '../data/dollardance-picks.json'`；`const parsed = raw as unknown as { version?: number; generatedAt?: string; source?: string; picks?: unknown[] }`；`generatedAt` 缺失回退 `new Date().toISOString()`？不——**回退一个常量** `'2026-12-21T00:00:00.000Z'`（构建期数据是静态的，保持确定性），或直接要求 JSON 必带。

### 8.3 `sanitizePickArticle(rawHtml)` 白名单与后处理（安全核心）

```ts
import sanitizeHtml from 'sanitize-html';

const PICK_ALLOWED_TAGS = [
  'p','br','h2','h3','h4','strong','b','em','i','del','s','ul','ol','li',
  'blockquote','pre','code','a','img','hr','table','thead','tbody','tr','th','td','figure','figcaption','sup','sub','span',
];
const PICK_ALLOWED_ATTRS = {
  a: ['href','title'], img: ['src','alt','title'], code: ['class'],
};

export function sanitizePickArticle(rawHtml: string) {
  // 1) 预处理：剥离原站标题里的 <a class="anchor" …>…</a> 包裹（保留文字）
  let src = String(rawHtml || '').slice(0, 200_000)
    .replace(/<a\b[^>]*\bclass=["'][^"']*\banchor\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi, '$1');

  // 2) 白名单清洗
  const clean = sanitizeHtml(src, {
    allowedTags: PICK_ALLOWED_TAGS,
    allowedAttributes: PICK_ALLOWED_ATTRS,
    allowedSchemes: ['https'],                 // 链接与图片都只允许 https（原帖正文里的 http 链接被去掉 href）
    allowedSchemesByTag: { a: ['http', 'https', 'mailto'] },
    allowProtocolRelative: false,
    disallowedTagsMode: 'discard',             // script/style/iframe/svg 等连内容一起丢弃
    transformTags: {
      a: (tagName, attribs) => {
        const href = attribs.href || '';
        const external = /^https?:\/\//i.test(href);
        return { tagName, attribs: {
          ...(attribs.href ? { href } : {}), ...(attribs.title ? { title: attribs.title } : {}),
          ...(external ? { target: '_blank', rel: 'noopener noreferrer nofollow ugc' } : {}),
        } };
      },
      img: (tagName, attribs) => ({
        tagName, attribs: {
          ...(attribs.src ? { src: attribs.src } : {}), alt: attribs.alt || '', ...(attribs.title ? { title: attribs.title } : {}),
          loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer',
        },
      }),
      pre: (tagName, attribs) => ({ tagName, attribs: { ...attribs, class: 'code-block' } }),
    },
  }).trim();

  // 3) 后处理：表格包 .table-wrap 并加 .md-table（对齐 public/app.css 的 .md 表格样式）
  let html = clean
    .replace(/<table(\s[^>]*)?>/gi, '<div class="table-wrap"><table class="md-table">')
    .replace(/<\/table>/gi, '</table></div>');

  // 4) 后处理：给 h2/h3 重发稳定锚点 id，并收集目录
  const headings: PickHeading[] = [];
  html = html.replace(/<h([23])(\s[^>]*)?>([\s\S]*?)<\/h\1>/gi, (_m, lvl: string, _attrs: string, inner: string) => {
    const level = Number(lvl) as 2 | 3;
    const id = `sec-${headings.length + 1}`;
    const text = inner.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
    headings.push({ id, text, level });
    return `<h${level} id="${id}">${inner}</h${level}>`;
  });

  return { html, headings };
}
```

- `allowedSchemes: ['https']` 仅对 `src` 生效（`allowedSchemesByTag.a` 放了 http/https/mailto）→ 图片强制 https（配合 CSP `img-src https:`）；`javascript:`/`data:`/`vbscript:` 链接被 sanitize-html 去除 `href`；`<script>`、`<style>`、`<iframe>`、`<svg>`、`<math>`、`<form>`、`<input>`、`<object>`、`<embed>` 不在 allowedTags → 连同内容丢弃。`style`、`on*`、`id`、`class`（除 `pre.code-block`）均不在 allowedAttributes → 全剥。
- 后处理只对已白名单化的 HTML 做结构性替换（`<table` 与 `<h2/h3` 均为清洗后必然良构的标签）；`inner` 是清洗后的安全片段，`text` 仅用于 TOC 文本，渲染 TOC 时**仍要 `escapeHtml(heading.text)`**。
- 正文 `<code>` 样式用 CSS 后代选择器处理（`.pick-prose code` + `.pick-prose pre.code-block code` 重置），不需要给每个 `code` 加类。
- 缓存：`getPickDetail` 内 `detailCache.get(slug)`；未命中时 `sanitizePickArticle(pick.articleHtml)`，若 `pick.articleHtml.trim()===''` 则 `plainFallbackHtml(pick)`（`sourceText` 按空行分段 → `<p>`，行内一切 `escapeHtml`；否则 `bullets` 渲染为 `<ul>`；再否则用 `summary` 一段）。
- 单测点（纯函数可直接用 node 跑编译产物或最小 harness）：`<script>alert(1)</script>` 消失；`<img src=x onerror=alert(1)>` → 无 `onerror`；`<a href="javascript:alert(1)">` → 无 `href`；`<a href="https://e.com">` → 带 `rel="noopener noreferrer nofollow ugc" target="_blank"`；`<h2 id="x"><a class="anchor" href="#x">T</a></h2>` → `<h2 id="sec-1">T</h2>` 且 `headings[0]={id:'sec-1',text:'T',level:2}`。

### 8.4 `src/routes/picks.ts`（完整逻辑）

```ts
import { get } from '../router';
import { errorPage } from '../views/pages';
import { getPickDetail, listPicks } from '../lib/picks';
import { picksDetailPage, picksListPage } from '../views/picks';

get('/picks', (ctx) => {
  const result = listPicks(ctx.query);
  return ctx.html(picksListPage(ctx, result));
});

get('/picks/:slug', (ctx) => {
  const slug = String(ctx.params.slug || '').trim().toLowerCase();
  const detail = getPickDetail(slug);
  if (!detail) return ctx.html(errorPage(ctx, 404), 404);
  return ctx.html(picksDetailPage(ctx, detail));
});
```

- 不读写 D1 / R2；`buildContext` 自带的限流（page 桶）与安全头照常生效。
- 路由顺序：`/picks` 先于 `/picks/:slug` 注册（同文件自上而下；段数不同其实无冲突，但保持显式）。

### 8.5 `src/views/picks.ts` 精确导出签名

```ts
import type { Ctx } from '../types';
import type { PickListResult, PickDetail, Pick, PickHeading, PickFilter } from '../lib/picks';

export function picksListPage(ctx: Ctx, data: PickListResult): string;
export function picksDetailPage(ctx: Ctx, data: PickDetail): string;

/* 组件（导出便于复用/测试；命名避开既有 pickImages/pickSrc） */
export function pickCard(ctx: Ctx, pick: Pick, index: number, opts?: { variant?: 'standard' | 'feature' | 'compact'; showTags?: boolean }): string;
export function pickLeadCard(ctx: Ctx, pick: Pick, index: number): string;
export function picksFilterForm(ctx: Ctx, data: PickListResult): string;
export function picksActiveChips(ctx: Ctx, data: PickListResult): string;
export function picksSidebar(ctx: Ctx, data: PickListResult): string;
export function pickToc(ctx: Ctx, headings: PickHeading[]): string;
export function pickPager(ctx: Ctx, data: PickDetail): string;
export function pickRelated(ctx: Ctx, data: PickDetail): string;
export function pickSourceCard(ctx: Ctx, pick: Pick): string;
export function pickJsonLdList(ctx: Ctx, data: PickListResult): Record<string, unknown>;
export function pickJsonLdDetail(ctx: Ctx, data: PickDetail): Record<string, unknown>;
```

`picksListPage` 流程：`const t=ctx.t; const {stats,filter,items,...}=data;` → 组 `body`（刊头→主推/推荐（默认视图）→ 筛选表单→激活 chips→结果栏→网格或空态→`pagination(ctx,data.page,data.totalPages,'/picks',pagerQuery(data.filter))`）→ `layout(ctx,{ body, title, description, active:'picks', bodyClass:'picks-page picks-list', noindex: !!filter.q, sidebar: picksSidebar(ctx,data), jsonLd: pickJsonLdList(ctx,data) })`。
`pagerQuery(filter)`：`const p=new URLSearchParams(); if(filter.q)p.set('q',filter.q); …; if(filter.sort!=='editor')p.set('sort',filter.sort); return p;`（**不含 page**）。

`picksDetailPage` 流程：组 `body`（面包屑→`.pick-layout` 的 rail（目录+操作）与 article）→ `layout(...)`（参数见 §7.2 第 14 条）。

### 8.6 对现有文件的精确改动

**(1) `src/index.ts`**（L25–35 区域）

```diff
 import './routes/tags';
+import './routes/picks';
 import './routes/admin';
```

**(2) `src/views/layout.ts` → `header()`**（纯追加；`navItem` 局部函数已存在）

```diff
     <nav class="main-nav" aria-label="Main">
       ${navItem('/', ctx.t('nav.home'), 'home')}
       ${navItem('/?sort=hot', ctx.t('nav.hot'), 'hot')}
+      ${navItem('/picks', ctx.t('nav.picks'), 'picks')}
       ${navItem('/categories', ctx.t('nav.categories'), 'categories')}
     </nav>
```
移动菜单（`<div class="mobile-menu" id="mobileMenu" hidden>` 内，紧跟 hot 之后）：
```diff
     <a class="mobile-link" href="/?sort=hot">${icon('fire', 17)}${e(ctx.t('nav.hot'))}</a>
+    <a class="mobile-link" href="/picks">${icon('bookOpen', 17)}${e(ctx.t('nav.picks'))}</a>
     <a class="mobile-link" href="/categories">${icon('listIcon', 17)}${e(ctx.t('nav.categories'))}</a>
```
（`active='picks'` 由新页面传入，桌面项自动 `is-active`；移动菜单项无 active 机制，保持现状。）

**(3) `src/views/layout.ts` → `footer()`**（社区列，纯追加）

```diff
       <a class="footer-link" href="/">${e(ctx.t('nav.home'))}</a>
+      <a class="footer-link" href="/picks">${e(ctx.t('nav.picks'))}</a>
       <a class="footer-link" href="/categories">${e(ctx.t('nav.categories'))}</a>
```

**(4) `src/views/ui.ts` → `ICONS`**（只加键，不改函数）

```ts
  bookOpen: '<path d="M12 6.5C10.4 5 8.3 4.3 4.5 4.3v13.4c3.8 0 5.9.7 7.5 2.2 1.6-1.5 3.7-2.2 7.5-2.2V4.3c-3.8 0-5.9.7-7.5 2.2Z"/><path d="M12 6.5v13.4"/>',
  arrowRight: '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
  external: '<path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M18 13.5V19a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 19V8a1.5 1.5 0 0 1 1.5-1.5H11"/>',
```

**(5) `src/routes/feeds.ts`**

```diff
 import { topicPath } from '../lib/utils';
+import { allPickStaticPaths } from '../lib/picks';
```
`sitemap.xml` handler 的 `urls` 数组（放在 `/about` 条目之后、板块之前）：
```diff
     `<url><loc>${origin}/about</loc><changefreq>monthly</changefreq><priority>0.3</priority></url>`,
+    `<url><loc>${origin}/picks</loc><changefreq>daily</changefreq><priority>0.9</priority></url>`,
+    ...allPickStaticPaths().map(
+      (p) =>
+        `<url><loc>${origin}/picks/${p.slug}</loc>${p.updatedAt ? `<lastmod>${new Date(p.updatedAt).toISOString()}</lastmod>` : ''}<changefreq>monthly</changefreq><priority>0.7</priority></url>`,
+    ),
     ...categories.map(
```
`/llms.txt`（P1）核心页面追加：
```diff
 - [标签](${origin}/tags): 主题标签
+- [出海精选](${origin}/picks): 编辑精选的出海实战长文与推文串，附中文摘要、核心要点与原文链接
 - [站点地图](${origin}/sitemap.xml)
```
`/robots.txt` 无需改（`Allow: /`，Disallow 不含 `/picks`）。IndexNow 提交（P2）不在本轮。

---

## 9. SEO / AEO 规范

### 9.1 语义化与可抓取
- 列表页：`<header class="picks-masthead">`、`<section aria-labelledby>` 区块、`<article class="pick-card">` 每卡一条、`<time datetime="ISO">`、`<ol class="picks-stats">`、分页 `<nav>`。正文（摘要/要点）是纯文本可读，不靠 JS 注入。
- 详情页：`<article class="pick-article">` → `<header>` → `<section>`（TL;DR / 要点）→ 正文 → `<section>` 来源/标签/版权 → `<nav>` 上下篇 → `<section>` 相关阅读；标题层级严格 `h1 → h2 → h3`（正文经 sanitize 后只可能 h2/h3/h4，且 `heading` 归一可复用 `normalizeHeadingLevels` 思路：若首个正文标题是 h3 仍允许，因为前面已有 h2 区块）。
- 文字内容全部 SSR；`/picks` 与 `/picks/:slug` 在 `robots.txt` 默认放行；sitemap 收录 84 个新 URL（1 + 83）。

### 9.2 JSON-LD

**列表页** `pickJsonLdList(ctx, data)`（`origin = ctx.url.origin`，`canonical = origin + '/picks'`）：

```jsonc
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "CollectionPage", "@id": "https://host/picks#collection",
      "name": "出海精选", "url": "https://host/picks",
      "description": "……seo.picksDesc……",
      "inLanguage": "zh-CN",
      "isPartOf": { "@id": "https://host/#website" },
      "mainEntity": { "@id": "https://host/picks#list" },
      "breadcrumb": { "@id": "https://host/picks#breadcrumb" },
      "dateModified": "{dataset.generatedAt}"
    },
    {
      "@type": "ItemList", "@id": "https://host/picks#list",
      "name": "出海精选", "numberOfItems": 83,
      "itemListOrder": "https://schema.org/ItemListOrderDescending",
      "itemListElement": [
        { "@type": "ListItem", "position": 1, "url": "https://host/picks/addyosmani-04760171", "name": "……" }
        /* 当前页 items；position 用全局序号：(page-1)*perPage + i + 1 */
      ]
    },
    {
      "@type": "BreadcrumbList", "@id": "https://host/picks#breadcrumb",
      "itemListElement": [
        { "@type": "ListItem", "position": 1, "name": "首页", "item": "https://host/" },
        { "@type": "ListItem", "position": 2, "name": "出海精选", "item": "https://host/picks" }
      ]
    }
  ]
}
```

> `numberOfItems` 用过滤后的 `data.total`（与页面显示一致）；`position` 用全局序号；title 原样（JSON 序列化由 `layout` 负责 `<` 转义）。

**详情页** `pickJsonLdDetail(ctx, data)`：

```jsonc
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Article", "@id": "{absUrl}#article",
      "headline": "{pick.title}",
      "description": "{pickPlainSummary(pick,155)}",
      "url": "{absUrl}",
      "mainEntityOfPage": { "@type": "WebPage", "@id": "{absUrl}" },
      "datePublished": "{new Date(publishedAt).toISOString()}",
      "dateModified": "{new Date(updatedAt||publishedAt).toISOString()}",
      "inLanguage": "en",                         // pickBcp47(pick.language)
      "articleSection": "增长与 SEO",              // categoryLabel(..., ctx.locale)
      "keywords": "Claude Code, AI编程, …",        // tags.join(', ')
      "timeRequired": "PT6M",                      // `PT${readingMinutes}M`
      "author": { "@type": "Person", "name": "Addy Osmani", "url": "https://x.com/addyosmani" },  // url 仅 https 时带
      "publisher": { "@id": "https://host/#organization" },
      "isPartOf": { "@id": "https://host/#website" },
      "isBasedOn": "https://x.com/addyosmani/status/…",   // originalPostUrl，非空才带
      "image": "https://pbs.twimg.com/…",          // 仅当页面实际渲染主图
      "interactionStatistic": [
        { "@type": "InteractionCounter", "interactionType": "https://schema.org/LikeAction", "userInteractionCount": 1196 },
        { "@type": "InteractionCounter", "interactionType": "https://schema.org/BookmarkAction", "userInteractionCount": 2052 },
        { "@type": "InteractionCounter", "interactionType": "https://schema.org/ViewAction", "userInteractionCount": 81115 }
      ]
    },
    {
      "@type": "BreadcrumbList", "@id": "{absUrl}#breadcrumb",
      "itemListElement": [
        { "@type": "ListItem", "position": 1, "name": "首页", "item": "https://host/" },
        { "@type": "ListItem", "position": 2, "name": "出海精选", "item": "https://host/picks" },
        { "@type": "ListItem", "position": 3, "name": "{pick.title}", "item": "{absUrl}" }
      ]
    }
  ]
}
```

- 只输出真实存在的值：`originalPostUrl` 为空则不带 `isBasedOn`；无主图不带 `image`；`author.profileUrl` 缺失不带 `url`；计数全 0 时可省略 `interactionStatistic`。
- 实体锚点与首页一致：`#website`、`#organization`（首页已定义，其他页按既有 `topicPage` 惯例以 `@id` 引用）。
- AEO 加分项：TL;DR 为独立 `<section>` 且 `<h2>` 标签明确；要点是 `<ol>` 列表；目录提供稳定锚点；版权/来源透明；互动数据标注快照。**不输出 FAQPage**（没有真实问答数据，不编造）。

### 9.3 title / description 模板

| 页面 | title（layout 自动追加 ` · {siteName}`） | description |
|---|---|---|
| `/picks` | `picks.title`（「出海精选」/「Picks」） | `t('seo.picksDesc', { site: ctx.siteName, count: stats.total, authors: stats.authors })` |
| `/picks?q=x` | `t('picks.searchTitle', { q })`（zh: `搜索「{q}」· 出海精选`，en: `Search “{q}” · Picks`） | 同列表 + noindex |
| `/picks/:slug` | `pick.title` | `pickPlainSummary(pick, 155)`（空则 `t('seo.picksItemDesc')`） |

`og:url` 由 `layout` 取 canonical；`og:title/description` 同 title/description；详情 `og:image` 取 `article.image` 或默认。

### 9.4 `llms.txt`（P1）
见 §8.6(5) 的一行 diff；可在末尾「说明」段落追加一句：「出海精选条目为 X 原帖的编辑整理版，引用时请同时给出原文链接。」

---

## 10. 优先级（P0 / P1 / P2）

### P0 —— 本轮必须交付（缺一不可）
1. `src/lib/picks.ts` 全部数据层（类型、归一、数据集缓存、`editorScore`、`sortPicks`、`filterPicks`、`listPicks`、`getPickDetail`、facets、stats、`relatedPicks`、`topAuthors`、`topTags`、`sanitizePickArticle`、URL/标签/日期辅助）+ `src/data/dollardance-picks.json` 接入。
2. `src/routes/picks.ts`：`/picks` 200、`/picks/:slug` 200/404；`src/index.ts` 副作用导入。
3. 列表页视图：刊头 + 统计条；默认视图的主推大卡（编辑精选）；搜索 `q` + 分类 + 语言 + 形式 + 排序 GET 表单；激活筛选 chips；结果计数；12 栏卡片网格；复用分页；空状态；picks 侧栏（怎么选 / 主题索引 / 本期作者 / 热门标签）。
4. 卡片组件（standard / lead；compact 供相关阅读复用）与全部 DNA（编号、日期、分类、语言、形式、阅读时长、收藏、作者头像字母、整卡拉伸链接、focus 态）。
5. 详情页视图：面包屑、文章头（chips/byline/stats）、TL;DR、核心要点、目录（`<details>` + 锚点）、正文（`.pick-prose.md` + 表格包裹/代码块/引用/图片/外链样式）、来源与原作者卡（X 原帖直达）、标签、上一篇/下一篇、相关阅读、返回列表、版权说明、复制链接/分享（`data-copy-link`/`data-share`）。
6. `header` 桌面+移动导航、`footer` 链接、`ICONS` 新键；i18n `zh`/`en` 成对键。
7. sitemap：`/picks` + 全部详情 URL（含 `lastmod`）。
8. SEO：title/description/canonical/OG（复用 layout 传参）+ 列表 `CollectionPage/ItemList/BreadcrumbList` + 详情 `Article/BreadcrumbList`。
9. CSS：令牌 + `.picks-*`/`.pick-*` 全套（桌面/≤1023/≤719/≤900 侧栏）+ 暗色 + reduced-motion + 焦点。
10. 验收清单 §12 的 1–9 项全部通过（typecheck、路由、筛选分页、转义、XSS、无 JS、暗色/移动截图、回归）。

### P1 —— 本轮应做（低成本高收益，排进同一 PR 或紧随其后）
1. 编辑推荐次推 3 张（`.picks-featured`，`data.recommended`）。
2. 详情页原帖主图（`mediaUrls[0]`）+ `article.image`/`og:image` 联动。
3. 「该作者的其他精选」小节（`moreFromAuthor`）。
4. 搜索关键词高亮 `<mark>`（在已 `escapeHtml` 的标题/摘要上做，算法参考 `highlightText`，picks 自带实现）。
5. `llms.txt` 追加 `/picks` 行。
6. `scripts/verify-picks-data.mjs`：校验 83 条、slug 唯一且合法、必填字段、https URL、计数非负、`articleHtml` 不含 `<script`/`onerror=`（数据门禁）。
7. 数据集体积实测（`wrangler deploy --dry-run --outdir dist` 后看 gzip/未压缩大小）；超 1.5MB 按 §3.1 拆分正文文件。
8. 可选：列表页 `<link rel="prev/next">` 因要改 `layout()`（CRITICAL、签名变更）→ **不做**，留 P2。

### P2 —— 后续迭代（本轮不做）
- `?author=` 筛选与作者归档页 `/picks/author/:handle`；`/picks/topic/:category` 专题落地页。
- `/picks/feed.xml`（RSS/Atom 新增精选）。
- 分页页自引用 canonical / `noindex,follow` 变体（需要给 `layout` 加 `canonical`/`robots` 选项，属 CRITICAL 变更，单独立项）。
- 列表筛选的 JS 自动提交、阅读进度条、View Transitions。
- IndexNow 新数据提交、`dateModified` 随数据更新自动生成 CI 提醒。
- 打印样式、`speakable`、OG 动态图。
- 作者头像热链失败的 JS 兜底（`onerror` 内联被 CSP 禁，需外部脚本事件委托）。

---

## 11. i18n 键表（`src/lib/i18n.ts` 的 `zh` 与 `en` 各追加一份）

| key | zh-CN | en-US |
|---|---|---|
| `nav.picks` | 出海精选 | Picks |
| `picks.kicker` | NEXUS · EDITOR’S PICKS | NEXUS · EDITOR’S PICKS |
| `picks.title` | 出海精选 | Picks |
| `picks.seoTitle` | 出海精选 | Picks |
| `picks.searchTitle` | 搜索「{q}」· 出海精选 | Search “{q}” · Picks |
| `picks.deck` | 从出海一线打捞值得精读的实战长文与推文串：每篇都有中文摘要、核心要点和原文直达。 | The best go-global playbooks, hand-picked and distilled — each with a summary, key points and a link to the original. |
| `picks.stats.picks` | {count} 篇精选 | {count} picks |
| `picks.stats.authors` | {count} 位作者 | {count} authors |
| `picks.stats.topics` | {count} 个主题 | {count} topics |
| `picks.stats.reading` | 共约 {minutes} 分钟阅读 | ~{minutes} min of reading |
| `picks.stats.updated` | 更新至 {date} | Updated {date} |
| `picks.editorPick` | 编辑精选 | Editor’s pick |
| `picks.editorPickWhy` | 为什么选它 | Why this pick |
| `picks.featured` | 编辑推荐 | Recommended |
| `picks.search.label` | 搜索精选 | Search picks |
| `picks.search.placeholder` | 搜标题、摘要、要点、标签或作者 | Search titles, summaries, points, tags or authors |
| `picks.filter.label` | 筛选与排序出海精选 | Filter and sort picks |
| `picks.filter.category` | 主题 | Topic |
| `picks.filter.language` | 语言 | Language |
| `picks.filter.format` | 形式 | Format |
| `picks.filter.sort` | 排序 | Sort |
| `picks.filter.all` | 全部 | All |
| `picks.filter.submit` | 筛选 | Apply |
| `picks.filter.reset` | 重置 | Reset |
| `picks.filter.clearAll` | 清除全部 | Clear all |
| `picks.filter.remove` | 移除筛选：{label} | Remove filter: {label} |
| `picks.sort.editor` | 编辑推荐 | Editor’s ranking |
| `picks.sort.latest` | 最新发布 | Newest first |
| `picks.sort.bookmarks` | 收藏最多 | Most bookmarked |
| `picks.sort.likes` | 点赞最多 | Most liked |
| `picks.sort.views` | 浏览最多 | Most viewed |
| `picks.result.count` | 共 {count} 篇 | {count} results |
| `picks.result.page` | 第 {page} / {pages} 页 | Page {page} of {pages} |
| `picks.result.snapshot` | 互动数据为采集时快照 | Engagement figures are a snapshot taken at collection time |
| `picks.rail.method` | 怎么选 | How we pick |
| `picks.rail.methodBody` | 编辑分 = 原站价值分与推荐标记 + 要点密度 + 长文投入 + 摘要与配图完整度 + 标签完整度 + 收藏信号（对数归一）；全部由已采集字段直接计算，不设人工暗箱，也不补造热度。 | The editor score combines the source's value score and featured flag, key-point density, length, summary and media completeness, tag completeness and a log-normalised bookmark signal — all computed straight from stored fields. No hidden curation, no invented popularity. |
| `picks.rail.topics` | 主题索引 | Topics |
| `picks.rail.authors` | 本期作者 | Voices in this issue |
| `picks.rail.authorCount` | {count} 篇 | {count} picks |
| `picks.rail.tags` | 热门标签 | Popular tags |
| `picks.card.no` | No.{n} | No.{n} |
| `picks.card.minutes` | {count} 分钟 | {count} min |
| `picks.card.read` | 阅读全文 | Read |
| `picks.card.bookmarks` | {count} 收藏 | {count} saved |
| `picks.card.likes` | {count} 赞 | {count} likes |
| `picks.card.views` | {count} 浏览 | {count} views |
| `picks.empty.title` | 没有匹配的精选 | Nothing matches yet |
| `picks.empty.desc` | 换个关键词，或清除筛选条件，看看全部 {count} 篇精选。 | Try another keyword, or clear the filters to browse all {count} picks. |
| `picks.detail.tldr` | TL;DR 摘要 | TL;DR |
| `picks.detail.points` | 核心要点 | Key points |
| `picks.detail.toc` | 目录 | Contents |
| `picks.detail.source` | 来源与原作者 | Source & author |
| `picks.detail.originalPost` | 查看 X 原帖 | View original post on X |
| `picks.detail.originalDate` | 原帖发布于 {date} | Originally posted {date} |
| `picks.detail.snapshot` | 互动数据快照 | Engagement snapshot |
| `picks.detail.copy` | 复制本文链接 | Copy link |
| `picks.detail.copied` | 链接已复制 | Link copied |
| `picks.detail.copyFailed` | 复制失败，请手动复制 | Copy failed — please copy manually |
| `picks.detail.share` | 分享 | Share |
| `picks.detail.back` | 返回出海精选 | Back to Picks |
| `picks.detail.prev` | 上一篇 | Previous |
| `picks.detail.next` | 下一篇 | Next |
| `picks.detail.related` | 相关阅读 | Related reading |
| `picks.detail.moreAuthor` | 该作者的其他精选 | More from this author |
| `picks.detail.tags` | 标签 | Tags |
| `picks.detail.media` | 原帖配图 | Image from the original post |
| `picks.detail.by` | 作者 | By |
| `picks.detail.copyrightTitle` | 版权与来源 | Copyright & source |
| `picks.detail.copyright` | 本文由本站编辑整理自 X 原帖，中文摘要、要点与编译内容仅作学习交流，著作权归原作者所有；互动数据为采集时快照，可能已经变化。转载请注明原作者与原文链接；原作者如不希望被收录，可通过站内私信联系下架。 | This entry is compiled from the original post on X for study and discussion. All rights remain with the original author. Engagement figures are a snapshot and may have changed. When reposting, credit the author and link to the original; authors may contact us for removal. |
| `picks.category.growth_seo` | 增长与 SEO | Growth & SEO |
| `picks.category.product_build` | 产品与构建 | Product & Build |
| `picks.category.launch_story` | 发布故事 | Launch Stories |
| `picks.category.monetization` | 商业化 | Monetization |
| `picks.category.pitfalls` | 踩坑复盘 | Pitfalls & Lessons |
| `picks.category.other` | 其他 | Other |
| `picks.format.article` | 长文 | Article |
| `picks.format.thread` | 推文串 | Thread |
| `picks.format.post` | 短帖 | Post |
| `picks.lang.zh` | 中文 | 中文 |
| `picks.lang.en` | English | English |
| `seo.picksDesc` | {site} 出海精选：{count} 篇出海一线实战精选，由编辑整理并附中文摘要、核心要点与原文链接，覆盖增长 SEO、产品构建、发布故事、商业化与踩坑复盘。 | Picks by {site}: {count} hand-picked go-global playbooks with summaries, key points and links to the originals, covering growth & SEO, product building, launch stories, monetization and pitfalls. |
| `seo.picksItemDesc` | 出海精选条目：摘要、核心要点与原文链接。 | A Picks entry with summary, key points and a link to the original post. |

> 注意：`translator` 用 `replaceAll('{' + k + '}', …)`，文案里的字面花括号需避免；英文文案统一用弯引号 `’`（U+2019）而不是 ASCII `'`，避免在 TS 单引号字符串里转义出错。`{q}` 传入前已是 trim 后的用户输入，但仍由 `layout` 的 `e()` 转义输出到 `<title>`。

---

## 12. 测试与验收清单

> 环境说明：`/picks` 页面的 `buildContext` 会读 `settings`/`loadUser`（D1）→ 本地 `wrangler dev` 前需 `npm run db:migrate`（本地 D1）并有 `.dev.vars`（`SESSION_SECRET`、`LOCAL_DEV=1` 以免 http→https 301）。`scripts/shot-mobile.cjs` 硬编码 Windows Chrome 路径，macOS 截图用 Playwright（task-1 已装 `playwright`）或 `"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --screenshot=… --window-size=390,844 URL`。

### A. 静态检查
1. `npm run typecheck` → **0 error**（`strict` + `noUnusedLocals` + `noUnusedParameters`：`picks.ts`/`picks views` 不要留未用参数，如 `pagination(ctx,…)` 的第一个 `ctx` 需按既有签名传）。
2. `node -e "JSON.parse(require('fs').readFileSync('src/data/dollardance-picks.json','utf8'))"` 成功；`picks.length === 83`；slug 唯一且匹配 `^[a-z0-9]+(?:-[a-z0-9]+)*$`。
3. `grep -n "<script" src/views/picks.ts src/lib/picks.ts` → 无内联脚本输出（JSON-LD 由 `layout` 统一输出 `type="application/ld+json"`，由 layout 负责）；`grep -n "onclick=\|onerror=" src/views/picks.ts` → 无。
4. `npx wrangler deploy --dry-run --outdir dist`（可选）：记录 bundle 体积；`dist` 不提交。

### B. 路由与状态码（`npx wrangler dev --port 8787`）
```bash
B=http://127.0.0.1:8787
curl -s -o /dev/null -w '%{http_code}\n' "$B/picks"                              # 200
curl -sI "$B/picks/" | grep -i '^HTTP\|^location'                                 # 301 → /picks
curl -s -o /dev/null -w '%{http_code}\n' "$B/picks/addyosmani-04760171"          # 200（有效 slug）
curl -s -o /dev/null -w '%{http_code}\n' "$B/picks/no-such-slug-xyz"             # 404
curl -s -o /dev/null -w '%{http_code}\n' "$B/picks/a/b"                          # 404
curl -sI "$B/picks/addyosmani-04760171" | head -1                                # 200（HEAD）
curl -s "$B/picks" | grep -o '<link rel="canonical" href="[^"]*"'                # …/picks
curl -s "$B/picks/addyosmani-04760171" | grep -o '<link rel="canonical" href="[^"]*"'  # …/picks/addyosmani-04760171
curl -s "$B/picks/addyosmani-04760171" | grep -o 'og:type" content="[^"]*"'      # article
curl -s "$B/picks" | grep -o 'og:type" content="[^"]*"'                          # website
curl -s "$B/picks/addyosmani-04760171" | grep -c 'application/ld+json'           # 1
```

### C. 筛选 / 搜索 / 排序 / 分页（无 JS 语义）
```bash
curl -s "$B/picks" | grep -o '共 [0-9]* 篇' | head -1                         # 共 83 篇（或实际总数）
curl -s "$B/picks?category=growth_seo" | grep -o '共 [0-9]* 篇'               # 少于总数且等于该分类计数
curl -s "$B/picks?q=SEO" | grep -c 'class="pick-card'                          # >0 且 < 83
curl -s "$B/picks?q=zzzz-no-match" | grep -c 'class="pick-card'                # 0 → 空状态 .empty-state 出现
curl -s "$B/picks?sort=bookmarks&page=2" | grep -o 'page-btn is-active[^<]*<'  # 第 2 页高亮
curl -s "$B/picks?page=999" | grep -o '第 [0-9]* / [0-9]* 页'                  # 钳制到最后一页
curl -s "$B/picks?page=abc&sort=evil&category=nope" -o /dev/null -w '%{http_code}\n'   # 200，回落默认值
curl -s "$B/picks?q=SEO" | grep -o '<meta name="robots"[^>]*>'                 # noindex,nofollow（搜索态）
curl -s "$B/picks?category=growth_seo&language=en&format=article&sort=latest" | grep -c 'pick-card'
```
另测：筛选 anchors 的 href 里空格/中文被正确 `%` 编码；`q` 同时含多个词为 AND；`pagination` 链接保留筛选参数且不重复 `page`。

### D. HTML 转义与 XSS
1. 反射：`curl -s "$B/picks?q=%3Cscript%3Ealert(1)%3C%2Fscript%3E&category=%22%3E%3Cimg%20src=x%20onerror=alert(1)%3E" | grep -F '<script>alert(1)'` → **无输出**；页面里只出现 `&lt;script&gt;`（`value` 属性与搜索结果标题/空态文案）。
2. 数据注入（临时 fixture，不提交）：复制 `dollardance-picks.json` 为测试副本或在测试分支里给一条 pick 的 `articleHtml` 塞入：
   `<script>alert(1)</script><img src=x onerror=alert(1)><a href="javascript:alert(1)">x</a><iframe src="https://evil"></iframe><svg onload=alert(1)></svg><p style="position:fixed" onclick="x()">t</p><table><tr><td>1</td></tr></table>`
   请求 `/picks/<slug>`，断言输出 HTML：不含 `<script>alert`、`onerror=`、`javascript:`、`<iframe`、`onload=`、`onclick=`、`style="position:fixed"`；`<table` 被包进 `<div class="table-wrap">`；`<h2 id="sec-1">` 存在；外链 `<a` 带 `rel="noopener noreferrer nofollow ugc"`。
3. `originalPostUrl` 若被篡改成 `javascript:` 或 `http:`（非 x.com）→ normalize 后为空 → 详情页不出现该链接。
4. `title/summary/bullets/tags/author.name` 含 `<b>`/`"`/`&` → 页面显示为转义文本（`&lt;b&gt;`）。
5. 若加单元级 harness：直接对 `sanitizePickArticle` 跑上述断言最快（纯函数，无 D1）。

### E. 响应式 / 主题 / 无障碍截图
- 视口：1440×900、1024×768、768×1024、390×844、360×780；主题：light / dark（Playwright `colorScheme:'dark'` 或页面点击 `[data-theme-toggle]` 两下）。
- 页面：`/picks`、`/picks?q=SEO`（有结果）、`/picks?q=zzzz`（空态）、`/picks?category=growth_seo&page=2`、`/picks/<slug>`（长文）、`/picks/<slug>`（短帖/无图/无 TL;DR 兜底）。
- 检查：无横向滚动条（`document.documentElement.scrollWidth <= innerWidth`）；主推卡两列/单列切换点 1024；卡片 3→2→1 列切换点 1023/719；暗色下文字可读、无刺眼纯白块；sticky TOC 不遮挡内容（`top:84px`）；移动端筛选控件不溢出、标签可点。
- 键盘：Tab 顺序 = skip link → 品牌 → 导航（含「出海精选」）→ 搜索 → … → 卡片标题（每卡一个停留点）→ 分页；`Enter` 打开详情；详情页 Tab 可到目录链接并跳转；`focus-visible` 珊瑚描边可见。
- 屏幕阅读器/语义抽查：`<html lang>` 正确；`<main id="main">` 唯一；`h1` 唯一；所有 `<select>/<input>` 有 `<label for>`；图标按钮有 `aria-label`；激活导航 `.main-nav-link.is-active`。

### F. 无 JS 可用性
- 浏览器关闭 JavaScript（或 Playwright `javaScriptEnabled:false`）：
  - `/picks` 的搜索框输入 + 点「筛选」→ URL 变化、结果更新；
  - 点分类 chip / 主题索引 / 热门标签 → 跳到对应筛选；
  - 分页箭头与页码可点；
  - 详情页 `<details>` 目录可展开/收起，点目录项滚动到对应 `id`；复制/分享按钮无反应但「查看 X 原帖」、返回列表、上下篇、相关阅读链接均可点；
  - 明暗主题仍跟随系统 `prefers-color-scheme`（`theme.js`/`app.js` 不执行时只有「跟随系统」）。
- 有 JS：复制链接按钮出现 toast（`picks.detail.copied`），分享按钮触发 `navigator.share` 或复制兜底；主题切换、移动菜单正常；正文图片点击出现 lightbox。

### G. 回归与影响面
```bash
node .gitnexus/run.cjs detect-changes --repo cloudflare-workers-bbs-Nexus --scope compare --base-ref main
```
- 预期只出现：`src/lib/picks.ts`、`src/routes/picks.ts`、`src/views/picks.ts`（新增）；`header`、`footer`（layout.ts）；`ICONS`/相关常量（ui.ts）；`zh`/`en`（i18n.ts）；`index.ts`（import）；`feeds.ts`（sitemap/llms handler）；`public/app.css`（无 TS 符号）。
- 人工回归：`/`、`/c/...`、`/topics/...`、`/search`、`/login`、`/admin` 的 header/footer 与移动菜单截图对比（新增项不换行、不挤掉已有项）；`/sitemap.xml` 仍合法 XML（`xmllint --noout` 或 `node -e` 解析），原有 URL 数量不减。
- 性能：`/picks` 首字节无 D1 额外查询（除 `buildContext` 既有查询）；`/picks/:slug` 首次请求 sanitize 一篇（数毫秒），同 isolate 后续命中缓存。

---

## 13. gitnexus 影响分析结论（摘要；完整流水见日志）

索引：`cloudflare-workers-bbs-Nexus`，2,272 symbols / 4,655 edges / 181 flows（提交 `14a4f9f`）。方法：`query`（发现）→ `context`（callers/callees）→ 源码逐行核对 → `impact({direction:"upstream", depth:2})`。

| 符号 | 位置 | 风险（GitNexus） | d=1 直接调用者 | 受影响执行流 | 本方案的改动方式 |
|---|---|---|---|---|---|
| `header` | `src/views/layout.ts:49` | **CRITICAL** | `layout`（1） | 17 | 追加桌面 `/picks` 导航项 + 移动 `.mobile-link`；不改签名/既有项 |
| `footer` | `src/views/layout.ts:151` | **CRITICAL** | `layout`（1） | 17 | 社区列追加 1 条 `/picks` 链接 |
| `layout` | `src/views/layout.ts:181` | **CRITICAL**（direct 20, flows 24, modules 2） | 20 个页面视图 | 24 | **不改**；用既有 `article/jsonLd/noindex/active/sidebar/title/description` 选项 |
| `pagination` | `src/views/ui.ts:114` | **CRITICAL** | `homePage`、`categoryPage`、`topicPage`、`searchPage`、`tagPage`、`conversationPage`、`adminUsers`、`adminTopics`（8） | 7 | **不改**；picks 列表直接调用 |
| `icon` | `src/views/ui.ts:63` | **CRITICAL**（direct 45, flows 30） | 45 个 | 30 | 仅向 `ICONS` 追加 `bookOpen/arrowRight/external` 三个键 |
| `escapeHtml` | `src/lib/utils.ts:6` | **CRITICAL**（direct 70, flows 34, modules 6） | 70 个 | 34 | 只读复用 |
| `emptyState` | `src/views/ui.ts:192` | **CRITICAL**（direct 13, flows 11） | 13 个 | 11 | 只读复用（空态） |
| `get` | `src/router.ts:17` | **MEDIUM**（direct 11, flows 0；d=2 `index.ts`） | 11 个路由文件 | 0 | **不改**；新增 `routes/picks.ts` 为第 12 个调用方 + `index.ts` 副作用导入 |
| `route` / `dispatch` | `src/router.ts:14 / 26` | 未单列（`route`←`get/post`；`dispatch`←`index.ts:fetch`） | — | — | **不改** |
| `translator` | `src/lib/i18n.ts:1213` | **LOW**（direct 1 = `buildContext`，2 flows） | `buildContext` | 2 | **不改**；仅向 `zh`/`en` 追加键 |
| `buildSidebar` | `src/views/layout.ts:276` | **LOW**（direct 2） | `home.ts`、`renderTopicPage` | 1 | 不复用、不修改（依赖 D1 论坛数据，语域不同） |
| `topicRow` / `highlightText` | `src/views/ui.ts:165 / 145` | —（`topicRow` 被 4 个列表视图使用） | — | — | 不复用（版式不同）；picks 自带搜索与高亮 |
| `renderMarkdown` | `src/lib/markdown.ts:275` | —（incoming 7 处写路径） | — | 1 | 不复用（picks 正文是已渲染 HTML，走自有 `sanitizePickArticle`） |
| `parseIntParam` | `src/lib/utils.ts:199` | — | home/topic/admin | — | 只读复用（page 解析语义） |

**HIGH/CRITICAL 风险点名**：`header`、`footer`、`layout`、`pagination`、`icon`、`escapeHtml`、`emptyState` 为 **CRITICAL**；`get` 为 **MEDIUM**。其中会被编辑的仅 `header`、`footer`、`icon`（外加 i18n `zh`/`en` 常量），改动全部为追加式、无签名变化、无既有输出变化；实现者动手前按 AGENTS.md 重新跑 `impact`（索引可能因他人提交变化），提交前跑 `detect-changes`。

**其它 GitNexus 结论**：Cypher 检索 `pick*` 仅得 `pickImages(public/app.js)` 与 `pickSrc(src/lib/imgbed.ts)` → 无既有 picks 符号、无命名冲突；`/sitemap.xml` 的 handler 是匿名闭包（`src/routes/feeds.ts:184–227`，`origin` 为其局部常量），GitNexus 无法给出符号级影响，只能按文件区域最小编辑（仅向 `urls` 数组追加 + 顶部 import）；`src/index.ts` 的 11 个路由副作用导入是 `get()` 的全部调用方，新增第 12 行即完成注册。

---

## 14. 风险、边界与待决事项

| 风险/待决 | 说明 | 处置 |
|---|---|---|
| 数据尚未最终落盘（task-1 进行中） | 枚举值（category/format/language）与字段形态可能与本文字段说明略有出入 | `normalizePick` 别名 + `label` 兜底 + `PICK_CATEGORY_TONE` 兜底；实现开始时先看 `src/data/dollardance-picks.json` 实际枚举，补 i18n 键 |
| JSON 体积 | 83 篇正文可能 1–2MB | P1 实测 bundle；超预算按 §3.1 拆 `-bodies.json` |
| X 图片热链 | `pbs.twimg.com` 可能限流/失效 | 详情主图与头像均 `referrerpolicy="no-referrer"`；失败不破版（`alt` 文本/固定布局）；可选后续转存 R2（不在本轮） |
| CSP | 不能内联脚本/事件 | 全部交互走纯 HTML/CSS 或现有 `app.js` 的 `data-*` 委托；picks 不新增 JS |
| 快照数据时效 | 互动数会过时 | 列表/详情/侧栏三处明示 `picks.result.snapshot`；JSON 带 `generatedAt` 并在刊头显示「更新至」 |
| `updatedAt` 缺失 | `article:modified_time` 需要 | 回落 `publishedAt` |
| 长标题/超长标签/异常 slug | 布局溢出或 sitemap XML 破坏 | 字段截断（§3.3）+ 标题 `overflow-wrap:anywhere` + slug 正则白名单；sitemap 只输出合法 slug |
| 搜索态被索引 | 重复/低质页 | `q` 非空 → `noindex,nofollow`；其它筛选 canonical 到 `/picks` |
| `header` 导航变长 | ≤1080 时 header 搜索框缩到 190px，可能拥挤 | 新增仅 1 项（+约 60px）；走查 1024/901/900 三档宽度截图；必要时 ≤1000 隐藏 hot 或减小 `.main-nav-link` padding 属 P2（需改 layout.ts，单独评估） |
| 作者/标签为空的条目 | 侧栏计数与卡片 meta 缺项 | 逐项条件渲染；`tags.length===0` 不渲染标签行；`author.handle==='unknown'` 不渲染 `@handle` 与外链 |
| 旧论坛页样式被影响 | 新 CSS 全在 `.picks-*`/`.pick-*` 命名空间，理论上零冲突 | 与现有类名核对：仓库中无 `pick-`/`picks-` 前缀既有选择器（Cypher 仅命中 JS 函数 `pickImages`）；grep `public/app.css` 确认后再追加 |

---

## 15. 实现顺序建议（给实现者的 checklist）

1. 读数据 → 写 `src/lib/picks.ts`（先类型/归一/数据集/纯函数 + `sanitizePickArticle`）→ 用 Node 临时脚本对真实 JSON 跑 `listPicks`/`getPickDetail` 冒烟（不提交脚本）。
2. 写 `src/views/picks.ts`（先卡片与列表，再详情）→ `src/routes/picks.ts` → `src/index.ts` import → `npm run typecheck`。
3. 追加 i18n 键、`ICONS`、`header`/`footer`/`sitemap` 补丁。
4. 追加 CSS（先令牌与网格，再组件，再详情，再响应式）。
5. `wrangler dev` 跑 §12 B–D、F；Playwright 截图 §12 E；`detect-changes` §12 G。
6. 视觉走查清单：刊头双线是否成形、主推卡两列比例、卡片 hover 描边、暗色下 `--picks-paper` 与 `--surface` 层次、TOC sticky 不遮内容、移动端筛选网格、空态按钮、复制 toast。

— 完 —
