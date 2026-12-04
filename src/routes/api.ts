import { get, post } from '../router';
import { toggleBookmark, toggleCategoryFollow, toggleFollow, toggleLike, getTopic, saveDraft } from '../lib/db';
import { renderMarkdown } from '../lib/markdown';
import { imgbedConfig, uploadToImgbed } from '../lib/imgbed';
import { clusterRateLimit, rateLimit } from '../lib/utils';
import { errorPage } from '../views/pages';

function wantsJson(ctx: { req: Request }): boolean {
  return (ctx.req.headers.get('accept') || '').includes('application/json');
}

get('/api/health', (ctx) => ctx.json({ ok: true, ts: Date.now() }));

/**
 * @提及候选：按用户名 / 昵称前缀匹配，只返回公开字段。
 * 不需要登录也能查（发帖页已在登录后才会出现，但留一个宽松边界不会有危害）。
 */
get('/api/users/suggest', async (ctx) => {
  const q = (ctx.query.get('q') || '').trim().slice(0, 30);
  if (!q) return ctx.json({ ok: true, users: [] });

  const pattern = `${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const rows = await ctx.env.DB.prepare(
    `SELECT username, display_name, avatar_url, role
       FROM users
      WHERE status != 'banned'
        AND (lower(username) LIKE lower(?) ESCAPE '\\' OR lower(display_name) LIKE lower(?) ESCAPE '\\')
      ORDER BY username LIKE ? ESCAPE '\\' DESC, (topic_count * 3 + post_count) DESC, created_at ASC
      LIMIT 8`,
  )
    .bind(pattern, pattern, pattern)
    .all<{ username: string; display_name: string; avatar_url: string | null; role: string }>();

  return ctx.json({ ok: true, users: rows.results ?? [] });
});

post('/api/like', async (ctx) => {
  if (!ctx.user) {
    return wantsJson(ctx) ? ctx.json({ ok: false, error: 'unauthorized' }, 401) : ctx.redirect('/login');
  }
  const type = String(ctx.form?.get('type') || '');
  const id = Number.parseInt(String(ctx.form?.get('id') || ''), 10);
  if ((type !== 'post' && type !== 'topic') || !Number.isFinite(id) || id <= 0) {
    return ctx.json({ ok: false, error: 'bad_request' }, 400);
  }

  const result = await toggleLike(ctx.env, ctx.user.id, type, id);
  if (wantsJson(ctx)) return ctx.json({ ok: true, ...result });

  const back = ctx.req.headers.get('referer') || '/';
  try {
    const url = new URL(back);
    return ctx.redirect(url.pathname + url.search + (url.hash || ''));
  } catch {
    return ctx.redirect('/');
  }
});

post('/api/bookmark', async (ctx) => {
  if (!ctx.user) {
    return wantsJson(ctx) ? ctx.json({ ok: false, error: 'unauthorized' }, 401) : ctx.redirect('/login');
  }
  const topicId = Number.parseInt(String(ctx.form?.get('id') || ''), 10);
  if (!Number.isFinite(topicId) || topicId <= 0) return ctx.json({ ok: false, error: 'bad_request' }, 400);

  const result = await toggleBookmark(ctx.env, ctx.user.id, topicId);
  if (wantsJson(ctx)) return ctx.json({ ok: true, ...result });
  return ctx.redirect(`/t/${topicId}`);
});

post('/api/follow', async (ctx) => {
  if (!ctx.user) {
    return wantsJson(ctx) ? ctx.json({ ok: false, error: 'unauthorized' }, 401) : ctx.redirect('/login');
  }
  const topicId = Number.parseInt(String(ctx.form?.get('id') || ''), 10);
  if (!Number.isFinite(topicId) || topicId <= 0) return ctx.json({ ok: false, error: 'bad_request' }, 400);

  const result = await toggleFollow(ctx.env, ctx.user.id, topicId);
  if (wantsJson(ctx)) return ctx.json({ ok: true, ...result });
  return ctx.redirect(`/t/${topicId}`);
});

post('/api/follow-category', async (ctx) => {
  if (!ctx.user) {
    return wantsJson(ctx) ? ctx.json({ ok: false, error: 'unauthorized' }, 401) : ctx.redirect('/login');
  }
  const categoryId = Number.parseInt(String(ctx.form?.get('id') || ''), 10);
  if (!Number.isFinite(categoryId) || categoryId <= 0) return ctx.json({ ok: false, error: 'bad_request' }, 400);

  const category = await ctx.env.DB.prepare('SELECT slug FROM categories WHERE id = ?')
    .bind(categoryId)
    .first<{ slug: string }>();
  if (!category) return ctx.json({ ok: false, error: 'not_found' }, 404);

  const result = await toggleCategoryFollow(ctx.env, ctx.user.id, categoryId);
  if (wantsJson(ctx)) return ctx.json({ ok: true, ...result });
  return ctx.redirect(`/c/${category.slug}`);
});

/* ------------------------------------------------------------------ 草稿 */

/** 保存草稿（autosave 或手动保存）：内容为空即删除该槽位 */
post('/api/draft', async (ctx) => {
  if (!ctx.user) return ctx.json({ ok: false, error: 'unauthorized' }, 401);

  const kindRaw = String(ctx.form?.get('kind') || 'new');
  const kind = kindRaw === 'reply' || kindRaw === 'edit' ? kindRaw : 'new';
  const rawTopic = Number.parseInt(String(ctx.form?.get('topic_id') || ''), 10);
  const rawPost = Number.parseInt(String(ctx.form?.get('post_id') || ''), 10);

  await saveDraft(ctx.env, {
    userId: ctx.user.id,
    kind,
    topicId: Number.isFinite(rawTopic) && rawTopic > 0 ? rawTopic : null,
    postId: Number.isFinite(rawPost) && rawPost > 0 ? rawPost : null,
    title: String(ctx.form?.get('title') || ''),
    content: String(ctx.form?.get('content') || '').slice(0, 40000),
    tags: String(ctx.form?.get('tags') || ''),
  });

  return ctx.json({ ok: true });
});

post('/api/preview', async (ctx) => {
  const content = String(ctx.form?.get('content') || '').slice(0, 20000);
  return ctx.json({ ok: true, html: renderMarkdown(content) });
});

/**
 * 图片上传：浏览器 → 本 Worker → 外部图床（认证码不出服务端）
 * 返回 { ok, url, markdown }，前端直接把 markdown 插到光标处。
 */
post('/api/upload', async (ctx) => {
  if (!ctx.user) return ctx.json({ ok: false, error: 'unauthorized' }, 401);

  const config = imgbedConfig(ctx.env);
  if (!config) return ctx.json({ ok: false, error: 'not_configured' }, 503);

  const entry = ctx.form?.get('file');
  const file = entry && typeof entry === 'object' && 'arrayBuffer' in entry ? (entry as File) : null;
  if (!file || typeof file.size !== 'number' || file.size === 0) {
    return ctx.json({ ok: false, error: 'no_file' }, 400);
  }
  if (file.size > config.maxBytes) {
    return ctx.json({ ok: false, error: 'too_large', maxMb: config.maxMb }, 413);
  }
  if (!/^image\/(png|jpe?g|gif|webp|avif|svg\+xml|bmp|heic|heif)$/i.test(file.type || '')) {
    return ctx.json({ ok: false, error: 'bad_type' }, 415);
  }

  // 每人 30 张 / 10 分钟（图床额度有限，防止被当成公共图床刷）
  const key = `upload:${ctx.user.id}`;
  let verdict: { ok: boolean; retryAfter: number };
  try {
    verdict = await clusterRateLimit(key, 30, 600);
  } catch {
    verdict = rateLimit(key, 30, 600_000);
  }
  if (!verdict.ok) {
    return ctx.json({ ok: false, error: 'rate_limited', retryAfter: verdict.retryAfter }, 429);
  }

  const result = await uploadToImgbed(config, file);
  if (!result.ok) {
    return ctx.json({ ok: false, error: result.error }, result.status || 502);
  }

  const alt = (file.name || 'image').replace(/[[\]]/g, '').slice(0, 60);
  return ctx.json({ ok: true, url: result.url, markdown: `![${alt}](${result.url})` });
});

post('/api/report', async (ctx) => {
  if (!ctx.user) return ctx.redirect('/login');
  const targetType = String(ctx.form?.get('target_type') || 'post');
  const targetId = Number.parseInt(String(ctx.form?.get('target_id') || ''), 10);
  const reason = String(ctx.form?.get('reason') || 'other').slice(0, 40);
  const detail = String(ctx.form?.get('detail') || '').trim().slice(0, 300);
  const back = String(ctx.form?.get('back') || '/');

  if (!['post', 'topic', 'user'].includes(targetType) || !Number.isFinite(targetId)) {
    return ctx.html(errorPage(ctx, 400, ctx.t('error.badRequest')), 400);
  }

  const exists = await ctx.env.DB.prepare(
    "SELECT id FROM reports WHERE reporter_id = ? AND target_type = ? AND target_id = ? AND status = 'pending'",
  )
    .bind(ctx.user.id, targetType, targetId)
    .first();
  if (!exists) {
    await ctx.env.DB.prepare(
      'INSERT INTO reports (reporter_id, target_type, target_id, reason, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
      .bind(ctx.user.id, targetType, targetId, reason, detail || null, Date.now())
      .run();
  }

  return ctx.redirect(back.startsWith('/') ? back : '/', 'report.success');
});

get('/api/topic/:id', async (ctx) => {
  const id = Number.parseInt(ctx.params.id, 10);
  const topic = await getTopic(ctx.env, id);
  if (!topic) return ctx.json({ ok: false, error: 'not_found' }, 404);
  return ctx.json({
    ok: true,
    topic: {
      id: topic.id,
      title: topic.title,
      replies: topic.reply_count,
      views: topic.views,
      likes: topic.like_count,
      locked: !!topic.is_locked,
    },
  });
});
