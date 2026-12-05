import { get, post } from '../router';
import type { Ctx } from '../types';
import type { TopicRow } from '../lib/db';
import {
  createPost,
  createTopic,
  editPost,
  getCategoryBySlug,
  getCategories,
  getDraft,
  getPostForEdit,
  getPosts,
  getOpPost,
  getTopic,
  getTopicRow,
  incrementViews,
  isBookmarked,
  isFollowing,
  listReactions,
  notify,
  notifyCategoryFollowers,
  pruneUnreferencedUploads,
  notifyFollowers,
  notifyMentions,
} from '../lib/db';
import { isMuted } from '../lib/db';
import { buildSidebar } from '../views/layout';
import { composePage, editPage, errorPage, topicPage } from '../views/pages';
import { parseIntParam, permanentRedirectResponse, topicPath, topicPathById, topicSlugOf } from '../lib/utils';
import { isStaff } from '../lib/auth';
import { needsEmailVerification } from '../lib/emailverify';
import { MAX_IMAGES_PER_POST, countMarkdownImages, extractMediaKeys } from '../lib/uploads';

const POSTS_PER_PAGE = 15;

function canWrite(ctx: { user: { status: string } | null }): boolean {
  return !!ctx.user && ctx.user.status === 'active';
}

get('/t/:id', async (ctx) => {
  const id = parseIntParam(ctx.params.id, 0);
  if (!id) return ctx.html(errorPage(ctx, 404), 404);

  const topic = await getTopicRow(ctx.env, id);
  if (!topic || topic.is_deleted) return ctx.html(errorPage(ctx, 404), 404);

  // 老地址 /t/1 收敛到规范地址 /topics/1/标题-slug，分页与排序参数原样带走。
  // 目标带标题 slug，标题改了会指向新地址，所以不缓存这条 301。
  return permanentRedirectResponse(canonicalTopicUrl(ctx.url, topic));
});

/* ------------------------------------------------------------------ 主题详情 */

/**
 * 规范地址：/topics/{id}/{slug}，带上原有的查询串（sort / page）。
 * slug 只是可读性装饰，写错或过期都不影响定位，统一 301 到正确的那个。
 */
function canonicalTopicUrl(url: URL, topic: { id: number; slug?: string | null; title?: string | null }): string {
  const qs = url.searchParams.toString();
  return topicPath(topic) + (qs ? `?${qs}` : '');
}

async function renderTopicPage(ctx: Ctx, topic: TopicRow): Promise<Response> {
  const id = topic.id;
  const sort = ctx.query.get('sort') === 'desc' ? 'desc' : 'asc';
  const page = parseIntParam(ctx.query.get('page'), 1);
  const first = await getPosts(ctx.env, id, page, POSTS_PER_PAGE, ctx.user?.id ?? null, 'asc');

  let posts = first.posts;
  if (sort === 'desc') {
    const target = Math.max(1, first.totalPages - page + 1);
    if (target !== page) {
      const r = await getPosts(ctx.env, id, target, POSTS_PER_PAGE, ctx.user?.id ?? null, 'asc');
      posts = [...r.posts].reverse();
    } else {
      posts = [...posts].reverse();
    }
  }

  // 首楼单独取：翻到第二页及以后时，文章正文仍要显示
  const needOp = !posts.some((p) => p.position === 1);
  const [categories, bookmarked, following, opPost] = await Promise.all([
    getCategories(ctx.env),
    isBookmarked(ctx.env, ctx.user?.id ?? null, id),
    isFollowing(ctx.env, ctx.user?.id ?? null, id),
    needOp ? getOpPost(ctx.env, id, ctx.user?.id ?? null) : Promise.resolve(null),
  ]);
  const reactions = await listReactions(
    ctx.env,
    [...(opPost ? [opPost.id] : []), ...posts.map((p) => p.id)],
    ctx.user?.id ?? null,
  );
  const sidebar = await buildSidebar(ctx, categories);

  ctx.exec.waitUntil(incrementViews(ctx.env, id));

  return ctx.html(
    topicPage(ctx, {
      topic,
      posts,
      page,
      totalPages: first.totalPages,
      bookmarked,
      following,
      reactions,
      canModerate: isStaff(ctx.user),
      sort,
      sidebar,
      opPost,
    }),
  );
}

get('/topics/:id/:slug', async (ctx) => {
  const id = parseIntParam(ctx.params.id, 0);
  if (!id) return ctx.html(errorPage(ctx, 404), 404);

  const topic = await getTopicRow(ctx.env, id);
  if (!topic || topic.is_deleted) return ctx.html(errorPage(ctx, 404), 404);

  // slug 与当前标题不一致（改过标题、手输错）：301 到规范地址，避免同一主题多个 URL。
  // 不缓存：旧 slug 与现 slug 可能互相跳（标题改回去时），缓存会锁死成回环。
  if ((ctx.params.slug || '') !== topicSlugOf(topic)) {
    return permanentRedirectResponse(canonicalTopicUrl(ctx.url, topic));
  }
  return renderTopicPage(ctx, topic);
});

// 少一段 slug 的 /topics/1 同样收敛，避免两套地址并存
get('/topics/:id', async (ctx) => {
  const id = parseIntParam(ctx.params.id, 0);
  if (!id) return ctx.html(errorPage(ctx, 404), 404);

  const topic = await getTopicRow(ctx.env, id);
  if (!topic || topic.is_deleted) return ctx.html(errorPage(ctx, 404), 404);
  return permanentRedirectResponse(canonicalTopicUrl(ctx.url, topic));
});

get('/new', async (ctx) => {
  if (!ctx.user) return ctx.redirect('/login?next=/new');
  if (!canWrite(ctx)) return ctx.html(errorPage(ctx, 403, ctx.t('auth.banned')), 403);

  const categories = (await getCategories(ctx.env)).filter(
    (c) => !c.admin_only || ctx.user!.role === 'admin',
  );
  if (!categories.length) return ctx.html(errorPage(ctx, 403, ctx.t('admin.noPermission')), 403);

  // 账号草稿：换设备 / 清缓存后仍能接着写
  const draft = await getDraft(ctx.env, ctx.user.id, 'new');
  return ctx.html(
    composePage(
      ctx,
      categories,
      ctx.query.get('category') || undefined,
      draft ? { title: draft.title, content: draft.content, tags: draft.tags, savedAt: draft.updated_at } : undefined,
    ),
  );
});

post('/new', async (ctx) => {
  if (!ctx.user) return ctx.redirect('/login?next=/new');
  if (!canWrite(ctx)) return ctx.html(errorPage(ctx, 403, ctx.t('auth.banned')), 403);
  if (isMuted(ctx.user)) return ctx.html(errorPage(ctx, 403, ctx.t('user.muted')), 403);

  // 站点开启「必须验证邮箱」时，未验证用户只能看不能发
  if (needsEmailVerification(ctx.env, ctx.user)) {
    const list = (await getCategories(ctx.env)).filter((c) => !c.admin_only || ctx.user!.role === 'admin');
    ctx.flash = { type: 'error', text: ctx.t('email.blocked') };
    return ctx.html(composePage(ctx, list), 403);
  }

  const title = String(ctx.form?.get('title') || '').trim();
  const content = String(ctx.form?.get('content') || '').trim();
  const categoryId = Number.parseInt(String(ctx.form?.get('category_id') || ''), 10);
  const rawTags = String(ctx.form?.get('tags') || '');

  const categories = (await getCategories(ctx.env)).filter((c) => !c.admin_only || ctx.user!.role === 'admin');
  const category = categories.find((c) => c.id === categoryId) || categories[0];
  if (!category) return ctx.html(errorPage(ctx, 400, ctx.t('admin.noPermission')), 400);

  const back = (msg: string) => {
    ctx.flash = { type: 'error', text: msg };
    return ctx.html(composePage(ctx, categories, category.slug), 400);
  };

  if (title.length < 4 || title.length > 120) return back(ctx.t('compose.errorTitle'));
  if (content.length < 10 || content.length > 20000) return back(ctx.t('compose.errorContent'));
  if (countMarkdownImages(content) > MAX_IMAGES_PER_POST) return back(ctx.t('compose.errorImages'));

  const tags = rawTags
    .split(/[,，\s]+/)
    .map((t) => t.replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 20))
    .filter(Boolean)
    .slice(0, 5);

  const topicId = await createTopic(ctx.env, {
    categoryId: category.id,
    authorId: ctx.user.id,
    title,
    content,
    tags,
  });

  const topic = await getTopic(ctx.env, topicId);
  const firstPost = await ctx.env.DB.prepare('SELECT id FROM posts WHERE topic_id = ? ORDER BY position ASC LIMIT 1')
    .bind(topicId)
    .first<{ id: number }>();
  if (topic && firstPost) {
    await notifyMentions(ctx.env, content, ctx.user, topicId, firstPost.id);
  }

  // 关注该板块的成员：按 3 小时窗口限频，避免大板块刷屏
  await notifyCategoryFollowers(ctx.env, { categoryId: category.id, topicId, authorId: ctx.user.id });

  return ctx.redirect(topic ? topicPath(topic) : topicPathById(topicId, title), 'compose.success');
});

async function replyHandler(ctx: Ctx): Promise<Response> {
  const id = parseIntParam(ctx.params.id, 0);
  if (!ctx.user) return ctx.redirect(`/login?next=${topicPathById(id)}`);
  if (!canWrite(ctx)) return ctx.html(errorPage(ctx, 403, ctx.t('auth.banned')), 403);

  const topic = await getTopic(ctx.env, id);
  if (!topic || topic.is_deleted) return ctx.html(errorPage(ctx, 404), 404);

  const back = topicPath(topic);
  if (isMuted(ctx.user)) return ctx.redirect(back, 'user.muted', 'error');
  if (needsEmailVerification(ctx.env, ctx.user)) return ctx.redirect(back, 'email.blocked', 'error');
  if (topic.is_locked) return ctx.html(errorPage(ctx, 403, ctx.t('error.topicLocked')), 403);

  const content = String(ctx.form?.get('content') || '').trim().slice(0, 20000);
  if (content.length < 2) return ctx.redirect(back, 'compose.errorContent', 'error');
  if (countMarkdownImages(content) > MAX_IMAGES_PER_POST) return ctx.redirect(back, 'compose.errorImages', 'error');

  const replyToRaw = String(ctx.form?.get('reply_to') || '');
  const replyTo = Number.parseInt(replyToRaw, 10);
  let replyToId: number | null = null;
  let replyToAuthor: string | null = null;
  if (Number.isFinite(replyTo) && replyTo > 0) {
    const target = await ctx.env.DB.prepare('SELECT id, author_id FROM posts WHERE id = ? AND topic_id = ?')
      .bind(replyTo, id)
      .first<{ id: number; author_id: string }>();
    if (target) {
      replyToId = target.id;
      replyToAuthor = target.author_id;
    }
  }

  const postId = await createPost(ctx.env, {
    topicId: id,
    authorId: ctx.user.id,
    content,
    replyToPostId: replyToId,
  });

  await notify(ctx.env, {
    userId: topic.author_id,
    actorId: ctx.user.id,
    type: 'reply',
    topicId: id,
    postId,
  });
  if (replyToAuthor) {
    await notify(ctx.env, { userId: replyToAuthor, actorId: ctx.user.id, type: 'reply', topicId: id, postId });
  }
  await notifyMentions(ctx.env, content, ctx.user, id, postId);

  // 关注该主题的成员：有新回复就通知（主题作者和发帖人已由上面的 notify 覆盖，这里排除避免重复）
  await notifyFollowers(ctx.env, { topicId: id, actorId: ctx.user.id, postId, authorId: topic.author_id });

  const total = topic.reply_count + 2;
  const lastPage = Math.ceil(total / POSTS_PER_PAGE);
  return ctx.redirect(`${back}?page=${lastPage}#p${postId}`, 'topic.replySuccess');
}

// 新地址用 /topics/:id/reply（POST 不带 slug，语义与 GET 无关，少一段更好维护）
post('/topics/:id/reply', replyHandler);
// 旧地址仍在缓存页面 / 已发出的邮件里，保留同一处理函数
post('/t/:id/reply', replyHandler);

/* ------------------------------------------------------------------ 编辑 */

/** 楼层所在分页（与 topicPage 的 POSTS_PER_PAGE 一致） */
function pageOfPosition(position: number): number {
  return Math.max(1, Math.ceil(position / POSTS_PER_PAGE));
}

get('/post/:id/edit', async (ctx) => {
  const postId = parseIntParam(ctx.params.id, 0);
  const post = postId ? await getPostForEdit(ctx.env, postId) : null;
  if (!post) return ctx.html(errorPage(ctx, 404), 404);

  if (!ctx.user) return ctx.redirect(`/login?next=/post/${postId}/edit`);
  if (ctx.user.id !== post.author_id) return ctx.html(errorPage(ctx, 403, ctx.t('error.noPermission')), 403);

  // 只在该楼层的草稿确实比原文新时才覆盖，避免旧草稿把刚保存的内容盖回去
  const draft = await getDraft(ctx.env, ctx.user.id, 'edit', null, postId);
  const draftView =
    draft && draft.updated_at > 0 && draft.content.trim() && draft.content !== post.content
      ? { content: draft.content, savedAt: draft.updated_at }
      : undefined;

  return ctx.html(editPage(ctx, post, draftView), 200, { headers: { 'cache-control': 'no-store' } });
});

post('/post/:id/edit', async (ctx) => {
  const postId = parseIntParam(ctx.params.id, 0);
  const post = postId ? await getPostForEdit(ctx.env, postId) : null;
  if (!post) return ctx.html(errorPage(ctx, 404), 404);

  if (!ctx.user) return ctx.redirect(`/login?next=/post/${postId}/edit`);
  if (ctx.user.id !== post.author_id) return ctx.html(errorPage(ctx, 403, ctx.t('error.noPermission')), 403);
  if (ctx.user.status !== 'active') return ctx.html(errorPage(ctx, 403, ctx.t('auth.banned')), 403);

  const topic = await getTopic(ctx.env, post.topic_id);
  if (isMuted(ctx.user)) return ctx.redirect(topic ? topicPath(topic) : '/', 'user.muted', 'error');

  const content = String(ctx.form?.get('content') || '').trim().slice(0, 20000);
  const isOp = post.position === 1;
  const rawTitle = isOp ? String(ctx.form?.get('title') || '').trim() : '';
  const rawTags = isOp ? String(ctx.form?.get('tags') || '').trim() : '';
  const back = (msg: string) => {
    ctx.flash = { type: 'error', text: msg };
    return ctx.html(editPage(ctx, post, { content, title: rawTitle, tags: rawTags }), 400);
  };

  if (isOp ? content.length < 10 : content.length < 2) return back(ctx.t('compose.errorContent'));
  if (countMarkdownImages(content) > MAX_IMAGES_PER_POST) return back(ctx.t('compose.errorImages'));

  let title: string | undefined;
  let tags: string[] | undefined;
  if (isOp) {
    if (rawTitle.length < 4 || rawTitle.length > 120) return back(ctx.t('compose.errorTitle'));
    title = rawTitle;
    tags = rawTags
      .split(/[,，\s]+/)
      .map((t) => t.replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 20))
      .filter(Boolean)
      .slice(0, 5);
  }

  const removedKeys = extractMediaKeys(post.content || '').filter((k) => !extractMediaKeys(content).includes(k));

  const result = await editPost(ctx.env, { postId, content, title, tags });

  if (removedKeys.length) {
    ctx.exec.waitUntil(pruneUnreferencedUploads(ctx.env, removedKeys).catch(() => undefined));
  }
  // 首楼改标题会重算 slug，跳转时带上新的规范地址
  const editedTopic = await getTopic(ctx.env, result.topicId);
  const editBack = editedTopic ? topicPath(editedTopic) : topicPathById(result.topicId);
  return ctx.redirect(`${editBack}?page=${pageOfPosition(result.position)}#p${postId}`, 'topic.editSuccess');
});

/* ------------------------------------------------------------------ 版务 */

post('/moderate/topic/:id', async (ctx) => {
  const id = parseIntParam(ctx.params.id, 0);
  const topic = await getTopic(ctx.env, id);
  if (!topic) return ctx.html(errorPage(ctx, 404), 404);
  if (!ctx.user) return ctx.redirect('/login');

  const action = String(ctx.form?.get('action') || '');
  const staff = isStaff(ctx.user);
  const author = ctx.user.id === topic.author_id;
  if (!staff && !(author && action === 'delete')) {
    return ctx.html(errorPage(ctx, 403, ctx.t('error.noPermission')), 403);
  }

  const now = Date.now();
  switch (action) {
    case 'pin':
      await ctx.env.DB.prepare('UPDATE topics SET is_pinned = 1, updated_at = ? WHERE id = ?').bind(now, id).run();
      break;
    case 'unpin':
      await ctx.env.DB.prepare('UPDATE topics SET is_pinned = 0, updated_at = ? WHERE id = ?').bind(now, id).run();
      break;
    case 'lock':
      await ctx.env.DB.prepare('UPDATE topics SET is_locked = 1, updated_at = ? WHERE id = ?').bind(now, id).run();
      break;
    case 'unlock':
      await ctx.env.DB.prepare('UPDATE topics SET is_locked = 0, updated_at = ? WHERE id = ?').bind(now, id).run();
      break;
    case 'feature':
      await ctx.env.DB.prepare('UPDATE topics SET is_featured = 1 - is_featured, updated_at = ? WHERE id = ?')
        .bind(now, id)
        .run();
      break;
    case 'delete':
      await ctx.env.DB.prepare('UPDATE topics SET is_deleted = 1, updated_at = ? WHERE id = ?').bind(now, id).run();
      return author && !staff
        ? ctx.redirect('/', 'admin.topicDeleted')
        : ctx.redirect(topicPath(topic), 'admin.topicDeleted');
    default:
      return ctx.html(errorPage(ctx, 400, ctx.t('error.badRequest')), 400);
  }

  const back = String(ctx.form?.get('back') || '');
  return ctx.redirect(back.startsWith('/') ? back : topicPath(topic));
});

post('/moderate/post/:id', async (ctx) => {
  const id = parseIntParam(ctx.params.id, 0);
  if (!ctx.user) return ctx.redirect('/login');
  const target = await ctx.env.DB.prepare('SELECT * FROM posts WHERE id = ?')
    .bind(id)
    .first<{ id: number; topic_id: number; author_id: string; content: string }>();
  if (!target) return ctx.html(errorPage(ctx, 404), 404);
  if (!isStaff(ctx.user) && ctx.user.id !== target.author_id) {
    return ctx.html(errorPage(ctx, 403, ctx.t('error.noPermission')), 403);
  }

  const oldKeys = extractMediaKeys(target.content || '');

  await ctx.env.DB.batch([
    ctx.env.DB.prepare('UPDATE posts SET is_deleted = 1 WHERE id = ?').bind(id),
    ctx.env.DB.prepare('UPDATE topics SET reply_count = MAX(reply_count - 1, 0) WHERE id = ?').bind(target.topic_id),
    ctx.env.DB.prepare('UPDATE users SET post_count = MAX(post_count - 1, 0) WHERE id = ?').bind(target.author_id),
  ]);

  // 这一楼被删后，正文里的图片若已无人引用，就把上传记录清掉（R2 对象交给每日 cron）
  if (oldKeys.length) {
    ctx.exec.waitUntil(pruneUnreferencedUploads(ctx.env, oldKeys).catch(() => undefined));
  }

  const targetTopic = await getTopic(ctx.env, target.topic_id);
  return ctx.redirect(targetTopic ? topicPath(targetTopic) : '/', 'admin.postDeleted');
});

/* ------------------------------------------------------------------ 兼容：/c/:slug 的预选板块 */

get('/c/:slug/new', async (ctx) => {
  if (!ctx.user) return ctx.redirect('/login?next=/new');
  const category = await getCategoryBySlug(ctx.env, ctx.params.slug);
  return ctx.redirect(category ? `/new?category=${category.slug}` : '/new');
});

export {};
