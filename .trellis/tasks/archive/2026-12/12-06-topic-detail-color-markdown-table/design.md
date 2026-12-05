# 设计：Markdown 表格渲染 + 详情配色

## 影响面（GitNexus / codegraph）

| 符号 | 文件 | 风险 | 直接依赖 | 说明 |
|---|---|---|---|---|
| `renderMarkdown` | `src/lib/markdown.ts:42` | MEDIUM | `db.ts:318/358/1149/1259`、`api.ts:192`、`home.ts:151` | 6 个直接调用点，输出只增不减（表格 → `<table>`），不改变其他块级输出 |
| `plainText` / `excerptOf` | `src/lib/utils.ts:181/191` | 低（未入图） | `db.ts:328/1150/1281`、`views/admin.ts:325`、`views/pages.ts:427/470` | 只追加表格标记剥离，普通文本输出不变 |
| `topicPage` | `src/views/pages.ts:231` | LOW | `routes/topic.ts` | 本次不改结构，只依赖 CSS 与渲染输出 |
| `composePage` / `editPage` | `src/views/pages.ts:756/857` | LOW | `routes/topic.ts` | 工具栏各加一个按钮，签名不变 |
| `.article-body:target .md` / `.comment:target` | `public/app.css` | 纯样式 | — | 去掉整块底色 |
| `.md blockquote` | `public/app.css:2424` | 纯样式 | — | 去实底，改左竖线 |

`renderMarkdown` 是 MEDIUM 而不是 HIGH：所有调用方都只是把返回值塞进模板 / JSON，没有下游解析；表格块新立于现有 token 序列（`@@CB` / `@@IC` 占位），不会与现有块互相吞并。

## 1. 渲染器：表格如何接入现有流水线

现有流程：

```
原文 → 抽代码块到 codeBlocks[]（占位 @@CBn@@）
     → 抽行内代码到 inlineCodes[]（占位 @@ICn@@）
     → escapeHtml
     → 逐行状态机（段落/引用/列表/标题/hr）
     → 回填 @@ICn@@
```

表格插在**逐行状态机内部**，作为与列表 / 引用平级的块类型：

```ts
function isTableSeparator(line: string): boolean          // 只由 - : | 空白组成，且含 - 与 |
function splitRow(line: string): string[]                  // 按未转义的 | 切分，去首尾空项
function isTableStart(headerLine, nextLine): boolean       // 下一行是分隔行 && 列数一致 && 表头含 |
```

状态机新增 `let table: { align: string[]; header: string[]; rows: string[][] } | null`，以及 `flushTable()`。循环里：

1. 若当前行不是表格行且 `table` 存在 → `flushTable()`（和 `flushList` 一样，任何其他块开始前先结算）。
2. 若 `table` 为空且 `isTableStart(line, next)` → 取 `next` 为分隔行，建表，`i += 2` 跳过两行。
3. 若 `table` 非空且 `line` 含 `|` → 解析为表体行，按表头列数截断 / 补 `''`。
4. 否则落到原有分支。

产出：

```html
<div class="table-wrap"><table class="md-table">
<thead><tr><th>a</th><th style="text-align:center">b</th></tr></thead>
<tbody><tr><td>1</td><td style="text-align:center">2</td></tr></tbody>
</table></div>
```

- 单元格内容走 `inline()`（与 `<li>` 一致），因此单元格内的粗体 / 链接 / 行内代码天然可用。
- 对齐用 `style="text-align:…"`：CSP 已允许 `style-src 'unsafe-inline'`，且比每个对齐组合一个 class 更短。
- 代码块占位行 `@@CBi@@` 不含 `|`，不会误入表体；表体内的行内代码占位 `@@ICi@@` 在单元格文本里，回填阶段统一替换，顺序无关。
- `\|` 在切分阶段转成哨兵字符，`inline()` 之前再还原成 `|`。

**为什么不用「表头行必须含 `|`」以外更宽松的判断**：`---` 分隔线、`- item | note` 这类列表项都含 `|`，必须用分隔行 + 列数一致双重约束才安全。

## 2. `plainText`

表格语法产生的三类噪声：行首尾 `|`、分隔行 `|---|`、行列之间的 `|`。

在现有 `.replace(/[#>*_~`\-]+/g, ' ')` 之前加一步：删掉「只由 `-: |` 空白组成」的行，再把剩余 `|` 换成空格。这样普通文本（含代码里的 `a | b` 会被误伤？——不会，代码块已在第一步整体删除）不受影响。

## 3. 老数据回填

`scripts/markdown-backfill.mjs`：

```js
// 1. 用 esbuild 把 src/lib/markdown.ts 打成临时 ESM（项目已有 esbuild 依赖，零新增）
// 2. 查 posts / messages 中 content LIKE '%|---%' 或 '%|:--%' 的未删除行
// 3. 逐行 renderMarkdown(content)，与 content_html 不同则 UPDATE
// 4. --dry-run 只打印将要更新的 id 与前后差异摘要
```

- 只跑命中行，**不做全量重渲染**：其他帖子的人工排版 / 老版本差异不会被顺手改掉。
- 回填后可 `npm run search:reindex -- --remote` 重建 FTS（正文索引来自 `content`，本次不改 content，实际不必跑，但脚本说明里写明）。
- 幂等：重复执行第二次应 0 行更新。

## 4. 编辑器工具栏

`composePage` / `editPage` 各加一个按钮：

```html
<button type="button" class="tool-btn" data-markdown="table" title="表格" aria-label="表格">${icon('table', 15)}</button>
```

`ICONS` 增 `table` 路径。`public/app.js` 的 `data-markdown` 分支增 `table`：

```
插入 "\n| 列 1 | 列 2 |\n| --- | --- |\n|  |  |\n"，
滚动条不跳、光标落在第一行第一格内容前（"| " 之后）。
```

## 5. 详情配色

| 位置 | 现状 | 改法 |
|---|---|---|
| `.article-body:target .md` | primary 5% 整块底 + 12px 外扩阴影 | 去掉 `background` / `box-shadow`；改 `border-left: 2px solid var(--primary)` + `padding-left: 14px`（深色下同色仍可见） |
| `.comment:target` | 同款整块底 | 同上，竖线 + 轻微 padding，不做背景 |
| `.md blockquote` | `background: var(--surface-2)` 实底 | 去背景，保留 `border-left: 3px solid var(--border-strong)`，文字 `--text-2` |
| `.md-table` | 无 | 新样式：见下 |

```css
.md .table-wrap { margin: 0 0 16px; overflow-x: auto; -webkit-overflow-scrolling: touch; }
.md .md-table { width: 100%; border-collapse: collapse; font-size: 0.92em; border: 1px solid var(--border); border-radius: 10px; overflow: hidden; }
.md .md-table th, .md .md-table td { padding: 8px 12px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: top; }
.md .md-table thead th { background: var(--surface-2); font-weight: 600; font-size: 0.95em; color: var(--text); }
.md .md-table tbody tr:last-child td { border-bottom: 0; }
.md .md-table tbody tr:nth-child(even) td { background: color-mix(in srgb, var(--surface-2) 45%, transparent); }
```

- 全部走主题变量，深浅色自动适配。
- 表头底色是「表头」这一局部语义，不是正文底色，符合「正文不设默认背景」。
- 斑马纹用 45% 透明度，深色下不会变成两条亮带（已按现有 `--surface-2` 深色值 #232119 核算）。

## 6. 验证

| 层 | 手段 |
|---|---|
| 渲染器 | `npx esbuild` 打包后跑 node 脚本，断言 `<table` / 对齐样式 / 列数不一致 / `\|` 转义 / 表格后接段落 |
| 预览 API | 本地 `POST /api/preview`（带浏览器 UA + `_csrf`） |
| 详情页 | 本地 `wrangler dev --port 8795` + CDP 截图（`/tmp/shot.cjs`），浅色 / 深色 / 390px |
| 回填 | 先 `--dry-run` 看命中 id，再 `--remote` 实跑，重复跑应为 0 行 |
| 回归 | `npm run typecheck`；`detect_changes()` 确认只动了预期符号 |

## 7. 回滚

- 渲染器 / 样式：单 commit revert 即可。
- 回填：`content` 未改动，回填只写 `content_html`。若需回滚，用备份 SQL 恢复该列（脚本执行前导出一份 `id, content_html` 到 /tmp）。
