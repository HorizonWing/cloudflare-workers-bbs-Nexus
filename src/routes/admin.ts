import { get, post } from '../router';
import {
  getCategories,
  getCategoryById,
  getSettings,
  setSetting,
  stats as fetchStats,
  logAudit,
  pruneUnreferencedUploads,
  listAuditLogs,
} from '../lib/db';
import { adminAudit, adminCategories, adminOverview, adminReports, adminSettings, adminTopics, adminUsers } from '../views/admin';
import { errorPage } from '../views/pages';
import { isAdmin, isStaff } from '../lib/auth';
import { isVisibility, normalizeVisibility, stricter } from '../lib/visibility';
import { parseIntParam } from '../lib/utils';
import { extractMediaKeys } from '../lib/uploads';
import type { User } from '../lib/types';
import type { Ctx } from '../types';

const ADMIN_ROLES = new Set(['admin', 'moderator', 'member']);

function guard(ctx: Ctx, adminOnly = false): Response | null {
  if (!ctx.user || !isStaff(ctx.user) || (adminOnly && !isAdmin(ctx.user))) {
    return ctx.html(errorPage(ctx, 403, ctx.t('admin.noPermission')), 403);
  }
  return null;
}

/** 操作完成后的回跳地址：保留列表页的 q / status / page，避免翻页后跳回首屏 */
function topicsBack(ctx: Ctx): string {
  const q = String(ctx.form?.get('q') || '');
  const status = String(ctx.form?.get('status') || '');
  const page = String(ctx.form?.get('page') || '');
  return `/admin/topics?tab=topics${q ? `&q=${encodeURIComponent(q)}` : ''}${
    status ? `&status=${encodeURIComponent(status)}` : ''
  }${page ? `&page=${encodeURIComponent(page)}` : ''}`;
}

get('/admin', async (ctx) => {
  const denied = guard(ctx);
  if (denied) return denied;

  const [siteStats, recent, recentTopics, pending] = await Promise.all([
    fetchStats(ctx.env),
    ctx.env.DB.prepare('SELECT * FROM users ORDER BY created_at DESC LIMIT 8').all<User>(),
    ctx.env.DB.prepare(
      `SELECT t.id, t.title, t.created_at, u.display_name AS author_name
       FROM topics t JOIN users u ON u.id = t.author_id WHERE t.is_deleted = 0
       ORDER BY t.created_at DESC LIMIT 8`,
    ).all<any>(),
    ctx.env.DB.prepare("SELECT COUNT(*) AS n FROM reports WHERE status = 'pending'").first<{ n: number }>(),
  ]);

  return ctx.html(
    adminOverview(ctx, {
      stats: siteStats,
      pending: pending?.n ?? 0,
      recentUsers: recent.results ?? [],
      recentTopics: recentTopics.results ?? [],
    }),
  );
});

get('/admin/users', async (ctx) => {
  const denied = guard(ctx, true);
  if (denied) return denied;

  const q = (ctx.query.get('q') || '').trim().slice(0, 60);
  const page = parseIntParam(ctx.query.get('page'), 1);
  const perPage = 25;

  const where = q ? 'WHERE username LIKE ? OR email LIKE ? OR display_name LIKE ?' : '';
  const params = q ? [`%${q}%`, `%${q}%`, `%${q}%`] : [];

  const [rows, total] = await Promise.all([
    ctx.env.DB.prepare(`SELECT * FROM users ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
      .bind(...params, perPage, (page - 1) * perPage)
      .all<User>(),
    ctx.env.DB.prepare(`SELECT COUNT(*) AS n FROM users ${where}`)
      .bind(...params)
      .first<{ n: number }>(),
  ]);

  const totalCount = total?.n ?? 0;
  return ctx.html(
    adminUsers(ctx, {
      users: rows.results ?? [],
      q,
      page,
      totalPages: Math.max(1, Math.ceil(totalCount / perPage)),
    }),
  );
});

post('/admin/users/:id/role', async (ctx) => {
  const denied = guard(ctx, true);
  if (denied) return denied;
  if (ctx.params.id === ctx.user!.id) return ctx.redirect('/admin/users', 'error.noPermission', 'error');

  const role = String(ctx.form?.get('role') || '');
  if (!ADMIN_ROLES.has(role)) return ctx.html(errorPage(ctx, 400, ctx.t('error.badRequest')), 400);

  await ctx.env.DB.prepare('UPDATE users SET role = ? WHERE id = ?').bind(role, ctx.params.id).run();
  await logAudit(ctx.env, { actorId: ctx.user!.id, action: 'user.role', targetType: 'user', targetId: ctx.params.id, detail: role });
  return ctx.redirect('/admin/users', 'admin.userUpdated');
});

post('/admin/users/:id/status', async (ctx) => {
  const denied = guard(ctx, true);
  if (denied) return denied;
  if (ctx.params.id === ctx.user!.id) return ctx.redirect('/admin/users', 'error.noPermission', 'error');

  const status = String(ctx.form?.get('status') || '');
  if (status !== 'active' && status !== 'banned') return ctx.html(errorPage(ctx, 400, ctx.t('error.badRequest')), 400);

  await ctx.env.DB.prepare('UPDATE users SET status = ? WHERE id = ?').bind(status, ctx.params.id).run();
  await logAudit(ctx.env, { actorId: ctx.user!.id, action: `user.${status === 'banned' ? 'ban' : 'unban'}`, targetType: 'user', targetId: ctx.params.id });
  return ctx.redirect('/admin/users', 'admin.userUpdated');
});

/** 禁言 / 解除禁言（时长由 duration 表单字段决定） */
const MUTE_DURATIONS: Record<string, number> = {
  '1h': 3600_000,
  '24h': 86_400_000,
  '7d': 7 * 86_400_000,
  '30d': 30 * 86_400_000,
};

post('/admin/users/:id/mute', async (ctx) => {
  const denied = guard(ctx, true);
  if (denied) return denied;
  if (ctx.params.id === ctx.user!.id) return ctx.redirect('/admin/users', 'error.noPermission', 'error');

  const action = String(ctx.form?.get('action') || '');
  let mutedUntil: number | null = null;
  let auditAction = 'user.unmute';

  if (action === 'mute') {
    const duration = String(ctx.form?.get('duration') || '');
    const ms = MUTE_DURATIONS[duration];
    if (!ms) return ctx.html(errorPage(ctx, 400, ctx.t('error.badRequest')), 400);
    mutedUntil = Date.now() + ms;
    auditAction = `user.mute.${duration}`;
  }

  await ctx.env.DB.prepare('UPDATE users SET muted_until = ? WHERE id = ?').bind(mutedUntil, ctx.params.id).run();
  await logAudit(ctx.env, { actorId: ctx.user!.id, action: auditAction, targetType: 'user', targetId: ctx.params.id });
  return ctx.redirect('/admin/users', 'admin.userUpdated');
});

get('/admin/categories', async (ctx) => {
  const denied = guard(ctx, true);
  if (denied) return denied;

  const categories = await getCategories(ctx.env);
  const editId = parseIntParam(ctx.query.get('edit'), 0);
  const edit = editId ? await getCategoryById(ctx.env, editId) : null;
  // ?new=1 / ?edit=id 是弹窗的无 JS 回退入口；正常交互由 app.js 打开弹窗，不改 URL
  const isNew = !edit && ctx.query.get('new') === '1';
  return ctx.html(adminCategories(ctx, { categories, edit, isNew }));
});

function categoryPayload(ctx: any): { ok: boolean; data?: Record<string, any>; error?: string } {
  const name = String(ctx.form?.get('name') || '').trim().slice(0, 40);
  const name_en = String(ctx.form?.get('name_en') || '').trim().slice(0, 40);
  const slug = String(ctx.form?.get('slug') || '').trim().toLowerCase();
  const description = String(ctx.form?.get('description') || '').trim().slice(0, 160);
  const description_en = String(ctx.form?.get('description_en') || '').trim().slice(0, 160);
  const icon = String(ctx.form?.get('icon') || 'chat').slice(0, 20);
  const colorRaw = String(ctx.form?.get('color') || '#cc785c');
  const color = /^#[0-9a-fA-F]{6}$/.test(colorRaw) ? colorRaw : '#cc785c';
  const position = Number.parseInt(String(ctx.form?.get('position') || '0'), 10);
  const rawVisibility = String(ctx.form?.get('visibility') || '');
  const visibility = isVisibility(rawVisibility) ? rawVisibility : 'public';

  if (!name) return { ok: false, error: ctx.t('error.badRequest') };
  if (!/^[a-z0-9-]{2,40}$/.test(slug)) return { ok: false, error: ctx.t('error.badRequest') };
  return {
    ok: true,
    data: {
      name,
      name_en,
      slug,
      description,
      description_en,
      icon,
      color,
      position: Number.isFinite(position) ? position : 0,
      visibility,
      // admin_only 保留为兼容镜像：旧代码 / 旧数据读这一列
      admin_only: visibility === 'admin' ? 1 : 0,
    },
  };
}

post('/admin/categories', async (ctx) => {
  const denied = guard(ctx, true);
  if (denied) return denied;
  const parsed = categoryPayload(ctx);
  if (!parsed.ok) return ctx.html(errorPage(ctx, 400, parsed.error), 400);

  const d = parsed.data!;
  const exists = await ctx.env.DB.prepare('SELECT id FROM categories WHERE slug = ?').bind(d.slug).first();
  if (exists) return ctx.redirect('/admin/categories', 'error.badRequest', 'error');

  await ctx.env.DB.prepare(
    `INSERT INTO categories (slug, name, name_en, description, description_en, icon, color, position, admin_only, visibility, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(d.slug, d.name, d.name_en || null, d.description || null, d.description_en || null, d.icon, d.color, d.position, d.admin_only, d.visibility, Date.now())
    .run();
  await logAudit(ctx.env, { actorId: ctx.user!.id, action: 'category.create', targetType: 'category', targetId: d.slug });
  return ctx.redirect('/admin/categories', 'admin.categoryUpdated');
});

post('/admin/categories/:id', async (ctx) => {
  const denied = guard(ctx, true);
  if (denied) return denied;
  const id = parseIntParam(ctx.params.id, 0);
  if (!id) return ctx.html(errorPage(ctx, 400), 400);
  const parsed = categoryPayload(ctx);
  if (!parsed.ok) return ctx.html(errorPage(ctx, 400, parsed.error), 400);

  const d = parsed.data!;
  const dup = await ctx.env.DB.prepare('SELECT id FROM categories WHERE slug = ? AND id != ?').bind(d.slug, id).first();
  if (dup) return ctx.redirect('/admin/categories', 'error.badRequest', 'error');

  await ctx.env.DB.prepare(
    `UPDATE categories SET slug = ?, name = ?, name_en = ?, description = ?, description_en = ?, icon = ?, color = ?,
       position = ?, admin_only = ?, visibility = ? WHERE id = ?`,
  )
    .bind(d.slug, d.name, d.name_en || null, d.description || null, d.description_en || null, d.icon, d.color, d.position, d.admin_only, d.visibility, id)
    .run();
  await logAudit(ctx.env, { actorId: ctx.user!.id, action: 'category.update', targetType: 'category', targetId: d.slug });
  return ctx.redirect('/admin/categories', 'admin.categoryUpdated');
});

post('/admin/categories/:id/delete', async (ctx) => {
  const denied = guard(ctx, true);
  if (denied) return denied;
  const id = parseIntParam(ctx.params.id, 0);
  const cat = await getCategoryById(ctx.env, id);
  if (!cat) return ctx.html(errorPage(ctx, 404), 404);

  const topics = await ctx.env.DB.prepare('SELECT COUNT(*) AS n FROM topics WHERE category_id = ?').bind(id).first<{ n: number }>();
  if ((topics?.n ?? 0) > 0) return ctx.redirect('/admin/categories', 'admin.categoryInUse', 'error');

  await ctx.env.DB.prepare('DELETE FROM categories WHERE id = ?').bind(id).run();
  await logAudit(ctx.env, { actorId: ctx.user!.id, action: 'category.delete', targetType: 'category', targetId: cat.slug });
  return ctx.redirect('/admin/categories', 'admin.categoryDeleted');
});

/* ------------------------------------------------------------------ 帖子管理 */

const TOPIC_STATUS_SQL: Record<string, string> = {
  locked: 't.is_locked = 1',
  pinned: 't.is_pinned = 1',
  featured: 't.is_featured = 1',
};

get('/admin/topics', async (ctx) => {
  const denied = guard(ctx);
  if (denied) return denied;

  const q = (ctx.query.get('q') || '').trim().slice(0, 60);
  const status = TOPIC_STATUS_SQL[ctx.query.get('status') || ''] ? String(ctx.query.get('status')) : '';
  const tab = ctx.query.get('tab') === 'replies' ? 'replies' : 'topics';
  const page = Math.max(1, parseIntParam(ctx.query.get('page'), 1));
  const perPage = 25;

  if (tab === 'replies') {
    const where = q ? 'WHERE p.is_deleted = 0 AND p.content LIKE ?' : 'WHERE p.is_deleted = 0';
    const params = q ? [`%${q}%`] : [];
    const [rows, total] = await Promise.all([
      ctx.env.DB.prepare(
        `SELECT p.id, p.topic_id, p.content, p.is_deleted, p.created_at,
                u.username AS author_username, u.display_name AS author_name, u.avatar_url AS author_avatar,
                t.title AS topic_title
         FROM posts p JOIN users u ON u.id = p.author_id
         LEFT JOIN topics t ON t.id = p.topic_id
         ${where} ORDER BY p.created_at DESC LIMIT ? OFFSET ?`,
      )
        .bind(...params, perPage, (page - 1) * perPage)
        .all<any>(),
      ctx.env.DB.prepare(`SELECT COUNT(*) AS n FROM posts p ${where}`).bind(...params).first<{ n: number }>(),
    ]);
    const totalCount = total?.n ?? 0;
    return ctx.html(
      adminTopics(ctx, {
        tab,
        q,
        status,
        page,
        total: totalCount,
        totalPages: Math.max(1, Math.ceil(totalCount / perPage)),
        topics: [],
        replies: rows.results ?? [],
      }),
    );
  }

  const statusSql = TOPIC_STATUS_SQL[status];
  const clauses: string[] = ['t.is_deleted = 0'];
  const params: unknown[] = [];
  if (statusSql) clauses.push(statusSql);
  if (q) {
    clauses.push('(t.title LIKE ? OR t.excerpt LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const [rows, total] = await Promise.all([
    ctx.env.DB.prepare(
      `SELECT t.id, t.title, t.category_id, t.is_pinned, t.is_locked, t.is_featured, t.is_deleted,
              t.reply_count, t.like_count, t.views, t.created_at,
              t.visibility AS own_visibility, c.visibility AS category_visibility,
              COALESCE(t.visibility, c.visibility, 'admin') AS visibility,
              u.username AS author_username, u.display_name AS author_name,
              c.name AS category_name
       FROM topics t
       JOIN users u ON u.id = t.author_id
       JOIN categories c ON c.id = t.category_id
       ${where} ORDER BY t.created_at DESC LIMIT ? OFFSET ?`,
    )
      .bind(...params, perPage, (page - 1) * perPage)
      .all<any>(),
    ctx.env.DB.prepare(`SELECT COUNT(*) AS n FROM topics t ${where}`).bind(...params).first<{ n: number }>(),
  ]);

  const totalCount = total?.n ?? 0;
  return ctx.html(
    adminTopics(ctx, {
      tab,
      q,
      status,
      page,
      total: totalCount,
      totalPages: Math.max(1, Math.ceil(totalCount / perPage)),
      topics: rows.results ?? [],
      replies: [],
      categories: await getCategories(ctx.env),
    }),
  );
});

post('/admin/topics/:id', async (ctx) => {
  const denied = guard(ctx);
  if (denied) return denied;
  const id = parseIntParam(ctx.params.id, 0);
  const action = String(ctx.form?.get('action') || '');
  const now = Date.now();

  // 硬删除：连同回复、点赞、收藏、通知一并清除，并回收计数
  if (action === 'delete') {
    const topic = await ctx.env.DB.prepare('SELECT id, author_id, category_id, reply_count FROM topics WHERE id = ?')
      .bind(id)
      .first<any>();
    if (!topic) return ctx.html(errorPage(ctx, 404), 404);

    await ctx.env.DB.batch([
      ctx.env.DB.prepare('DELETE FROM posts WHERE topic_id = ?').bind(id),
      ctx.env.DB.prepare('DELETE FROM search_index WHERE topic_id = ? AND kind = \'topic\'').bind(id),
      ctx.env.DB.prepare('DELETE FROM likes WHERE target_type = \'topic\' AND target_id = ?').bind(id),
      ctx.env.DB.prepare('DELETE FROM bookmarks WHERE topic_id = ?').bind(id),
      ctx.env.DB.prepare('DELETE FROM notifications WHERE topic_id = ?').bind(id),
      ctx.env.DB.prepare('UPDATE users SET topic_count = MAX(topic_count - 1, 0), post_count = MAX(post_count - 1, 0) WHERE id = ?').bind(topic.author_id),
      ctx.env.DB.prepare('UPDATE categories SET topic_count = MAX(topic_count - 1, 0), post_count = MAX(post_count - ? , 0) WHERE id = ?').bind(topic.reply_count + 1, topic.category_id),
      ctx.env.DB.prepare('DELETE FROM topics WHERE id = ?').bind(id),
    ]);
    await logAudit(ctx.env, { actorId: ctx.user!.id, action: 'topic.delete', targetType: 'topic', targetId: id, detail: String(topic.title).slice(0, 60) });

    return ctx.redirect(topicsBack(ctx), 'admin.topicDeleted');
  }

  // 改板块：帖子连同首楼与回复一起搬家，两个板块的计数必须守恒
  if (action === 'category') {
    const topic = await ctx.env.DB.prepare(
      'SELECT id, category_id, visibility, reply_count FROM topics WHERE id = ? AND is_deleted = 0',
    )
      .bind(id)
      .first<{ id: number; category_id: number; visibility: string | null; reply_count: number }>();
    if (!topic) return ctx.html(errorPage(ctx, 404), 404);

    const targetId = parseIntParam(String(ctx.form?.get('category_id') || ''), 0);
    const target = targetId ? await getCategoryById(ctx.env, targetId) : null;
    if (!target) return ctx.html(errorPage(ctx, 400, ctx.t('error.badRequest')), 400);

    if (targetId === topic.category_id) return ctx.redirect(topicsBack(ctx), 'admin.saved');

    // 有效可见性 = 取严(帖子自设, 板块默认)。挪进更严的板块时，帖子里更宽松的自设值已经没有意义，
    // 留着只会让人误以为它还是公开的——直接收敛成继承。
    const own = topic.visibility ? normalizeVisibility(topic.visibility) : null;
    const targetVis = normalizeVisibility(target.visibility);
    const nextVisibility = own && stricter(own, targetVis) === own ? own : null;
    const postCount = topic.reply_count + 1;

    await ctx.env.DB.batch([
      ctx.env.DB.prepare(
        'UPDATE categories SET topic_count = MAX(topic_count - 1, 0), post_count = MAX(post_count - ?, 0) WHERE id = ?',
      ).bind(postCount, topic.category_id),
      ctx.env.DB.prepare('UPDATE categories SET topic_count = topic_count + 1, post_count = post_count + ? WHERE id = ?').bind(
        postCount,
        targetId,
      ),
      ctx.env.DB.prepare('UPDATE topics SET category_id = ?, visibility = ?, updated_at = ? WHERE id = ?').bind(
        targetId,
        nextVisibility,
        now,
        id,
      ),
    ]);
    await logAudit(ctx.env, {
      actorId: ctx.user!.id,
      action: 'topic.category',
      targetType: 'topic',
      targetId: id,
      detail: `${topic.category_id} -> ${targetId}`,
    });
    return ctx.redirect(topicsBack(ctx), 'admin.topicMoved');
  }

  const sql: Record<string, string> = {
    pin: 'UPDATE topics SET is_pinned = 1, updated_at = ? WHERE id = ?',
    unpin: 'UPDATE topics SET is_pinned = 0, updated_at = ? WHERE id = ?',
    lock: 'UPDATE topics SET is_locked = 1, updated_at = ? WHERE id = ?',
    unlock: 'UPDATE topics SET is_locked = 0, updated_at = ? WHERE id = ?',
    feature: 'UPDATE topics SET is_featured = 1 - is_featured, updated_at = ? WHERE id = ?',
  };
  if (!id || !sql[action]) return ctx.html(errorPage(ctx, 400, ctx.t('error.badRequest')), 400);
  await ctx.env.DB.prepare(sql[action]).bind(now, id).run();
  await logAudit(ctx.env, { actorId: ctx.user!.id, action: `topic.${action}`, targetType: 'topic', targetId: id });

  return ctx.redirect(topicsBack(ctx), 'admin.saved');
});

/** 单独改帖子可见性：空值 = 继承板块；不得低于板块默认 */
post('/admin/topics/:id/visibility', async (ctx) => {
  const denied = guard(ctx);
  if (denied) return denied;
  const id = parseIntParam(ctx.params.id, 0);
  if (!id) return ctx.html(errorPage(ctx, 400), 400);

  const row = await ctx.env.DB.prepare('SELECT t.visibility, c.visibility AS category_visibility FROM topics t JOIN categories c ON c.id = t.category_id WHERE t.id = ?')
    .bind(id)
    .first<{ visibility: string | null; category_visibility: string }>();
  if (!row) return ctx.html(errorPage(ctx, 404), 404);

  const categoryVis = normalizeVisibility(row.category_visibility);
  const raw = String(ctx.form?.get('visibility') || '');
  if (raw && !isVisibility(raw)) return ctx.html(errorPage(ctx, 400, ctx.t('error.badRequest')), 400);
  const target = raw ? stricter(normalizeVisibility(raw), categoryVis) : null;

  await ctx.env.DB.prepare('UPDATE topics SET visibility = ?, updated_at = ? WHERE id = ?')
    .bind(target === categoryVis ? null : target, Date.now(), id)
    .run();
  await logAudit(ctx.env, {
    actorId: ctx.user!.id,
    action: 'topic.visibility',
    targetType: 'topic',
    targetId: id,
    detail: target ?? '(inherit)',
  });

  return ctx.redirect(topicsBack(ctx), 'visibility.saved');
});

post('/admin/posts/:id/delete', async (ctx) => {
  const denied = guard(ctx);
  if (denied) return denied;
  const id = parseIntParam(ctx.params.id, 0);
  const target = await ctx.env.DB.prepare('SELECT id, topic_id, author_id, content FROM posts WHERE id = ?')
    .bind(id)
    .first<any>();
  if (!target) return ctx.html(errorPage(ctx, 404), 404);

  const oldKeys = target.content ? extractMediaKeys(target.content) : [];

  // 硬删除回复：FTS 由 DELETE 触发器清理
  await ctx.env.DB.batch([
    ctx.env.DB.prepare('DELETE FROM likes WHERE target_type = \'post\' AND target_id = ?').bind(id),
    ctx.env.DB.prepare("DELETE FROM reactions WHERE target_type = 'post' AND target_id = ?").bind(id),
    ctx.env.DB.prepare('DELETE FROM posts WHERE id = ?').bind(id),
    ctx.env.DB.prepare('UPDATE topics SET reply_count = MAX(reply_count - 1, 0) WHERE id = ?').bind(target.topic_id),
    ctx.env.DB.prepare('UPDATE users SET post_count = MAX(post_count - 1, 0) WHERE id = ?').bind(target.author_id),
  ]);
  await logAudit(ctx.env, { actorId: ctx.user!.id, action: 'post.delete', targetType: 'post', targetId: id });
  if (oldKeys.length) await pruneUnreferencedUploads(ctx.env, oldKeys).catch(() => undefined);
  return ctx.redirect('/admin/topics?tab=replies', 'admin.replyDeleted');
});

get('/admin/audit', async (ctx) => {
  const denied = guard(ctx, true);
  if (denied) return denied;
  const logs = await listAuditLogs(ctx.env, 150);
  return ctx.html(adminAudit(ctx, logs));
});

get('/admin/reports', async (ctx) => {
  const denied = guard(ctx);
  if (denied) return denied;

  const rows = await ctx.env.DB.prepare(
    `SELECT r.*, u.display_name AS reporter_name, u.username AS reporter_username,
            t.id AS topic_id, t.title AS topic_title
     FROM reports r
     JOIN users u ON u.id = r.reporter_id
     LEFT JOIN topics t ON (r.target_type = 'topic' AND t.id = r.target_id)
       OR (r.target_type = 'post' AND t.id = (SELECT topic_id FROM posts WHERE id = r.target_id))
     ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END, r.created_at DESC
     LIMIT 60`,
  ).all<any>();

  return ctx.html(adminReports(ctx, rows.results ?? []));
});

post('/admin/reports/:id', async (ctx) => {
  const denied = guard(ctx);
  if (denied) return denied;
  const id = parseIntParam(ctx.params.id, 0);
  const status = String(ctx.form?.get('status') || '');
  if (status !== 'resolved' && status !== 'dismissed') {
    return ctx.html(errorPage(ctx, 400, ctx.t('error.badRequest')), 400);
  }
  await ctx.env.DB.prepare('UPDATE reports SET status = ?, resolved_by = ?, resolved_at = ? WHERE id = ?')
    .bind(status, ctx.user!.id, Date.now(), id)
    .run();
  await logAudit(ctx.env, { actorId: ctx.user!.id, action: `report.${status}`, targetType: 'report', targetId: id });
  return ctx.redirect('/admin/reports', status === 'resolved' ? 'admin.reportResolved' : 'admin.reportDismissed');
});

get('/admin/settings', async (ctx) => {
  const denied = guard(ctx, true);
  if (denied) return denied;
  const settings = await getSettings(ctx.env);
  return ctx.html(adminSettings(ctx, settings));
});

post('/admin/settings', async (ctx) => {
  const denied = guard(ctx, true);
  if (denied) return denied;

  const siteName = String(ctx.form?.get('site_name') || '').trim().slice(0, 40);
  const announcement = String(ctx.form?.get('announcement') || '').trim().slice(0, 300);
  const allow = ctx.form?.get('allow_registration') ? 'true' : 'false';

  if (siteName) await setSetting(ctx.env, 'site_name', siteName);
  await setSetting(ctx.env, 'announcement', announcement);
  await setSetting(ctx.env, 'allow_registration', allow);

  return ctx.redirect('/admin/settings', 'admin.saved');
});
