import { get, post } from '../router';
import type { Ctx } from '../types';
import {
  bookmarkedTopics,
  bulkNotifications,
  deleteDraft,
  followedCategories,
  followedTopics,
  getUserByUsername,
  likesReceived,
  listDrafts,
  listNotifications,
  listTopics,
  markAllNotificationsRead,
  markNotificationRead,
  notificationTypeCounts,
  NOTIFICATION_TYPES,
  profileStats,
  pruneReadNotifications,
  topicsMentioning,
  topicsRepliedBy,
  unfollowCategories,
} from '../lib/db';
import type { TopicRow } from '../lib/db';
import { bookmarksPage, draftsPage, errorPage, notificationsPage, profilePage, settingsPage } from '../views/pages';
import { createSessionCookie, hashPassword, isValidEmail, passwordIterations, verifyPassword } from '../lib/auth';
import { issueVerification } from '../lib/emailverify';
import type { User } from '../lib/types';
import { topicPath } from '../lib/utils';

/** 与 topic.ts 的 POSTS_PER_PAGE 保持一致：用于把楼层位置换算成跳转分页 */
const POSTS_PER_PAGE = 15;

function safeUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return '';
  return /^https?:\/\/[^\s]+$/i.test(value) && value.length <= 200 ? value : null;
}

/** 设置页需要的数据：绑定账号 + 关注的板块，集中一处避免各分支漏传 */
async function settingsData(
  env: Ctx['env'],
  user: NonNullable<Ctx['user']>,
  extra: { error?: string; ok?: string } = {},
) {
  const [accounts, followed] = await Promise.all([
    env.DB.prepare('SELECT provider, username, created_at FROM oauth_accounts WHERE user_id = ? ORDER BY created_at ASC')
      .bind(user.id)
      .all<{ provider: string; username: string | null; created_at: number }>(),
    followedCategories(env, user.id),
  ]);
  return { user, accounts: accounts.results ?? [], followedCategories: followed, ...extra };
}

/* ------------------------------------------------------------------ 个人主页 */

const PROFILE_TABS = ['topics', 'replies', 'mentions', 'bookmarks', 'following'] as const;
type ProfileTab = (typeof PROFILE_TABS)[number];

get('/u/:username', async (ctx) => {
  const profile = await getUserByUsername(ctx.env, ctx.params.username);
  if (!profile) return ctx.html(errorPage(ctx, 404, ctx.t('user.notFound')), 404);

  const tabRaw = ctx.query.get('tab') || 'topics';
  const tab: ProfileTab = (PROFILE_TABS as readonly string[]).includes(tabRaw) ? (tabRaw as ProfileTab) : 'topics';
  const isSelf = ctx.user?.id === profile.id;

  // 收藏 / 关注属于私人数据，只有本人能看到自己的
  const privateTab = tab === 'bookmarks' || tab === 'following';
  if (privateTab && !isSelf) {
    return ctx.html(errorPage(ctx, 403, ctx.t('user.privateTab')), 403);
  }

  const loadTopics = async (): Promise<TopicRow[]> => {
    switch (tab) {
      case 'replies':
        return topicsRepliedBy(ctx.env, profile.id, 30, ctx.user);
      case 'mentions':
        return topicsMentioning(ctx.env, profile.username, profile.id, 30, ctx.user);
      case 'bookmarks':
        return bookmarkedTopics(ctx.env, profile.id, 40, ctx.user);
      case 'following':
        return followedTopics(ctx.env, profile.id, 40, ctx.user);
      default:
        return listTopics(ctx.env, { authorId: profile.id, sort: 'latest', perPage: 30, viewer: ctx.user }).then(
          (r) => r.topics,
        );
    }
  };

  const [topics, likes, stats] = await Promise.all([
    loadTopics(),
    likesReceived(ctx.env, profile.id),
    profileStats(ctx.env, profile.id),
  ]);

  return ctx.html(
    profilePage(ctx, {
      profile,
      stats,
      topics,
      likes,
      tab,
      isSelf,
    }),
  );
});

/* ------------------------------------------------------------------ 设置 */

get('/settings', async (ctx) => {
  if (!ctx.user) return ctx.redirect('/login?next=/settings');
  return ctx.html(settingsPage(ctx, await settingsData(ctx.env, ctx.user)));
});

post('/settings/categories', async (ctx) => {
  if (!ctx.user) return ctx.redirect('/login?next=/settings');
  // 逐个取关走普通表单（category_id），批量走多选（ids），两条路径都不需要额外页面
  const single = Number.parseInt(String(ctx.form?.get('category_id') || ''), 10);
  const ids = Number.isFinite(single) && single > 0 ? [single] : selectedIds(ctx);
  await unfollowCategories(ctx.env, ctx.user.id, ids);
  return ctx.redirect('/settings', 'category.unfollowed');
});

post('/settings/profile', async (ctx) => {
  if (!ctx.user) return ctx.redirect('/login?next=/settings');
  const u = ctx.user;
  const display_name = String(ctx.form?.get('display_name') || '').trim().slice(0, 40);
  const email = String(ctx.form?.get('email') || '').trim().toLowerCase();
  const avatar_url = safeUrl(String(ctx.form?.get('avatar_url') || ''));
  const website = safeUrl(String(ctx.form?.get('website') || ''));
  const location = String(ctx.form?.get('location') || '').trim().slice(0, 60);
  const bio = String(ctx.form?.get('bio') || '').trim().slice(0, 300);

  const fail = async (msg: string) =>
    ctx.html(settingsPage(ctx, await settingsData(ctx.env, u, { error: msg })), 400);

  if (!display_name) return fail(ctx.t('error.badRequest'));
  if (email && !isValidEmail(email)) return fail(ctx.t('auth.invalidEmail'));
  if (avatar_url === null) return fail(ctx.t('error.badRequest'));
  if (website === null) return fail(ctx.t('error.badRequest'));

  const emailChanged = !!email && email !== (u.email || '').toLowerCase();
  if (emailChanged) {
    const taken = await ctx.env.DB.prepare('SELECT id FROM users WHERE lower(email) = ? AND id != ?')
      .bind(email, u.id)
      .first();
    if (taken) return fail(ctx.t('auth.emailTaken'));
  }

  await ctx.env.DB.prepare(
    `UPDATE users SET display_name = ?, email = ?, avatar_url = ?, website = ?, location = ?, bio = ?,
       email_verified = CASE WHEN lower(COALESCE(email,'')) = ? THEN email_verified ELSE 0 END
     WHERE id = ?`,
  )
    .bind(display_name, email || null, avatar_url || null, website || null, location || null, bio || null, email, u.id)
    .run();

  // 换了邮箱就重新发一封验证信（发不出去也不影响保存）
  if (emailChanged) {
    try {
      const fresh = await ctx.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(u.id).first<User>();
      if (fresh) {
        const issued = await issueVerification(ctx.env, fresh, ctx.url.origin, ctx.siteName);
        if (issued.sent) return ctx.redirect('/settings', 'email.sent');
      }
    } catch (err) {
      console.error('settings_email_verify_failed', err);
    }
  }

  return ctx.redirect('/settings', 'user.saved');
});

post('/settings/password', async (ctx) => {
  if (!ctx.user) return ctx.redirect('/login');
  const current = String(ctx.form?.get('current') || '');
  const next = String(ctx.form?.get('password') || '');

  if (!(await verifyPassword(ctx.user.password_hash, current))) {
    return ctx.html(
      settingsPage(ctx, await settingsData(ctx.env, ctx.user, { error: ctx.t('user.wrongPassword') })),
      400,
    );
  }
  if (next.length < 8) {
    return ctx.redirect('/settings', 'auth.passwordShort', 'error');
  }

  const hash = await hashPassword(next, passwordIterations(ctx.env));
  await ctx.env.DB.prepare('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?')
    .bind(hash, ctx.user.id)
    .run();

  const fresh = await ctx.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(ctx.user.id).first<User>();
  if (!fresh) return ctx.redirect('/login');
  const cookie = await createSessionCookie(fresh, ctx.env.SESSION_SECRET);
  return new Response(null, {
    status: 302,
    headers: {
      location: '/settings?flash=user.saved&ft=ok',
      'set-cookie': cookie,
      'cache-control': 'no-store',
    },
  });
});

post('/settings/disconnect', async (ctx) => {
  if (!ctx.user) return ctx.redirect('/login');
  const provider = String(ctx.form?.get('provider') || '');

  const accounts = await ctx.env.DB.prepare('SELECT provider FROM oauth_accounts WHERE user_id = ?')
    .bind(ctx.user.id)
    .all<{ provider: string }>();
  const list = accounts.results ?? [];
  const hasPassword = !!ctx.user.password_hash;

  if (list.length <= 1 && !hasPassword) {
    return ctx.redirect('/settings', 'auth.disconnectLast', 'error');
  }

  await ctx.env.DB.prepare('DELETE FROM oauth_accounts WHERE user_id = ? AND provider = ?')
    .bind(ctx.user.id, provider)
    .run();
  return ctx.redirect('/settings', 'auth.disconnectSuccess');
});

/* ------------------------------------------------------------------ 通知 */

/** 从表单里取出选中的主题 id（去重、限量，避免构造超大语句） */
function selectedIds(ctx: Ctx): number[] {
  const raw = ctx.form?.getAll('ids') ?? [];
  const ids = new Set<number>();
  for (const v of raw) {
    const n = Number.parseInt(String(v), 10);
    if (Number.isFinite(n) && n > 0) ids.add(n);
    if (ids.size >= 200) break;
  }
  return [...ids];
}


get('/notifications', async (ctx) => {
  if (!ctx.user) return ctx.redirect('/login?next=/notifications');
  const unreadOnly = ctx.query.get('filter') === 'unread';

  // 类型筛选：?type=reply|mention|follow|category，未知值忽略
  const rawType = ctx.query.get('type') || '';
  const activeType = (NOTIFICATION_TYPES as readonly string[]).includes(rawType) ? rawType : '';

  const [rows, counts] = await Promise.all([
    listNotifications(
      ctx.env,
      ctx.user.id,
      {
        unreadOnly,
        types: activeType ? [activeType] : undefined,
        limit: 60,
      },
      ctx.user,
    ),
    notificationTypeCounts(ctx.env, ctx.user.id, ctx.user),
  ]);

  // 通知防膨胀：顺手清理超过保留期的已读通知，不阻塞本次渲染
  ctx.exec.waitUntil(pruneReadNotifications(ctx.env, ctx.user.id).catch(() => undefined));

  return ctx.html(notificationsPage(ctx, { rows, unreadOnly, activeType, counts }));
});

/** 点开单条通知：标记已读后跳到具体楼层（含分页与锚点） */
get('/notifications/:id', async (ctx) => {
  if (!ctx.user) return ctx.redirect(`/login?next=/notifications/${ctx.params.id}`);

  const id = Number.parseInt(ctx.params.id, 10);
  if (!Number.isFinite(id) || id <= 0) return ctx.redirect('/notifications');

  const row = await ctx.env.DB.prepare(
    `SELECT n.id, n.topic_id, n.post_id, t.is_deleted AS topic_deleted, p.position AS post_position
     FROM notifications n
     LEFT JOIN topics t ON t.id = n.topic_id
     LEFT JOIN posts p ON p.id = n.post_id
     WHERE n.id = ? AND n.user_id = ?`,
  )
    .bind(id, ctx.user.id)
    .first<{
      id: number;
      topic_id: number | null;
      post_id: number | null;
      topic_deleted: number | null;
      post_position: number | null;
    }>();

  if (!row) return ctx.redirect('/notifications', 'error.notFoundShort', 'error');

  await markNotificationRead(ctx.env, ctx.user.id, id);

  if (!row.topic_id || row.topic_deleted) return ctx.redirect('/notifications');
  const target = topicPath({ id: row.topic_id });
  if (!row.post_id || !row.post_position) return ctx.redirect(target);

  const page = Math.max(1, Math.ceil(row.post_position / POSTS_PER_PAGE));
  return ctx.redirect(`${target}?page=${page}#p${row.post_id}`);
});

post('/notifications/read', async (ctx) => {
  if (!ctx.user) return ctx.redirect('/login');
  // 带 ids 时只标记选中项；不带则沿用「全部标为已读」
  const ids = selectedIds(ctx);
  if (ids.length) {
    await bulkNotifications(ctx.env, ctx.user.id, ids, 'read');
    return ctx.redirect(notificationsBack(ctx), 'bulk.markedRead');
  }
  await markAllNotificationsRead(ctx.env, ctx.user.id);
  return ctx.redirect(notificationsBack(ctx));
});

post('/notifications/delete', async (ctx) => {
  if (!ctx.user) return ctx.redirect('/login');
  const ids = selectedIds(ctx);
  if (!ids.length) return ctx.redirect(notificationsBack(ctx));
  await bulkNotifications(ctx.env, ctx.user.id, ids, 'delete');
  return ctx.redirect(notificationsBack(ctx), 'bulk.deleted');
});

/** 保留当前的筛选状态，操作完回到同一视图 */
function notificationsBack(ctx: Ctx): string {
  const params = new URLSearchParams();
  if (ctx.query.get('filter') === 'unread' || ctx.form?.get('filter') === 'unread') params.set('filter', 'unread');
  const type = String(ctx.form?.get('type') || ctx.query.get('type') || '');
  if ((NOTIFICATION_TYPES as readonly string[]).includes(type)) params.set('type', type);
  const qs = params.toString();
  return qs ? `/notifications?${qs}` : '/notifications';
}

/* ------------------------------------------------------------------ 收藏 */

get('/bookmarks', async (ctx) => {
  if (!ctx.user) return ctx.redirect('/login?next=/bookmarks');
  const topics = await bookmarkedTopics(ctx.env, ctx.user.id, 40, ctx.user);
  return ctx.html(bookmarksPage(ctx, topics));
});

/* ------------------------------------------------------------------ 批量移除 */

post('/bookmarks/bulk', async (ctx) => {
  if (!ctx.user) return ctx.redirect('/login?next=/bookmarks');
  const ids = selectedIds(ctx);
  if (ids.length) {
    await ctx.env.DB.prepare(
      `DELETE FROM bookmarks WHERE user_id = ? AND topic_id IN (${ids.map(() => '?').join(',')})`,
    )
      .bind(ctx.user.id, ...ids)
      .run();
  }
  return ctx.redirect('/bookmarks', 'bulk.removedBookmarks');
});

post('/following/bulk', async (ctx) => {
  if (!ctx.user) return ctx.redirect('/login');
  const ids = selectedIds(ctx);
  if (ids.length) {
    await ctx.env.DB.prepare(
      `DELETE FROM topic_follows WHERE user_id = ? AND topic_id IN (${ids.map(() => '?').join(',')})`,
    )
      .bind(ctx.user.id, ...ids)
      .run();
  }
  return ctx.redirect(`/u/${ctx.user.username}?tab=following`, 'bulk.removedFollows');
});

/* ------------------------------------------------------------------ 草稿 */

get('/drafts', async (ctx) => {
  if (!ctx.user) return ctx.redirect('/login?next=/drafts');
  const drafts = await listDrafts(ctx.env, ctx.user.id, 60);
  return ctx.html(draftsPage(ctx, drafts));
});

post('/drafts/:id/delete', async (ctx) => {
  if (!ctx.user) return ctx.redirect('/login?next=/drafts');
  const id = Number.parseInt(ctx.params.id, 10);
  if (Number.isFinite(id) && id > 0) await deleteDraft(ctx.env, ctx.user.id, id);
  return ctx.redirect('/drafts', 'user.draftDeleted');
});
