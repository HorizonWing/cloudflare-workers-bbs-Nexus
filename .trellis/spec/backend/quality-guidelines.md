# Quality Guidelines

> Code quality standards for backend development.

---

## Required Patterns

- 改完代码必须 `npm run typecheck`（`tsc --noEmit`）通过，项目没有测试框架，类型检查是主要闸门。
- 所有面向用户的新文案必须同时加到 `src/lib/i18n.ts` 的 `zh` 与 `en` 两套字典，键名同构。
- 读取权限只能从 `src/lib/visibility.ts` 取（`canView` / `visibilityWhere` / `stricter`），不允许在路由里手写档位判断。
- 后台写操作要 `logAudit(...)`，便于回溯。
- 视图层只负责渲染，权限判定必须在路由/数据层完成。

## Forbidden Patterns

- 在路由里直接 `SELECT * FROM topics` 拼页面数据 —— 必须走 `db.ts` 里带 `viewer` 的函数。
- 用前端下拉/复选框表达权限约束而不做服务端校验。
- 为了一个开关新增颜色/尺寸体系；复用现有 `pill` / `select` / `dropdown` 组件与 CSS 变量。

## Verification Playbook

本地验证（详见 memory `local-dev-testing`）：

1. `npx wrangler d1 migrations apply cf-bbs --local`
2. `npx wrangler dev --port <未被占用>`（8787 常被别的服务占用）
3. 伪造 `bbs_sess`（HMAC-SHA256，payload 含 `uid/ver/typ/iat/exp`）+ 浏览器 UA，否则 botguard 403
4. 四档矩阵：匿名 / member / moderator / admin × `public member staff admin`，逐个出口核对：
   首页流、`/c/:slug`、`/search`（2 字查走 LIKE、3+ 字走 FTS）、`/tags` 与标签页、
   `/u/:name` 各 tab、`/feed.xml`、`/sitemap.xml`、`/api/topic/:id`、
   点赞/收藏/关注/反应、通知列表与未读数。
5. POST 需要与 Cookie 一致的 `bbs_csrf`（`curl -c/-D` 拿 Set-Cookie，再取页面里的 `_csrf`）。

## Code Review Checklist

- [ ] 新增任何读取主题的查询是否带上了 viewer / 可见性条件？
- [ ] 计数与列表是否同一 `WHERE`？
- [ ] 详情页是否区分「跳登录」与「403」？
- [ ] 机器出口（feed/sitemap/API）是否收口？
- [ ] 服务端是否复核了前端传来的权限参数？
- [ ] zh/en 两套文案是否齐全？
- [ ] `npm run typecheck` 是否通过？
