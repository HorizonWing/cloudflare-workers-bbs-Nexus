# Markdown 支持 ```chart 图表块

## Goal

让帖子 / 楼层 / 私信里的 ` ```chart ` 代码块（内容是 JSON）渲染成图表，而不是原始 JSON 代码。

## Requirements

### 语法

````
```chart
{"type":"line","title":"标题","x":["2025-11","2025-12"],"series":[{"name":"A","data":[1,2]},{"name":"B","data":[3,4],"axis":"right"}]}
```
````

- `type`：`line` | `bar`（至少支持 `line`，示例数据是折线）
- `title`：可选，图表标题
- `x`：类目标签数组
- `series[].name`：图例名称
- `series[].data`：数值数组，与 `x` 等长
- `series[].axis`：`"right"` 时挂右侧独立纵轴（示例里 170~590 与 60500 量级差两个数量级，必须双轴）

### 渲染约束

- **零依赖、零 CDN**：CSP 为 `script-src 'self'`，图表渲染器写进 `public/app.js`，用原生 SVG 绘制。
- **服务端只输出占位**：`renderMarkdown` 输出 `<figure class="md-chart" data-chart="…">` + 标题 + `<noscript>` 原始 JSON 兜底；SVG 由 `app.js` 在浏览器里绘制。
  - 原因：`content_html` 写入即固化，样式/算法迭代不应要求反复回填。
- **安全**：JSON 进 HTML 属性前必须 `escapeHtml`；客户端 `JSON.parse` 失败时降级为普通代码块外观，不抛错。
- **校验**：服务端解析失败 / 结构不合法 / 数据过大时，降级为原来的代码块渲染（用户至少能看到原文）。
- **主题自适应**：所有颜色走 CSS 变量，浅色 / 深色模式自动切换，不重新渲染。
- **响应式**：按容器宽度绘制，`ResizeObserver` 防抖重绘；窄屏图例换行、x 轴标签抽稀。
- **无障碍**：`<svg role="img">` + `<title>/<desc>`；每个数据点原生 `<title>` 悬停提示。
- **摘要出口**：`plainText()` 已过滤 ``` 代码块，图表 JSON 不会进摘要；搜索 snippet 需要同样剔除 ```chart 块。

### 回填

`scripts/markdown-backfill.mjs` 目前只认表格语法。需扩展为同时识别 ` ```chart `：content 含 chart 块且 `content_html` 不含 `md-chart` 的行重新渲染。脚本幂等。

## Acceptance Criteria

- [ ] 示例 JSON 能在主题详情页渲染成双轴折线图，含标题、图例、网格、x 轴标签、左右纵轴刻度
- [ ] 浅色 / 深色模式切换后图表颜色跟随，不需要刷新
- [ ] 浏览器缩窄到手机宽度时图表自适应，无横向溢出
- [ ] 非法 JSON / 非 chart 的代码块仍按原样显示为代码块，不影响其他 Markdown 块
- [ ] 编辑器实时预览（`/api/preview` → `.preview-box`）同样渲染图表
- [ ] JSON 中的 `"` `<` `&` 不会破坏页面结构（XSS 回归）
- [ ] `npm run typecheck` 通过
- [ ] `npm run md:backfill -- --dry-run` 能识别历史 chart 块（本地库没有则为 0 行）

## Out of Scope

- 饼图 / 堆叠柱状图 / 面积图等更多图表类型（结构上留扩展位，本次只做 line + bar）
- 图表数据从接口动态拉取
- 图表导出 PNG / CSV
