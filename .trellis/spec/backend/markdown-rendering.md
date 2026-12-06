# Markdown 渲染与 content_html 固化

> 本文档记录本项目自研 Markdown 渲染链路的**实际约定**，不是理想设计。

---

## 1. 唯一渲染入口

`src/lib/markdown.ts` 的 `renderMarkdown(input)` 是唯一的 Markdown → HTML 实现。

- 内核：**marked**（`gfm: true`、`breaks: true`）+ **sanitize-html** 输出过滤。
- 支持的块：标题、段落、引用、有序/无序列表、代码块、分割线、表格（GFM）、` ```chart `。
- 支持的行内语法：粗体、斜体、删除线、行内代码、图片、链接、自动链接、@提及。
- 标题层级：渲染时已整体 +1（正文从 h2 起），`normalizeHeadingLevels()` 再兜底「不跳级」。
- 正文里的原始 HTML（`<script>`、`<div>`…）一律按字面文本展示，不透传。

**禁止**：
- 直接拼接未转义的原始文本进 HTML。
- 在 `renderMarkdown` 之外另写 Markdown 解析。
- 跳过 `sanitize-html` 直接把 marked 输出插进页面（marked 官方声明不做 XSS 过滤，
  DOMPurify 需要 DOM，Workers 上不可用）。
- 新增标签/属性时忘了同步 `SANITIZE_OPTIONS` 白名单 —— sanitize-html 默认丢弃不在白名单里的标签。

## 2. content_html 是「读时自愈缓存」

写入路径（`src/lib/db.ts`）仍会在插入/更新时调用 `renderMarkdown` 并存储结果，**同时写入 `renderer_version = RENDERER_VERSION`**：

| 函数 | 列 |
|---|---|
| `createTopic` / `createPost` / `editPost` | `posts.content_html` + `posts.renderer_version` |
| `sendMessage` | `messages.body_html` + `messages.renderer_version` |

读路径走 `src/lib/render-cache.ts` 的 `renderCached()`：

1. `renderer_version === RENDERER_VERSION` 且已有 HTML → 直接用；
2. 版本不一致 → `renderMarkdown(content)` 现算，并 `ctx.exec.waitUntil(UPDATE …)` 回写；
3. 现算抛错 → 回退旧 HTML 并 `console.warn`，**绝不出空白**。

**因此：修改渲染器的唯一动作是 bump `RENDERER_VERSION` 并部署，不需要批量迁移。**
（并发首访会重复写同样内容，幂等无害。）

`scripts/markdown-backfill.mjs` 已降级为**可选预热**：按 `renderer_version != current` 扫描，提前刷好存量行，让首访少付一次渲染。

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

- 由 marked 的 GFM 表格实现负责识别；当前不再有手写判定逻辑。
- 对齐用 `style="text-align:…"`（sanitize 白名单只允许这三个值）。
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
