# 出海精选（Picks）交付说明

> 数据来源：[DollarDance 出海精选](https://dollardance.app/picks) · 采集快照：2026-12-22（Asia/Shanghai）
> 新页面：`/picks`（列表）与 `/picks/:slug`（详情） · 数据源全部为静态 JSON，随 Worker 打包，不新增 D1 表或运行时依赖。

## 1. 交付结果

| 页面 | 路径 | 内容 |
|---|---|---|
| 出海精选列表 | `/picks` | 刊头 + 3 项数据统计、编辑热读（1 大 3 小）、搜索/语言/形式/排序、主题筛选、目录式 2 列卡片、分页、热门标签/常驻作者/数据说明侧栏、空态 |
| 精选详情 | `/picks/:slug` | 阅读进度条、字号 A−/A/重置/A+、复制链接、X 原帖直达、速读框（TL;DR + 核心要点 + 可带走的做法）、桌面/移动目录、正文精读、原帖原文折叠、作者与来源卡、标签、上一篇/下一篇、3 篇延伸阅读 |
| Header 菜单 | 全站桌面头部 / 移动菜单 / 页脚 | 桌面「出海精选 / Picks」mega menu：品牌导读卡 + 6 个主题直达 + 最新/最热/收藏最多排序快捷入口；点击外部或 Esc 收起，当前页高亮；移动端提供 6 个主题子导航 |
| SEO | `sitemap.xml`、`llms.txt`、页面 JSON-LD | 1 个列表 URL + 83 个详情 URL；`CollectionPage + ItemList + BreadcrumbList`；`Article + BreadcrumbList`；搜索态 `noindex,nofollow` |

视觉沿用站点暖珊瑚 + 米色设计令牌，采用衬线刊头、双细线、编号目录、主推暗面大卡与阅读型正文排版；支持明暗主题、中英文界面、390/360px 移动端及无 JS 基本操作。

## 2. 数据采集与校验

- **列表**：4 页 `24 + 24 + 24 + 11 = 83` 个唯一 slug，DOM 卡片顺序与 `_serverFn` 响应逐页一致。
- **详情**：83/83 HTTP 200；标题、作者、中文精读正文、原帖原文、目录（有标题的文章）、原帖 URL 全部校验通过；`validation.json` **22/22 PASS**。
- **分布**：分类 — SEO 与获客 37 / 定价与变现 16 / 冷启动与发布 12 / 产品与技术 12 / 踩坑与避雷 5 / 独立开发复盘 1（出海综合 0）；语言 — 中文原帖 43 / 英文精读 40；形式 — X 长文 58 / 单帖精选 21 / 长帖串联 4。
- **正文体量**：清理后的中文精读 HTML 约 1.04 MB（83 篇），原帖原文约 92.7 万字符；全部为真实抓取，未编造条目、互动或作者。
- **产物**：
  - 采集器：[scripts/scrape-dollardance-picks.mjs](../scripts/scrape-dollardance-picks.mjs)（Node + 本机 Playwright/Chrome，可复跑 `node scripts/scrape-dollardance-picks.mjs --screenshots`）
  - 原始快照：[dollardance-picks.raw.json](../research/dollardance-picks/dollardance-picks.raw.json)（约 22.5 MB）
  - 采集报告：[SUMMARY.md](../research/dollardance-picks/SUMMARY.md)、[validation.json](../research/dollardance-picks/validation.json)、[scrape-run.txt](../research/dollardance-picks/scrape-run.txt)
  - Worker 数据：[src/data/dollardance-picks.json](../src/data/dollardance-picks.json)（约 2.8 MB；由 [scripts/build-picks-data.mjs](../scripts/build-picks-data.mjs) 从原始快照裁剪生成）

重新生成 Worker 数据：

```bash
node scripts/build-picks-data.mjs
```

该脚本默认严格校验 83 条唯一 slug、详情 200 与正文非空，缺一条就会退出非零。

## 3. 实现结构

| 文件 | 作用 |
|---|---|
| `src/data/dollardance-picks.json` | 83 条精选的紧凑规范数据（meta + 正文/原文/目录/指标/作者） |
| `src/lib/picks.ts` | 类型、检索/筛选/排序/分页、统计、相关阅读、上下篇、sanitize-html 白名单正文清洗、有效目录过滤 |
| `src/routes/picks.ts` | 注册 `GET /picks` 与 `GET /picks/:slug`；未知 slug → 404；落地页热读位 |
| `src/views/picks.ts` | 服务端直出 HTML、双语界面 copy、可访问表单、JSON-LD、metadata |
| `public/app.css` | 追加 `.picks-*` / `.pick-*` 命名空间样式（约 1000 行，含响应式、暗色、打印、减弱动效） |
| `public/picks.js` | 渐进增强：下拉自动提交、阅读进度、字号记忆、复制链接、TOC 高亮/移动目录收起 |
| `src/index.ts` | 仅追加 `import './routes/picks'` |
| `src/views/layout.ts` | 仅追加桌面/移动导航与页脚入口，不改函数签名 |
| `src/routes/feeds.ts` | sitemap 追加 `/picks` 与 83 篇详情；`llms.txt` 追加一行导览 |

筛选参数：`q`、`category`、`language`（zh/en）、`format`（article/thread/post）、`sort`（latest/popular/bookmarks）、`page`；非法值回落默认，`page` 钳制到有效范围，分页/分类链接保留其他筛选项。排序定义：`popular = likes + bookmarks×2 + retweets`，`bookmarks` 按收藏数；落地页「编辑热读」取 popular 前 4 篇。互动数字均为采集时快照并带原始值 `title`。

## 4. gitnexus / GitNexus 使用记录

- 全程索引：`node .gitnexus/run.cjs analyze`，最终 **2,775 nodes / 5,733 edges / 225 flows**，新 `picksListPage` 等符号已进入图谱。
- 修改前影响分析：`header`、`footer` 均为 **CRITICAL**（各 21 个受影响符号、17 条流程）；因此只做向后兼容的追加导航，不改 `layout()`、`pagination()`、`escapeHtml()`、`dispatch()`。
- 新建符号影响：`picksListPage` upstream 为 **LOW**（2 个受影响符号、1 个直接调用者 `routes/picks.ts`、0 条既有流程受影响）。
- 完成前 `detect_changes(compare main)`：`changed_count=3`（`header`、`navItem`、`footer`），`affected_processes=3`，`risk_level=medium`；4 个变更文件与预期一致，既有路由回归全部通过。
- 子代理分工（均要求并记录了 gitnexus 调用）：
  - `picks-data`：数据采集与 22 项校验，日志 [gitnexus-data-log.md](../research/dollardance-picks/gitnexus-data-log.md)
  - `picks-architect`：架构/影响/设计规范，日志 [gitnexus-architecture-log.md](../research/dollardance-picks/gitnexus-architecture-log.md)，方案 [picks-pages-design.md](./picks-pages-design.md)
  - `picks-builder`：数据层/路由/视图实现，日志 [gitnexus-builder-log.md](../research/dollardance-picks/gitnexus-builder-log.md)
  - Lead：整合、样式、数据裁剪、QA，日志 [gitnexus-root-log.md](../research/dollardance-picks/gitnexus-root-log.md)

## 5. 验证结果

- `npm run typecheck`：exit 0。
- HTTP 回归：`/`、`/?sort=hot`、`/categories`、`/tags`、`/about`、`/login`、`/register`、`/sitemap.xml`、`/robots.txt`、`/llms.txt` 与基线一致；`/does-not-exist`、`/picks/unknown-xyz` 为 404；`/picks/` 与 `/picks/:slug/` 由入口 301 去尾斜杠。
- Picks 路由：列表 200（12 卡/页，7 页）、`page=2` 首卡编号 13、分类筛选 37 篇、组合筛选、搜索、空态、详情 200、JSON-LD 可解析、sitemap 含 1+83 个 Picks URL、搜索态 noindex。
- 安全：83 篇清洗后正文无 `<script>` / `on*=` / `javascript:` / `style=`；查询回显转义；外链强制 `noopener noreferrer nofollow`；图片仅 https；目录仅保留清洗后正文真实存在的锚点。
- 浏览器 QA（Playwright，Chrome headless）：**48/48 PASS**，覆盖桌面/移动/暗色/英文/无 JS、无横向溢出（1440/390/360）、筛选联动、自动提交、分页、进度条、字号持久化、复制反馈、原帖折叠、TOC 跳转、移动目录、控制台无错误。
- Worker 打包：`npx wrangler deploy --dry-run` 通过，Total Upload **5.25 MiB / gzip 1.43 MiB**，低于 Workers 免费版 3 MiB 压缩上限。

> 本次未执行部署、未创建 git commit；所有验证均在本地 `wrangler dev`（127.0.0.1:8791）完成。原始数据与页面内容版权归原作者及 DollarDance 所有，页面保留来源与版权说明，仅作学习索引。

## 6. 截图

![列表页桌面端](./screenshots/picks/picks-list-desktop.png)
![详情页桌面端](./screenshots/picks/picks-detail-desktop.png)
![列表页移动端](./screenshots/picks/picks-list-mobile.png)
![详情页移动端](./screenshots/picks/picks-detail-mobile.png)
![列表页暗色](./screenshots/picks/picks-list-dark.png)

更多：[完整列表长图](./screenshots/picks/picks-list-desktop-full.png)、[完整详情长图](./screenshots/picks/picks-detail-desktop-full.png)、[暗色详情](./screenshots/picks/picks-detail-dark.png)、[英文界面](./screenshots/picks/picks-list-en.png)、[带新导航的首页](./screenshots/picks/home-with-picks-nav.png)。

Header 菜单展开效果：[桌面 mega menu](./screenshots/picks/header-menu.png)、[移动端子导航](./screenshots/picks/header-menu-mobile.png)。
