# Database Guidelines

> Database patterns and conventions for this project.

---

## Overview

- 直接用 D1 binding（`env.DB`），不引入 ORM。`src/lib/db.ts` 是唯一数据访问层，路由不写裸 SQL（少数后台/统计查询例外，但也要遵守下面的可见性规则）。
- 所有写操作用 `env.DB.batch([...])` 保证多表更新一次性提交（例如 `createTopic`、`createPost` 的计数列）。
- `first<T>` / `all<T>` 是薄封装，返回类型由调用方声明。

## Migrations

- 文件位于 `migrations/NNNN_name.sql`，顺序编号，用 `-- ` 注释块写清**为什么**要改（不只写改了什么）。
- 只做新增（`ALTER TABLE ... ADD COLUMN ... DEFAULT ...` / `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS`），保证幂等。
- 默认值必须让存量数据保持原行为（例如 `visibility TEXT NOT NULL DEFAULT 'public'`）。
- 执行：`npm run db:migrate`（本地）、`npm run db:migrate:remote`（线上）。部署前先应用迁移，再 `wrangler deploy`。

## Query Patterns

### 可见性（强制）

任何读取主题（`topics`）的查询都必须按查看者过滤，否则受限内容会经由旁路泄漏。
2026-12-05 起有两种口径，**选错会让列表空掉或把受限内容送出去**：

| 口径 | 条件 | 用在哪 |
|---|---|---|
| `list` | 只看 `COALESCE(c.visibility,'admin')` | 首页流、`/c/:slug`、搜索、`/tags`、用户主页各 tab、通知 |
| `strict` | 板块与帖子都要过（参数绑两组） | 详情页、RSS/Atom、sitemap、`/api/topic/:id` |

`list` 的语义：帖子在看得见的板块里就照常出现标题与摘要，帖子自设档位只在点进详情时拦。

```ts
// 列表类：传 viewer；listTopics/topicsByTag 默认 'list'
listTopics(env, { ..., viewer: ctx.user })
listTopics(env, { ..., viewer: null, scope: 'strict' })   // sitemap 这类机器出口
topicsByTag(env, tag, 1, 30, null, 'strict')              // tag feed

// 手写 SQL：从内核取条件，不要手写档位字符串
const vis = visibilityWhere(viewer, 'list');
`... WHERE t.is_deleted = 0${vis.sql ? ` AND ${vis.sql}` : ''}`,
...vis.params,

// EXISTS 子查询：第三个参数传别名
const vis = visibilityWhere(viewer, 'list', { topic: 'vt', category: 'vc' });
```

- 判定内核只有 `src/lib/visibility.ts`，档位 `public | member | staff | admin`。
- **`effectiveVisibility()` 是帖子与板块取更严的一档**（`stricter`）。受限板块里写成 public 的帖子，详情页/API 同样会拦。
- 查询里必须 `JOIN categories c`，否则 `c.visibility` 不可解析。
- **`total` / 分页计数必须和列表用同一套 `WHERE`**，否则会出现「列表隐藏了但仍占页数」。
- 匿名用户档位是 `public`（rank 0），不是 -1——用 `IN (...)` 拼条件时相减错误会导致空集合。
- 详情页要区分「未登录跳登录」与「已登录 403」，所以单条读取不走 SQL 过滤，而是取回后用 `canView(effectiveVisibility(row))` 判定。

## Common Mistakes

- 计数查询漏了 `JOIN categories c` → `no such column: c.visibility`。
- 给 `SELECT * FROM categories` 用了 `categoryVisibilityWhere(viewer, 'c')` 却没起别名 → 同上。
- 新增读取函数忘了 `viewer` 参数：类型上不报错，行为上默认泄漏。
- 发帖/改帖的可见性必须服务端 `stricter()` 校验不低于板块默认，不能只靠前端下拉限制。
- **直接展示 `users.topic_count/post_count` 或 `categories.*_count`**：这些是维护型计数，软删除不回撤
  （作者删主题只写 `topics.is_deleted = 1`），且 `createTopic` 同时给 `post_count + 1`，所以 `post_count`
  是「帖子总数」而不是「回复数」。面向用户展示的统计要按未删除数据实时计数
  （参考 `profileStats(env, userId)` / `likesReceived`）；要修计数列漂移得单独写数据迁移。
