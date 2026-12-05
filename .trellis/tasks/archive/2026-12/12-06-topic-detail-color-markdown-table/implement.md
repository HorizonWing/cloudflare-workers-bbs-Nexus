# 实施计划：Markdown 表格 + 详情配色

## 前置

- 本地 dev：`npx wrangler dev --port 8795 --local`（已起，日志 `/tmp/wdev.log`）；同一 `.wrangler` 状态不能双开。
- 请求必须带浏览器 UA（botguard 否则 "Forbidden"）。
- 截图：`node /tmp/shot.cjs <url> <out.png> light|dark <width> <full>`（已内建 UA override）。
- 本地 D1：`.wrangler/state/v3/d1/miniflare-D1DatabaseObject/de1f68911a6e1b34c5742c8bc0f3ab4dafc6cf5379201c52a41963bc4f29d986.sqlite`。
- 生产：`npx wrangler d1 execute cf-bbs --remote`（可用）。

## 步骤

### 1. 渲染器（`src/lib/markdown.ts`）
- [x] 加 `splitRow()` / `isTableSeparator()` / `alignOf()` 小工具（内部函数，不导出）。
- [x] 状态机加 `table` 状态与 `flushTable()`；所有既有 `flush*` 调用点前补 `flushTable()`。
- [x] 循环里识别表头 + 分隔行，收集表体，缺列补齐。
- [x] 单元格走 `inline()`；`\|` 用哨兵字符往返。
- [x] 更新文件头注释的支持列表（加「表格」）。

### 2. 纯文本（`src/lib/utils.ts`）
- [x] `plainText()` 增：删除纯分隔行、把 `|` 换空格。

### 3. 工具栏（`src/views/pages.ts` + `src/views/ui.ts` + `src/lib/i18n.ts` + `public/app.js`）
- [x] `ICONS` 加 `table`。
- [x] i18n 加 `editor.table`（中 / 英）。
- [x] `composePage` 与 `editPage` 各加一个 `data-markdown="table"` 按钮。
- [x] `app.js` 的 `data-markdown` 分支加 `table`：插入 2×2 骨架并把光标放进第一格。

### 4. 样式（`public/app.css`）
- [x] `.article-body:target .md`：去底 / 去阴影，改左竖线。
- [x] `.comment:target`：同上。
- [x] `.md blockquote`：去 `--surface-2` 实底。
- [x] 新增 `.md .table-wrap` / `.md .md-table` 系列。
- [x] `@media (max-width: 720px)` 内确认表格不撑破，必要时补一条。

### 5. 回填脚本（`scripts/markdown-backfill.mjs`）
- [x] esbuild 打包 `src/lib/markdown.ts` → 临时 ESM。
- [x] 查询 `content LIKE '%|---%'` 的 posts / messages（未删除）。
- [x] 对比 `content_html`，差异则 UPDATE；`--dry-run` 只打印。
- [x] `package.json` 加 `md:backfill` 脚本。

### 6. 验证
- [x] 渲染器单测脚本（node + esbuild bundle）：5 个断言用例。
- [x] `npm run typecheck`。
- [x] 本地 `/api/preview` 返回 `<table`。
- [x] 本地截图：浅色 / 深色 / 390px，正文无整块底色，表格可横向滚动（7 列宽表实测页面无横向溢出）。
- [x] 本地回填 `--dry-run` → 实跑 → 重复执行 0 行（幂等）。
- [x] 生产回填：`npm run md:backfill -- --remote` 已执行（posts#5，4 张表），重复执行 0 行。
- [x] 线上验证：生产 content_html 已含 4 张表；用线上 app.css 渲染同一份 HTML，浅色/深色均正常、正文无整块底色（topic 3 为 member 可见，匿名访问会跳登录）。
- [x] `detect_changes()` 核对变更范围（仅 dockmark 渲染、搜索摘要与详情样式，risk=medium，无意外流程）。

### 7. 提交（待用户确认后执行）
- [x] 只 `git add` 本任务的 hunk（并行 agent 的 423f785 未被裹进来）。
- [x] 拆三个 commit：ce98811 表格 / 60a43d5 配色 / 2a71b97 回填脚本修复。

## 回滚点

- 每步完成即 commit 一次；渲染器与样式互相独立，可单独 revert。
- 回填前导出 `posts(id, content_html)` 到 /tmp 备份。
