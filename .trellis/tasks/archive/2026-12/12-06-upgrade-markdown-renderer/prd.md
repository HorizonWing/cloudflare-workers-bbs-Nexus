# Markdown 渲染器升级：renderer_version 自愈 + marked 内核

## Goal

按 `UPGRADE-CHECKLIST-2026-12.md` 的 Step 0 + Step 1 落地：

1. `content_html` / `body_html` 从「写入固化」改为「读时自愈缓存」——bump 渲染器版本后，
   老帖无需任何脚本即显示新渲染结果。
2. 退役 382 行手写 Markdown 解析器，换成 `marked` + `sanitize-html`，XSS 防护交给成熟库。

Step 2（Turnstile）本轮不做，等林舟提供 site key / secret key。

## Background

- 渲染入口唯一：`src/lib/markdown.ts` 的 `renderMarkdown()`，零依赖、先整体转义再生成标签。
- 写入固化点 4 处：`createTopic` / `createPost` / `editPost`（`posts.content_html`）、
  `sendMessage`（`messages.body_html`）。
- 读路径 2 处渲染已存 HTML：`pages.ts:317`（首楼）、`pages.ts:722`（楼层），
  均包一层 `normalizeHeadingLevels()`；私信 `views/messages.ts` 直接输出 `m.body_html`。
- `/api/preview` 走 `renderMarkdown()` 现算，不读库，无需改动。
- 现有 spec 写死「禁止引入第三方 Markdown 库」，本次升级后必须改写该约定。

## Requirements

### Step 0：自愈缓存

- R1 新增迁移 `migrations/0007_renderer_version.sql`：
  `ALTER TABLE posts ADD COLUMN renderer_version TEXT NOT NULL DEFAULT '';`
  `ALTER TABLE messages ADD COLUMN renderer_version TEXT NOT NULL DEFAULT '';`
- R2 `src/lib/markdown.ts` 导出 `RENDERER_VERSION` 常量。
- R3 新增读时解析入口（`src/lib/render-cache.ts`）：
  - 命中条件：`storedHtml` 非空 && `renderer_version === RENDERER_VERSION` → 直接用；
  - 未命中：`renderMarkdown(content)` 现算，再 `normalizeHeadingLevels()` 后返回；
  - 回写：`ctx.exec.waitUntil(UPDATE ... SET content_html/body_html = ?, renderer_version = ? WHERE id = ?)`
    且带 `.catch()` 吞错；
  - 现算抛错：回退旧 HTML 并 `console.warn`，绝不出空白。
- R4 写路径（`createTopic`/`createPost`/`editPost`/`sendMessage`）写入时同时写 `renderer_version = RENDERER_VERSION`。
- R5 `scripts/markdown-backfill.mjs` 语义降级为「可选预热」：按 `renderer_version != current` 扫描，
  不再是渲染器升级的必需步骤；默认值从源码常量读取，避免脚本与实现脱节。
- R6 并发首访双回写必须幂等（同内容同版本覆盖，无副作用）。

### Step 1：marked + sanitize-html

- R7 依赖：`marked`、`sanitize-html`（运行时）；`@types/sanitize-html`（dev）。
- R8 `renderMarkdown()` 改为 marked 内核：
  - `gfm: true`（表格、删除线、自动链接），`breaks: true`（保持现有单换行 → `<br>`）；
  - ```chart 块做成 marked extension，输出与现状完全一致的
    `<figure class="md-chart" data-chart="...">` 占位（JSON 校验/上限逻辑原样保留）；
  - @提及做成 marked inline extension，输出 `<a class="mention" href="/u/x">`；
  - `marked.use()` 只在模块顶层调用一次。
- R9 标题层级：marked 输出 h1–h6，`normalizeHeadingLevels()` 重写为「整体 +1 后不跳级」，
  保持正文从 h2 起、页面只有一个 h1（无障碍 heading-order）。
- R10 `sanitize-html` 过滤 marked 输出，白名单只放开当前渲染器实际产出的标签/属性：
  标签 `p br strong em del code pre a img blockquote ul ol li h2..h6 hr table thead tbody tr th td
  div figure figcaption noscript span`；属性 `class`、`href`、`src`、`alt`、`title`、`style`（仅
  `text-align`）、`data-lang`、`data-chart`、`role`、`aria-label`、`loading`、`decoding`、`target`、`rel`；
  协议白名单 `http`/`https` + 站内相对路径。
- R11 链接外链补 `target="_blank" rel="nofollow noopener noreferrer"`，图片补
  `loading="lazy" decoding="async"`（用 `transformTags` 统一加，避免依赖 marked 默认行为）。
- R12 bump `RENDERER_VERSION = 'v-marked-1'`。
- R13 输出契约不变：`.md-table`、`.table-wrap`、`.md-chart`、`.code-block` 等 class 名保持原样，
  CSS 无需改动。

## Acceptance Criteria

- [ ] `npm run typecheck` 通过。
- [ ] 本地 `wrangler dev` 下：bump `RENDERER_VERSION` 后，老帖首访即显示新渲染结果，
      刷新第二次不再触发回写（观察日志/DB）。
- [ ] XSS 样本全拦截：`<script>alert(1)</script>`、`<img src=x onerror=alert(1)>`、
      `[x](javascript:alert(1))`、`<iframe>`、畸形嵌套标签。
- [ ] topic 3（表格）与 topic 4（```chart）本地渲染与升级前一致（截图对比）。
- [ ] 私信 `body_html` 同样走自愈路径，气泡内 Markdown 正常。
- [ ] `npm run md:backfill -- --local --dry-run` 在已自愈的库上输出 0 行（幂等）。
- [ ] 迁移本地可跑：`npm run db:migrate`。
- [ ] 生产部署后 Lighthouse 四项（Performance / Accessibility / Best Practices / SEO）保持 100。
- [ ] 线上 TTFB 不回退（自愈命中只多一次字符串比较）。

## 边界

- 不动 `db.ts` 其余查询结构、不改表结构之外的列。
- 不改 `plainText()` / `excerptOf()` / `formatSnippet()` 的既有行为（它们处理 raw markdown）。
- 不改 `app.js` 的 `renderChart()`；`.md-chart` 占位契约不变。
- 不碰工作区已有的 WIP hunk（admin 帖子管理那张卡）：`admin.ts` / `views/admin.ts` /
  `views/visibility.ts` / `public/app.css` / `i18n.ts` / `views/pages.ts` 仅做本任务必需的最小改动。
