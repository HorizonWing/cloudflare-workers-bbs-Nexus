# Markdown 渲染与 content_html 固化

> 本文档记录本项目自研 Markdown 渲染链路的**实际约定**，不是理想设计。

---

## 1. 唯一渲染入口

`src/lib/markdown.ts` 的 `renderMarkdown(input)` 是唯一的 Markdown → HTML 实现（零依赖）。

- 策略：先整体 `escapeHtml`，再生成标签；只允许 `http(s)` 与站内 `/` 链接。
- 支持的块：标题（自动从 h2 起、不跳级）、段落、引用、有序/无序列表、代码块、分割线、**表格**。
- 支持的行内语法：粗体、斜体、删除线、行内代码、图片、链接、自动链接、@提及。

**禁止**：直接拼接未转义的原始文本进 HTML；引入第三方 Markdown 库。

## 2. content_html 是写入时固化的

写入路径（`src/lib/db.ts`）在插入/更新时就调用 `renderMarkdown` 并把结果存进 `posts.content_html` / `messages.body_html`：

| 函数 | 列 |
|---|---|
| `createTopic` / `createPost` / `editPost` | `posts.content_html` |
| `sendMessage` | `messages.body_html` |

**因此：修改渲染器语法只影响之后的新内容。**

**约定**：任何改变 `renderMarkdown` 输出的改动，必须同步执行

```bash
npm run md:backfill -- --dry-run     # 先看命中行
npm run md:backfill -- --remote      # 再实跑
```

脚本 `scripts/markdown-backfill.mjs` 只处理「content 含目标语法、content_html 还没有对应标签」的行，幂等；重复执行应为 0 行。

注意：生产 `posts.content` 存在 **CRLF** 换行（编辑器粘贴），逐行判断必须先 `split(/\r?\n/)`。

## 3. 摘要 / 纯文本出口也必须同步清理

Markdown 语法进入摘要层会变成噪声（`| 步骤 |`、`--- | ---`）。

| 出口 | 函数 | 处理 |
|---|---|---|
| 列表摘要、JSON-LD `text` | `plainText()` / `excerptOf()`（`src/lib/utils.ts`） | 删分隔行、`|` → 空格 |
| 搜索结果 snippet | `formatSnippet()`（`src/lib/search.ts`） | `|` → 空格、去掉 `---`/`:--:` 分隔片段 |
| 私信预览 | `excerptOf()` | 同上 |

新增摘要出口时，同样需要过一遍表格噪声，否则列表里会出现竖线。

## 4. 表格输出契约

```html
<div class="table-wrap"><table class="md-table">
  <thead><tr><th style="text-align:center">…</th></tr></thead>
  <tbody><tr><td>…</td></tr></tbody>
</table></div>
```

- 表头行必须同时满足：不含列表/引用/标题前缀、含 `|`、下一行是分隔行、列数一致。少一个条件就会把 `- a | b` 或 `标题\n---` 误判成表格。
- 单元格数量按表头对齐（多截断、少补空）。
- 样式全走主题变量（`--border`、`--surface-2`、`--surface-3`），窄屏靠 `.table-wrap` 横向滚动；`min-width: 320px` 保证手机上不会被压扁。

## 5. 详情正文不设底色

阅读区的层级靠字号 / 行距 / 分隔线建立，**不铺整块背景**：

- `.article-body`、`.comment` 本身透明。
- `:target` 落点提示用 2px 左竖线 + 成对抵消的 padding/margin，不用 `background` / 大阴影。
- 引用块只有左竖线，没有实底。
- 允许的局部底色：行内代码（`--surface-3`）、代码块（`--code-bg`）、表头（`--surface-3`）、斑马行（`--surface-2` 45%）。

## 6. 图表块（```chart）

````
```chart
{"type":"line","title":"标题","x":["2025-11","2025-12"],
 "series":[{"name":"A","data":[1,2]},{"name":"B","data":[3,4],"axis":"right"}]}
```
````

| 字段 | 必填 | 说明 |
|---|---|---|
| `type` | 是 | `line` \| `bar` |
| `title` | 否 | ≤120 字符 |
| `x` | 是 | 类目标签数组，≤240 项 |
| `series[].name` | 否 | 图例名，≤60 字符 |
| `series[].data` | 是 | 与 `x` 等长；非数字项视为断点（折线断开 / 该柱不画） |
| `series[].axis` | 否 | `"right"` 时用右侧独立纵轴 |

**服务端只做校验 + 占位，不生成 SVG**：

```html
<figure class="md-chart" data-chart="<转义后的规范化 JSON>">
  <figcaption class="md-chart-title">…</figcaption>
  <div class="md-chart-canvas" role="img" aria-label="…"></div>
  <noscript><pre class="code-block" data-lang="chart"><code>…</code></pre></noscript>
</figure>
```

理由：`content_html` 写入即固化（见 §2）。若把 SVG 画进 HTML，图表样式/算法每次迭代都要回填全部历史数据；占位 + 客户端绘制让历史内容自动跟随。**禁止**在服务端输出 `<script>` 或内联事件。

- 校验失败（非法 JSON / `type` 不支持 / `x` 与 `data` 长度不符 / 无任何数值 / 超限）→ `renderChartBlock` 返回 `null`，回落普通代码块，原文可见。
- 上限：JSON ≤ 20 KB、`x` ≤ 240 点、`series` ≤ 8 条。
- 客户端：`public/app.js` 的 `renderChart()`，原生 SVG，零依赖（CSP `script-src 'self'`）。
- 颜色只用 `--chart-1…6` / `--border` / `--text-3` 等变量，深浅色切换无需重绘。
- 重绘触发：首次加载、`window.resize`（80 ms 防抖）、`ResizeObserver`、`preview-box` 的 `MutationObserver`、预览按钮回调。`data-chart-width` + `data-chart-ready` 避免重复绘制。
- CSS 选择器是 `.md-chart`（**不带 `.md` 前缀**），私信气泡 `body_html` 里也能命中。
- 摘要出口：`plainText()` 删除 ``` 代码块已覆盖；`formatSnippet()` 额外整块剔除 ```chart（fence 可能被截断，允许无结尾）。
- 回填：`scripts/markdown-backfill.mjs` 同时筛「表格」与「```chart 且 content_html 不含 `md-chart`」。
