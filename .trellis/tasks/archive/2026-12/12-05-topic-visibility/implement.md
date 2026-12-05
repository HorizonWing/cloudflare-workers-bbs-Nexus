# 执行计划：帖子可见性与权限管理

Active task: `.trellis/tasks/12-05-topic-visibility`

## 0. 前置

- [ ] `git status` 确认工作区；按 hunk 只暂存本任务改动（并行 agent 约定）
- [ ] 读 `src/lib/visibility.ts` 不存在（新建）、`src/lib/db.ts` 的 `TOPIC_SELECT`/`topicWhere`

## 1. 迁移

- [ ] 新建 `migrations/0006_visibility.sql`（见 design §1.1）
- [ ] `npm run db:migrate`（本地）并 `npm run db:seed` 可选；`wrangler d1 execute --local` 抽查 `SELECT DISTINCT visibility FROM categories`
- [ ] 本地开始 `wrangler dev`，用 memory `local-dev-testing` 的伪造 `bbs_sess` + 浏览器 UA 方式过一遍

## 2. 判定内核

- [ ] 新建 `src/lib/visibility.ts`：`Visibility` 类型、`viewerLevel`、`canView`、`effectiveVisibility`、`stricter`、`visibilityWhere`
- [ ] 为 `visibilityWhere` 写单元级断言（可用 `wrangler dev` 下临时路由或直接 node 手测 SQL 字符串）

## 3. 数据层

- [ ] `TOPIC_SELECT` 追加三个可见性列，`TopicRow` 类型加字段
- [ ] `listTopics` / `getTopicsByIds` / `getTrendingTopics` / `topicsByTag` / `followedTopics` / `bookmarkedTopics` / `topicsRepliedBy` / `topicsMentioning` 接 `viewer`
- [ ] `popularTags` 仅统计 public；`listFeedTopics` 固定 public
- [ ] `listNotifications` 左连 `categories` 判定可见性，`unreadNotifications` 同条件
- [ ] `getCategories` 旁新增 `visibleCategories(env, user)`
- [ ] `createTopic` 落 `visibility`

## 4. 路由/视图

- [ ] `topic.ts`：详情 403/跳登录；`/t/:id`、`/topics/:id/:slug` 跳转前判定；回复写入判定
- [ ] `home.ts`、`tags.ts`、`user.ts`：viewer 透传；板块不可见 → 404
- [ ] `search.ts`：FTS 与 LIKE 两条路径都拼可见性条件
- [ ] `feeds.ts`：sitemap 传 `viewer: null`；feed 已由 `listFeedTopics` 保证
- [ ] `api.ts`：`/api/topic/:id` 判定；like/bookmark/follow/reaction 目标主题判定
- [ ] `views/ui.ts`：`topicRow` 对不可见项不渲染（数据层已过滤，视图层兜底）
- [ ] `views/admin.ts`：板块弹窗可见性下拉；帖子管理行 pill + 改可见性操作
- [ ] `views/pages.ts`：发帖可见性下拉 + 只列可发板块

## 5. i18n

- [ ] `zh` 与 `en` 两套同键补齐（design §6）

## 6. 校验

- [ ] `npm run typecheck`
- [ ] 四象限手测矩阵：匿名 / 成员 / 版主 / 管理员 × public / member / staff / admin（可用 `scripts/demo-data.mjs` 造数据）
- [ ] 旁路自查清单（每个都要实测或读码确认）：
  - [ ] `/` 首页流  - [ ] `/?sort=hot|unanswered`
  - [ ] `/c/:slug`   - [ ] `/categories`   - [ ] 侧栏 trending / 板块列表
  - [ ] `/search?q=`（含两字词走 LIKE、三字以上走 FTS）
  - [ ] `/tags` 计数   - [ ] `/tags/:name`
  - [ ] `/u/:name` 五个 tab
  - [ ] `/feed.xml` `/feed.atom` `/c/:slug/feed.*` `/tags/:name/feed.*`
  - [ ] `/sitemap.xml`
  - [ ] `/api/topic/:id`
  - [ ] `/notifications` 未读数与列表
  - [ ] `/bookmarks` `/drafts`
  - [ ] 站内搜索的 `total`
- [ ] 发帖把帖子设为低于板块 → 400
- [ ] 管理员改板块/帖子可见性后，以上出口立即一致

## 7. 收尾（老规矩）

- [ ] `git status` 干净后用 `git add -A` 只含本任务 hunk，本地 `main` commit（**不 push**，攒批）
- [ ] 干净 worktree 打快照（`git stash`/临时 worktree）执行 `npm run ship -- --yes` 部署
- [ ] 线上验证：匿名 / 成员 / 版主 / 管理员各一例，截图或 curl 记录
- [ ] 迁移已 `db:migrate:remote`
- [ ] 汇报：改了什么、验证结果、遗留项（`/media/:key`、缓存延迟）

## 回滚点

1. 迁移后、代码前：可 `DROP COLUMN` 恢复
2. 内核+数据层完成：可单独回滚路由层改动
3. 部署前：本地 commit 可 revert
4. 部署后：`wrangler rollback` 到上一版本 + 列保留无害
