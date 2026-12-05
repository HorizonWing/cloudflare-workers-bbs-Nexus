# 设计：帖子可见性与权限管理

## 1. 数据模型

### 1.1 迁移 `migrations/0006_visibility.sql`

```sql
ALTER TABLE categories ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public';
ALTER TABLE topics     ADD COLUMN visibility TEXT;            -- NULL = 继承板块
UPDATE categories SET visibility = 'admin' WHERE admin_only = 1;
CREATE INDEX IF NOT EXISTS idx_topics_visibility ON topics (visibility);
```

- `categories.visibility` 非空，默认 `public`。
- `topics.visibility` 可空：`NULL` 表示继承；其它值覆盖。
- 存量 `admin_only = 1` 的板块迁移为 `'admin'`，与旧语义对齐。
- `admin_only` 列保留但不再用于判定；`/admin/categories` 保存时继续写它（`visibility === 'admin' ? 1 : 0`），避免其它读该列的地方行为漂移。

## 2. 判定内核 `src/lib/visibility.ts`（新增）

```ts
export type Visibility = 'public' | 'member' | 'staff' | 'admin';
export const VISIBILITIES: Visibility[] = [...];
const RANK: Record<Visibility, number> = { public: 0, member: 1, staff: 2, admin: 3 };

export function isVisibility(v: unknown): v is Visibility;
export function viewerLevel(user: User | null): number;         // 匿名 -1 / member 1 / moderator 2 / admin 3
export function canView(level: Visibility, user: User | null): boolean;
export function effectiveVisibility(topic: {visibility?: string|null}, category: {visibility?: string}): Visibility;
export function stricter(a: Visibility, b: Visibility): Visibility;   // 取更严的一档

/** 给列表类 SQL 用的可见性条件；viewer 为 null 时只放行 public */
export function visibilityWhere(user: User | null, alias = 't'): { sql: string; params: string[] };
```

`visibilityWhere` 生成：

```sql
COALESCE(t.visibility, c.visibility, 'public') = 'public'                -- 匿名
-- 已登录：public / member 放行；staff 加 role 判定
COALESCE(t.visibility, c.visibility, 'public') IN ('public','member')
COALESCE(t.visibility, c.visibility, 'public') IN ('public','member','staff')   -- 版主
-- 管理员不加条件
```

调用方必须保证 SQL 里有 `JOIN categories c`，`TOPIC_SELECT` 已是如此。详情页等单条读取不走 SQL 过滤，取回后用 `canView(effectiveVisibility(...))` 判定，因为需要区分「跳登录」与「403」。

## 3. 数据层改造（`src/lib/db.ts`）

| 位置 | 改动 |
|---|---|
| `TOPIC_SELECT` | 追加 `COALESCE(t.visibility, c.visibility, 'public') AS visibility, t.visibility AS own_visibility, c.visibility AS category_visibility` |
| `ListTopicsOptions` | 新增 `viewer?: User \| null`；`topicWhere` 里拼 `visibilityWhere(viewer)` |
| `getTopicRow` | 同样带出三个可见性字段（走 TOPIC_SELECT 自动获得） |
| `getTopicsByIds` / `getTrendingTopics` | 新增可选 viewer，拼可见性条件（搜索结果、侧栏） |
| `followedTopics` / `bookmarkedTopics` / `topicsRepliedBy` / `topicsMentioning` | 新增 viewer 参数；通知、收藏、关注列表只出可见项 |
| `popularTags` | 只统计 `public` 主题（标签云是公开入口） |
| `topicsByTag` | 新增 viewer，过滤不可见 |
| `listFeedTopics` | 固定只取 `public`（RSS 是匿名渠道） |
| `listNotifications` | 关联 `categories`，不可见的通知行 `topic_title = NULL` 且不计入未读（未读数由 SQL 过滤） |
| `getCategories` | 保持原样；新增 `visibleCategories(env, user)` 供前台使用 |
| `createTopic` | 入参加 `visibility`，写库前做「不得低于板块默认」校验（校验在路由层，db 只存） |

所有计数（`total` / 分页）与列表用同一 `WHERE`，避免「列表隐藏但仍占页数」。

## 4. 路由与出口

### 4.1 详情 `/topics/:id`（`src/routes/topic.ts`）

```
topic = getTopicRow(id)
vis = effectiveVisibility(topic, topic)
if (!canView(vis, ctx.user)):
   未登录 → redirect(`/login?next=${url.pathname+search}`)
   已登录 → ctx.html(errorPage(ctx, 403, ctx.t('error.visibilityDenied')), 403)
```

- 同样处理 `/t/:id` 与 `/topics/:id/:slug` 两次跳转前的校验（避免 301 后再 403，链接外泄成本低但保持一致性）。
- 写入侧：`replyHandler` 在取到 topic 后加同一判定，403 而不是仅拦 `is_locked`。

### 4.2 列表

- `home.ts`：`listTopics(..., { viewer: ctx.user })`、`getTrendingTopics(env, 5, ctx.user)`；板块侧栏改用 `visibleCategories`。
- `/c/:slug`：板块本身不可见 → 404（与不存在一致，不泄漏存在性）。
- `/search`：`searchTopics` 增加 `viewer`，FTS 子查询与 LIKE 路径都拼 `visibilityWhere`（FTS 路径的 `topic_id IN (SELECT ...)` 内加条件；LIKE 路径 `where` 里加）。
- `/tags`、`/tags/:name`：viewer 透传。
- `user.ts` 各 tab：viewer 透传。

### 4.3 机器出口

- `feeds.ts`：三类 feed 均走 `listFeedTopics`（已固定 public）；sitemap 的 `listTopics` 传 `viewer: null`；`popularTags` 已是 public。
- 不新增按板块的可见性 feed 变体。

### 4.4 JSON/API

- `GET /api/topic/:id`：取 topic 后 `canView` 判定，否则 404（对外不暴露 403/登录语义）。
- `POST /api/like|bookmark|follow|reaction`：涉及目标主题/楼层时，先取所属主题判定，不可见 → 403。
- 其它 `/api/*`（draft/preview/upload）不涉及跨用户读取，不加判定。

## 5. 写入与后台

### 5.1 发帖

- `composePage` 只列出 `visibleCategories` 且 `canPost`（`visibility` 不低于自身级别）的板块；现有 `admin_only` 过滤由 `visibleCategories` + 写权限统一。
- 表单新增可见性下拉，默认等于所选板块；服务端 `stricter(postVis, categoryVis)` 校验，低于板块直接 400。
- `createTopic` 写入 `visibility`。

### 5.2 板块管理（`adminCategories`）

- 弹窗新增「可见性」下拉（四档，文案走 i18n）；提交时 `visibility` 与 `admin_only` 同步写。
- 列表行显示可见性 pill。

### 5.3 帖子管理（`adminTopics`）

- 新增 `POST /admin/topics/:id/visibility`，表单带 `visibility`（含「继承板块」空值）。
- 行内下拉或 dropdown 内的三个快捷键；写 `logAudit`。
- 行显示 effective visibility pill。

### 5.4 作者自改

- 详情页 moderate 菜单（作者可见部分）新增「改可见性」入口，走同一 POST，仅允许 `author` 或 staff，且 `stricter` 校验不低于板块默认。

## 6. i18n（`src/lib/i18n.ts` zh/en 两套同键）

```
visibility.public  公开 / Public
visibility.member  登录可见 / Members only
visibility.staff   站务可见 / Staff only
visibility.admin   仅管理 / Admins only
visibility.label   可见性 / Visibility
visibility.inherit 继承板块 / Follow category
visibility.denied  该内容需要更高访问权限 / This content requires higher access
admin.visibilitySaved 可见性已更新 / Visibility updated
```

## 7. 风险与取舍

- **旁路风险**：新增任何查询主题的 SQL 若忘了带 viewer，会默认泄漏。缓解：`visibilityWhere` 集中实现 + 代码审查清单（见 implement.md 的收口检查表）。
- **计数列**：`categories.topic_count`、`siteStats` 仍是原始计数，不按查看者过滤；接受为「站务视角数字」。
- **缓存**：feed/sitemap 有 `max-age=300~86400` 的 public 缓存，收紧可见性后最长 24h（robots 除外；sitemap 600s、feed 300s）才从 CDN 消失。可接受，不主动 purge。
- **通知存量**：历史通知指向的帖子变不可见时，读取时过滤即时生效，无需回填。
- **`/media/:key`**：不在本期；设计残留项已写入 prd。

## 8. 回滚

- 代码回滚：可见性条件全部集中在 `visibility.ts`，回滚提交即可恢复。
- 数据回滚：两个新增列有默认值，保留列不影响旧代码（旧代码不 SELECT 显式列，除 `SELECT *` 的 `getTopic`/`getTopicRow`）。如需彻底回滚可 `ALTER TABLE ... DROP COLUMN visibility`。
