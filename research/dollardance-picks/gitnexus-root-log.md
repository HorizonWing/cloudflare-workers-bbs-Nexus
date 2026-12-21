# gitnexus / GitNexus 使用记录（Lead）

仓库：`cloudflare-workers-bbs-Nexus`；所有 MCP 调用均传 `repo: "cloudflare-workers-bbs-Nexus"`。

## 索引准备

- `node .gitnexus/run.cjs analyze`：重建本地知识图谱（schema v5 / FTS 可用）。
  - 结果：2,272 nodes / 4,655 edges / 107 clusters / 181 flows；索引提交 `14a4f9f`。
- `gitnexus__list_repos`：确认仓库索引存在并检查陈旧状态。
- 首次 `query("HTTP request routing home page rendering list and detail pages")` / `query("picks collections curated links data model")` 返回空且提示 FTS 缺失；重建后重查恢复。

## 架构发现

- `query("route registration home page render HTML layout")`：命中 `route/get/dispatch`、`layout`、`homePage`、`categoriesPage` 等执行流。
- `query("sitemap static pages feed routing")`：命中 `pageHref/pagination`、`layout`、`feeds.ts` 等定义。
- `gitnexus__context(header, src/views/layout.ts)`：`header` 仅被 `layout` 直接调用，内部调用 `icon/avatar/navItem/escapeHtml`。
- `gitnexus__route_map` 因本地图查询属性 Binder 异常失败（`Cannot find property method for n`）；改用 `query/context/impact/cypher` 与源码核对。

## 修改既有符号前的影响分析

`gitnexus__impact`（方向 upstream，summaryOnly）：

- `header`（`Function:src/views/layout.ts:header`）：**CRITICAL**；1 个直接调用者（`layout`），21 个受影响符号，17 条执行流，2 个模块。
- `footer`（`Function:src/views/layout.ts:footer`）：**CRITICAL**；1 个直接调用者（`layout`），21 个受影响符号，17 条执行流，2 个模块。
- 决策：仅增加向后兼容的导航链接/页脚入口，不改变现有签名与输出语义；完成后对首页、分类、标签、主题、搜索、sitemap 等路由做回归。

## 后续

- 实现完成后运行 `gitnexus__detect_changes` 与 typecheck / 路由回归，并在此追加结果。

## 最终复核（2026-12-22）

- 再次执行 `node .gitnexus/run.cjs analyze`：增量索引成功，最终 **2,775 nodes / 5,733 edges / 134 clusters / 225 flows**；新 `src/lib/picks.ts`、`src/routes/picks.ts`、`src/views/picks.ts`、`scripts/build-picks-data.mjs` 等已进入图谱。
- `gitnexus__impact(picksListPage, upstream, summaryOnly)`：**LOW**，`impactedCount=2`，`direct=1`（`src/routes/picks.ts`），`processes_affected=0`。
- `gitnexus__context(picksListPage, src/views/picks.ts)`：确认调用 `layout/icon/escapeHtml/pickPath/formatPickDate/pickCard/featureCard/listUrl` 等，无反向污染既有模块。
- `gitnexus__detect_changes(scope="compare", base_ref="main")`：`changed_count=3`（`header`、`navItem`、`footer`），`affected_count=3`，`changed_files=4`，`risk_level=medium`；受影响流程仅 `Header → EscapeHtml`、`Header → HueOf`、`Footer → Icon`，与追加导航入口的预期一致。
- 回归：typecheck exit 0；既有首页/热门/分类/标签/关于/登录/注册/sitemap/robots/llms 状态码全部与基线一致；畸形 slug 404；sitemap 中 Picks URL 1+83 条。
- 数据/详情回归：`node scripts/build-picks-data.mjs` 严格模式输出 83 条；循环请求全部 83 个本地详情 URL 均 200，标题与 `picks-prose` 存在，清洗后正文无 script/on*/javascript。
- 最终实现与验收详见 `docs/picks-pages-delivery.md`。未执行 git commit / 部署。

## 追加：Header 菜单升级（2026-12-22）

- 再次 `gitnexus__impact(header, upstream)`：**CRITICAL**，23 个受影响符号 / 18 条流程；保留全部既有导航，仅把 `/picks` 链接升级为 `<details class="dropdown nav-menu">` mega menu，并在移动菜单追加主题子导航。
- `gitnexus__context(header)` 确认仅由 `layout` 调用。
- 增量 analyze 遇到 FTS 不一致（`file_fts missing document...`），执行 `node .gitnexus/run.cjs analyze --force` 完整重建成功：**2,786 nodes / 5,757 edges / 226 flows**。
- 最终 `detect_changes(compare main)`：`changed_count=3`（`header`、`navItem`、`footer`）、`affected_processes=3`、`risk_level=medium`，与预期一致。
- 验收：typecheck 通过；桌面菜单展开/点击外部收起/Esc/分类跳转/active 高亮、移动端 6 个主题 chips、英文文案、控制台 0 错误、无横向溢出；既有路由与 picks 路由状态码回归正常。截图：`docs/screenshots/picks/header-menu.png`、`header-menu-mobile.png`。
