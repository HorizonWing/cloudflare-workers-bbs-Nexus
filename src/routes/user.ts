import { get, post } from '../router';
import type { Ctx } from '../types';
import {
  bookmarkedTopics,
  deleteDraft,
  followedTopics,
  getUserByUsername,
  likesReceived,
  listDrafts,
  listNotifications,
  listTopics,
  markAllNotificationsRead,
  markNotificationRead,
  topicsMentioning,
  topicsRepliedBy,
} from '../lib/db';
import type { TopicRow } from '../lib/db';
import { bookmarksPage, draftsPage, errorPage, notificationsPage, profilePage, settingsPage } from '../views/pages';
import { createSessionCookie, hashPassword, isValidEmail, passwordIterations, verifyPassword } from '../lib/auth';
import { issueVerification } from '../lib/emailverify';
import type { User } from '../lib/types';

/** 与 topic.ts 的 POSTS_PER_PAGE 保持一致：用于把楼层位置换算成跳转分页 */
const POSTS_PER_PAGE = 15;

function safeUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return '';
  return /^https?:\/\/[^\s]+$/i.test(value) && value.length <= 200 ? value : null;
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
        return topicsRepliedBy(ctx.env, profile.id, 30);
      case 'mentions':
        return topicsMentioning(ctx.env, profile.username, profile.id, 30);
      case 'bookmarks':
        return bookmarkedTopics(ctx.env, profile.id, 40);
      case 'following':
        return followedTopics(ctx.env, profile.id, 40);
      default:
        return listTopics(ctx.env, { authorId: profile.id, sort: 'latest', perPage: 30 }).then((r) => r.topics);
    }
  };

  const [topics, likes] = await Promise.all([loadTopics(), likesReceived(ctx.env, profile.id)]);

  return ctx.html(
    profilePage(ctx, {
      profile,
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
  const accounts = await ctx.env.DB.prepare(
    'SELECT provider, username, created_at FROM oauth_accounts WHERE user_id = ? ORDER BY created_at ASC',
  )
    .bind(ctx.user.id)
    .all<{ provider: string; username: string | null; created_at: number }>();

  return ctx.html(settingsPage(ctx, { user: ctx.user, accounts: accounts.results ?? [] }));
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

  const fail = async (msg: string) => {
    const accounts = await ctx.env.DB.prepare(
      'SELECT provider, username, created_at FROM oauth_accounts WHERE user_id = ?',
    )
      .bind(u.id)
      .all<{ provider: string; username: string | null; created_at: number }>();
    return ctx.html(settingsPage(ctx, { user: u, accounts: accounts.results ?? [], error: msg }), 400);
  };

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
    const accounts = await ctx.env.DB.prepare(
      'SELECT provider, username, created_at FROM oauth_accounts WHERE user_id = ?',
    )
      .bind(ctx.user.id)
      .all<{ provider: string; username: string | null; created_at: number }>();
    return ctx.html(
      settingsPage(ctx, { user: ctx.user, accounts: accounts.results ?? [], error: ctx.t('user.wrongPassword') }),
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

get('/notifications', async (ctx) => {
  if (!ctx.user) return ctx.redirect('/login?next=/notifications');
  const unreadOnly = ctx.query.get('filter') === 'unread';
  const rows = await listNotifications(ctx.env, ctx.user.id, { unreadOnly, limit: 60 });

  return ctx.html(notificationsPage(ctx, { rows, unreadOnly }));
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
    .first<{ id: number; topic_id: number | null; post_id: number | null; topic_deleted: number | null; post_position: number | null }>();

  if (!row) return ctx.redirect('/notifications', 'error.notFoundShort', 'error');

  await markNotificationRead(ctx.env, ctx.user.id, id);

  if (!row.topic_id || row.topic_deleted) return ctx.redirect('/notifications');
  if (!row.post_id || !row.post_position) return ctx.redirect(`/t/${row.topic_id}`);

  const page = Math.max(1, Math.ceil(row.post_position / POSTS_PER_PAGE));
  return ctx.redirect(`/t/${row.topic_id}?page=${page}#p${row.post_id}`);
});

post('/notifications/read', async (ctx) => {
  if (!ctx.user) return ctx.redirect('/login');
  await markAllNotificationsRead(ctx.env, ctx.user.id);
  const back = ctx.query.get('filter') === 'unread' ? '/notifications?filter=unread' : '/notifications';
  return ctx.redirect(back);
});

/* ------------------------------------------------------------------ 收藏 */

get('/bookmarks', async (ctx) => {
  if (!ctx.user) return ctx.redirect('/login?next=/bookmarks');
  const topics = await bookmarkedTopics(ctx.env, ctx.user.id, 40);
  return ctx.html(bookmarksPage(ctx, topics));
});

/* ------------------------------------------------------------------ 批量移除 */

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
