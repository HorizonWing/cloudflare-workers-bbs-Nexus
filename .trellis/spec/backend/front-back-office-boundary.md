# 前台 / 后台操作边界

> 这是硬约束，不是风格偏好。违反它的典型后果：前台菜单随权限无限膨胀、弹层超出视口、同一权限判断存在两份实现。

## 一句话规则

**前台只放作者对自己内容的操作；站务对任意内容的操作只能出现在 `/admin/*`。**

| 能力 | 前台 `/topics/:id` | 后台 `/admin/topics` |
| --- | --- | --- |
| 改自己帖子的可见性 | ✅ 作者 | ✅ 站务 |
| 删自己的帖子 | ✅ 作者 | ✅ 站务 |
| 编辑自己的楼层 | ✅ 作者 | — |
| 删除自己的回复 | ✅ 作者 | ✅ 站务 |
| 删他人帖子 / 回复 | ❌ | ✅ |
| 置顶 / 锁定 / 加精 | ❌ | ✅ |
| 改帖子所属板块 | ❌ | ✅ |
| 跳转后台的入口 | ❌ | — |

## 落地方式（靠代码，不靠注释）

1. **视图函数不接收「是否站务」参数。**
   `authorTopicMenu(ctx, topic)` 只在 `ctx.user.id === topic.author_id` 时被调用；
   `postOwnActions(ctx, post)` 只渲染作者编辑/删除按钮。不要引入 `isStaffViewer` / `canModerate` 这类开关——
   一旦有开关，下一个人就会往里加菜单项。
2. **前台路由只接受作者。**
   `POST /moderate/topic/:id`、`POST /moderate/post/:id` 对非作者一律 403（含 staff），
   且只处理 `visibility` / `delete` 两个 action；`pin`/`lock`/`feature` 在前台路由里不存在。
3. **站务动作只保留一份实现**：`POST /admin/topics/:id`（pin/unpin/lock/unlock/feature/category/delete）
   与 `POST /admin/topics/:id/visibility`、`POST /admin/posts/:id/delete`。

## 改板块的附加契约

`action=category`：

- 计数：旧板块 `topic_count-1`、`post_count-(reply_count+1)`，新板块对称增加，都带 `MAX(...,0)`；
- 可见性收敛：`own` 为空保持 NULL；`own` 比目标板块宽松（`RANK[own] < RANK[target]`）则置 NULL；
  更严格则保留；
- 审计 `topic.category`，回跳用 `topicsBack(ctx)` 保留 q/status/page。

## 常见错误

- ❌ 在详情页加「去后台管理」——前台仍是后台入口。
- ❌ 为了「顺手」在详情页保留置顶按钮——权限判断会出现两份。
- ❌ 用 `canModerate` 控制整块菜单——菜单项会随权限增长，且面板高度不可控。
