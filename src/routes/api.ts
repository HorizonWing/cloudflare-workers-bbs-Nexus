import { get, post } from '../router';
import {
  toggleBookmark,
  toggleCategoryFollow,
  toggleFollow,
  toggleLike,
  getTopic,
  saveDraft,
  countUploadsSince,
  recordUpload,
  isReaction,
  toggleReaction,
  getTopicRow,
} from '../lib/db';
import type { Ctx } from '../types';
import { canView, effectiveVisibility, normalizeVisibility } from '../lib/visibility';
import {
  ALLOWED_IMAGE_TYPES,
  UPLOAD_DAILY_QUOTA,
  UPLOAD_MAX_BYTES,
  UPLOAD_MAX_MB,
  imageSize,
  makeObjectKey,
  sniffImageType,
  stripImageMetadata,
  uploadsEnabled,
} from '../lib/uploads';
import { renderMarkdown } from '../lib/markdown';
import { imgbedConfig, uploadToImgbed } from '../lib/imgbed';
import { clusterRateLimit, rateLimit, topicPath } from '../lib/utils';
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

/** 目标主题对当前用户是否可见（点赞/收藏/关注/反应共用） */
async function topicVisible(ctx: Ctx, topicId: number): Promise<boolean> {
  const topic = await getTopicRow(ctx.env, topicId);
  if (!topic || topic.is_deleted) return false;
  return canView(effectiveVisibility(topic), ctx.user);
}

post('/api/like', async (ctx) => {
  if (!ctx.user) {
    return wantsJson(ctx) ? ctx.json({ ok: false, error: 'unauthorized' }, 401) : ctx.redirect('/login');
  }
  const type = String(ctx.form?.get('type') || '');
  const id = Number.parseInt(String(ctx.form?.get('id') || ''), 10);
  if ((type !== 'post' && type !== 'topic') || !Number.isFinite(id) || id <= 0) {
    return ctx.json({ ok: false, error: 'bad_request' }, 400);
  }

  // 楼层点赞要回查所属主题的可见性
  const targetTopicId =
    type === 'topic'
      ? id
      : await ctx.env.DB.prepare('SELECT topic_id FROM posts WHERE id = ?').bind(id).first<{ topic_id: number }>();
  const topicId = typeof targetTopicId === 'number' ? targetTopicId : targetTopicId?.topic_id;
  if (!topicId || !(await topicVisible(ctx, topicId))) {
    return ctx.json({ ok: false, error: 'not_found' }, 404);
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
  if (!(await topicVisible(ctx, topicId))) return ctx.json({ ok: false, error: 'not_found' }, 404);

  const result = await toggleBookmark(ctx.env, ctx.user.id, topicId);
  if (wantsJson(ctx)) return ctx.json({ ok: true, ...result });
  const bookmarkTopic = await getTopic(ctx.env, topicId);
  return ctx.redirect(bookmarkTopic ? topicPath(bookmarkTopic) : '/');
});

post('/api/follow', async (ctx) => {
  if (!ctx.user) {
    return wantsJson(ctx) ? ctx.json({ ok: false, error: 'unauthorized' }, 401) : ctx.redirect('/login');
  }
  const topicId = Number.parseInt(String(ctx.form?.get('id') || ''), 10);
  if (!Number.isFinite(topicId) || topicId <= 0) return ctx.json({ ok: false, error: 'bad_request' }, 400);
  if (!(await topicVisible(ctx, topicId))) return ctx.json({ ok: false, error: 'not_found' }, 404);

  const result = await toggleFollow(ctx.env, ctx.user.id, topicId);
  if (wantsJson(ctx)) return ctx.json({ ok: true, ...result });
  const followTopic = await getTopic(ctx.env, topicId);
  return ctx.redirect(followTopic ? topicPath(followTopic) : '/');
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
post('/api/reaction', async (ctx) => {
  if (!ctx.user) {
    return wantsJson(ctx) ? ctx.json({ ok: false, error: 'unauthorized' }, 401) : ctx.redirect('/login');
  }
  const postId = Number.parseInt(String(ctx.form?.get('id') || ''), 10);
  const emoji = String(ctx.form?.get('emoji') || '');
  if (!Number.isFinite(postId) || postId <= 0) return ctx.json({ ok: false, error: 'bad_request' }, 400);
  if (!isReaction(emoji)) return ctx.json({ ok: false, error: 'bad_request' }, 400);

  // 目标必须存在且未被删除，避免给不存在的楼层挂反应；同时回查主题可见性
  const post = await ctx.env.DB.prepare('SELECT id, topic_id FROM posts WHERE id = ? AND is_deleted = 0')
    .bind(postId)
    .first<{ id: number; topic_id: number }>();
  if (!post) return ctx.json({ ok: false, error: 'not_found' }, 404);
  if (!(await topicVisible(ctx, post.topic_id))) return ctx.json({ ok: false, error: 'not_found' }, 404);

  const result = await toggleReaction(ctx.env, ctx.user.id, postId, emoji);
  return ctx.json({ ok: true, ...result });
});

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

  // 站内 R2 优先；只有两者都没配才算「未配置」
  const useR2 = uploadsEnabled(ctx.env);
  const config = imgbedConfig(ctx.env);
  if (!useR2 && !config) return ctx.json({ ok: false, error: 'not_configured' }, 503);

  const entry = ctx.form?.get('file');
  const file = entry && typeof entry === 'object' && 'arrayBuffer' in entry ? (entry as File) : null;
  if (!file || typeof file.size !== 'number' || file.size === 0) {
    return ctx.json({ ok: false, error: 'no_file' }, 400);
  }

  // 单张 5MB 上限（R2 与外部图床统一按这个标准，避免两套限制让人困惑）
  const maxBytes = useR2 ? UPLOAD_MAX_BYTES : config!.maxBytes;
  const maxMb = useR2 ? UPLOAD_MAX_MB : config!.maxMb;
  if (file.size > maxBytes) {
    return ctx.json({ ok: false, error: 'too_large', maxMb }, 413);
  }

  // 每人 30 张 / 10 分钟：拦突发，与下面的每日配额配合
  const burstKey = `upload:${ctx.user.id}`;
  let verdict: { ok: boolean; retryAfter: number };
  try {
    verdict = await clusterRateLimit(burstKey, 30, 600);
  } catch {
    verdict = rateLimit(burstKey, 30, 600_000);
  }
  if (!verdict.ok) {
    return ctx.json({ ok: false, error: 'rate_limited', retryAfter: verdict.retryAfter }, 429);
  }

  // 站内 R2 优先：不依赖第三方，且能按用户计每日配额
  if (useR2) {
    return uploadToR2(ctx, file, maxBytes, maxMb);
  }

  if (!/^image\/(png|jpe?g|gif|webp|avif|svg\+xml|bmp|heic|heif)$/i.test(file.type || '')) {
    return ctx.json({ ok: false, error: 'bad_type' }, 415);
  }

  const result = await uploadToImgbed(config!, file);
  if (!result.ok) {
    return ctx.json({ ok: false, error: result.error }, result.status || 502);
  }

  const alt = (file.name || 'image').replace(/[[\]]/g, '').slice(0, 60);
  return ctx.json({ ok: true, url: result.url, markdown: `![${alt}](${result.url})` });
});

/**
 * 站内 R2 上传：文件名随机化、按真实文件头校验类型、记元数据、返回可直接插入的 Markdown。
 */
async function uploadToR2(ctx: Ctx, file: File, maxBytes: number, maxMb: number): Promise<Response> {
  const uploader = ctx.user!;

  // 每日配额：按本地上一天的 0 点算自然日
  const now = new Date();
  const dayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const usedToday = await countUploadsSince(ctx.env, uploader.id, dayStart);
  if (usedToday >= UPLOAD_DAILY_QUOTA) {
    return ctx.json({ ok: false, error: 'quota_exceeded', quota: UPLOAD_DAILY_QUOTA }, 429);
  }

  const buf = new Uint8Array(await file.arrayBuffer());
  if (buf.byteLength > maxBytes) {
    return ctx.json({ ok: false, error: 'too_large', maxMb }, 413);
  }

  // 不信客户端的 Content-Type，按文件头判断
  const mime = sniffImageType(buf);
  if (!mime || !ALLOWED_IMAGE_TYPES[mime]) {
    return ctx.json({ ok: false, error: 'bad_type' }, 415);
  }

  // 隐私：手机照片常带 EXIF / GPS。丢段不重编码，像素与画质不受影响
  const cleaned = stripImageMetadata(buf, mime);

  const key = makeObjectKey(ALLOWED_IMAGE_TYPES[mime]);
  const size = imageSize(cleaned, mime);

  try {
    await ctx.env.UPLOADS!.put(key, cleaned, {
      httpMetadata: { contentType: mime, cacheControl: 'public, max-age=31536000, immutable' },
    });
  } catch (err) {
    console.error('r2_put_failed', err);
    return ctx.json({ ok: false, error: 'storage_error' }, 502);
  }

  await recordUpload(ctx.env, {
    key,
    uploaderId: uploader.id,
    filename: file.name || '',
    mime,
    bytes: cleaned.byteLength,
    width: size?.width ?? null,
    height: size?.height ?? null,
  });

  const url = `/media/${key}`;
  const alt = (file.name || 'image').replace(/[[\]]/g, '').slice(0, 60);
  return ctx.json({ ok: true, url, markdown: `![${alt}](${url})`, width: size?.width, height: size?.height });
}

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
  // 匿名接口同样按可见性判定；无权时与不存在一致，不暴露档位
  const row = await getTopicRow(ctx.env, id);
  if (!row || row.is_deleted || !canView(effectiveVisibility(row), ctx.user)) {
    return ctx.json({ ok: false, error: 'not_found' }, 404);
  }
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
      visibility: normalizeVisibility(effectiveVisibility(row)),
    },
  });
});
