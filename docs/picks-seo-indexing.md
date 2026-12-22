# 出海精选（Picks）索引门禁与扩批手册

> 背景：2026-12-22 Picks 上线后，sitemap 从 16 条变成约 100 条，其中 84 条是精选；而 83 篇精读全部转载自第三方（精读正文约 22.6 万字 + 原帖原文约 92.7 万字，本站独有正文≈0）。GSC 基线（12-21）：只有首页被收录，28 天 0 展现 0 点击。
> 结论：问题不是 83 这个数字，而是一夜之间把索引预算的 84% 压在转载页上。处理方式是把可索引面收口到「有第一方增量的页面」，其余转为可读但不索引的资料库，按样本 gate 分批放开。

## 1. 规则（代码：`src/lib/picks.ts`「索引门禁」一节）

| 状态 | 判定 | 页面 | sitemap |
|---|---|---|---|
| `index` | 精读 ≥ 1500 字，且 slug 在 `PICK_INDEX_BATCH` 名单 | 可索引，自 canonical | 收录，priority 0.6（论坛帖保持 0.8） |
| `batch-pending` | 精读 ≥ 1500 字，不在名单 | `noindex,follow`，自 canonical 保留 | 不收录 |
| `thin` | 精读 < 1500 字 | `noindex,follow` | 不收录 |

- 字数下限 1500 是 engineering_added 的操作化建议值（非来源阈值）。按 2026-12-22 数据：≥1500 字 52 篇、800–1499 字 23 篇、<800 字 8 篇。
- 列表页 `/picks` 落地态可索引；所有带参数的列表变体（`page / language / format / sort / category / q`）一律 `noindex,follow`，并去掉 `layout()` 固定输出的跨页 canonical（`src/views/picks.ts` 的 `patchHead`）。
- 标签 / 作者筛选链接加 `rel="nofollow"`（它们指向 noindex 的站内搜索页）。
- 落地页「编辑热读」只推可索引的精选（互动分前 24 名里过门禁的前 3 篇：1 首推 + 2 侧卡），首屏主推不再指向 noindex 页。
- 首页横条：首页 tabs 上方放同一规则选出的 3 张可索引精选卡 + 全部精选入口（仅第 1 页渲染），把首页的内链给到样本页；≤1100px 横向滑动。
- 原帖原文不再进 SSR HTML：展开时由 `public/picks.js` 从 `/picks/:slug/original`（JSON，`X-Robots-Tag: noindex`）取纯文本；可索引页的正文因此只剩精读 + 要点。
- `layout()` 未改动（全站 CRITICAL 符号）；robots / canonical 的调整只在 Picks 视图输出上做。

## 2. 首批样本（10 篇，`PICK_INDEX_BATCH`）

选取规则：落地页热读位里过门禁的 5 篇（已是站内入口）+ 每个分类过门禁里排最前的 1 篇 + 长帖串联形式 1 篇 → 覆盖 6 个分类 / 中英双语 / 3 种形式。

| # | slug | 分类 | 形式 | 语言 | 精读字数 |
|---|---|---|---|---|---|
| 1 | lievancool-affiliate-site-google-ads-6-steps-25495390 | SEO 与获客 | X 长文 | zh | 5814 |
| 2 | ethanplusai-14336263 | SEO 与获客 | 单帖精选 | en | 6076 |
| 3 | tibo_maker-saas-growth-playbook-0-to-200k-mrr-07159730 | SEO 与获客 | X 长文 | zh | 5986 |
| 4 | addyosmani-96353512 | 产品与技术 | X 长文 | en | 2182 |
| 5 | addyosmani-04760171 | 产品与技术 | X 长文 | en | 2007 |
| 6 | axu_ai-saas-template-117k-recap-07922803 | 冷启动与发布 | X 长文 | zh | 14124 |
| 7 | lievancool-ai-monetization-five-paths-review-10294689 | 定价与变现 | X 长文 | zh | 8370 |
| 8 | aq37377-78357066 | 踩坑与避雷 | X 长文 | zh | 2245 |
| 9 | guojifanbill-36411965 | 独立开发复盘 | X 长文 | zh | 6797 |
| 10 | stringers_cn-40219060 | SEO 与获客 | 长帖串联 | zh | 1832 |

## 3. 第 1–2 周：给样本做第一方增量（人工环节）

每篇样本上线前补齐（缺一项不算完成）：

1. 本站导语 100–200 字：为什么选它、和论坛哪篇讨论相关（第一方观点，不是复述摘要）。
2. 对应讨论帖：每篇精选在论坛开一个讨论帖并互链（DiscussionForumPosting，原创 UGC）——这是 BBS 比转载站强的地方，也是这批页面唯一能拿到排名增量的路径。
3. 来源标注：页面保留原作者与 X 原帖；精读若来自第三方，在来源卡标注。
4. 标题去模板化：当前 title = 源站标题，改成带本站角度的标题。

## 4. 第 3–4 周：样本 gate（五项观察，逐项给结论，`unknown` 视为未通过）

| # | 观察项 | 查法 | 通过线 |
|---|---|---|---|
| 1 | 抓取与收录 | GSC 网页索引报告按 `/picks/` 前缀；URL Inspection 抽样 | 10 篇里 ≥5 篇 Submitted and indexed；"Duplicate, Google chose different canonical" = 0 |
| 2 | 查询词符合度 | GSC 效应报告按页过滤 | 出现与各篇主题一致的查询（非只有品牌词） |
| 3 | 点击与使用 | GSC 点击；讨论帖互动 | 至少 1 篇有点击或有讨论帖互动 |
| 4 | 每页交付 | 逐篇人工看 §3 四项 | 10/10 补齐 |
| 5 | 更新联动 | 改一篇样本的导语后看页面与 sitemap `lastmod` | 24h 内同步 |

- 通过 → 扩批：把 `src/lib/picks.ts` 的 `PICK_INDEX_BATCH` 改成 `null`（对全部 52 篇过门禁页面开放），或逐批往名单里加 slug；扩批决策由人签。
- 未通过 → 停在 10 篇，先归因（抓取/内链、需求判断、内容、页面重复），不靠加页数解决。

## 5. 监测口径

- 基线（12-21）：1/16 收录、28 天 0 展现 0 点击。
- 改后每周看三件事：`/picks/` 的 Indexed/Submitted 比；"Duplicate, Google chose different canonical" 条数；论坛帖 Discovered–not indexed 这堆是缩还是涨（收口的目的就是让它缩）。
- 改版后给约一个月稳定期再判。

## 6. 未做 / 待定

- 标签链接改指向论坛 `/tags/`：当前命中率太低（仅 `SEO`↔`seo`），且会让纯静态页多一次 D1 查询，改为 `rel="nofollow"`；等论坛标签丰富后再做。
- 6 个分类页（`?category=`）做成可索引 hub：需要独立 title / description / 导语与需求验证，验证前保持 noindex。
- 分类页 / 分页 title 去重（"· 第 N 页"）：noindex 后不紧急。

## 7. 证据口径

- 页面实测（2026-12-22，本地 `wrangler dev`）：列表变体全部 `noindex,follow` 且无 canonical；样本页可索引自 canonical；`thin` / `batch-pending` 页 `noindex,follow`；sitemap 含 `/picks` + 10 篇样本（p=0.6）；`/picks/:slug/original` 200（`X-Robots-Tag: noindex`）/ 未知 slug 404；原文不再出现在 SSR HTML。
- 线上状态（2026-12-22 01:16，部署前）：sitemap 含 84 条 Picks URL；参数页「可索引 + 跨页 canonical」；`site:linzhou.dev/picks` 只返回首页（弱证据：尚未见精选页被索引，因此本次改动不需要 301）。
- 未验证：部署后 `/picks/` 是否已被抓取；Google 把哪一份当原文（`site:dollardance.app/picks`）；6 个分类 hub 词的搜索需求。
