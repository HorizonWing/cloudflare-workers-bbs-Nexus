# DollarDance「出海精选」全量数据采集摘要

- **来源**：https://dollardance.app/picks
- **采集时间（UTC）**：2026-12-21T16:05:25.723Z
- **采集时间（Asia/Shanghai）**：2026/12/22 00:05:25
- **采集脚本**：`scripts/scrape-dollardance-picks.mjs`（Node v26.15.0 + 本机 Playwright + 本机 Google Chrome，无 npm install）
- **总校验结果**：✅ PASS（22/22 项通过）

## 1. 总量与分页

- 列表页显示总数：**83**（页面统计卡片「已收录干货精选」=83）
- 唯一 slug：**83** / 83
- 页数：**4**，页面文本「第 1 / 4 页」…「第 4 / 4 页」

| 页码 | 页面文本 | DOM 卡片数 | 翻页接口返回条数 | DOM≡接口 slug | 首条 slug | 末条 slug |
|---|---|---|---|---|---|---|
| 1 | 第 1 / 4 页 | 24 | 24 | 是 | `addyosmani-04760171` | `milachervenkova-92939836` |
| 2 | 第 2 / 4 页 | 24 | 24 | 是 | `aleksascales-29330706` | `ethanplusai-14336263` |
| 3 | 第 3 / 4 页 | 24 | 24 | 是 | `startupideaspod-58279849` | `lievancool-affiliate-site-google-ads-6-steps-25495390` |
| 4 | 第 4 / 4 页 | 11 | 11 | 是 | `arthuryuzbashev-19579271` | `tibo_maker-saas-growth-playbook-0-to-200k-mrr-07159730` |

- 翻页接口 `GET /_serverFn/…` 返回：`total=83`, `totalPublished=83`, `totalPages=4`, `limit=24`
- 详情页：83/83 返回 HTTP 200；重试记录：失败条目 0 个

## 2. 分类 / 语言 / 形式分布

### 分类（与页面筛选标签对照）

| 分类 | 页面显示 | 采集计数 | 结果 |
|---|---|---|---|
| SEO 与获客 | 37 | 37 | ✅ |
| 定价与变现 | 16 | 16 | ✅ |
| 冷启动与发布 | 12 | 12 | ✅ |
| 产品与技术 | 12 | 12 | ✅ |
| 独立开发复盘 | 1 | 1 | ✅ |
| 踩坑与避雷 | 5 | 5 | ✅ |
| 出海综合 | 0 | 0 | ✅ |

- 分类 code 分布：`{"growth_seo":37,"monetization":16,"product_build":12,"launch_story":12,"pitfalls":5,"indie_mindset":1}`
- 翻页接口 `categoryCounts`：`{"growth_seo":37,"indie_mindset":1,"launch_story":12,"monetization":16,"pitfalls":5,"product_build":12}`
- 「出海综合」实测点击探测：`{"label":"出海综合","cardCount":0,"mainTextHead":"出海精选 全部免费开放阅读 · 直达原帖与作者主页 一线出海开发者的真实经验，提炼核心后轻松读 持续精选 X 平台上的中英文出海实战复盘、增长打法与收入案例，为你总结核心要点并提供流畅中文精读。所有内容均保留完整来源，欢迎点击直达原帖并关注原博主。 83 已收录干货精选 推荐关注的出海博主 点击进入合集或直接前往 X 关注 Starter Story @starter_story · 5 篇 Eric @lievancool · 4 篇 Tibo @tibo_maker · 3 篇 oil-oil @i_am_oil_oil · 3 篇 Marvin Tang @marvintangai · 2 篇 泊舟 @bozhou_ai · 2 篇 想风 @xaiwind · 2 篇 AD Addy Osmani @addyosmani · 2 篇 全部语言 中文原帖 英文精读 最新发布 全部 (8"}`

### 语言

| 语言 | 条数 |
|---|---|
| 中文原帖 | 43 |
| 英文精读 | 40 |

- 语言 code 分布：`{"zh":43,"en":40}`；详情页 code 分布：`{"zh":43,"en":40}`

### 形式

| 形式 | 条数 |
|---|---|
| X 长文 | 58 |
| 单帖精选 | 21 |
| 长帖串联 | 4 |

- 形式 code 分布：`{"article":58,"post":21,"thread":4}`；详情页 code 分布：`{"article":58,"post":21,"thread":4}`

## 3. 字段缺失统计（非空条数 = 总数 - 缺失数）

### 列表字段

| 字段 | 缺失条数 | 非空条数 |
|---|---|---|
| `slug` | 0 | 83 |
| `detailUrl` | 0 | 83 |
| `title` | 0 | 83 |
| `summary` | 0 | 83 |
| `bullets` | 0 | 83 |
| `authorName` | 0 | 83 |
| `authorHandle` | 0 | 83 |
| `authorUrl` | 0 | 83 |
| `publishedAt` | 0 | 83 |
| `dateLabel` | 0 | 83 |
| `language` | 0 | 83 |
| `languageCode` | 0 | 83 |
| `format` | 0 | 83 |
| `formatCode` | 0 | 83 |
| `category` | 0 | 83 |
| `categoryCode` | 0 | 83 |
| `tags` | 0 | 83 |
| `likes` | 0 | 83 |
| `bookmarks` | 0 | 83 |
| `reposts` | 0 | 83 |
| `replies` | 0 | 83 |
| `views` | 0 | 83 |
| `originalPostUrl` | 0 | 83 |
| `apiMediaUrls` | 10 | 73 |
| `cardImageUrls` | 7 | 76 |
| `cardMediaImageUrls` | 83 | 0 |

> 说明：列表卡片 DOM 不展示封面/媒体缩略图（`cardMediaImageUrls` 全空，缺失 83）；`cardImageUrls` 捕获的是卡片头像 `<img>`（76 条有头像图，7 条为 `avatarFallback` 首字母）。每条原帖媒体 URL 在 `list.apiMediaUrls` 与 `detail.mediaUrls` 中保留（10 条原帖无媒体）。列表卡片只显示「点赞/书签/转发」三项（部分条目舍入为 1.2K 这类显示值，原值在 `likes/bookmarks/reposts` 与 `countsDisplay` 同时保留）。`views`、`replies` 只来自翻页接口与详情页。卡片只预览 2 条要点，完整 4–6 条见详情 `summary.keyPoints`。

### 详情字段

| 字段 | 缺失条数 | 非空条数 |
|---|---|---|
| `slug` | 0 | 83 |
| `title` | 0 | 83 |
| `metaDescription` | 0 | 83 |
| `publishedAt` | 0 | 83 |
| `dateModified` | 0 | 83 |
| `author.displayName` | 0 | 83 |
| `author.handle` | 0 | 83 |
| `author.profileUrl` | 0 | 83 |
| `category.label` | 0 | 83 |
| `category.code` | 0 | 83 |
| `language.label` | 0 | 83 |
| `language.code` | 0 | 83 |
| `format.label` | 0 | 83 |
| `format.code` | 0 | 83 |
| `tags` | 0 | 83 |
| `readingMinutes` | 0 | 83 |
| `wordCount` | 0 | 83 |
| `metrics.likes` | 0 | 83 |
| `metrics.bookmarks` | 0 | 83 |
| `metrics.views` | 0 | 83 |
| `originalPostUrl` | 0 | 83 |
| `mediaUrls` | 10 | 73 |
| `coverImageUrl` | 26 | 57 |
| `reading.html` | 0 | 83 |
| `reading.text` | 0 | 83 |
| `reading.markdown` | 0 | 83 |
| `reading.toc` | 3 | 80 |
| `reading.headings` | 3 | 80 |
| `original.text` | 0 | 83 |
| `original.html` | 56 | 27 |
| `summary.tldr` | 0 | 83 |
| `summary.keyPoints` | 0 | 83 |
| `summary.takeaways` | 0 | 83 |
| `actionChecklist.items` | 0 | 83 |
| `resources.api.tools` | 11 | 72 |
| `resources.api.links` | 5 | 78 |
| `related.relatedPicksSlugs` | 1 | 82 |
| `related.moreFromAuthorSlugs` | 50 | 33 |

> 说明：`original.html` 仅在站点提供 `renderedOriginalHtml` 时非空（原帖为富文本 HTML 的条目）；其余条目「原帖原文」是纯文本面板（`original.text` + `original.dom.text`，`original.dom.kind="plain-text"`）。`coverImageUrl` 为空表示原帖无媒体封面。所有缺失均为站点未提供，未做任何编造。

## 4. 正文数据量

- **原始 JSON 文件**：22.51 MB (23,600,732 B)
- **清理后的中文精读 HTML**：合计 1.04 MB (1,091,503 B) / 83 篇；单篇平均 13,150.6 B，最小 1,260 B，最大 88,231 B，中位 8,813 B
- **中文精读纯文本**：合计 368,379 字符（篇均 4,438.3，最短 386，最长 31,743）
- **中文精读 Markdown 原文（readingMdZh）**：合计 405,431 字符
- **原帖原文（originalText）**：合计 927,392 字符（篇均 11,173.4，最短 357，最长 52,980）
- **原帖原文富文本 HTML（renderedOriginalHtml，已清理）**：27 篇提供；合计 688.6 KB (705,165 B)
- 正文 HTML 结构合计：标题 867 个、段落 2256 个、列表 572 个、引用 165 个、表格 13 个、代码块 60 个、行内代码 1500 个、链接 1124 个、图片 100 个
- 含表格条目 6，含代码块条目 7，含引用条目 33，含正文内嵌图条目 11，带封面条目 57，带相册条目 33
- 带 TL;DR + 要点 83 篇；带可落地行动清单 83 篇；带工具/链接资源 81 篇；带相关推荐 82 篇；带标签 83 篇
- 相关推荐 slug：去重后 48 个，其中在 83 条目录内 48 个、目录外（推荐了未收录/已下线精选）0 个

## 5. 质量校验明细

| 检查项 | 结果 | 证据 |
|---|---|---|
| list.total == 83 | ✅ | total=83 |
| list page counts == [24,24,24,11] | ✅ | pageCounts=[24,24,24,11] |
| list pages == 4 | ✅ | pages=4 |
| 83 unique slugs | ✅ | count=83, unique=83 |
| DOM card slugs == serverFn payload slugs on every page | ✅ | [{"page":1,"dom":24,"api":24,"match":true},{"page":2,"dom":24,"api":24,"match":true},{"page":3,"dom":24,"api":24,"match":true},{"page":4,"dom":11,"api":11,"match":true}] |
| all details HTTP 200 | ✅ | 83/83 |
| detail title non-empty for all | ✅ | missing=0  |
| detail author non-empty for all | ✅ | missing=0  |
| detail reading body non-empty for all | ✅ | missing=0  |
| detail original-post body non-empty for all | ✅ | missing=0  |
| detail loader slug == list slug for all | ✅ | 83/83 |
| list title == detail h1 for all | ✅ | mismatches=0 [] |
| canonical URL == list detailUrl for all | ✅ | mismatches=0 [] |
| originalPostUrl consistent list vs detail | ✅ | 83/83 |
| 原帖原文 tab captured visible panel for all | ✅ | 83/83 |
| reading HTML sanitized (no script/style/iframe/event attrs/javascript:) | ✅ | regex scan over all sanitized reading HTML |
| JSON-LD parsed for all details | ✅ | 83/83 |
| category counts match page filter labels (incl. 出海综合=0) | ✅ | [{"label":"SEO 与获客","expected":37,"actual":37,"pass":true},{"label":"定价与变现","expected":16,"actual":16,"pass":true},{"label":"冷启动与发布","expected":12,"actual":12,"pass":true},{"label":"产品与技术","expected":12,"actual":12,"pass":true},{"label":"独立开发复盘","expected":1,"actual":1,"pass":true},{"label":"踩坑与避雷", |
| API categoryCounts maps onto DOM labels | ✅ | {"SEO 与获客":37,"独立开发复盘":1,"冷启动与发布":12,"定价与变现":16,"踩坑与避雷":5,"产品与技术":12} |
| detail category distribution == list distribution | ✅ | {"detailCatDist":{"产品与技术":12,"SEO 与获客":37,"冷启动与发布":12,"定价与变现":16,"踩坑与避雷":5,"独立开发复盘":1},"listCodeCat":{"产品与技术":12,"SEO 与获客":37,"冷启动与发布":12,"定价与变现":16,"踩坑与避雷":5,"独立开发复盘":1}} |
| detail language distribution == list distribution | ✅ | {"detailLangDist":{"en":40,"zh":43},"listCodeLang":{"en":40,"zh":43}} |
| detail format distribution == list distribution | ✅ | {"detailFormatDist":{"article":58,"thread":4,"post":21},"listCodeFormat":{"article":58,"thread":4,"post":21}} |

- 乱码扫描：未发现 `Ã.` / `â€` / `�` 等典型乱码。

## 6. 已知站点特性 / 抓取要点

- 列表页是 TanStack Start + React 的 SSR 客户端翻页页；初始 SSR HTML 直接渲染 24 张 `[data-testid="pick-card"]` 卡片，底部显示「第 1 / 4 页」。
- 点击「下一页」时页面 URL 不变（仍是 `/picks`），React 通过 `GET https://dollardance.app/_serverFn/<hash>?payload=<urlencoded JSON>` 拉取下一页；payload 形如 `{"category":undefined,"language":"all","format":"all","search":undefined,"sort":"latest","page":N,"limit":24}`。`<hash>` 是构建产物哈希，重新部署可能变化，因此脚本不硬编码接口，而是点击按钮并捕获真实响应。
- 翻页接口响应是 TanStack TSR 序列化 JSON（`x-tss-serialized: true`），节点类型实测只有 `t=0` number、`t=1` string、`t=2` special（s:0 null / s:1 undefined / s:2 true / s:3 false）、`t=9` array、`t=10` object；脚本内置 `decodeTsr()` 解码，无引用节点。
- 踩坑：点击翻页后 `window.__TSR_ROUTER__.state.matches[last].loaderData` 仍停留在第 1 页的旧快照（store 也未更新），但 DOM 已替换成新页；因此第 2–4 页的原始数据必须从 `_serverFn` 响应解码，不能读客户端 router state。第 1 页可以直接从 SSR router state 读 loaderData。
- 列表接口每页返回 `{items,total,totalPublished,page,limit,totalPages,categoryCounts,featuredAuthors}`；`total=totalPublished=83`、`totalPages=4`、`limit=24`。每项 `items[i]` 含完整字段：id、tweetId、slug、sourceUrl、language、contentFormat、category、titleZh、tldrZh、keyPoints、takeaways、tags、mentionedDomains、mediaUrls、metrics{likes,retweets,replies,bookmarks,views}、valueScore、outboundClicks、featured、tweetPublishedAtIso、createdAtIso、author{id,handle,displayName,avatarUrl,bio,profileUrl,language,followersCount,isVerified}。
- 列表卡片 DOM 字段：`[data-testid="pick-card"]` → h2 标题、核心总结 p、要点 ul>li、#标签 span、日期 span「YYYY/MM/DD」、语言/形式标签、徽章「精选」「分类」、互动计数 span[title=点赞/书签/转发]、`data-testid="pick-author-x-link"`（作者 X 主页）、`data-testid="pick-source-x-link"`（原帖）、`/picks/<slug>` 精读链接。卡片不展示封面/媒体缩略图：`cardMediaImageUrls` 全为空；76 张卡片的唯一 `<img>` 是 `[data-slot="avatar"]` 里的作者头像（`avatarImg`，7 张无头像用首字母 fallback `avatarFallback`），`cardImageUrls` 即这些头像 URL。
- 语言显示标签：`中文原帖`（code=zh）/`英文精读`（code=en）；形式标签：`X 长文`（article）/`长帖串联`（thread）/`单帖精选`（post）；分类 code→标签：growth_seo→SEO 与获客、monetization→定价与变现、launch_story→冷启动与发布、product_build→产品与技术、indie_mindset→独立开发复盘、pitfalls→踩坑与避雷；「出海综合」在筛选栏显示但无计数、接口 categoryCounts 无此 key，实际 0 条。
- 列表卡片互动计数是舍入显示（如 1.2K / 2.1K）；接口与详情页 `loaderData.metrics` 提供精确整数，同时详情页头部展示带 title（原帖点赞/原帖书签/原帖转发）的显示值，两者都保留。列表卡片只显示点赞/书签/转发；浏览 views 与回复 replies 仅接口/详情提供。
- 列表卡片只预览 2 条要点（83 条卡片 DOM 的 `list.bullets` 均为 2 条），完整要点为 4–6 条，取自详情页「核心速览」DOM（`detail.summary.keyPoints`，纯文本）与 loaderData.keyPoints（`summary.keyPointsApi`，保留 `**加粗**` Markdown 标记）。卡片摘要与详情 `tldrZh` 83/83 完全一致。
- 详情页 `/picks/<slug>` 为 SSR，HTTP 200；`<link rel="canonical">` 指向自身；包含 `application/ld+json`（@type=Article，headline、description、inLanguage、url、isAccessibleForFree、image、datePublished、dateModified、author/publisher 为 DollarDance 机构而非博主）。页面 `<title>` 形如「标题 | 出海精选 · DollarDance 出海赚美元」。
- 详情页 SSR 的 `window.__TSR_ROUTER__.state.matches[last].loaderData` 直接包含完整原始 pick 对象：id、tweetId、slug、sourceUrl、language、contentFormat、category、titleZh、tldrZh、keyPoints、takeaways、tags、mentionedDomains、mediaUrls、metrics、valueScore、outboundClicks、featured、tweetPublishedAtIso、createdAtIso、author、readingMdZh、renderedReadingHtml、renderedOriginalHtml、originalText、toc[{id,text,level}]、readingStats{charCount,readTimeMinutes}、inlineImageUrls、coverImageUrl、galleryImageUrls、allLightboxUrls、extractedResources{tools,links}、updatedAtIso、moreFromAuthor、relatedPicks、matchedRadarSites。脚本整对象保存在每条 `detail.rawLoader`，未裁剪。
- 阅读 Tab 名称与语言相关：英文原帖（英文精读）显示「中文精读」，中文原帖显示「精读正文」（43 条 zh→精读正文、40 条 en→中文精读）；另一个 Tab 固定为「原帖原文」。点击「原帖原文」不发新网络请求（内容已随 SSR 下发）：若 `renderedOriginalHtml` 非空（27 条）则渲染为 `.prose.dd-article-prose` HTML；否则渲染为 `.whitespace-pre-wrap` 纯文本面板（`originalText`，56 条）。脚本逐条真实点击并校验面板非空。
- 详情页头部：分类徽章、可选「编辑精选」徽章（对应 loaderData.featured）、「语言 · 形式」行、h1 标题、作者名+日期「发布于 YYYY/MM/DD」+「约 X 字」+「约 N 分钟阅读」+ 原帖点赞/书签/转发显示值。`readingStats.charCount` 是中文精读字数，`readTimeMinutes` 是预计阅读分钟。
- 详情页主体顺序：头部 → 核心速览 `[data-testid="pick-core-summary"]`（`tldrZh` + `keyPoints` 列表 + 「收起要点」）→ 封面/相册图 → Tab 切换 +「目录 (N)」→ 中文精读 / 原帖原文 → 可落地行动清单 `[data-testid="pick-action-checklist"]`（`takeaways`）→ 文中提到的工具与链接 `[data-testid="pick-resources-section"]`（`extractedResources`）→ 读者评价（有帮助/一般/没帮助，未登录时按钮 disabled）→ 版权来源 footer（原帖归原博主、联系邮箱 mailto）→ 底部相关推荐 `[data-testid="pick-bottom-related"]`（「@handle 的其他精选」`moreFromAuthor` + 「同类出海经验推荐」`relatedPicks`）→ 右侧栏 `[data-testid="pick-right-rail"]`（作者头像/名/@handle/关注者数/简介/X 关注链接/查看全部收录 + 文章目录 + 阅读进度）。
- 相关推荐 slug 理论上可能指向未收录精选；本次 83 条采集到的去重相关 slug 全部落在 83 条目录内（relatedPicks 328 次引用、moreFromAuthor 62 次引用；`relatedPicks` 有 1 条为空，`moreFromAuthor` 有 50 条为空）。原样保留 loaderData 的推荐对象。
- 页面右下角有「沉浸/返回顶部」浮层按钮；无懒加载正文——中文精读、目录、要点、资源均已在初始 DOM 中。

## 7. 产物文件

| 文件 | 大小 | 内容 |
|---|---|---|
| `research/dollardance-picks/dollardance-picks.raw.json` | 22.51 MB (23,600,732 B) | 完整原始结构化数据：sourceUrl、scrapedAt、列表4页原始 loaderData、83 条列表卡片+接口原值、83 条详情 DOM 提取+清理 HTML+原始 loaderData |
| `research/dollardance-picks/validation.json` | 9.5 KB (9,724 B) | 机器校验结果、分布、缺失统计、数据量、相关推荐分析 |
| `research/dollardance-picks/SUMMARY.md` | 18.3 KB (18,721 B) | 本摘要 |
| `research/dollardance-picks/gitnexus-data-log.md` | 2.9 KB (2,982 B) | gitnexus 调用与结论记录 |
| `scripts/scrape-dollardance-picks.mjs` | 92.7 KB (94,914 B) | 可复现 Playwright 爬虫 |
| `research/dollardance-picks/screenshots/list-page-1.png` | 243.8 KB (249,644 B) | 列表页截图（证据） |
| `research/dollardance-picks/screenshots/list-page-2.png` | 195.8 KB (200,498 B) | 列表页截图（证据） |
| `research/dollardance-picks/screenshots/list-page-3.png` | 200.1 KB (204,949 B) | 列表页截图（证据） |
| `research/dollardance-picks/screenshots/list-page-4.png` | 138.5 KB (141,842 B) | 列表页截图（证据） |

## 8. 复跑命令

```bash
cd "/Users/sockstack/Documents/code/cloudflare-workers-bbs-Nexus"
node scripts/scrape-dollardance-picks.mjs --screenshots
# 仅重跑指定 slug（调试）：
# ONLY_SLUGS="addyosmani-04760171" node scripts/scrape-dollardance-picks.mjs
# 可选环境变量：CONCURRENCY=3 DELAY_MS=120 MAX_ATTEMPTS=3 PLAYWRIGHT_PATH=... CHROME_PATH=... OUT_DIR=...
```

> 脚本不依赖 npm 包；使用本机 `/Users/sockstack/node_modules/playwright` 与本机 Chrome `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`。每次运行会重新走一遍真实点击翻页 + 逐条详情页打开 + 点击「原帖原文」Tab，并覆盖生成 raw JSON / validation.json / SUMMARY.md。
