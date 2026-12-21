import type { Env } from '../env';
import type { Category, Post, Topic, User } from './types';
import type { TopicRow } from '../types';
import { excerptOf, slugify } from './utils';
import { renderMarkdown, extractMentions, RENDERER_VERSION } from './markdown';
import { categoryVisibilityWhere, visibilityWhere, type VisibilityScope } from './visibility';

export async function first<T>(env: Env, sql: string, ...params: unknown[]): Promise<T | null> {
  return env.DB.prepare(sql).bind(...params).first<T>();
}

export async function all<T>(env: Env, sql: string, ...params: unknown[]): Promise<T[]> {
  const res = await env.DB.prepare(sql).bind(...params).all<T>();
  return res.results ?? [];
}

/* ------------------------------------------------------------------ 设置 */

export async function getSettings(env: Env): Promise<Record<string, string>> {
  const rows = await all<{ key: string; value: string }>(env, 'SELECT key, value FROM settings');
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export async function setSetting(env: Env, key: string, value: string): Promise<void> {
  await env.DB.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  )
    .bind(key, value)
    .run();
}

export async function hasUsers(env: Env): Promise<boolean> {
  const row = await first<{ n: number }>(env, 'SELECT COUNT(*) AS n FROM users');
  return (row?.n ?? 0) > 0;
}

export async function countUsers(env: Env): Promise<number> {
  const row = await first<{ n: number }>(env, 'SELECT COUNT(*) AS n FROM users');
  return row?.n ?? 0;
}

/* ------------------------------------------------------------------ 板块 */

export async function getCategories(env: Env): Promise<Category[]> {
  return all<Category>(env, 'SELECT * FROM categories ORDER BY position ASC, id ASC');
}

/**
 * 前台可见板块：按查看者档位过滤。
 * admin_only 的旧数据已迁成 visibility = 'admin'，这里只看 visibility。
 */
export async function visibleCategories(env: Env, viewer: User | null): Promise<Category[]> {
  const vis = categoryVisibilityWhere(viewer, 'c');
  // 审计修复：topic_count / post_count 原为反范式冗余列，会与列表实际可见条目脱节
  //（「板块头部 1 主题、列表空空如也」「板块合计 6 主题 vs 站点概览 3 主题」）。
  // 改为按查看者可见性实时统计；口径与 listTopics 一致（scope=list：只看板块档位）。
  const tVis = visibilityWhere(viewer, 'list', { topic: 't', category: 'cv' });
  const tVisClause = tVis.sql ? ` AND ${tVis.sql}` : '';
  return all<Category>(
    env,
    `SELECT c.*,
      (SELECT COUNT(*) FROM topics t JOIN categories cv ON cv.id = t.category_id
        WHERE t.category_id = c.id AND t.is_deleted = 0${tVisClause}) AS topic_count,
      (SELECT COUNT(*) FROM posts p
        WHERE p.is_deleted = 0 AND p.topic_id IN (
          SELECT t.id FROM topics t JOIN categories cv ON cv.id = t.category_id
          WHERE t.category_id = c.id AND t.is_deleted = 0${tVisClause})) AS post_count
    FROM categories c${vis.sql ? ` WHERE ${vis.sql}` : ''} ORDER BY position ASC, id ASC`,
    ...tVis.params,
    ...tVis.params,
    ...vis.params,
  );
}

export async function getCategoryBySlug(env: Env, slug: string): Promise<Category | null> {
  return first<Category>(env, 'SELECT * FROM categories WHERE slug = ?', slug);
}

export async function getCategoryById(env: Env, id: number): Promise<Category | null> {
  return first<Category>(env, 'SELECT * FROM categories WHERE id = ?', id);
}

/* ------------------------------------------------------------------ 主题 */

export type TopicSort = 'latest' | 'hot' | 'unanswered' | 'oldest';

export interface ListTopicsOptions {
  categoryId?: number;
  authorId?: string;
  sort?: TopicSort;
  page?: number;
  perPage?: number;
  search?: string;
  includeDeleted?: boolean;
  /** 查看者；不传 / null = 匿名，只出公开板块。所有列表都必须传 */
  viewer?: User | null;
  /**
   * 过滤口径：默认 `list`（只看板块）。匿名机器出口（sitemap）要传 `strict`，
   * 保证帖子自设档位也生效、不把受限帖子送出去。
   */
  scope?: VisibilityScope;
}

const TOPIC_SELECT = `
  SELECT t.*, c.slug AS category_slug, c.name AS category_name, c.name_en AS category_name_en, c.color AS category_color,
         COALESCE(t.visibility, c.visibility, 'admin') AS visibility,
         t.visibility AS own_visibility, c.visibility AS category_visibility,
         u.username AS author_username, u.display_name AS author_name, u.avatar_url AS author_avatar,
         lu.username AS last_poster_username, lu.display_name AS last_poster_name, lu.avatar_url AS last_poster_avatar
  FROM topics t
  JOIN categories c ON c.id = t.category_id
  JOIN users u ON u.id = t.author_id
  LEFT JOIN users lu ON lu.id = t.last_poster_id
`;

function topicWhere(opts: ListTopicsOptions): { sql: string; params: unknown[] } {
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (!opts.includeDeleted) clauses.push('t.is_deleted = 0');
  if (opts.categoryId) {
    clauses.push('t.category_id = ?');
    params.push(opts.categoryId);
  }
  if (opts.authorId) {
    clauses.push('t.author_id = ?');
    params.push(opts.authorId);
  }
  if (opts.sort === 'unanswered') clauses.push('t.reply_count = 0');
  if (opts.search) {
    clauses.push('(t.title LIKE ? OR t.excerpt LIKE ?)');
    params.push(`%${opts.search}%`, `%${opts.search}%`);
  }
  // 可见性是硬约束，放在最后拼；站内列表只看板块档位，帖子自设档位留给详情页拦
  const vis = visibilityWhere(opts.viewer, opts.scope ?? 'list');
  if (vis.sql) {
    clauses.push(vis.sql);
    params.push(...vis.params);
  }
  return { sql: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
}

export async function listTopics(
  env: Env,
  opts: ListTopicsOptions = {},
): Promise<{ topics: TopicRow[]; total: number; page: number; perPage: number; totalPages: number }> {
  const page = Math.max(1, opts.page || 1);
  const perPage = opts.perPage || 20;
  const where = topicWhere(opts);

  let order = 't.is_pinned DESC, t.last_post_at DESC';
  if (opts.sort === 'hot') {
    order = `t.is_pinned DESC, ((t.reply_count * 4 + t.like_count * 3 + t.views * 0.1) + 1) / (((? - t.last_post_at) / 86400000.0) + 2) DESC`;
  } else if (opts.sort === 'oldest') {
    order = 't.is_pinned DESC, t.created_at ASC';
  } else if (opts.sort === 'unanswered') {
    order = 't.created_at DESC';
  }

  const orderParams = opts.sort === 'hot' ? [Date.now()] : [];
  const topics = await all<TopicRow>(
    env,
    `${TOPIC_SELECT} ${where.sql} ORDER BY ${order} LIMIT ? OFFSET ?`,
    ...where.params,
    ...orderParams,
    perPage,
    (page - 1) * perPage,
  );

  const countRow = await first<{ n: number }>(
    env,
    // 计数必须与列表同一套 WHERE（可见性条件引用了 c.visibility）
    `SELECT COUNT(*) AS n FROM topics t JOIN categories c ON c.id = t.category_id ${where.sql}`,
    ...where.params,
  );
  const total = countRow?.n ?? 0;

  return { topics, total, page, perPage, totalPages: Math.max(1, Math.ceil(total / perPage)) };
}

export async function getTopicRow(env: Env, id: number): Promise<TopicRow | null> {
  return first<TopicRow>(env, `${TOPIC_SELECT} WHERE t.id = ?`, id);
}

export interface SearchFilter {
  /** 板块 id；0 / undefined = 全部板块 */
  categoryId?: number;
  /** 只看某个作者的主题（按 author_id 精确匹配） */
  authorId?: string;
  /** 只看该时间点之后创建的主题（毫秒时间戳） */
  since?: number;
  /** 只看该时间点之前创建的主题 */
  until?: number;
}

/** 搜索筛选条件拼成 SQL 片段；无筛选时返回空串 */
export function searchFilterSql(filter: SearchFilter = {}): { sql: string; params: unknown[] } {
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (filter.categoryId) {
    clauses.push('t.category_id = ?');
    params.push(filter.categoryId);
  }
  if (filter.authorId) {
    clauses.push('t.author_id = ?');
    params.push(filter.authorId);
  }
  if (filter.since) {
    clauses.push('t.created_at >= ?');
    params.push(filter.since);
  }
  if (filter.until) {
    clauses.push('t.created_at < ?');
    params.push(filter.until);
  }
  return { sql: clauses.length ? ` AND ${clauses.join(' AND ')}` : '', params };
}

/** 按给定 id 顺序批量取主题（搜索结果需要保持相关度顺序）。viewer 决定能看哪些板块 */
export async function getTopicsByIds(env: Env, ids: number[], viewer: User | null = null): Promise<TopicRow[]> {
  const unique = [...new Set(ids.filter((id) => Number.isFinite(id) && id > 0))];
  if (!unique.length) return [];
  const placeholders = unique.map(() => '?').join(',');
  const vis = visibilityWhere(viewer, 'list');
  const rows = await all<TopicRow>(
    env,
    `${TOPIC_SELECT} WHERE t.id IN (${placeholders}) AND t.is_deleted = 0${vis.sql ? ` AND ${vis.sql}` : ''}`,
    ...unique,
    ...vis.params,
  );
  const map = new Map(rows.map((row) => [row.id, row]));
  return unique.map((id) => map.get(id)).filter((row): row is TopicRow => !!row);
}

export async function getTopic(env: Env, id: number): Promise<Topic | null> {
  return first<Topic>(env, 'SELECT * FROM topics WHERE id = ?', id);
}

export async function getTrendingTopics(env: Env, limit = 5, viewer: User | null = null): Promise<TopicRow[]> {
  const since = Date.now() - 7 * 86400000;
  const vis = visibilityWhere(viewer, 'list');
  return all<TopicRow>(
    env,
    `${TOPIC_SELECT} WHERE t.is_deleted = 0 AND t.last_post_at > ?${vis.sql ? ` AND ${vis.sql}` : ''}
     ORDER BY (t.reply_count * 4 + t.like_count * 3 + t.views * 0.1) DESC, t.last_post_at DESC LIMIT ?`,
    since,
    ...vis.params,
    limit,
  );
}

export async function incrementViews(env: Env, topicId: number): Promise<void> {
  await env.DB.prepare('UPDATE topics SET views = views + 1 WHERE id = ?').bind(topicId).run();
}

/* ------------------------------------------------------------------ 回复 */

export async function getPosts(
  env: Env,
  topicId: number,
  page: number,
  perPage: number,
  viewerId?: string | null,
  sort: 'asc' | 'desc' = 'asc',
): Promise<{ posts: any[]; total: number; totalPages: number }> {
  const offset = sort === 'desc' ? 0 : (page - 1) * perPage;
  const rows = await all<any>(
    env,
    `SELECT p.*, u.username AS author_username, u.display_name AS author_name, u.avatar_url AS author_avatar,
            u.role AS author_role, u.post_count AS author_post_count, u.created_at AS author_created_at, u.bio AS author_bio,
            ru.username AS reply_to_username,
            CASE WHEN ? = '' THEN 0 ELSE EXISTS(
              SELECT 1 FROM likes l WHERE l.user_id = ? AND l.target_type = 'post' AND l.target_id = p.id
            ) END AS liked
     FROM posts p
     JOIN users u ON u.id = p.author_id
     LEFT JOIN posts rp ON rp.id = p.reply_to_post_id
     LEFT JOIN users ru ON ru.id = rp.author_id
     WHERE p.topic_id = ? AND p.is_deleted = 0
     ORDER BY p.position ${sort === 'desc' ? 'DESC' : 'ASC'}
     LIMIT ? OFFSET ?`,
    viewerId ?? '',
    viewerId ?? '',
    topicId,
    perPage,
    offset,
  );
  const countRow = await first<{ n: number }>(
    env,
    'SELECT COUNT(*) AS n FROM posts WHERE topic_id = ? AND is_deleted = 0',
    topicId,
  );
  const total = countRow?.n ?? 0;
  return { posts: rows, total, totalPages: Math.max(1, Math.ceil(total / perPage)) };
}

/* ------------------------------------------------------------------ 写入 */

/**
 * 取主题首楼（position = 1）。翻页到后面的回复页时首楼不在列表里，
 * 但文章正文仍要渲染，所以单独按楼层位置取一次。
 */
export async function getOpPost(
  env: Env,
  topicId: number,
  viewerId?: string | null,
): Promise<any | null> {
  return first<any>(
    env,
    `SELECT p.*, u.username AS author_username, u.display_name AS author_name, u.avatar_url AS author_avatar,
            u.role AS author_role, u.post_count AS author_post_count, u.created_at AS author_created_at,
            ru.username AS reply_to_username,
            CASE WHEN ? = '' THEN 0 ELSE EXISTS(
              SELECT 1 FROM likes l WHERE l.user_id = ? AND l.target_type = 'post' AND l.target_id = p.id
            ) END AS liked
     FROM posts p
     JOIN users u ON u.id = p.author_id
     LEFT JOIN posts rp ON rp.id = p.reply_to_post_id
     LEFT JOIN users ru ON ru.id = rp.author_id
     WHERE p.topic_id = ? AND p.position = 1 AND p.is_deleted = 0
     LIMIT 1`,
    viewerId ?? '',
    viewerId ?? '',
    topicId,
  );
}

export async function createTopic(
  env: Env,
  input: { categoryId: number; authorId: string; title: string; content: string; tags: string[]; visibility?: string | null },
): Promise<number> {
  const now = Date.now();
  const html = renderMarkdown(input.content);
  const res = await env.DB.prepare(
    `INSERT INTO topics (category_id, author_id, title, slug, excerpt, tags, visibility, last_post_at, last_poster_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      input.categoryId,
      input.authorId,
      input.title,
      slugify(input.title),
      excerptOf(input.content),
      input.tags.join(','),
      input.visibility ?? null,
      now,
      input.authorId,
      now,
      now,
    )
    .run();
  const topicId = Number(res.meta.last_row_id);

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO posts (topic_id, author_id, content, content_html, renderer_version, position, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)`,
    ).bind(topicId, input.authorId, input.content, html, RENDERER_VERSION, now),
    env.DB.prepare('UPDATE topics SET reply_count = 0 WHERE id = ?').bind(topicId),
    env.DB.prepare('UPDATE users SET topic_count = topic_count + 1, post_count = post_count + 1 WHERE id = ?').bind(input.authorId),
    env.DB.prepare('UPDATE categories SET topic_count = topic_count + 1, post_count = post_count + 1 WHERE id = ?').bind(
      input.categoryId,
    ),
  ]);

  return topicId;
}

export async function createPost(
  env: Env,
  input: { topicId: number; authorId: string; content: string; replyToPostId?: number | null },
): Promise<number> {
  const now = Date.now();
  const html = renderMarkdown(input.content);
  const res = await env.DB.prepare(
    `INSERT INTO posts (topic_id, author_id, content, content_html, renderer_version, reply_to_post_id, position, created_at)
     VALUES (?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM posts WHERE topic_id = ?), ?)`,
  )
    .bind(
      input.topicId,
      input.authorId,
      input.content,
      html,
      RENDERER_VERSION,
      input.replyToPostId ?? null,
      input.topicId,
      now,
    )
    .run();
  const postId = Number(res.meta.last_row_id);

  const topic = await getTopic(env, input.topicId);
  await env.DB.batch([
    env.DB.prepare(
      'UPDATE topics SET reply_count = reply_count + 1, last_post_at = ?, last_poster_id = ?, updated_at = ? WHERE id = ?',
    ).bind(now, input.authorId, now, input.topicId),
    env.DB.prepare('UPDATE users SET post_count = post_count + 1 WHERE id = ?').bind(input.authorId),
    env.DB.prepare('UPDATE categories SET post_count = post_count + 1 WHERE id = ?').bind(topic?.category_id ?? 0),
  ]);

  return postId;
}

export async function notify(
  env: Env,
  input: { userId: string; actorId: string; type: string; topicId?: number; postId?: number },
): Promise<void> {
  if (input.userId === input.actorId) return;
  await env.DB.prepare(
    'INSERT INTO notifications (user_id, actor_id, type, topic_id, post_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(input.userId, input.actorId, input.type, input.topicId ?? null, input.postId ?? null, Date.now())
    .run();
}

export async function notifyMentions(
  env: Env,
  content: string,
  actor: User,
  topicId: number,
  postId: number,
): Promise<void> {
  const names = extractMentions(content).filter((n) => n.toLowerCase() !== actor.username.toLowerCase());
  if (!names.length) return;
  const stmts = names.map((name) =>
    env.DB.prepare(
      `INSERT INTO notifications (user_id, actor_id, type, topic_id, post_id, created_at)
       SELECT id, ?, 'mention', ?, ?, ? FROM users WHERE lower(username) = lower(?) AND id != ?`,
    ).bind(actor.id, topicId, postId, Date.now(), name, actor.id),
  );
  await env.DB.batch(stmts);
}

export async function toggleLike(
  env: Env,
  userId: string,
  targetType: 'topic' | 'post',
  targetId: number,
): Promise<{ liked: boolean; count: number }> {
  const existing = await first<{ n: number }>(
    env,
    'SELECT COUNT(*) AS n FROM likes WHERE user_id = ? AND target_type = ? AND target_id = ?',
    userId,
    targetType,
    targetId,
  );
  const liked = (existing?.n ?? 0) > 0;
  const table = targetType === 'topic' ? 'topics' : 'posts';

  if (liked) {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM likes WHERE user_id = ? AND target_type = ? AND target_id = ?').bind(
        userId,
        targetType,
        targetId,
      ),
      env.DB.prepare(`UPDATE ${table} SET like_count = MAX(like_count - 1, 0) WHERE id = ?`).bind(targetId),
    ]);
  } else {
    await env.DB.batch([
      env.DB.prepare('INSERT OR IGNORE INTO likes (user_id, target_type, target_id, created_at) VALUES (?, ?, ?, ?)').bind(
        userId,
        targetType,
        targetId,
        Date.now(),
      ),
      env.DB.prepare(`UPDATE ${table} SET like_count = like_count + 1 WHERE id = ?`).bind(targetId),
    ]);
  }

  const row = await first<{ c: number }>(env, `SELECT like_count AS c FROM ${table} WHERE id = ?`, targetId);
  return { liked: !liked, count: row?.c ?? 0 };
}

export async function toggleBookmark(env: Env, userId: string, topicId: number): Promise<{ bookmarked: boolean }> {
  const existing = await first<{ n: number }>(
    env,
    'SELECT COUNT(*) AS n FROM bookmarks WHERE user_id = ? AND topic_id = ?',
    userId,
    topicId,
  );
  if ((existing?.n ?? 0) > 0) {
    await env.DB.prepare('DELETE FROM bookmarks WHERE user_id = ? AND topic_id = ?').bind(userId, topicId).run();
    return { bookmarked: false };
  }
  await env.DB.prepare('INSERT INTO bookmarks (user_id, topic_id, created_at) VALUES (?, ?, ?)')
    .bind(userId, topicId, Date.now())
    .run();
  return { bookmarked: true };
}

export async function isBookmarked(env: Env, userId: string | null, topicId: number): Promise<boolean> {
  if (!userId) return false;
  const row = await first<{ n: number }>(
    env,
    'SELECT COUNT(*) AS n FROM bookmarks WHERE user_id = ? AND topic_id = ?',
    userId,
    topicId,
  );
  return (row?.n ?? 0) > 0;
}

/* ------------------------------------------------------------------ 关注 */

/**
 * 关注 / 取消关注主题。
 * 与收藏分开：关注只表示「有新回复时通知我」，不影响收藏列表。
 */
export async function toggleFollow(env: Env, userId: string, topicId: number): Promise<{ following: boolean }> {
  const existing = await first<{ n: number }>(
    env,
    'SELECT COUNT(*) AS n FROM topic_follows WHERE user_id = ? AND topic_id = ?',
    userId,
    topicId,
  );
  if ((existing?.n ?? 0) > 0) {
    await env.DB.prepare('DELETE FROM topic_follows WHERE user_id = ? AND topic_id = ?').bind(userId, topicId).run();
    return { following: false };
  }
  await env.DB.prepare('INSERT OR IGNORE INTO topic_follows (user_id, topic_id, created_at) VALUES (?, ?, ?)')
    .bind(userId, topicId, Date.now())
    .run();
  return { following: true };
}

export async function isFollowing(env: Env, userId: string | null, topicId: number): Promise<boolean> {
  if (!userId) return false;
  const row = await first<{ n: number }>(
    env,
    'SELECT COUNT(*) AS n FROM topic_follows WHERE user_id = ? AND topic_id = ?',
    userId,
    topicId,
  );
  return (row?.n ?? 0) > 0;
}

/** 用户关注的主题列表 */
export async function followedTopics(
  env: Env,
  userId: string,
  limit = 40,
  viewer: User | null = null,
): Promise<TopicRow[]> {
  const vis = visibilityWhere(viewer, 'list');
  return all<TopicRow>(
    env,
    `${TOPIC_SELECT}
     JOIN topic_follows f ON f.topic_id = t.id
     WHERE f.user_id = ? AND t.is_deleted = 0${vis.sql ? ` AND ${vis.sql}` : ''}
     ORDER BY t.last_post_at DESC LIMIT ?`,
    userId,
    ...vis.params,
    limit,
  );
}

/**
 * 给一个主题的所有关注者发通知（跳过作者本人与刚刚发帖的人）。
 * 新回复走这条路径，主题作者另外由单条 notify 通知，不会重复。
 */
export async function notifyFollowers(
  env: Env,
  input: { topicId: number; actorId: string; postId: number; authorId: string },
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO notifications (user_id, actor_id, type, topic_id, post_id, created_at)
     SELECT f.user_id, ?, 'follow', ?, ?, ?
       FROM topic_follows f
      WHERE f.topic_id = ? AND f.user_id != ? AND f.user_id != ?`,
  )
    .bind(input.actorId, input.topicId, input.postId, Date.now(), input.topicId, input.actorId, input.authorId)
    .run();
}

/* ------------------------------------------------------------------ 草稿 */

export interface DraftRow {
  id: number;
  user_id: string;
  kind: 'new' | 'reply' | 'edit';
  topic_id: number | null;
  post_id: number | null;
  title: string;
  content: string;
  tags: string;
  created_at: number;
  updated_at: number;
  /** 关联主题标题（草稿列表展示用） */
  topic_title?: string | null;
}

/**
 * 保存草稿：同一用户同一槽位（kind + 主题 / 楼层）只保留一份，重复保存即覆盖。
 * 内容为空时视为删除，避免留下空草稿。
 */
export async function saveDraft(
  env: Env,
  input: {
    userId: string;
    kind: 'new' | 'reply' | 'edit';
    topicId?: number | null;
    postId?: number | null;
    title?: string;
    content: string;
    tags?: string;
  },
): Promise<void> {
  const topicId = input.topicId ?? null;
  const postId = input.postId ?? null;
  if (!input.content.trim() && !(input.title || '').trim()) {
    await env.DB.prepare(
      `DELETE FROM drafts WHERE user_id = ? AND kind = ?
         AND COALESCE(topic_id, 0) = COALESCE(?, 0) AND COALESCE(post_id, 0) = COALESCE(?, 0)`,
    )
      .bind(input.userId, input.kind, topicId, postId)
      .run();
    return;
  }
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO drafts (user_id, kind, topic_id, post_id, title, content, tags, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id, kind, COALESCE(topic_id, 0), COALESCE(post_id, 0))
     DO UPDATE SET title = excluded.title, content = excluded.content, tags = excluded.tags, updated_at = excluded.updated_at`,
  )
    .bind(
      input.userId,
      input.kind,
      topicId,
      postId,
      (input.title || '').slice(0, 200),
      input.content.slice(0, 40000),
      (input.tags || '').slice(0, 200),
      now,
      now,
    )
    .run();
}

export async function listDrafts(env: Env, userId: string, limit = 50): Promise<DraftRow[]> {
  return all<DraftRow>(
    env,
    `SELECT d.*, t.title AS topic_title
       FROM drafts d
       LEFT JOIN topics t ON t.id = d.topic_id AND t.is_deleted = 0
      WHERE d.user_id = ?
      ORDER BY d.updated_at DESC LIMIT ?`,
    userId,
    limit,
  );
}

export async function deleteDraft(env: Env, userId: string, id: number): Promise<boolean> {
  const res = await env.DB.prepare('DELETE FROM drafts WHERE id = ? AND user_id = ?').bind(id, userId).run();
  return (res.meta.changes ?? 0) > 0;
}

/** 取某个槽位的草稿（编辑页 / 回复框预填用） */
export async function getDraft(
  env: Env,
  userId: string,
  kind: 'new' | 'reply' | 'edit',
  topicId: number | null = null,
  postId: number | null = null,
): Promise<DraftRow | null> {
  return first<DraftRow>(
    env,
    `SELECT * FROM drafts WHERE user_id = ? AND kind = ?
       AND COALESCE(topic_id, 0) = COALESCE(?, 0) AND COALESCE(post_id, 0) = COALESCE(?, 0)`,
    userId,
    kind,
    topicId,
    postId,
  );
}

/* ------------------------------------------------------------------ 板块关注 */

/** 板块关注通知窗口：同一板块内 3 小时内只提醒一次，避免大板块刷屏 */
export const CATEGORY_NOTIFY_WINDOW_MS = 3 * 60 * 60 * 1000;

export async function toggleCategoryFollow(
  env: Env,
  userId: string,
  categoryId: number,
): Promise<{ following: boolean }> {
  const existing = await first<{ n: number }>(
    env,
    'SELECT COUNT(*) AS n FROM category_follows WHERE user_id = ? AND category_id = ?',
    userId,
    categoryId,
  );
  if ((existing?.n ?? 0) > 0) {
    await env.DB.prepare('DELETE FROM category_follows WHERE user_id = ? AND category_id = ?')
      .bind(userId, categoryId)
      .run();
    // 一并清掉限频记录：下次重新关注应当立刻能收到通知
    await env.DB.prepare('DELETE FROM category_follow_digest WHERE user_id = ? AND category_id = ?')
      .bind(userId, categoryId)
      .run();
    return { following: false };
  }
  await env.DB.prepare('INSERT OR IGNORE INTO category_follows (user_id, category_id, created_at) VALUES (?, ?, ?)')
    .bind(userId, categoryId, Date.now())
    .run();
  return { following: true };
}

export async function isFollowingCategory(
  env: Env,
  userId: string | null,
  categoryId: number,
): Promise<boolean> {
  if (!userId) return false;
  const row = await first<{ n: number }>(
    env,
    'SELECT COUNT(*) AS n FROM category_follows WHERE user_id = ? AND category_id = ?',
    userId,
    categoryId,
  );
  return (row?.n ?? 0) > 0;
}

/** 用户关注的板块 */
export async function followedCategories(env: Env, userId: string): Promise<Category[]> {
  return all<Category>(
    env,
    `SELECT c.* FROM categories c
       JOIN category_follows f ON f.category_id = c.id
      WHERE f.user_id = ?
      ORDER BY c.position ASC, c.id ASC`,
    userId,
  );
}

/**
 * 新主题发布后，通知该板块的关注者。
 * 限频：同一用户在同一个板块内，窗口期内只写一条通知；被限频的成员直接跳过，
 * 不做「待补发」——用户打开板块就能看到全部新主题，没有必要滚动补发。
 */
export async function notifyCategoryFollowers(
  env: Env,
  input: { categoryId: number; topicId: number; authorId: string },
): Promise<void> {
  const now = Date.now();
  const cutoff = now - CATEGORY_NOTIFY_WINDOW_MS;

  // 只挑出窗口外（或从未通知过）的成员，一次查询拿到名单
  const targets = await all<{ user_id: string }>(
    env,
    `SELECT f.user_id
       FROM category_follows f
       LEFT JOIN category_follow_digest d
              ON d.user_id = f.user_id AND d.category_id = f.category_id
      WHERE f.category_id = ?
        AND f.user_id != ?
        AND (d.last_notified IS NULL OR d.last_notified < ?)`,
    input.categoryId,
    input.authorId,
    cutoff,
  );
  if (!targets.length) return;

  const stmts = targets.flatMap((t) => [
    env.DB.prepare(
      `INSERT INTO notifications (user_id, actor_id, type, topic_id, post_id, created_at)
       VALUES (?, ?, 'category', ?, NULL, ?)`,
    ).bind(t.user_id, input.authorId, input.topicId, now),
    env.DB.prepare(
      `INSERT INTO category_follow_digest (user_id, category_id, last_notified) VALUES (?, ?, ?)
       ON CONFLICT (user_id, category_id) DO UPDATE SET last_notified = excluded.last_notified`,
    ).bind(t.user_id, input.categoryId, now),
  ]);
  await env.DB.batch(stmts);
}

/** 批量取消关注板块（设置页用），仅作用于当前用户 */
export async function unfollowCategories(env: Env, userId: string, categoryIds: number[]): Promise<number> {
  if (!categoryIds.length) return 0;
  const placeholders = categoryIds.map(() => '?').join(',');
  const res = await env.DB.prepare(
    `DELETE FROM category_follows WHERE user_id = ? AND category_id IN (${placeholders})`,
  )
    .bind(userId, ...categoryIds)
    .run();
  await env.DB.prepare(
    `DELETE FROM category_follow_digest WHERE user_id = ? AND category_id IN (${placeholders})`,
  )
    .bind(userId, ...categoryIds)
    .run();
  return res.meta.changes ?? 0;
}

/* ------------------------------------------------------------------ 用户 */

export async function getUserByUsername(env: Env, username: string): Promise<User | null> {
  return first<User>(env, 'SELECT * FROM users WHERE lower(username) = lower(?)', username);
}

export async function getUserById(env: Env, id: string): Promise<User | null> {
  return first<User>(env, 'SELECT * FROM users WHERE id = ?', id);
}

export async function topMembers(env: Env, limit = 8): Promise<User[]> {
  return all<User>(
    env,
    `SELECT * FROM users WHERE status != 'banned'
     ORDER BY (topic_count * 3 + post_count) DESC, created_at ASC LIMIT ?`,
    limit,
  );
}

export async function stats(env: Env, viewer: User | null = null): Promise<{
  users: number;
  topics: number;
  posts: number;
  likes: number;
  online: number;
  newUsers: number;
}> {
  // 审计修复：站点概览（topics/posts）按查看者可见性统计——匿名口径下受限板块里的
  // 帖子与回复不再计入，消除「概览 3 回复、公开帖全部 0 回复」的矛盾；admin 后台传 ctx.user 为全量口径。
  const vis = visibilityWhere(viewer, 'list', { topic: 't', category: 'c' });
  const visClause = vis.sql ? ` AND ${vis.sql}` : '';
  const row = await first<any>(
    env,
    `SELECT
       (SELECT COUNT(*) FROM users) AS users,
       (SELECT COUNT(*) FROM topics t JOIN categories c ON c.id = t.category_id
         WHERE t.is_deleted = 0${visClause}) AS topics,
       (SELECT COUNT(*) FROM posts p JOIN topics t ON t.id = p.topic_id JOIN categories c ON c.id = t.category_id
         WHERE p.is_deleted = 0 AND t.is_deleted = 0${visClause}) AS posts,
       (SELECT COUNT(*) FROM likes) AS likes,
       (SELECT COUNT(*) FROM users WHERE last_seen_at > ?) AS online,
       (SELECT COUNT(*) FROM users WHERE created_at > ?) AS newUsers`,
    ...vis.params,
    ...vis.params,
    Date.now() - 5 * 60 * 1000,
    Date.now() - 7 * 86400000,
  );
  return { users: 0, topics: 0, posts: 0, likes: 0, online: 0, newUsers: 0, ...(row || {}) };
}

export async function onlineUsers(env: Env, limit = 6): Promise<User[]> {
  return all<User>(
    env,
    'SELECT * FROM users WHERE last_seen_at > ? ORDER BY last_seen_at DESC LIMIT ?',
    Date.now() - 5 * 60 * 1000,
    limit,
  );
}

/* ------------------------------------------------------------------ 通知 */

export interface NotificationRow {
  id: number;
  type: string;
  topic_id: number | null;
  post_id: number | null;
  created_at: number;
  is_read: number;
  actor_name: string | null;
  actor_username: string | null;
  actor_avatar: string | null;
  /** 主题标题；主题已被删除时为 NULL */
  topic_title: string | null;
  /** 命中楼层在主题里的位置（1 = 首楼），用于算出跳转分页 */
  post_position: number | null;
  /** 命中的楼层 id，用于 #p{id} 锚点 */
  anchor_post_id: number | null;
}

/** 通知类型 → 用户可见分组。system / like 归入「其他」，避免页签过多。 */
export const NOTIFICATION_TYPES = ['reply', 'mention', 'follow', 'category'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** 通知列表：支持只看未读、按类型过滤；楼层位置用于直接跳到具体某一楼。
 *  指向当前用户无权查看的主题时，主题标题置空、也不计入未读。 */
export async function listNotifications(
  env: Env,
  userId: string,
  opts: { unreadOnly?: boolean; types?: string[]; limit?: number } = {},
  viewer: User | null = null,
): Promise<NotificationRow[]> {
  const limit = Math.min(Math.max(opts.limit ?? 60, 1), 200);
  // 通知列表属于站内列表：能看见的板块里，帖子自设档位不挡显示
  const vis = visibilityWhere(viewer, 'list', { topic: 'vt', category: 'vc' });
  const clauses = ['n.user_id = ?'];
  const params: unknown[] = [userId];
  if (opts.unreadOnly) clauses.push('n.is_read = 0');
  if (opts.types?.length) {
    clauses.push(`n.type IN (${opts.types.map(() => '?').join(',')})`);
    params.push(...opts.types);
  }
  if (vis.sql) {
    // 主题不存在（被删）时仍是合法通知，所以用 EXISTS 而不是 JOIN 硬过滤
    clauses.push(`(n.topic_id IS NULL OR EXISTS (
      SELECT 1 FROM topics vt JOIN categories vc ON vc.id = vt.category_id
      WHERE vt.id = n.topic_id AND ${vis.sql}
    ))`);
    params.push(...vis.params);
  }
  params.push(limit);
  return all<NotificationRow>(
    env,
    `SELECT n.id, n.type, n.topic_id, n.post_id, n.created_at, n.is_read,
            u.display_name AS actor_name, u.username AS actor_username, u.avatar_url AS actor_avatar,
            t.title AS topic_title,
            ap.position AS post_position, ap.id AS anchor_post_id
     FROM notifications n
     LEFT JOIN users u ON u.id = n.actor_id
     LEFT JOIN topics t ON t.id = n.topic_id AND t.is_deleted = 0
     LEFT JOIN posts ap ON ap.id = n.post_id AND ap.is_deleted = 0
     WHERE ${clauses.join(' AND ')}
     ORDER BY n.created_at DESC LIMIT ?`,
    ...params,
  );
}

/** 各类型的未读数量，用于页签上的角标。不可见主题的通知不计入 */
export async function notificationTypeCounts(
  env: Env,
  userId: string,
  viewer: User | null = null,
): Promise<Record<string, { total: number; unread: number }>> {
  const vis = visibilityWhere(viewer, 'list', { topic: 'vt', category: 'vc' });
  const visibleSql = vis.sql
    ? `AND (n.topic_id IS NULL OR EXISTS (
         SELECT 1 FROM topics vt JOIN categories vc ON vc.id = vt.category_id
         WHERE vt.id = n.topic_id AND ${vis.sql}
       ))`
    : '';
  const rows = await all<{ type: string; total: number; unread: number }>(
    env,
    `SELECT n.type,
            COUNT(*) AS total,
            SUM(CASE WHEN n.is_read = 0 THEN 1 ELSE 0 END) AS unread
       FROM notifications n WHERE n.user_id = ? ${visibleSql} GROUP BY n.type`,
    userId,
    ...vis.params,
  );
  const out: Record<string, { total: number; unread: number }> = {};
  for (const r of rows) out[r.type] = { total: Number(r.total), unread: Number(r.unread) };
  return out;
}

/** 批量标记已读 / 删除，按当前用户作用域执行，返回实际影响行数 */
export async function bulkNotifications(
  env: Env,
  userId: string,
  ids: number[],
  action: 'read' | 'delete',
): Promise<number> {
  if (!ids.length) return 0;
  const placeholders = ids.map(() => '?').join(',');
  const sql =
    action === 'delete'
      ? `DELETE FROM notifications WHERE user_id = ? AND id IN (${placeholders})`
      : `UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0 AND id IN (${placeholders})`;
  const res = await env.DB.prepare(sql).bind(userId, ...ids).run();
  return res.meta.changes ?? 0;
}

/** 单条通知标记已读（点开即读，不用等「全部已读」） */
export async function markNotificationRead(env: Env, userId: string, id: number): Promise<void> {
  await env.DB.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ? AND is_read = 0')
    .bind(id, userId)
    .run();
}

export async function markAllNotificationsRead(env: Env, userId: string): Promise<void> {
  await env.DB.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0')
    .bind(userId)
    .run();
}

/** 已读通知保留天数：超过这个时间的已读通知在用户下次访问时清掉 */
export const NOTIFICATION_RETENTION_DAYS = 30;

/**
 * 通知防膨胀：清理超过保留期的「已读」通知。
 *
 * 只删已读的，未读无论多旧都保留——被忽略的未读恰恰是需要被看见的。
 * 放在通知页访问时按用户执行，一次 DELETE 带索引，不会成为热点。
 */
export async function pruneReadNotifications(env: Env, userId: string): Promise<number> {
  const cutoff = Date.now() - NOTIFICATION_RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const res = await env.DB.prepare('DELETE FROM notifications WHERE user_id = ? AND is_read = 1 AND created_at < ?')
    .bind(userId, cutoff)
    .run();
  return res.meta.changes ?? 0;
}

export async function unreadNotifications(env: Env, userId: string, viewer: User | null = null): Promise<number> {
  const vis = visibilityWhere(viewer, 'list', { topic: 'vt', category: 'vc' });
  const visibleSql = vis.sql
    ? `AND (n.topic_id IS NULL OR EXISTS (
         SELECT 1 FROM topics vt JOIN categories vc ON vc.id = vt.category_id
         WHERE vt.id = n.topic_id AND ${vis.sql}
       ))`
    : '';
  const row = await first<{ n: number }>(
    env,
    `SELECT COUNT(*) AS n FROM notifications n WHERE n.user_id = ? AND n.is_read = 0 ${visibleSql}`,
    userId,
    ...vis.params,
  );
  return row?.n ?? 0;
}

export async function bookmarkedTopics(
  env: Env,
  userId: string,
  limit = 20,
  viewer: User | null = null,
): Promise<TopicRow[]> {
  const vis = visibilityWhere(viewer, 'list');
  return all<TopicRow>(
    env,
    `${TOPIC_SELECT} JOIN bookmarks b ON b.topic_id = t.id
     WHERE b.user_id = ? AND t.is_deleted = 0${vis.sql ? ` AND ${vis.sql}` : ''}
     ORDER BY b.created_at DESC LIMIT ?`,
    userId,
    ...vis.params,
    limit,
  );
}

export async function likesReceived(env: Env, userId: string): Promise<number> {
  const row = await first<{ n: number }>(
    env,
    `SELECT COUNT(*) AS n
       FROM likes l
       JOIN posts p ON p.id = l.target_id AND l.target_type = 'post'
       JOIN topics t ON t.id = p.topic_id
      WHERE p.author_id = ? AND p.is_deleted = 0 AND t.is_deleted = 0`,
    userId,
  );
  return row?.n ?? 0;
}

/**
 * 个人中心统计：按未删除内容实时计数，不读 users 的计数列。
 *
 * users.topic_count / post_count 是维护型计数（软删除不回撤、post_count 含首楼），
 * 展示用会多算。这里的口径：
 *   - topics：未删除主题数
 *   - replies：未删除主题下、未删除且 position > 1 的帖子（首楼算主题，不算回复）
 */
export async function profileStats(
  env: Env,
  userId: string,
): Promise<{ topics: number; replies: number }> {
  const row = await first<{ topics: number; replies: number }>(
    env,
    `SELECT
       (SELECT COUNT(*) FROM topics t WHERE t.author_id = ? AND t.is_deleted = 0) AS topics,
       (SELECT COUNT(*) FROM posts p JOIN topics t ON t.id = p.topic_id
         WHERE p.author_id = ? AND p.is_deleted = 0 AND p.position > 1 AND t.is_deleted = 0) AS replies`,
    userId,
    userId,
  );
  return { topics: row?.topics ?? 0, replies: row?.replies ?? 0 };
}

export async function topicsRepliedBy(
  env: Env,
  userId: string,
  limit = 20,
  viewer: User | null = null,
): Promise<TopicRow[]> {
  const vis = visibilityWhere(viewer, 'list');
  return all<TopicRow>(
    env,
    `${TOPIC_SELECT}
     WHERE t.is_deleted = 0 AND EXISTS (
       SELECT 1 FROM posts p WHERE p.topic_id = t.id AND p.author_id = ? AND p.is_deleted = 0 AND p.position > 1
     )${vis.sql ? ` AND ${vis.sql}` : ''}
     ORDER BY t.last_post_at DESC LIMIT ?`,
    userId,
    ...vis.params,
    limit,
  );
}

export async function touchUser(env: Env, user: User): Promise<void> {
  if (user.last_seen_at && Date.now() - user.last_seen_at < 5 * 60 * 1000) return;
  await env.DB.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').bind(Date.now(), user.id).run();
}

/* ------------------------------------------------------------------ 私信 */

export interface ConversationRow {
  id: number;
  user_a_id: string;
  user_b_id: string;
  last_message_at: number;
  last_message_preview: string;
  a_unread: number;
  b_unread: number;
  other_id: string;
  other_username: string;
  other_name: string;
  other_avatar: string | null;
  unread: number;
}

/** 每对用户固定一条会话：字典序小的 id 存 a 列 */
export async function getOrCreateConversation(env: Env, userA: string, userB: string): Promise<ConversationRow['id']> {
  const [a, b] = userA < userB ? [userA, userB] : [userB, userA];
  const existing = await first<{ id: number }>(
    env,
    'SELECT id FROM conversations WHERE user_a_id = ? AND user_b_id = ?',
    a,
    b,
  );
  if (existing) return existing.id;
  const res = await env.DB.prepare(
    'INSERT OR IGNORE INTO conversations (user_a_id, user_b_id, last_message_at) VALUES (?, ?, ?)',
  )
    .bind(a, b, Date.now())
    .run();
  if (Number(res.meta.last_row_id) > 0) return Number(res.meta.last_row_id);
  const retry = await first<{ id: number }>(
    env,
    'SELECT id FROM conversations WHERE user_a_id = ? AND user_b_id = ?',
    a,
    b,
  );
  return retry?.id ?? 0;
}

export async function listConversations(env: Env, userId: string, limit = 50): Promise<ConversationRow[]> {
  return all<ConversationRow>(
    env,
    `SELECT c.*, o.id AS other_id, o.username AS other_username, o.display_name AS other_name, o.avatar_url AS other_avatar,
            CASE WHEN c.user_a_id = ? THEN c.a_unread ELSE c.b_unread END AS unread
     FROM conversations c
     JOIN users o ON o.id = CASE WHEN c.user_a_id = ? THEN c.user_b_id ELSE c.user_a_id END
     WHERE c.user_a_id = ? OR c.user_b_id = ?
     ORDER BY c.last_message_at DESC LIMIT ?`,
    userId,
    userId,
    userId,
    userId,
    limit,
  );
}

export async function getConversation(
  env: Env,
  id: number,
  userId: string,
): Promise<ConversationRow | null> {
  const row = await first<ConversationRow>(
    env,
    `SELECT c.*, o.id AS other_id, o.username AS other_username, o.display_name AS other_name, o.avatar_url AS other_avatar,
            CASE WHEN c.user_a_id = ? THEN c.a_unread ELSE c.b_unread END AS unread
     FROM conversations c
     JOIN users o ON o.id = CASE WHEN c.user_a_id = ? THEN c.user_b_id ELSE c.user_a_id END
     WHERE c.id = ? AND (c.user_a_id = ? OR c.user_b_id = ?)`,
    userId,
    userId,
    id,
    userId,
    userId,
  );
  return row;
}

export async function listMessages(
  env: Env,
  conversationId: number,
  before?: number,
  limit = 50,
): Promise<any[]> {
  if (before) {
    return all<any>(
      env,
      `SELECT m.*, u.username AS sender_username, u.display_name AS sender_name, u.avatar_url AS sender_avatar
       FROM messages m JOIN users u ON u.id = m.sender_id
       WHERE m.conversation_id = ? AND m.is_deleted = 0 AND m.id < ?
       ORDER BY m.id DESC LIMIT ?`,
      conversationId,
      before,
      limit,
    );
  }
  const rows = await all<any>(
    env,
    `SELECT m.*, u.username AS sender_username, u.display_name AS sender_name, u.avatar_url AS sender_avatar
     FROM messages m JOIN users u ON u.id = m.sender_id
     WHERE m.conversation_id = ? AND m.is_deleted = 0
     ORDER BY m.id DESC LIMIT ?`,
    conversationId,
    limit,
  );
  return rows.reverse();
}

/** 发送私信：写入消息 + 更新会话预览/未读数，一个 batch 保证一致性 */
export async function sendMessage(
  env: Env,
  conversationId: number,
  senderId: string,
  body: string,
): Promise<number> {
  const now = Date.now();
  const html = renderMarkdown(body);
  const preview = excerptOf(body).slice(0, 120);
  const res = await env.DB.prepare(
    `INSERT INTO messages (conversation_id, sender_id, body, body_html, renderer_version, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(conversationId, senderId, body, html, RENDERER_VERSION, now)
    .run();
  const messageId = Number(res.meta.last_row_id);
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE conversations SET last_message_at = ?, last_message_preview = ?,
        a_unread = a_unread + (CASE WHEN user_a_id != ? THEN 1 ELSE 0 END),
        b_unread = b_unread + (CASE WHEN user_b_id != ? THEN 1 ELSE 0 END)
       WHERE id = ?`,
    ).bind(now, preview, senderId, senderId, conversationId),
  ]);
  return messageId;
}

/** 打开会话即已读：把对方发来的未读清零 */
export async function markConversationRead(env: Env, conversation: ConversationRow, userId: string): Promise<void> {
  if (conversation.unread <= 0) return;
  const col = conversation.user_a_id === userId ? 'a_unread' : 'b_unread';
  await env.DB.prepare(`UPDATE conversations SET ${col} = 0 WHERE id = ?`).bind(conversation.id).run();
}

export async function unreadConversations(env: Env, userId: string): Promise<number> {
  const row = await first<{ n: number }>(
    env,
    'SELECT COALESCE(SUM(CASE WHEN user_a_id = ? THEN a_unread ELSE b_unread END), 0) AS n FROM conversations WHERE user_a_id = ? OR user_b_id = ?',
    userId,
    userId,
    userId,
  );
  return row?.n ?? 0;
}

/** 提及某用户的帖子所在的主题（按 @username 文本匹配，排除主题作者本人的自我提及） */
export async function topicsMentioning(
  env: Env,
  username: string,
  userId: string,
  limit = 30,
  viewer: User | null = null,
): Promise<TopicRow[]> {
  const pattern = `%@${username.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const vis = visibilityWhere(viewer, 'list');
  return all<TopicRow>(
    env,
    `${TOPIC_SELECT}
     WHERE t.is_deleted = 0 AND EXISTS (
       SELECT 1 FROM posts p
       WHERE p.topic_id = t.id AND p.is_deleted = 0 AND p.author_id != ?
         AND p.content LIKE ? ESCAPE '\\'
     )${vis.sql ? ` AND ${vis.sql}` : ''}
     ORDER BY t.last_post_at DESC LIMIT ?`,
    userId,
    pattern,
    ...vis.params,
    limit,
  );
}

/* ------------------------------------------------------------------ 编辑 */

export interface EditablePost {
  id: number;
  topic_id: number;
  author_id: string;
  content: string;
  position: number;
  topic_title: string;
  topic_tags: string | null;
  topic_locked: number;
  author_username: string;
  author_name: string;
  author_avatar: string | null;
}

/** 单条回复（含主题与作者信息），用于编辑页与权限判断 */
export async function getPostForEdit(env: Env, postId: number): Promise<EditablePost | null> {
  return first<EditablePost>(
    env,
    `SELECT p.id, p.topic_id, p.author_id, p.content, p.position,
            t.title AS topic_title, t.tags AS topic_tags, t.is_locked AS topic_locked,
            u.username AS author_username, u.display_name AS author_name, u.avatar_url AS author_avatar
     FROM posts p
     JOIN topics t ON t.id = p.topic_id
     JOIN users u ON u.id = p.author_id
     WHERE p.id = ? AND p.is_deleted = 0 AND t.is_deleted = 0`,
    postId,
  );
}

/**
 * 用户编辑自己的回复 / 主题首楼。
 * 主题首楼（position = 1）同步更新标题、标签与摘要；回复只改正文。
 * 返回更新后的楼内位置，用于跳回原楼层。
 */
export async function editPost(
  env: Env,
  input: {
    postId: number;
    content: string;
    /** 仅主题首楼使用：同步更新标题与标签 */
    title?: string;
    tags?: string[];
  },
): Promise<{ topicId: number; position: number; isOp: boolean }> {
  const now = Date.now();
  const html = renderMarkdown(input.content);
  const post = await first<{ id: number; topic_id: number; position: number }>(
    env,
    'SELECT id, topic_id, position FROM posts WHERE id = ? AND is_deleted = 0',
    input.postId,
  );
  if (!post) throw new Error('post_not_found');

  const isOp = post.position === 1;
  const stmts = [
    env.DB.prepare(
      'UPDATE posts SET content = ?, content_html = ?, renderer_version = ?, edited_at = ? WHERE id = ?',
    ).bind(input.content, html, RENDERER_VERSION, now, input.postId),
  ];

  if (isOp && input.title) {
    stmts.push(
      env.DB.prepare(
        'UPDATE topics SET title = ?, slug = ?, excerpt = ?, tags = ?, updated_at = ? WHERE id = ?',
      ).bind(input.title, slugify(input.title), excerptOf(input.content), (input.tags || []).join(','), now, post.topic_id),
    );
  }

  await env.DB.batch(stmts);
  return { topicId: post.topic_id, position: post.position, isOp };
}

/* ------------------------------------------------------------------ 标签 */

/** 热门标签（近期非删除主题的 tags 聚合）。标签云是站内入口，按查看者能看的板块统计 */
export async function popularTags(
  env: Env,
  limit = 30,
  viewer: User | null = null,
): Promise<{ name: string; count: number }[]> {
  const vis = visibilityWhere(viewer, 'list');
  const rows = await all<{ tags: string }>(
    env,
    `SELECT tags FROM topics t JOIN categories c ON c.id = t.category_id
      WHERE t.is_deleted = 0 AND t.tags != ''${vis.sql ? ` AND ${vis.sql}` : ''}
      ORDER BY t.last_post_at DESC LIMIT 5000`,
    ...vis.params,
  );
  const counts = new Map<string, number>();
  for (const r of rows) {
    for (const raw of r.tags.split(',')) {
      const name = raw.trim();
      if (name) counts.set(name, (counts.get(name) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, limit);
}

export async function topicsByTag(
  env: Env,
  tag: string,
  page = 1,
  perPage = 20,
  viewer: User | null = null,
  scope: VisibilityScope = 'list',
): Promise<{ topics: TopicRow[]; total: number; totalPages: number; page: number }> {
  const pattern = `%,${tag.replace(/[\\%_]/g, (m) => `\\${m}`)},%`;
  const vis = visibilityWhere(viewer, scope);
  const where = `WHERE t.is_deleted = 0 AND (',' || t.tags || ',') LIKE ? ESCAPE '\\'${vis.sql ? ` AND ${vis.sql}` : ''}`;
  const params = [pattern, ...vis.params];
  const topics = await all<TopicRow>(
    env,
    `${TOPIC_SELECT} ${where} ORDER BY t.is_pinned DESC, t.last_post_at DESC LIMIT ? OFFSET ?`,
    ...params,
    perPage,
    (page - 1) * perPage,
  );
  const countRow = await first<{ n: number }>(
    env,
    `SELECT COUNT(*) AS n FROM topics t JOIN categories c ON c.id = t.category_id ${where}`,
    ...params,
  );
  const total = countRow?.n ?? 0;
  return { topics, total, totalPages: Math.max(1, Math.ceil(total / perPage)), page };
}

/* ------------------------------------------------------------------ 审计日志 */

export async function logAudit(
  env: Env,
  input: { actorId: string; action: string; targetType: string; targetId?: string | number; detail?: string },
): Promise<void> {
  await env.DB.prepare(
    'INSERT INTO audit_logs (actor_id, action, target_type, target_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(input.actorId, input.action, input.targetType, String(input.targetId ?? ''), input.detail ?? '', Date.now())
    .run();
}

export async function listAuditLogs(env: Env, limit = 100): Promise<any[]> {
  return all<any>(
    env,
    `SELECT a.*, u.username AS actor_username, u.display_name AS actor_name, u.avatar_url AS actor_avatar,
            t.title AS target_title
     FROM audit_logs a
     LEFT JOIN users u ON u.id = a.actor_id
     LEFT JOIN topics t ON a.target_type = 'topic' AND t.id = CAST(a.target_id AS INTEGER)
     ORDER BY a.created_at DESC LIMIT ?`,
    limit,
  );
}

/* ------------------------------------------------------------------ 禁言 */

/** 用户是否处于禁言中（muted_until 在未来） */
export function isMuted(user: { muted_until?: number | null }): boolean {
  return !!user.muted_until && user.muted_until > Date.now();
}

export type { Category, Post, Topic, TopicRow, User };

/* ------------------------------------------------------------------ 上传记录 */

export interface UploadRow {
  id: number;
  key: string;
  uploader_id: string;
  filename: string;
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  created_at: number;
}

/** 某用户在 [since, now) 内已上传的张数，用于每日配额 */
export async function countUploadsSince(env: Env, userId: string, since: number): Promise<number> {
  const row = await first<{ n: number }>(
    env,
    'SELECT COUNT(*) AS n FROM uploads WHERE uploader_id = ? AND created_at >= ?',
    userId,
    since,
  );
  return row?.n ?? 0;
}

export async function recordUpload(
  env: Env,
  input: {
    key: string;
    uploaderId: string;
    filename: string;
    mime: string;
    bytes: number;
    width?: number | null;
    height?: number | null;
  },
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO uploads (key, uploader_id, filename, mime, bytes, width, height, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      input.key,
      input.uploaderId,
      input.filename.slice(0, 120),
      input.mime,
      input.bytes,
      input.width ?? null,
      input.height ?? null,
      Date.now(),
    )
    .run();
}

export async function getUpload(env: Env, key: string): Promise<UploadRow | null> {
  return first<UploadRow>(env, 'SELECT * FROM uploads WHERE key = ?', key);
}

/* ------------------------------------------------------------------ 表情反应 */

/** 固定表情集合：顺序即前端展示顺序 */
export const REACTIONS = ['👍', '❤️', '😂', '🎉', '👀'] as const;
export type Reaction = (typeof REACTIONS)[number];

export function isReaction(value: string): value is Reaction {
  return (REACTIONS as readonly string[]).includes(value);
}

export interface ReactionSummary {
  emoji: string;
  count: number;
  /** 当前用户是否选了这一个 */
  mine: boolean;
}

/** 某楼层的反应汇总；viewerId 为空时 mine 恒为 false */
export async function listReactions(
  env: Env,
  postIds: number[],
  viewerId: string | null,
): Promise<Map<number, ReactionSummary[]>> {
  const out = new Map<number, ReactionSummary[]>();
  if (!postIds.length) return out;

  const placeholders = postIds.map(() => '?').join(',');
  const rows = await all<{ target_id: number; emoji: string; count: number; mine: number }>(
    env,
    `SELECT target_id, emoji, COUNT(*) AS count,
            SUM(CASE WHEN user_id = ? THEN 1 ELSE 0 END) AS mine
       FROM reactions
      WHERE target_type = 'post' AND target_id IN (${placeholders})
      GROUP BY target_id, emoji`,
    viewerId ?? '',
    ...postIds,
  );

  for (const row of rows) {
    const list = out.get(Number(row.target_id)) || [];
    list.push({ emoji: row.emoji, count: Number(row.count), mine: Number(row.mine) > 0 });
    out.set(Number(row.target_id), list);
  }
  // 固定顺序：没有反应的表情不占位（前端用「+」展开全部）
  for (const [id, list] of out) {
    list.sort((a, b) => REACTIONS.indexOf(a.emoji as Reaction) - REACTIONS.indexOf(b.emoji as Reaction));
    out.set(id, list);
  }
  return out;
}

/**
 * 切换反应：点同一个表情 = 取消；点另一个 = 换成那个（同一用户同一楼层只保留一个）。
 * 不产生通知——反应是高频轻操作，逐条通知会淹掉真正的回复。
 */
export async function toggleReaction(
  env: Env,
  userId: string,
  postId: number,
  emoji: Reaction,
): Promise<{ active: boolean; summary: ReactionSummary[] }> {
  const existing = await first<{ emoji: string }>(
    env,
    `SELECT emoji FROM reactions WHERE user_id = ? AND target_type = 'post' AND target_id = ?`,
    userId,
    postId,
  );

  if (existing?.emoji === emoji) {
    await env.DB.prepare(
      `DELETE FROM reactions WHERE user_id = ? AND target_type = 'post' AND target_id = ? AND emoji = ?`,
    )
      .bind(userId, postId, emoji)
      .run();
  } else {
    // 先清掉旧的，再插入新的：保证每人每楼只有一个反应
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM reactions WHERE user_id = ? AND target_type = 'post' AND target_id = ?`).bind(
        userId,
        postId,
      ),
      env.DB.prepare(
        `INSERT INTO reactions (user_id, target_type, target_id, emoji, created_at) VALUES (?, 'post', ?, ?, ?)`,
      ).bind(userId, postId, emoji, Date.now()),
    ]);
  }

  const summary = await listReactions(env, [postId], userId);
  return { active: existing?.emoji !== emoji, summary: summary.get(postId) || [] };
}

/* ------------------------------------------------------------------ 上传引用清理 */

/** 正文里出现的对象键是否还被其他（未删除的）帖子或主题引用 */
export async function isMediaKeyReferenced(
  env: Env,
  key: string,
  exclude: { postId?: number; topicId?: number },
): Promise<boolean> {
  const pattern = `%/media/${key}%`;
  const postRow = await first<{ n: number }>(
    env,
    `SELECT COUNT(*) AS n FROM posts
      WHERE is_deleted = 0 AND content LIKE ? AND id != ?`,
    pattern,
    exclude.postId ?? 0,
  );
  if ((postRow?.n ?? 0) > 0) return true;
  // 主题首楼正文同时存在于 posts，这里只额外看「草稿」是否还引用它
  const draftRow = await first<{ n: number }>(
    env,
    `SELECT COUNT(*) AS n FROM drafts WHERE content LIKE ?`,
    pattern,
  );
  return (draftRow?.n ?? 0) > 0;
}

/** 删除不再被任何内容引用的上传记录（R2 对象交给每日 cron） */
export async function pruneUnreferencedUploads(env: Env, keys: string[]): Promise<number> {
  let removed = 0;
  for (const key of keys) {
    if (await isMediaKeyReferenced(env, key, {})) continue;
    const res = await env.DB.prepare('DELETE FROM uploads WHERE key = ?').bind(key).run();
    removed += res.meta.changes ?? 0;
  }
  return removed;
}

/* ------------------------------------------------------------------ Feed 专用 */

/** 带首楼正文的主题行：Atom 全文输出需要，单独查询避免给列表页多带一列大字段 */
export type FeedTopicRow = TopicRow & { opening_content: string | null };

/**
 * 取最近的主题并附带首楼正文（Markdown 原文）。
 * 与 listTopics 保持同样的排序语义，只是多 join 一次 posts。
 * RSS/Atom 是匿名渠道，固定用严格口径（板块与帖子都得是 public）。
 */
export async function listFeedTopics(
  env: Env,
  opts: { categoryId?: number; limit?: number } = {},
): Promise<FeedTopicRow[]> {
  const limit = Math.min(Math.max(opts.limit ?? 30, 1), 50);
  const vis = visibilityWhere(null, 'strict');
  // 参数顺序必须与 SQL 一致：先可见性，再板块，最后 LIMIT
  const where = opts.categoryId ? 'AND t.category_id = ?' : '';
  const params: unknown[] = opts.categoryId
    ? [...vis.params, opts.categoryId, limit]
    : [...vis.params, limit];
  return all<FeedTopicRow>(
    env,
    `SELECT t.*, c.slug AS category_slug, c.name AS category_name, c.name_en AS category_name_en,
            c.color AS category_color,
            COALESCE(t.visibility, c.visibility, 'admin') AS visibility,
            t.visibility AS own_visibility, c.visibility AS category_visibility,
            u.username AS author_username, u.display_name AS author_name, u.avatar_url AS author_avatar,
            (SELECT p.content FROM posts p WHERE p.topic_id = t.id AND p.position = 1 AND p.is_deleted = 0) AS opening_content
       FROM topics t
       JOIN categories c ON c.id = t.category_id
       JOIN users u ON u.id = t.author_id
      WHERE t.is_deleted = 0 AND ${vis.sql} ${where}
      ORDER BY t.is_pinned DESC, t.last_post_at DESC
      LIMIT ?`,
    ...params,
  );
}
