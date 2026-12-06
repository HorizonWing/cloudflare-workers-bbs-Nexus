# 个人中心统计数据排除已删除内容

## Goal

个人中心 `/u/:username` 顶部的「主题 / 回复 / 获赞」不再把已删除的内容算进去，且「回复」不再把主题首楼算成回复。

## Background

现状三个数字直接读 `users` 表的计数列：

- `src/views/pages.ts:1077-1079` — `<p.topic_count> / <p.post_count> / <data.likes>`
- `src/routes/user.ts:60,90` — `getUserByUsername()` 取整行 users，`likesReceived()` 数点赞

问题：

1. **软删除不回撤**：作者删除主题走 `src/routes/topic.ts:460`（`is_deleted = 1`），只改标记，不动 `users.topic_count` / `post_count`。
   回复的软删除（`src/routes/topic.ts:485-489`）只减 `post_count`、不减主题作者任何列，主题被软删后其下所有回复仍计入各回复者。
2. **口径不一致**：`createTopic()` 同时 `topic_count + 1` 和 `post_count + 1`（`src/lib/db.ts:344`），所以 `post_count` 是「帖子总数」而非「回复数」，
   个人中心却把它当「回复」展示。
3. **线上已漂移**（2026-12-06 实测生产 D1）：

   | 用户 | users.topic_count | users.post_count | 实际未删主题 | 实际未删回复 |
   | --- | --- | --- | --- | --- |
   | linzhou | 2 | 3 | 1 | 0 |

   库内共 2 个主题 / 2 个帖子，其中各 1 条已软删；计数列还多出 1（历史操作留下的漂移）。
   同表 `categories.topic_count/post_count` 也有同类漂移（announcements 记 1 个主题，实际 0，唯一的帖子已删）。

## Requirements

- R1 个人中心的「主题」= 该作者未被删除的主题数（`topics.is_deleted = 0`）。
- R2 个人中心的「回复」= 该作者在未删除主题下、未被删除且 `position > 1` 的帖子数；首楼不计入回复。
- R3 个人中心的「获赞」= 点赞记录中目标帖子未被删除、且所属主题未被删除的数量（现有 `likesReceived` 不排除已删内容）。
- R4 统计口径只影响展示，不改 `users` 计数列的写入逻辑；新增的数据访问函数放在 `src/lib/db.ts`，路由不写裸 SQL。
- R5 统计不按板块可见性过滤：数字是作者维度的聚合，与查看者档位无关（与「回复」tab 的列表过滤口径不同，列表仍按 `list` 口径）。

## Non-goals

- 不动 `users.topic_count/post_count`、`categories.topic_count/post_count` 的增量维护逻辑（漂移修复另开任务）。
- 不改版块页、后台用户列表、作者排行（`topMembers`）、板块统计等其他用到计数列的位置。
- 不支持「管理员查看某用户统计时看到不同数字」。

## Acceptance Criteria

- [ ] 生产库 `linzhou` 的个人中心显示 主题 1 / 回复 0（当前是 2 / 3）。
- [ ] 作者删掉自己的主题后，个人中心主题数与回复数同步下降（无需额外写库动作）。
- [ ] 删掉帖子后，其作者个人中心「回复」减少 1；被删主题下所有回复不再计入回复者。
- [ ] 首楼不计入「回复」：只发一个主题不回复的用户，回复数恒为 0。
- [ ] `likesReceived` 排除指向已删除帖子/已删除主题的点赞。
- [ ] `npm run typecheck` 通过。

## Notes

- 相关约定：`.trellis/spec/backend/database-guidelines.md`（数据访问层唯一、可见性口径）。
- 轻量任务，PRD-only。
