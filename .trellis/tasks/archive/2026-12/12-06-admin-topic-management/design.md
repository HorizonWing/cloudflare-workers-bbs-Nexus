# 设计：后台帖子管理

## 边界

| 层 | 文件 | 职责 |
| --- | --- | --- |
| 路由 | `src/routes/admin.ts` | 新增 `action=category` 分支；列表页多取一份可见板块 |
| 视图 | `src/views/admin.ts` | 行内展开面板；板块选择表单 |
| 视图 | `src/views/pages.ts` | 详情页操作菜单精简 + 紧凑可见性 |
| 组件 | `src/views/visibility.ts` | 新增横向 chips + 保存的表单（详情页用） |
| 样式 | `public/app.css` | 行内面板、紧凑 chips |
| 文案 | `src/lib/i18n.ts` | 新增中英文键 |

## 改板块契约

`POST /admin/topics/:id`，`action=category`，字段 `category_id`。

1. 校验：`guard(ctx)`（站务）；目标板块存在；`category_id !== 当前`（相同则直接回跳，不写库）。
2. 计数：一个 `batch` 内
   - 旧板块 `topic_count - 1`、`post_count - (reply_count + 1)`，均 `MAX(...,0)`；
   - 新板块 `topic_count + 1`、`post_count + (reply_count + 1)`；
   - `UPDATE topics SET category_id = ?, visibility = ?, updated_at = ?`。
3. 可见性收敛（读时先算）：
   - `own = topic.visibility`；`targetCat = normalizeVisibility(目标板块.visibility)`；
   - `own` 为空 → 保持 NULL（继承）；
   - `own` 比 `targetCat` 更宽松（`RANK[own] < RANK[targetCat]`）→ 置 NULL，让帖子跟随目标板块；
   - 否则保留 `own`。
   理由：有效可见性 = 取严(own, 板块)。挪进更严板块时保留宽松自设值没有意义，且会造成「显示为公开、实际被板块拦住」的认知错位。
4. 审计：`topic.category`，detail `oldCategoryId -> newCategoryId`。
5. 回跳：保留 `q` / `status` / `page`，flash `admin.topicMoved`。

搜索索引触发器只监听 `title/excerpt/tags/is_deleted`，改板块不重建索引，符合预期。

## 前后台边界（硬约束）

前台只承载**作者对自己内容**的操作，站务动作只出现在后台：

| 能力 | 前台 `/topics/:id` | 后台 `/admin/topics` |
| --- | --- | --- |
| 改自己帖子可见性 | ✅ 作者 | ✅ 站务 |
| 删自己的帖子 | ✅ 作者 | ✅ |
| 删他人帖子 / 回复 | ❌ | ✅ |
| 置顶 / 锁定 / 加精 | ❌ | ✅ |
| 改板块 | ❌ | ✅ |

落地方式（不靠约定，靠代码）：

- 视图：`moderateMenu` 改名为 `authorTopicMenu(ctx, topic)`，去掉了 `isStaffViewer` 参数，调用点只在
  `ctx.user.id === topic.author_id` 时渲染；`postOwnActions` 去掉 `canModerate`，只渲染作者编辑链接；
  `topicPage` 的 `canModerate` 字段直接删除，前台没有「是否站务」这个概念。
- 路由：`POST /moderate/topic/:id` 只接受作者；非作者一律 403，`pin/lock/feature` 在前台路由里已不存在。
  `POST /moderate/post/:id` 同样只接受作者（站务删回复走 `/admin/posts/:id/delete`）。

## 后台列表：行内展开面板

现状是 `<details class="dropdown row-actions">` + 绝对定位面板，面板高约 384px，列表前几行展开时顶部到 `y=-105`。

改为无 JS 的行内展开：

```html
<article class="admin-row admin-row-topic">
  <div class="admin-row-line">  <!-- 原 flex 行：main / status / stats -->
  <details class="row-actions-inline">
    <summary class="admin-row-toggle btn btn-ghost btn-xs">⋯ 操作</summary>
    <div class="admin-row-panel"> … </div>
  </details>
</article>
```

- `.row-actions-inline > summary` 绝对定位到 `.admin-row` 右上角（行容器 `position: relative`），仍显示在行内；
- 面板本身参与文档流，展开时把后续行推开，任何视口都能完整看到；
- 只用原生 `<details>`，无 JS 可用。

面板内部两列网格（桌面）：左列「板块 + 可见性」，右列「置顶 / 锁定 / 加精 / 删除」；窄屏单列。

## 详情页操作菜单

前台按上一节边界收敛为「作者自助」：可见性（两行 chips）+ 删除自己的帖子。面板高度从约 395px 降到约 180px；
`.dropdown-panel` 再加 `max-height: min(70vh, 520px); overflow-y: auto` 兜底极端视口。行内展开只做在后台列表——
详情页的操作行是 flex 布局，面板无法既锚定在行尾又进入文档流，不改造成本最低。

## 兼容性 / 回滚

- 纯增量：新 action、新 CSS 类、新 i18n 键；旧路由与统计口径不变。
- 回滚只需还原 4 个源文件 + css，无迁移、无数据订正。
