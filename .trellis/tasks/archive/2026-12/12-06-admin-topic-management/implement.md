# 执行计划：后台帖子管理

## 顺序

1. `src/lib/i18n.ts` — 新增键（中/英）：
   - `admin.moveCategory`（修改板块）、`admin.moveTo`（移动到）、`admin.topicMoved`（主题已移动到新板块）、
     `admin.currentCategory`（当前板块）、`admin.categoryUnchanged`、
     `visibility.compactLabel`（可见性，面板标题可复用）。
2. `src/views/visibility.ts` — 新增 `visibilityChipsForm(ctx, opts)`：横向 chips + 保存按钮，包成一个表单；
   复用 `visibilityChips`，`allowInherit` 可选。详情页用 `size='sm'`。
3. `src/views/admin.ts`
   - `adminTopics` 增加 `categories: Category[]` 入参，行内渲染板块选择表单。
   - 行结构改为 `admin-row`（外层 article）→ `admin-row-line`（原 flex 内容）→ `details.row-actions-inline`（面板）。
   - 面板两列：板块 + 可见性 / 状态操作组。
4. `src/routes/admin.ts`
   - `get('/admin/topics')` 查询板块列表（`getCategories`）传入视图。
   - `post('/admin/topics/:id')` 增加 `action === 'category'` 分支：校验 → 计数 batch → 可见性收敛 → 审计 → 回跳。
5. `src/views/pages.ts` — 前台边界收敛：
   - `moderateMenu` → `authorTopicMenu(ctx, topic)`，删掉 `isStaffViewer` 参数；只在作者身份下渲染；
   - `postOwnActions` 删掉 `canModerate` 参数，只渲染作者编辑链接；
   - `topicPage` 数据里的 `canModerate` 字段删除，路由 `src/routes/topic.ts` 同步不再传。
6. `src/routes/topic.ts` — `/moderate/topic/:id` 只接受作者（visibility / delete），
   `/moderate/post/:id` 只接受作者；站务分支全部删除，站务动作只保留在 `/admin/topics`。
7. `public/app.css`
   - `.admin-row-line` / `.admin-row-panel` / `.admin-panel-*`（两列网格、窄屏单列）。
   - `.dropdown-panel { max-height: min(70vh, 520px); overflow-y: auto; }` 兜底。
   - 删除 `visibilityListForm` 用到的 `.vis-list` / `.vis-group` 与 `:has(.vis-list)` 规则。
   - 窄屏下 `⋯` 绝对定位到行首右上角，标题换行不再把它挤下去。

## 验证

- `npm run typecheck`
- 本地 `wrangler dev --port 8791`，伪造 admin 会话（`/tmp/signsess.mjs` 已可用）：
  - `POST /admin/topics/1` `action=category&category_id=<另一板块>` → 302；SQL 检查 `category_id`、
    两个板块的 `topic_count`/`post_count` 守恒、`visibility` 收敛规则。
  - 浏览器 1440×900 / 375×667 截图核对后台首行面板、详情页面板。
- `gitnexus detect_changes` 复核影响面。

## 回滚点

- 每个文件改完即 `git diff` 自检；全部可回滚，无迁移。
