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

任何读取主题（`topics`）的查询都必须按查看者过滤，否则受限内容会经由旁路泄漏：

```ts
// 列表类：传 viewer，内部拼 visibilityWhere
listTopics(env, { ..., viewer: ctx.user })

// 手写 SQL：从内核取条件，不要手写档位字符串
const vis = visibilityWhere(viewer);
`... WHERE t.is_deleted = 0${vis.sql ? ` AND ${vis.sql}` : ''}`,
...vis.params,
```

- 判定内核只有 `src/lib/visibility.ts`，档位 `public | member | staff | admin`。
- 帖子有效可见性 = `COALESCE(topics.visibility, categories.visibility, 'admin')`；查询里必须 `JOIN categories c`，否则 `c.visibility` 不可解析。
- **`total` / 分页计数必须和列表用同一套 `WHERE`**，否则会出现「列表隐藏了但仍占页数」。
- 匿名用户档位是 `public`（rank 0），不是 -1——用 `IN (...)` 拼条件时相减错误会导致空集合。
- 详情页要区分「未登录跳登录」与「已登录 403」，所以单条读取不走 SQL 过滤，而是取回后用 `canView(effectiveVisibility(row))` 判定。
- RSS/Atom、sitemap 是匿名渠道，固定只出 `public`。

## Common Mistakes

- 计数查询漏了 `JOIN categories c` → `no such column: c.visibility`。
- 给 `SELECT * FROM categories` 用了 `categoryVisibilityWhere(viewer, 'c')` 却没起别名 → 同上。
- 新增读取函数忘了 `viewer` 参数：类型上不报错，行为上默认泄漏。
- 发帖/改帖的可见性必须服务端 `stricter()` 校验不低于板块默认，不能只靠前端下拉限制。
