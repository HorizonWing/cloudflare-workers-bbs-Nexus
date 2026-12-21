# gitnexus 调用日志 — picks-data 采集任务（task-1）

> 规则：全程使用 gitnexus（MCP `gitnexus__*`，repo=`cloudflare-workers-bbs-Nexus`；本地 CLI `node .gitnexus/run.cjs ...` 等价）。
> 写入范围仅 `scripts/scrape-dollardance-picks.mjs` 与 `research/dollardance-picks/`；不修改任何既有源码符号，因此无既有符号可被破坏。

| # | 时间 | 工具 | 参数 | 关键结论 |
|---|------|------|------|----------|
| 1 | 2026-12-21T23:48+08:00 | `gitnexus__query` | `repo="cloudflare-workers-bbs-Nexus"`, `search_query="script scraping playwright browser automation external data import"` | 返回 6 条流程（`proc_88_fail` 等均为站内 TS 流程，与脚本目录无关）；命中 `scripts/ratelimit-check.cjs`（`chrome`、`getJson` 两个 Const/Function）与 `scripts/shot-mobile.cjs` 等既有脚本。结论：仓库内已有用本机 Chrome 做外部页面探测的脚本惯例，新爬虫作为独立脚本文件新增，不接入任何既有执行流。 |
| 2 | 2026-12-21T23:52+08:00 | `gitnexus__context` | `repo="cloudflare-workers-bbs-Nexus"`, `name="chrome"` | `status="ambiguous"`：存在两个同名 Const（`scripts/shot-mobile.cjs:chrome`、`scripts/ratelimit-check.cjs:chrome`），需用 `file_path`/uid 消歧。 |
| 3 | 2026-12-21T23:52+08:00 | `gitnexus__impact` | `repo="cloudflare-workers-bbs-Nexus"`, `target="chrome"`, `direction="upstream"` | 两个候选的 blast radius 均为 `impactedCount=0`、`risk=LOW`（`UNKNOWN`→`LOW`，只是同名歧义）；无上游调用者。 |
| 4 | 2026-12-21T23:53+08:00 | `gitnexus__context` | `repo="cloudflare-workers-bbs-Nexus"`, `name="chrome"`, `file_path="scripts/ratelimit-check.cjs"` | `status="found"`：`Const:scripts/ratelimit-check.cjs:chrome`（L28–36），`incoming={}`、`outgoing={}`、`processes=[]`。结论：该 Chrome 路径常量是脚本内孤立常量，不被任何流程引用；参考其 Chrome 可执行文件路径用法作为新脚本默认值。 |
| 5 | 2026-12-21T23:53+08:00 | `gitnexus__impact` | `repo="cloudflare-workers-bbs-Nexus"`, `target="chrome"`, `target_uid="Const:scripts/ratelimit-check.cjs:chrome"`, `direction="upstream"` | `impactedCount=0`、`risk=LOW`、`summary={direct:0, processes_affected:0, modules_affected:0}`、`byDepth={}`。结论：不修改该既有常量；新增的 `scripts/scrape-dollardance-picks.mjs` 为纯增量文件，对既有符号无影响。 |

## 设计判断引用

- 既有脚本使用本机 Chrome（`scripts/ratelimit-check.cjs:chrome`、`scripts/shot-mobile.cjs:chrome`）做页面级探测 → 新爬虫沿用 `executablePath=/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` + 本机 `playwright` 模块，不执行 `npm install`。
- 新文件 `scripts/scrape-dollardance-picks.mjs` 不导出/不引用任何既有符号，不产生反向依赖；写入仅限 `research/dollardance-picks/`。

（后续 detect_changes 与最终调用将追加在下方。）

## 结束前 detect_changes

| # | 时间 | 工具 | 参数 | 关键结论 |
|---|------|------|------|----------|
| 6 | 2026-12-22T00:06+08:00 | `gitnexus__detect_changes` | `repo="cloudflare-workers-bbs-Nexus"` | `summary={changed_count:4, affected_count:6, changed_files:4, risk_level:"high"}`；映射到的变更符号为 `Function:src/routes/feeds.ts:xmlEscape`、`Function:src/views/layout.ts:header`、`Function:src/views/layout.ts:navItem`、`Function:src/views/layout.ts:footer`，受影响流程为 `CategoryFeed/SiteFeed/TagFeed → XmlEscape`、`Header → EscapeHtml/HueOf`、`Footer → Icon`。**这些文件不在 picks-data 的写入范围，也未被本代理修改**；`git status --short` 显示 `M src/routes/feeds.ts`、`M src/views/layout.ts`、`M src/index.ts`、`M public/app.css` 来自并行协作的其他代理（task-2 等），本代理只新增 `scripts/scrape-dollardance-picks.mjs` 与 `research/dollardance-picks/` 下文件。新脚本为未跟踪的纯增量文件、不引用/不修改任何既有源码符号，故无既有执行流受影响。 |

## 采集结果落盘（供 task-2 / lead 使用）

- 最终运行：`MAX_ATTEMPTS=3 node scripts/scrape-dollardance-picks.mjs --screenshots`，耗时 65.9s，退出码 0，validation **22/22 PASS**。
- 产物：`research/dollardance-picks/dollardance-picks.raw.json`（23,600,732 B ≈ 22.51 MB）、`validation.json`（9.7 KB）、`SUMMARY.md`（19.1 KB）、`screenshots/list-page-1..4.png`、`scrape-run.log`。
- 83 条：列表 24+24+24+11，详情 83/83 HTTP 200，标题/作者/中文精读/原帖原文全部非空；分类分布与页面筛选标签完全一致（SEO 与获客 37、定价与变现 16、冷启动与发布 12、产品与技术 12、独立开发复盘 1、踩坑与避雷 5、出海综合 0）。
- 过程中遇到并修复的问题：① 点击翻页后客户端 router state 仍是第 1 页旧快照 → 改为解码 `_serverFn` 的 TSR 响应；② 7 条中文原帖的「精读正文」与「原帖原文」开头 80 字完全相同，导致“等待正文变化”的超时 → 改为等待 `aria-selected=true` 的 Tab 切换 + 320ms 稳定延时，ONLY_SLUGS 回归 7/7 通过后全量 83/83 通过；③ 详情页头像 fallback 文本混入作者名 → 克隆节点移除 `[data-slot="avatar"]` 后取名，83/83 与列表作者名一致；④ 异步图片加载对 `<figure>` 的影响 → 详情上下文用 1×1 GIF 本地 fulfill 图片请求，DOM `<img>` 仍保留真实 src/alt。
