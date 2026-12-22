import type { Ctx, PostRow, TopicRow } from '../types';
import type { Category, Topic, User } from '../lib/types';
import type { EditablePost, NotificationRow, DraftRow } from '../lib/db';
import { categoryDesc, categoryName, formatDate, formatDateTime, formatRelative, siteTagline } from '../lib/i18n';
import { escapeHtml as e, plainText, topicPath } from '../lib/utils';
import { avatar, catChip, csrfField, emptyState, icon, pagination, roleBadge, topicRow } from './ui';
import { layout } from './layout';
import { picksHomeBand } from './picks';
import type { PickItem } from '../lib/picks';
import { enabledProviders } from '../lib/oauth';
import { imgbedEnabled } from '../lib/imgbed';
import { effectiveVisibility, visibilityLabelKey, type Visibility } from '../lib/visibility';

/**
 * 审计修复：核心主题帖的手写 meta description（原为正文机械截断 181 字符，含换行残留）。
 * 仅覆盖已发布的核心 SEO 帖（中文文案）；新帖继续走自动摘要，数量多后再迁移到数据层。
 */
const TOPIC_SEO_DESC: Record<number, string> = {
  3: '一套从定方向到上站的八步找词 SOP：词根拓展、按搜索量与 KD 筛词、谷歌趋势判断新词、KGR 看竞争、逐位看第一页、KDRoi 排性价比，并附 2026 收紧版筛选参数与三个易踩的坑。',
  4: '关键词值不值得做，过五关：有人搜（搜索量）、抢得动（KD/KGR/第一页结构）、意图清、有窗口期（谷歌趋势）、能变现（CPC/广告主），再用 KDRoi 排先后；附 heic to jpg 等 3 个词的逐关拆解。',
  7: 'Search Console 抓取统计持续下滑，先按 CDN/WAF→状态码与 robots→响应速度→内链孤儿页→GSC Discovery/Refresh 五步排查，区分自然回落与真实故障；附可复制的 curl 命令与踩坑记录。',
};
import { visibilityChips, visibilityChipsForm, visibilityDefaultFor } from './visibility';
import { renderCached, refreshPostHtml } from '../lib/render-cache';
import { turnstileWidget } from '../lib/turnstile';
import { extractMediaKeys } from '../lib/uploads';
import { mailConfigured } from '../lib/mail';
import { verificationRequired } from '../lib/emailverify';

/* ------------------------------------------------------------------ 首页 */

export function homePage(
  ctx: Ctx,
  data: {
    categories: Category[];
    topics: TopicRow[];
    total: number;
    page: number;
    totalPages: number;
    sort: string;
    announcement?: string;
    sidebar: string;
    /** 首页横条用的出海精选（已按索引门禁筛选，最多 3 篇）；缺省不渲染 */
    picks?: PickItem[];
  },
): string {
  const tabs = [
    { key: 'latest', label: ctx.t('home.latest'), href: '/' },
    { key: 'hot', label: ctx.t('home.hot'), href: '/?sort=hot' },
    { key: 'unanswered', label: ctx.t('home.unanswered'), href: '/?sort=unanswered' },
  ];

  const list = data.topics.length
    ? data.topics.map((t) => topicRow(ctx, t)).join('')
    : emptyState(
        ctx.t('home.noTopics'),
        ctx.t('home.noTopicsDesc'),
        ctx.user
          ? `<a class="btn btn-primary" href="/new">${icon('plus', 16)}${ctx.t('home.startTopic')}</a>`
          : `<a class="btn btn-primary" href="/register">${ctx.t('home.heroCta2')}</a>`,
      );

  const body = `
  ${
    data.announcement
      ? `<div class="announcement">${icon('megaphone', 16)}<div><strong>${e(ctx.t('home.announcement'))}</strong><span>${e(
          data.announcement,
        )}</span></div></div>`
      : ''
  }
  <h1 class="visually-hidden">${e(ctx.siteName)} · ${e(siteTagline(ctx))}</h1>
  ${data.page === 1 ? picksHomeBand(ctx, data.picks ?? []) : ''}
  <div class="feed-head">
    <div class="tabs">
      ${tabs
        .map(
          (t) =>
            `<a class="tab ${data.sort === t.key ? 'is-active' : ''}" aria-current="${data.sort === t.key ? 'page' : 'false'}" href="${t.href}">${
              t.key === 'hot' ? icon('fire', 15) : t.key === 'unanswered' ? icon('clock', 15) : icon('clock', 15)
            }${e(t.label)}</a>`,
        )
        .join('')}
    </div>
    <span class="feed-count">${ctx.t('misc.total', { count: data.total })}</span>
  </div>
  <div class="topic-list">${list}</div>
  ${pagination(ctx, data.page, data.totalPages, '/', new URLSearchParams(data.sort !== 'latest' ? { sort: data.sort } : {}))}`;

  // 站点级结构化数据：WebSite + SearchAction（搜索表单的参数名就是 q）
  const origin = ctx.url.origin;
  const websiteId = `${origin}/#website`;
  const orgId = `${origin}/#organization`;
  const sameAs = (ctx.env.SITE_SAMEAS || '').split(',').map((u) => u.trim()).filter(Boolean);
  // 实体锚定（审计 Round 3）：WebSite @id/inLanguage/publisher + 独立 Organization 节点，供全站 @id 引用
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': websiteId,
        name: ctx.siteName,
        url: `${origin}/`,
        description: ctx.t('seo.homeDesc', { site: ctx.siteName }),
        inLanguage: ctx.locale,
        publisher: { '@id': orgId },
        potentialAction: {
          '@type': 'SearchAction',
          // 只写路由真实支持的取参方式：/search?q={搜索词}
          target: {
            '@type': 'EntryPoint',
            urlTemplate: `${origin}/search?q={search_term_string}`,
          },
          'query-input': 'required name=search_term_string',
        },
      },
      {
        '@type': 'Organization',
        '@id': orgId,
        name: ctx.siteName,
        url: `${origin}/`,
        description: ctx.t('seo.aboutDesc', { site: ctx.siteName }),
        ...(sameAs.length ? { sameAs } : {}),
      },
    ],
  };

  return layout(ctx, {
    body,
    sidebar: data.sidebar,
    title: undefined,
    description: ctx.t('seo.homeDesc', { site: ctx.siteName }),
    active: data.sort === 'hot' ? 'hot' : 'home',
    jsonLd,
  });
}

/* ------------------------------------------------------------------ 板块页 */

export async function categoriesPage(ctx: Ctx, categories: Category[]): Promise<string> {
  const cards = categories
    .map(
      (c) => `<a class="category-card" href="/c/${e(c.slug)}" style="--c:${e(c.color || '#cc785c')}">
        <div class="category-icon">${icon(c.icon || 'chat', 22)}</div>
        <div class="category-body">
          <h2>${e(categoryName(c, ctx.locale))}</h2>
          <p>${e(categoryDesc(c, ctx.locale))}</p>
          <span class="category-meta">${c.topic_count} ${e(ctx.t('home.stats.topics'))} · ${c.post_count} ${e(
            ctx.t('home.stats.posts'),
          )}</span>
        </div>
        ${icon('chevronRight', 18, 'category-arrow')}
      </a>`,
    )
    .join('');

  const body = `<div class="page-head">
      <h1>${e(ctx.t('nav.categories'))}</h1>
      <p>${e(ctx.t('home.subtitle'))}</p>
    </div>
    <div class="category-grid">${cards}</div>`;

  return layout(ctx, { body, title: ctx.t('nav.categories'), active: 'categories' });
}

export function categoryPage(
  ctx: Ctx,
  data: {
    category: Category;
    topics: TopicRow[];
    page: number;
    totalPages: number;
    sort: string;
    sidebar: string;
    followingCategory?: boolean;
  },
): string {
  const c = data.category;
  const list = data.topics.length
    ? data.topics.map((t) => topicRow(ctx, t)).join('')
    : emptyState(ctx.t('home.noTopics'), ctx.t('home.noTopicsDesc'), `<a class="btn btn-primary" href="/new?category=${e(c.slug)}">${icon('plus', 16)}${e(ctx.t('home.newTopic'))}</a>`);

  const body = `<div class="category-hero" style="--c:${e(c.color || '#cc785c')}">
      <div class="category-hero-icon">${icon(c.icon || 'chat', 26)}</div>
      <div>
        <h1>${e(categoryName(c, ctx.locale))}</h1>
        <p>${e(categoryDesc(c, ctx.locale))}</p>
      </div>
      <div class="category-hero-stats">
        <div><strong>${c.topic_count}</strong><span>${e(ctx.t('home.stats.topics'))}</span></div>
        <div><strong>${c.post_count}</strong><span>${e(ctx.t('home.stats.posts'))}</span></div>
      </div>
    </div>
    <div class="feed-head">
      <div class="feed-head-left">
        <div class="tabs">
          <a class="tab ${data.sort === 'latest' ? 'is-active' : ''}" aria-current="${data.sort === 'latest' ? 'page' : 'false'}" href="/c/${e(c.slug)}">${icon('clock', 15)}${e(ctx.t('home.latest'))}</a>
          <a class="tab ${data.sort === 'hot' ? 'is-active' : ''}" aria-current="${data.sort === 'hot' ? 'page' : 'false'}" href="/c/${e(c.slug)}?sort=hot">${icon('fire', 15)}${e(ctx.t('home.hot'))}</a>
        </div>
        <div class="feed-subscribe">
          <a href="/c/${e(c.slug)}/feed.xml" title="${e(ctx.t('feed.subscribeRss'))}">${icon('link', 13)}RSS</a>
          <a href="/c/${e(c.slug)}/feed.atom" title="${e(ctx.t('feed.subscribeAtom'))}">${icon('link', 13)}Atom</a>
        </div>
      </div>
      <div class="feed-head-actions">
        ${
          ctx.user
            ? `<form class="follow-form category-follow ${data.followingCategory ? 'is-active' : ''}" method="post"
                action="/api/follow-category" data-follow-category="${c.id}"
                data-toast-on="${e(ctx.t('category.followOn'))}" data-toast-off="${e(ctx.t('category.followOff'))}">
                ${csrfField(ctx)}
                <input type="hidden" name="id" value="${c.id}" />
                <button class="btn btn-ghost btn-sm follow-btn" type="submit" title="${e(ctx.t('category.followHint'))}">
                  ${icon('bell', 14)}<span class="follow-label" data-on="${e(ctx.t('topic.following'))}" data-off="${e(
                    ctx.t('category.follow'),
                  )}">${e(data.followingCategory ? ctx.t('topic.following') : ctx.t('category.follow'))}</span>
                </button>
              </form>`
            : ''
        }
        <a class="btn btn-primary btn-sm" href="/new?category=${e(c.slug)}">${icon('plus', 14)}${e(ctx.t('home.newTopic'))}</a>
      </div>
    </div>
    <div class="topic-list">${list}</div>
    ${pagination(ctx, data.page, data.totalPages, `/c/${c.slug}`, new URLSearchParams(data.sort !== 'latest' ? { sort: data.sort } : {}))}`;

  // 标题带板块名；描述优先用板块自己的简介，没有就给一句自然的通用描述
  const categoryLabel = categoryName(c, ctx.locale);
  const catUrl = `${ctx.url.origin}/c/${c.slug}`;
  const catDesc = categoryDesc(c, ctx.locale) || ctx.t('seo.categoryDesc', { name: categoryLabel, n: c.topic_count });

  // CollectionPage：条目就是本页真实渲染的主题，顺序与页面一致
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: categoryLabel,
    url: catUrl,
    description: catDesc,
    inLanguage: ctx.locale,
    isPartOf: { '@id': `${ctx.url.origin}/#website` },
    ...(data.topics.length
      ? {
          mainEntity: {
            '@type': 'ItemList',
            numberOfItems: data.topics.length,
            itemListElement: data.topics.map((t, i) => ({
              '@type': 'ListItem',
              position: i + 1,
              url: `${ctx.url.origin}${topicPath(t)}`,
              name: t.title,
            })),
          },
        }
      : {}),
  };

  return layout(ctx, {
    body,
    title: `${categoryLabel} · ${ctx.t('nav.categories')}`,
    description: catDesc,
    sidebar: data.sidebar,
    feed: { rss: `/c/${c.slug}/feed.xml`, atom: `/c/${c.slug}/feed.atom`, title: categoryLabel },
    jsonLd,
  });
}

/* ------------------------------------------------------------------ 主题详情 */

export function topicPage(
  ctx: Ctx,
  data: {
    topic: TopicRow;
    posts: PostRow[];
    page: number;
    totalPages: number;
    bookmarked: boolean;
    following?: boolean;
    reactions?: Map<number, { emoji: string; count: number; mine: boolean }[]>;
    sort: 'asc' | 'desc';
    sidebar: string;
    /** 首楼（文章正文）。翻页后不在 posts 里时由路由单独取回并传入 */
    opPost?: PostRow | null;
  },
): string {
  const { topic, posts } = data;
  const totalPosts = topic.reply_count + 1;
  const query = new URLSearchParams(data.sort === 'desc' ? { sort: 'desc' } : {});
  // 规范地址只算一次：所有内链、分享链接、canonical 都用同一个
  const tp = topicPath(topic);
  // 帖子自设可见性（继承时不显示 pill，避免每条都挂一个噪音标签）
  const visPill = topic.own_visibility
    ? `<span class="pill pill-vis">${icon('shield', 11)}${e(ctx.t(visibilityLabelKey(effectiveVisibility(topic))))}</span>`
    : '';

  // 首楼 = 文章正文；其余楼层 = 评论区。翻页 / 倒序后首楼不一定在
  // 当前页的列表里，所以按 position 判定而不是按数组下标。
  const opener = posts.find((p) => p.position === 1) || data.opPost || null;
  const comments = posts.filter((p) => p.position > 1);

  const head = `<nav class="breadcrumb topic-breadcrumb">
      <a href="/">${e(ctx.t('nav.home'))}</a>${icon('chevronRight', 12)}
      <a href="/c/${e(topic.category_slug)}">${e(categoryName({ name: topic.category_name, name_en: topic.category_name_en }, ctx.locale))}</a>
    </nav>
    <header class="topic-head">
      <div class="topic-chips">
        ${catChip(ctx, topic)}
        ${topic.is_pinned ? `<span class="pill pill-pin">${icon('pin', 11)}${e(ctx.t('topic.pinned'))}</span>` : ''}
        ${topic.is_featured ? `<span class="pill pill-feature">${icon('sparkles', 11)}${e(ctx.t('topic.featured'))}</span>` : ''}
        ${topic.is_locked ? `<span class="pill pill-lock">${icon('lock', 11)}${e(ctx.t('topic.locked'))}</span>` : ''}
        ${visPill}
      </div>
      <h1>${e(topic.title)}</h1>
      <div class="topic-submeta">
        <div class="topic-submeta-info">
          <time datetime="${new Date(topic.created_at).toISOString()}">${e(formatRelative(topic.created_at, ctx.locale, ctx.t))}</time>
          <span class="meta-dot">·</span>
          <span>${icon('eye', 14)}${topic.views}</span>
          <span class="meta-dot">·</span>
          <span>${icon('message', 14)}${totalPosts}</span>
        </div>
        <div class="topic-actions">
          ${
            ctx.user
              ? `
              <form class="bookmark-form ${data.bookmarked ? 'is-active' : ''}" method="post" action="/api/bookmark" data-bookmark="${topic.id}">
                ${csrfField(ctx)}
                <input type="hidden" name="id" value="${topic.id}" />
                <button class="btn btn-ghost btn-xs bookmark-btn" type="submit" title="${e(ctx.t('topic.bookmarkHint'))}">
                  ${icon('bookmark', 14)}<span class="bookmark-label" data-on="${e(ctx.t('topic.bookmarked'))}" data-off="${e(
                    ctx.t('topic.bookmark'),
                  )}">${e(data.bookmarked ? ctx.t('topic.bookmarked') : ctx.t('topic.bookmark'))}</span>
                </button>
              </form>
              <form class="follow-form ${data.following ? 'is-active' : ''}" method="post" action="/api/follow" data-follow="${topic.id}"
                data-toast-on="${e(ctx.t('topic.followOn'))}" data-toast-off="${e(ctx.t('topic.followOff'))}">
                ${csrfField(ctx)}
                <input type="hidden" name="id" value="${topic.id}" />
                <button class="btn btn-ghost btn-xs follow-btn" type="submit" title="${e(ctx.t('topic.followHint'))}">
                  ${icon('bell', 14)}<span class="follow-label" data-on="${e(ctx.t('topic.following'))}" data-off="${e(
                    ctx.t('topic.follow'),
                  )}">${e(data.following ? ctx.t('topic.following') : ctx.t('topic.follow'))}</span>
                </button>
              </form>
              ${topic.is_locked ? '' : `<a class="btn btn-primary btn-xs topic-reply-btn" href="#replyForm">${icon('reply', 14)}${e(ctx.t('topic.reply'))}</a>`}`
              : `<a class="btn btn-ghost btn-xs" href="/login?next=${tp}">${e(ctx.t('nav.login'))}</a>`
          }
          ${ctx.user?.id === topic.author_id ? authorTopicMenu(ctx, topic) : ''}
        </div>
      </div>
    </header>`;

  const article = opener
    ? `<article class="article-body" id="p${opener.id}">
        <div class="md">${renderCached(opener.content, opener.content_html, opener.renderer_version, (html) =>
          refreshPostHtml(ctx.env, ctx.exec, opener.id, html),
        )}</div>
        <footer class="article-foot">
          ${likeForm(ctx, opener)}
          ${reactionBar(ctx, opener.id, data.reactions?.get(opener.id) || [])}
          ${
            ctx.user
              ? `<button class="btn-text" type="button" data-quote-post="${opener.id}" data-quote-user="${e(opener.author_username)}"
                  data-quote-href="${tp}#p${opener.id}" data-quote-floor="1">${icon('reply', 15)}${e(
                  ctx.t('topic.reply'),
                )}</button>`
              : ''
          }
          ${shareAndCopy(ctx, opener, topic)}
          ${postOwnActions(ctx, opener)}
        </footer>
      </article>`
    : '';

  const postList = comments
    .map((p) =>
      commentCard(
        ctx,
        p,
        topic,
        p.position,
        data.reactions?.get(p.id) || [],
        p.author_id === topic.author_id,
      ),
    )
    .join('');

  const composer = topic.is_locked
    ? `<div class="reply-locked">${icon('lock', 18)}<span>${e(ctx.t('topic.lockedDesc'))}</span></div>`
    : ctx.user
      ? `<form class="reply-form card" method="post" action="/topics/${topic.id}/reply" id="replyForm">
          ${csrfField(ctx)}
          <input type="hidden" name="reply_to" id="replyToInput" value="" />
          <div class="composer-head">
            ${avatar({ name: ctx.user.display_name, username: ctx.user.username, url: ctx.user.avatar_url, size: 32 })}
            <span>${e(ctx.t('topic.reply'))}</span>
            <span class="composer-hint">${icon('code', 13)}${e(ctx.t('compose.markdownTip'))}</span>
            ${
              imgbedEnabled(ctx.env)
                ? `<button type="button" class="tool-btn composer-head-tool" data-image-upload title="${e(
                    ctx.t('compose.image'),
                  )}" aria-label="${e(ctx.t('compose.image'))}">${icon('image', 15)}</button>`
                : ''
            }
          </div>
          <div class="composer-quote" id="quoteBar" hidden>
            <span id="quoteText" data-tpl="${e(ctx.t('topic.replyingTo'))}"></span>
            <button type="button" class="icon-btn icon-btn-sm" data-quote-clear>${icon('close', 14)}</button>
          </div>
          <div class="mention-pop" id="mentionPop" hidden role="listbox" aria-label="${e(ctx.t('compose.mentionHint'))}"></div>
          <textarea class="textarea" name="content" id="replyContent" rows="5" placeholder="${e(
            ctx.t('topic.replyPlaceholder'),
          )}" required minlength="2" maxlength="20000"
            aria-controls="mentionPop" aria-autocomplete="list"></textarea>
          <div class="composer-foot">
            <span class="char-count" data-counter-for="replyContent">0 / 20000</span>
            <button class="btn btn-primary" type="submit">${icon('reply', 16)}${e(ctx.t('topic.postReply'))}</button>
          </div>
          ${turnstileWidget(ctx)}
        </form>`
      : `<div class="reply-cta card">
          <div>${icon('message', 20)}<span>${e(ctx.t('topic.loginToReply'))}</span></div>
          <div class="reply-cta-actions">
            <a class="btn btn-outline btn-sm" href="/login?next=${tp}">${e(ctx.t('nav.login'))}</a>
            <a class="btn btn-primary btn-sm" href="/register?next=${tp}">${e(ctx.t('nav.register'))}</a>
          </div>
        </div>`;

  const commentsHead = `<div class="comments-head">
      <h2>${e(ctx.t('topic.comments'))}<span class="comments-count">${topic.reply_count}</span></h2>
      ${
        topic.reply_count > 0
          ? `<div class="sort-switch">
              <a class="${data.sort === 'asc' ? 'is-active' : ''}" href="${tp}">${e(ctx.t('topic.sortOld'))}</a>
              <a class="${data.sort === 'desc' ? 'is-active' : ''}" href="${tp}?sort=desc">${e(ctx.t('topic.sortNew'))}</a>
            </div>`
          : ''
      }
    </div>`;

  const pager =
    data.totalPages > 1
      ? `<div class="topic-pager">${pagination(ctx, data.page, data.totalPages, tp, query)}</div>`
      : '';

  // 只有「整个主题真的没有回复」时才显示空状态；翻到越界页时回复在别的页上，
  // 不该说成「暂无回复」。
  const commentsBody = comments.length
    ? `<div class="comment-list">${postList}</div>${pager}`
    : topic.reply_count > 0
      ? pager
      : commentEmpty(ctx, topic);

  const body = `${head}
    ${article}
    <section class="comments" id="comments">
      ${commentsHead}
      ${commentsBody}
      <div class="topic-tail">${composer}</div>
    </section>`;

  // ------------------------------------------------------------------
  // SEO：以下数据全部取自本次渲染用的真实数据（作者、首楼、回复、图片），
  // 不做任何拼接或估算；拿不到就不输出对应字段，宁缺勿假。
  // ------------------------------------------------------------------
  const pageUrl = `${ctx.url.origin}${tp}`;
  const plainBody = opener ? plainText(opener.content || '') : topic.excerpt || '';
  // 首楼正文里出现的第一张站内图片作为分享图（没有就不加 og:image）
  const firstImageKey = opener ? extractMediaKeys(opener.content || '')[0] : undefined;
  const shareImage = firstImageKey ? `${ctx.url.origin}/media/${firstImageKey}` : undefined;

  const authorUrl = `${ctx.url.origin}/u/${topic.author_username}`;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'DiscussionForumPosting',
    headline: topic.title,
    url: pageUrl,
    mainEntityOfPage: { '@type': 'WebPage', '@id': pageUrl },
    datePublished: new Date(topic.created_at).toISOString(),
    dateModified: new Date(topic.last_post_at).toISOString(),
    author: { '@type': 'Person', name: topic.author_name, url: authorUrl },
    inLanguage: ctx.locale,
    articleSection: categoryName({ name: topic.category_name, name_en: topic.category_name_en }, ctx.locale),
    isPartOf: { '@id': `${ctx.url.origin}/#website` },
    commentCount: Math.max(topic.reply_count, 0),
    text: plainBody,
    ...(shareImage ? { image: shareImage } : {}),
    ...(topic.tags
      ? { keywords: topic.tags.split(',').map((t) => t.trim()).filter(Boolean).join(',') }
      : {}),
    interactionStatistic: [
      {
        '@type': 'InteractionCounter',
        interactionType: 'https://schema.org/CommentAction',
        userInteractionCount: Math.max(topic.reply_count, 0),
      },
      {
        '@type': 'InteractionCounter',
        interactionType: 'https://schema.org/LikeAction',
        userInteractionCount: Math.max(topic.like_count, 0),
      },
    ],
    // 只取当前页的真实回复，且必须带作者与时间；不编造正文
    comment: posts
      .filter((p) => p.position > 1 && p.author_name)
      .map((p) => ({
        '@type': 'Comment',
        author: {
          '@type': 'Person',
          name: p.author_name,
          url: `${ctx.url.origin}/u/${p.author_username}`,
        },
        dateCreated: new Date(p.created_at).toISOString(),
        text: plainText(p.content || ''),
      })),
  };

  return layout(ctx, {
    body,
    title: topic.title,
    description: TOPIC_SEO_DESC[topic.id] || topic.excerpt || undefined,
    sidebar: `${topicAuthorCard(ctx, topic, opener)}${data.sidebar}`,
    noindex: topic.is_deleted === 1,
    // 只有登录且未锁帖时页面才有可提交的写表单
    turnstile: !!ctx.user && !topic.is_locked,
    article: {
      url: pageUrl,
      publishedAt: topic.created_at,
      modifiedAt: topic.last_post_at,
      author: topic.author_name,
      section: categoryName({ name: topic.category_name, name_en: topic.category_name_en }, ctx.locale),
      tags: (topic.tags || '')
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      image: shareImage,
    },
    jsonLd,
  });
}

/**
 * 侧边栏的作者卡片：头像、名字、身份、发帖数、加入时间与个人简介。
 * 全部取自本次渲染的真实数据（topic + 首楼），拿不到就不渲染对应行。
 */
function topicAuthorCard(ctx: Ctx, topic: TopicRow, opener: PostRow | null): string {
  const bio = (opener?.author_bio || '').trim();
  const joinedAt = opener?.author_created_at ? formatDate(opener.author_created_at, ctx.locale) : '—';
  return `<section class="side-card side-author">
      <div class="side-author-head">
        <a class="side-author-avatar" href="/u/${e(topic.author_username)}" aria-label="${e(topic.author_name)}">
          ${avatar({ name: topic.author_name, username: topic.author_username, url: topic.author_avatar, size: 52 })}
        </a>
        <div class="side-author-id">
          <a class="side-author-name" href="/u/${e(topic.author_username)}">${e(topic.author_name)}</a>
          <span class="side-author-handle">@${e(topic.author_username)}</span>
        </div>
      </div>
      ${opener ? `<div class="side-author-badges">${roleBadge(ctx, opener.author_role)}</div>` : ''}
      <div class="side-author-stats">
        <div><strong>${opener?.author_post_count ?? 0}</strong><span>${e(ctx.t('topic.authorPostsLabel'))}</span></div>
        <div><strong>${e(joinedAt)}</strong><span>${e(ctx.t('topic.authorJoinedShort'))}</span></div>
      </div>
      ${bio ? `<p class="side-author-bio">${e(bio)}</p>` : ''}
      <a class="btn btn-outline btn-sm btn-block side-author-btn" href="/u/${e(topic.author_username)}">${icon('user', 15)}${e(
        ctx.t('topic.viewProfile'),
      )}</a>
    </section>`;
}

/**
 * 表情反应条。
 *
 * 只渲染「已经有反应」的表情 + 一个展开按钮；展开后出现全部五种，
 * 这样没有反应的楼层不会占一屏幕空格子。登录用户可直接点选切换，
 * 未登录时按钮禁用并提示登录。
 */
function reactionBar(ctx: Ctx, postId: number, reactions: { emoji: string; count: number; mine: boolean }[]): string {
  if (!ctx.user) {
    // 未登录：只展示已有计数，不提供操作入口
    if (!reactions.length) return '';
    return `<div class="reaction-bar is-readonly">
      ${reactions
        .map(
          (r) => `<span class="reaction-chip is-static ${r.mine ? 'is-mine' : ''}"
            aria-label="${e(r.emoji)} ${e(ctx.t('reaction.countLabel', { n: r.count }))}">
            <span class="reaction-emoji">${e(r.emoji)}</span><span class="reaction-count">${r.count}</span>
          </span>`,
        )
        .join('')}
    </div>`;
  }

  const active = new Set(reactions.map((r) => r.emoji));
  const all = ['👍', '❤️', '😂', '🎉', '👀'];
  const chips = reactions
    .map(
      (r) => `<form class="reaction-form" method="post" action="/api/reaction" data-reaction="${postId}">
        ${csrfField(ctx)}
        <input type="hidden" name="id" value="${postId}" />
        <input type="hidden" name="emoji" value="${e(r.emoji)}" />
        <button class="reaction-chip ${r.mine ? 'is-mine' : ''}" type="submit"
          aria-label="${e(r.emoji)} ${e(ctx.t('reaction.countLabel', { n: r.count }))}"
          aria-pressed="${r.mine ? 'true' : 'false'}">
          <span class="reaction-emoji">${e(r.emoji)}</span><span class="reaction-count">${r.count}</span>
        </button>
      </form>`,
    )
    .join('');

  const picker = all
    .filter((emoji) => !active.has(emoji))
    .map(
      (emoji) => `<form class="reaction-form" method="post" action="/api/reaction" data-reaction="${postId}">
        ${csrfField(ctx)}
        <input type="hidden" name="id" value="${postId}" />
        <input type="hidden" name="emoji" value="${e(emoji)}" />
        <button class="reaction-chip is-add" type="submit" aria-label="${e(emoji)}">
          <span class="reaction-emoji">${e(emoji)}</span>
        </button>
      </form>`,
    )
    .join('');

  return `<div class="reaction-bar" data-reaction-bar="${postId}">
    ${chips}
    ${
      picker
        ? `<button class="reaction-chip reaction-more" type="button" data-reaction-more aria-label="${e(
            ctx.t('reaction.more'),
          )}">＋</button>
           <div class="reaction-picker" hidden data-reaction-picker>${picker}</div>`
        : ''
    }
  </div>`;
}

/**
 * 详情页「操作」菜单 —— 只服务作者本人，只放作者对自己内容的操作。
 *
 * 边界：前台不承载任何站务/后台操作。置顶、锁定、加精、改板块、删除他人内容
 * 一律只在 /admin/topics 出现；前台连「去后台管理」的跳转都不放，否则菜单会随
 * 权限继续膨胀（可见性竖列表曾把面板顶出视口）。
 * 可见性属于作者对自己帖子的设置（发帖时也由作者选择），不是站务动作，保留在前台。
 */
function authorTopicMenu(ctx: Ctx, topic: TopicRow): string {
  return `<details class="dropdown moderate-menu">
      <summary class="btn btn-ghost btn-xs">${icon('settings', 14)}${e(ctx.t('admin.actions'))}</summary>
      <div class="dropdown-panel">
        ${visibilityChipsForm(ctx, {
          action: `/moderate/topic/${topic.id}`,
          csrf: ctx.csrf,
          current: topic.own_visibility || '',
          hidden: { action: 'visibility' },
          idPrefix: `vis-topic-${topic.id}`,
        })}
        <div class="dropdown-sep"></div>
        <form method="post" action="/moderate/topic/${topic.id}" data-confirm="${e(ctx.t('admin.confirmDelete'))}">
          ${csrfField(ctx)}
          <input type="hidden" name="action" value="delete" />
          <button class="dropdown-item is-danger" type="submit">${icon('trash', 15)}${e(ctx.t('topic.delete'))}</button>
        </form>
      </div>
    </details>`;
}

function likeForm(ctx: Ctx, post: PostRow): string {
  return `<form class="like-form ${post.liked ? 'is-liked' : ''}" method="post" action="/api/like" data-like="post" data-id="${post.id}">
      ${csrfField(ctx)}
      <input type="hidden" name="type" value="post" />
      <input type="hidden" name="id" value="${post.id}" />
      <button class="btn-like" type="submit" ${ctx.user ? '' : 'disabled title="' + e(ctx.t('topic.loginToReply')) + '"'}>
        ${icon('heart', 16)}<span class="like-count">${post.like_count}</span>
      </button>
    </form>`;
}

function shareAndCopy(ctx: Ctx, post: PostRow, topic: TopicRow): string {
  const url = `${ctx.url.origin}${topicPath(topic)}#p${post.id}`;
  return `<button class="btn-text" type="button" data-share="${e(url)}">${icon('share', 15)}${e(ctx.t('action.share'))}</button>
    <button class="btn-text" type="button" data-copy-link="${e(url)}"
      data-copied-label="${e(ctx.t('topic.linkCopied'))}" data-failed-label="${e(ctx.t('topic.copyFailed'))}">${icon(
        'link',
        15,
      )}${e(ctx.t('topic.copyLink'))}</button>`;
}

function reportMenu(ctx: Ctx, post: PostRow, topic: TopicRow): string {
  if (!ctx.user || ctx.user.id === post.author_id) return '';
  return `<details class="report-menu">
      <summary class="btn-text">${icon('alert', 15)}${e(ctx.t('topic.report'))}</summary>
      <form class="report-pop" method="post" action="/api/report">
        ${csrfField(ctx)}
        <input type="hidden" name="target_type" value="post" />
        <input type="hidden" name="target_id" value="${post.id}" />
        <input type="hidden" name="back" value="${topicPath(topic)}" />
        <strong>${e(ctx.t('report.title'))}</strong>
        <label class="radio"><input type="radio" name="reason" value="spam" checked /><span>${e(ctx.t('report.reason.spam'))}</span></label>
        <label class="radio"><input type="radio" name="reason" value="abuse" /><span>${e(ctx.t('report.reason.abuse'))}</span></label>
        <label class="radio"><input type="radio" name="reason" value="illegal" /><span>${e(ctx.t('report.reason.illegal'))}</span></label>
        <label class="radio"><input type="radio" name="reason" value="other" /><span>${e(ctx.t('report.reason.other'))}</span></label>
        <input class="input input-sm" name="detail" maxlength="300" placeholder="${e(ctx.t('report.detail'))}" />
        <button class="btn btn-primary btn-xs" type="submit">${e(ctx.t('report.submit'))}</button>
      </form>
    </details>`;
}

/**
 * 楼层操作：作者本人可编辑、可删除自己的回复。
 *
 * 边界：站务删除他人回复属于后台动作，走 /admin/topics 的回复列表；
 * 这里只渲染「我是这层作者」时才有意义的两项（边界见 authorTopicMenu 注释）。
 */
function postOwnActions(ctx: Ctx, post: PostRow): string {
  if (ctx.user?.id !== post.author_id) return '';
  return `<a class="btn-text" href="/post/${post.id}/edit">${icon('edit', 15)}${e(ctx.t('edit.action'))}</a>
    <form method="post" action="/moderate/post/${post.id}" data-confirm="${e(ctx.t('admin.confirmDelete'))}">
      ${csrfField(ctx)}<input type="hidden" name="action" value="delete" />
      <button class="btn-text is-danger" type="submit">${icon('trash', 15)}${e(ctx.t('topic.deletePost'))}</button>
    </form>`;
}

/** 评论区的一条回复：左侧头像 + 右侧正文，贴近博客评论样式 */
function commentCard(
  ctx: Ctx,
  post: PostRow,
  topic: TopicRow,
  floor: number,
  reactions: { emoji: string; count: number; mine: boolean }[] = [],
  isAuthorReply = false,
): string {
  const author = post.author_name || post.author_username;
  const tp = topicPath(topic);
  return `<article class="comment" id="p${post.id}">
    <a class="comment-avatar" href="/u/${e(post.author_username)}" aria-label="${e(author)}">
      ${avatar({ name: author, username: post.author_username, url: post.author_avatar, size: 38 })}
    </a>
    <div class="comment-body">
      <header class="comment-head">
        <a class="comment-author" href="/u/${e(post.author_username)}">${e(author)}</a>
        ${roleBadge(ctx, post.author_role)}
        ${isAuthorReply ? `<span class="comment-op-tag">${e(ctx.t('topic.byAuthor'))}</span>` : ''}
        <time class="comment-time" title="${e(formatDateTime(post.created_at, ctx.locale))}">${e(
          formatRelative(post.created_at, ctx.locale, ctx.t),
        )}</time>
        ${post.edited_at ? `<span class="comment-edited" title="${e(formatDateTime(post.edited_at, ctx.locale))}">${e(ctx.t('topic.edited'))}</span>` : ''}
        ${
          post.reply_to_username
            ? `<span class="post-replyto">${icon('reply', 12)}${e(ctx.t('topic.replyTo'))} @${e(post.reply_to_username)}</span>`
            : ''
        }
        <a class="comment-anchor" href="${tp}#p${post.id}" aria-label="permalink">#${floor}</a>
      </header>
      <div class="md">${renderCached(post.content, post.content_html, post.renderer_version, (html) =>
        refreshPostHtml(ctx.env, ctx.exec, post.id, html),
      )}</div>
      <div class="comment-actions">
        ${likeForm(ctx, post)}
        ${reactionBar(ctx, post.id, reactions)}
        ${
          ctx.user
            ? `<button class="btn-text" type="button" data-quote-post="${post.id}" data-quote-user="${e(post.author_username)}"
                data-quote-href="${tp}#p${post.id}" data-quote-floor="${floor}">${icon(
                'reply',
                15,
              )}${e(ctx.t('topic.reply'))}</button>`
            : ''
        }
        ${shareAndCopy(ctx, post, topic)}
        ${reportMenu(ctx, post, topic)}
        ${postOwnActions(ctx, post)}
      </div>
    </div>
  </article>`;
}

function commentEmpty(ctx: Ctx, topic: TopicRow): string {
  const tp = topicPath(topic);
  return `<div class="comment-empty">
      ${icon('message', 26)}
      <strong>${e(ctx.t('topic.noReplies'))}</strong>
      <span>${e(ctx.t('topic.beFirst'))}</span>
      ${
        !ctx.user && !topic.is_locked
          ? `<a class="btn btn-outline btn-sm" href="/login?next=${tp}">${e(ctx.t('nav.login'))}</a>`
          : ''
      }
    </div>`;
}

/* ------------------------------------------------------------------ 发布 */

export function composePage(
  ctx: Ctx,
  categories: Category[],
  presetCategory?: string,
  draft?: { title?: string; content?: string; tags?: string; savedAt?: number },
  /** 默认选中的可见性（发帖页取板块默认，且不低于 public） */
  defaultVisibility: Visibility = 'public',
): string {
  const options = categories
    .map((c) => {
      const vis = visibilityDefaultFor(c.visibility);
      return `<option value="${c.id}" data-visibility="${e(vis)}" ${
        presetCategory === c.slug ? 'selected' : ''
      }>${e(categoryName(c, ctx.locale))}</option>`;
    })
    .join('');

  const visChips = visibilityChips(ctx, {
    selected: defaultVisibility,
    idPrefix: 'new-vis',
  });

  const body = `<div class="compose-wrap">
    <div class="compose-head">
      <h1>${e(ctx.t('compose.title'))}</h1>
      <p>${e(ctx.t('compose.subtitle'))}</p>
    </div>
    <form class="compose-form card" method="post" action="/new" id="composeForm">
      ${csrfField(ctx)}
      <div class="field">
        <label class="label" for="title">${e(ctx.t('compose.titleLabel'))}</label>
        <input class="input" id="title" name="title" type="text" required minlength="4" maxlength="120" value="${e(
          draft?.title || '',
        )}" placeholder="${e(ctx.t('compose.titlePlaceholder'))}" autofocus />
      </div>
      <div class="field">
        <label class="label" for="category">${e(ctx.t('compose.category'))}</label>
        <select class="select" id="category" name="category_id" required>${options}</select>
      </div>
      <div class="field">
        <div class="label-row">
          <label class="label" for="content">${e(ctx.t('compose.contentLabel'))}</label>
          <div class="composer-tools">
            ${
              imgbedEnabled(ctx.env)
                ? `<button type="button" class="tool-btn" data-image-upload title="${e(ctx.t('editor.image'))}" aria-label="${e(
                    ctx.t('editor.image'),
                  )}">${icon('image', 15)}</button>`
                : ''
            }
            <button type="button" class="tool-btn" data-markdown="bold" title="${e(ctx.t('editor.bold'))}" aria-label="${e(ctx.t('editor.bold'))}">${icon('bold', 15)}</button>
            <button type="button" class="tool-btn" data-markdown="italic" title="${e(ctx.t('editor.italic'))}" aria-label="${e(ctx.t('editor.italic'))}">${icon('italic', 15)}</button>
            <button type="button" class="tool-btn" data-markdown="link" title="${e(ctx.t('editor.link'))}" aria-label="${e(ctx.t('editor.link'))}"
              data-link-prompt="${e(ctx.t('editor.linkPrompt'))}" data-text-prompt="${e(ctx.t('editor.textPrompt'))}" data-link-invalid="${e(ctx.t('editor.linkInvalid'))}">${icon('link2', 15)}</button>
            <button type="button" class="tool-btn" data-markdown="code" title="${e(ctx.t('editor.code'))}" aria-label="${e(ctx.t('editor.code'))}">${icon('code', 15)}</button>
            <button type="button" class="tool-btn" data-markdown="codeblock" title="${e(ctx.t('editor.codeBlock'))}" aria-label="${e(ctx.t('editor.codeBlock'))}">${icon('codeBlock', 15)}</button>
            <button type="button" class="tool-btn" data-markdown="table" title="${e(ctx.t('editor.table'))}" aria-label="${e(ctx.t('editor.table'))}">${icon('table', 15)}</button>
            <button type="button" class="tool-btn" data-markdown="quote" title="${e(ctx.t('editor.quote'))}" aria-label="${e(ctx.t('editor.quote'))}">${icon('quote', 15)}</button>
            <button type="button" class="tool-btn" data-markdown="list" title="${e(ctx.t('editor.bulletList'))}" aria-label="${e(ctx.t('editor.bulletList'))}">${icon('listIcon', 15)}</button>
            <button type="button" class="tool-btn" data-markdown="olist" title="${e(ctx.t('editor.orderList'))}" aria-label="${e(ctx.t('editor.orderList'))}">1.</button>
            <button type="button" class="tool-btn" data-preview-toggle title="${e(ctx.t('editor.preview'))}" aria-label="${e(ctx.t('editor.preview'))}">${icon('eye', 15)}</button>
          </div>
        </div>
        <textarea class="textarea" id="content" name="content" data-preview-area rows="12" required minlength="10" maxlength="20000"
          aria-controls="mentionPop" aria-autocomplete="list" placeholder="${e(
          ctx.t('compose.contentPlaceholder'),
        )}">${e(draft?.content || '')}</textarea>
        <div class="md preview-box" id="previewBox" hidden></div>
        <div class="mention-pop" id="mentionPop" hidden role="listbox" aria-label="${e(ctx.t('compose.mentionHint'))}"></div>
        <div class="composer-foot">
          <span class="hint">${icon('code', 13)}${e(ctx.t('compose.markdownTip'))}</span>
          <span class="char-count" data-counter-for="content">0 / 20000</span>
        </div>
      </div>
      <div class="field">
        <label class="label" for="tags">${e(ctx.t('compose.tags'))}</label>
        <input class="input" id="tags" name="tags" type="text" maxlength="80" value="${e(draft?.tags || '')}" placeholder="discussion, feedback" />
        <span class="hint">${e(ctx.t('compose.tagsHint'))}</span>
      </div>
      <div class="field">
        ${visChips}
        <span class="hint">${e(ctx.t('visibility.hint'))}</span>
      </div>
      ${
        draft
          ? `<p class="draft-notice">${icon('file', 13)}${e(
              ctx.t('user.draftRestored', { time: formatRelative(draft.savedAt || Date.now(), ctx.locale, ctx.t) }),
            )}</p>`
          : ''
      }
      ${turnstileWidget(ctx)}
      <div class="compose-actions">
        <a class="btn btn-ghost" href="/">${e(ctx.t('action.cancel'))}</a>
        <button class="btn btn-primary" type="submit">${icon('plus', 16)}${e(ctx.t('compose.submit'))}</button>
      </div>
    </form>
  </div>`;

  return layout(ctx, { body, title: ctx.t('compose.title'), noindex: true, turnstile: true });
}

/* ------------------------------------------------------------------ 编辑 */

export function editPage(
  ctx: Ctx,
  post: EditablePost,
  draft?: { content?: string; title?: string; tags?: string },
): string {
  const isOp = post.position === 1;
  const content = draft?.content ?? post.content;
  const title = draft?.title ?? post.topic_title;
  const tags = draft?.tags ?? post.topic_tags ?? '';
  const backHref = `${topicPath({ id: post.topic_id })}#p${post.id}`;

  const tools = `<div class="composer-tools">
      ${
        imgbedEnabled(ctx.env)
          ? `<button type="button" class="tool-btn" data-image-upload title="${e(ctx.t('editor.image'))}" aria-label="${e(
              ctx.t('editor.image'),
            )}">${icon('image', 15)}</button>`
          : ''
      }
      <button type="button" class="tool-btn" data-markdown="bold" title="${e(ctx.t('editor.bold'))}" aria-label="${e(ctx.t('editor.bold'))}">${icon('bold', 15)}</button>
      <button type="button" class="tool-btn" data-markdown="italic" title="${e(ctx.t('editor.italic'))}" aria-label="${e(ctx.t('editor.italic'))}">${icon('italic', 15)}</button>
      <button type="button" class="tool-btn" data-markdown="link" title="${e(ctx.t('editor.link'))}" aria-label="${e(ctx.t('editor.link'))}"
              data-link-prompt="${e(ctx.t('editor.linkPrompt'))}" data-text-prompt="${e(ctx.t('editor.textPrompt'))}" data-link-invalid="${e(ctx.t('editor.linkInvalid'))}">${icon('link2', 15)}</button>
      <button type="button" class="tool-btn" data-markdown="code" title="${e(ctx.t('editor.code'))}" aria-label="${e(ctx.t('editor.code'))}">${icon('code', 15)}</button>
      <button type="button" class="tool-btn" data-markdown="codeblock" title="${e(ctx.t('editor.codeBlock'))}" aria-label="${e(ctx.t('editor.codeBlock'))}">${icon('codeBlock', 15)}</button>
      <button type="button" class="tool-btn" data-markdown="table" title="${e(ctx.t('editor.table'))}" aria-label="${e(ctx.t('editor.table'))}">${icon('table', 15)}</button>
      <button type="button" class="tool-btn" data-markdown="quote" title="${e(ctx.t('editor.quote'))}" aria-label="${e(ctx.t('editor.quote'))}">${icon('quote', 15)}</button>
      <button type="button" class="tool-btn" data-markdown="list" title="${e(ctx.t('editor.bulletList'))}" aria-label="${e(ctx.t('editor.bulletList'))}">${icon('listIcon', 15)}</button>
      <button type="button" class="tool-btn" data-markdown="olist" title="${e(ctx.t('editor.orderList'))}" aria-label="${e(ctx.t('editor.orderList'))}">1.</button>
      <button type="button" class="tool-btn" data-preview-toggle title="${e(ctx.t('editor.preview'))}" aria-label="${e(ctx.t('editor.preview'))}">${icon('eye', 15)}</button>
    </div>`;

  const body = `<div class="compose-wrap">
    <div class="compose-head">
      <h1>${e(ctx.t('edit.title'))}</h1>
      <p>${e(isOp ? ctx.t('edit.subtitleOp') : ctx.t('edit.subtitle'))}</p>
    </div>
    <form class="compose-form card" method="post" action="/post/${post.id}/edit">
      ${csrfField(ctx)}
      ${
        isOp
          ? `<div class="field">
              <label class="label" for="editTitle">${e(ctx.t('compose.titleLabel'))}</label>
              <input class="input" id="editTitle" name="title" type="text" required minlength="4" maxlength="120"
                value="${e(title)}" />
            </div>`
          : ''
      }
      <div class="field">
        <div class="label-row">
          <label class="label" for="editContent">${e(ctx.t('compose.contentLabel'))}</label>
          ${tools}
        </div>
        <textarea class="textarea" id="editContent" name="content" data-preview-area rows="12" required
          aria-controls="mentionPop" aria-autocomplete="list"
          ${isOp ? 'minlength="10"' : 'minlength="2"'} maxlength="20000">${e(content)}</textarea>
        <div class="md preview-box" id="previewBox" hidden></div>
        <div class="mention-pop" id="mentionPop" hidden role="listbox" aria-label="${e(ctx.t('compose.mentionHint'))}"></div>
        <div class="composer-foot">
          <span class="hint">${icon('code', 13)}${e(ctx.t('compose.markdownTip'))}</span>
          <span class="char-count" data-counter-for="editContent">0 / 20000</span>
        </div>
      </div>
      ${
        isOp
          ? `<div class="field">
              <label class="label" for="editTags">${e(ctx.t('compose.tags'))}</label>
              <input class="input" id="editTags" name="tags" type="text" maxlength="80" value="${e(tags)}" />
              <span class="hint">${e(ctx.t('compose.tagsHint'))}</span>
            </div>`
          : ''
      }
      <div class="compose-actions">
        <a class="btn btn-ghost" href="${e(backHref)}">${e(ctx.t('action.cancel'))}</a>
        <button class="btn btn-primary" type="submit">${icon('check', 16)}${e(ctx.t('edit.save'))}</button>
      </div>
    </form>
  </div>`;

  return layout(ctx, { body, title: ctx.t('edit.title'), noindex: true });
}

/* ------------------------------------------------------------------ 认证 */

export function authPage(
  ctx: Ctx,
  opts: {
    mode: 'login' | 'register' | 'setup';
    error?: string;
    next?: string;
    values?: { email?: string; username?: string };
    allowRegistration: boolean;
  },
): string {
  const { mode } = opts;
  const title =
    mode === 'login' ? ctx.t('auth.loginTitle') : mode === 'register' ? ctx.t('auth.registerTitle') : ctx.t('auth.setupTitle');
  const subtitle =
    mode === 'login'
      ? ctx.t('auth.loginSubtitle')
      : mode === 'register'
        ? ctx.t('auth.registerSubtitle')
        : ctx.t('auth.setupSubtitle');

  const providers = mode === 'setup' ? [] : enabledProviders(ctx.env);
  const oauthBlock = providers.length
    ? `<div class="oauth-grid">
        ${providers
          .map(
            (p) => `<a class="oauth-btn" href="/auth/${p.id}?next=${encodeURIComponent(opts.next || '/')}">
              <span class="oauth-mark" style="--c:${e(p.color)}">${e(p.monogram)}</span>
              <span>${e(ctx.t('auth.withProvider', { provider: p.label }))}</span>
            </a>`,
          )
          .join('')}
      </div>
      <div class="divider"><span>${e(ctx.t('auth.or'))}</span></div>`
    : '';

  const nextField = `<input type="hidden" name="next" value="${e(opts.next || '/')}" />`;

  const form =
    mode === 'login'
      ? `<form method="post" action="/login" class="auth-form">
          ${csrfField(ctx)}${nextField}
          <div class="field">
            <label class="label" for="email">${e(ctx.t('auth.email'))}</label>
            <input class="input" id="email" name="email" type="email" autocomplete="username" required value="${e(
              opts.values?.email || '',
            )}" />
          </div>
          <div class="field">
            <label class="label" for="password">${e(ctx.t('auth.password'))}</label>
            <input class="input" id="password" name="password" type="password" autocomplete="current-password" required minlength="8" />
          </div>
          ${turnstileWidget(ctx)}
          <button class="btn btn-primary btn-block btn-lg" type="submit">${e(ctx.t('auth.submitLogin'))}</button>
        </form>`
      : `<form method="post" action="${mode === 'register' ? '/register' : '/setup'}" class="auth-form">
          ${csrfField(ctx)}${mode === 'register' ? nextField : ''}
          <div class="field">
            <label class="label" for="username">${e(ctx.t('auth.username'))}</label>
            <input class="input" id="username" name="username" type="text" autocomplete="username" required minlength="2" maxlength="20" value="${e(
              opts.values?.username || '',
            )}" />
            <span class="hint">${e(ctx.t('auth.usernameHint'))}</span>
          </div>
          <div class="field">
            <label class="label" for="email">${e(ctx.t('auth.email'))}</label>
            <input class="input" id="email" name="email" type="email" autocomplete="email" required value="${e(
              opts.values?.email || '',
            )}" />
          </div>
          <div class="field">
            <label class="label" for="password">${e(ctx.t('auth.password'))}</label>
            <input class="input" id="password" name="password" type="password" autocomplete="new-password" required minlength="8" />
            <span class="hint">${e(ctx.t('auth.passwordHint'))}</span>
          </div>
          <div class="field">
            <label class="label" for="password2">${e(ctx.t('auth.confirmPassword'))}</label>
            <input class="input" id="password2" name="password2" type="password" autocomplete="new-password" required minlength="8" />
          </div>
          ${turnstileWidget(ctx)}
          <button class="btn btn-primary btn-block btn-lg" type="submit">${e(
            mode === 'register' ? ctx.t('auth.submitRegister') : ctx.t('auth.setupSubmit'),
          )}</button>
          ${mode === 'register' ? `<p class="auth-terms">${e(ctx.t('auth.terms'))}</p>` : ''}
        </form>`;

  const alt =
    mode === 'login'
      ? `<p class="auth-alt">${e(ctx.t('auth.noAccount'))} <a href="/register?next=${encodeURIComponent(opts.next || '/')}">${e(
          ctx.t('nav.register'),
        )}</a></p>`
      : mode === 'register'
        ? `<p class="auth-alt">${e(ctx.t('auth.hasAccount'))} <a href="/login?next=${encodeURIComponent(opts.next || '/')}">${e(
            ctx.t('nav.login'),
          )}</a></p>`
        : '';

  const body = `<div class="auth-wrap">
      <div class="auth-card">
        <div class="auth-logo"><span class="brand-mark">${icon('message', 20)}</span></div>
        <h1>${e(title)}</h1>
        <p class="auth-sub">${e(subtitle)}</p>
        ${opts.error ? `<div class="alert alert-error">${icon('alert', 16)}<span>${e(opts.error)}</span></div>` : ''}
        ${oauthBlock}
        ${form}
        ${alt}
      </div>
      <p class="auth-foot">© ${new Date().getFullYear()} ${e(ctx.siteName)}</p>
    </div>`;

  return layout(ctx, { body, title, noindex: true, bodyClass: 'auth-body', turnstile: true });
}

/* ------------------------------------------------------------------ 个人主页 */

export function profilePage(
  ctx: Ctx,
  data: {
    profile: User;
    stats: { topics: number; replies: number };
    topics: TopicRow[];
    likes: number;
    tab: string;
    isSelf: boolean;
  },
): string {
  const p = data.profile;
  const meta: string[] = [`${ctx.t('user.joined', { date: formatDate(p.created_at, ctx.locale) })}`];
  if (p.location) meta.push(p.location);
  if (p.last_seen_at) meta.push(ctx.t('user.lastActive', { time: formatRelative(p.last_seen_at, ctx.locale, ctx.t) }));

  const body = `<section class="profile-card">
      <div class="profile-main">
        ${avatar({ name: p.display_name, username: p.username, url: p.avatar_url, size: 84, className: 'profile-avatar' })}
        <div class="profile-info">
          <h1>${e(p.display_name)} ${roleBadge(ctx, p.role)}</h1>
          <div class="profile-handle">@${e(p.username)}</div>
          <p class="profile-bio">${e(p.bio || ctx.t('user.noBio'))}</p>
          <div class="profile-meta">
            ${meta.map((m) => `<span>${e(m)}</span>`).join('<span class="meta-dot">·</span>')}
            ${p.website ? `<span class="meta-dot">·</span><a href="${e(p.website)}" target="_blank" rel="nofollow noopener">${icon('link', 13)}${e(p.website.replace(/^https?:\/\//, ''))}</a>` : ''}
          </div>
        </div>
      </div>
      <div class="profile-stats">
        <div><strong>${data.stats.topics}</strong><span>${e(ctx.t('user.topics'))}</span></div>
        <div><strong>${data.stats.replies}</strong><span>${e(ctx.t('user.replies'))}</span></div>
        <div><strong>${data.likes}</strong><span>${e(ctx.t('user.likesReceived'))}</span></div>
      </div>
      ${data.isSelf ? `<a class="btn btn-outline btn-sm profile-edit" href="/settings">${icon('edit', 15)}${e(ctx.t('user.editProfile'))}</a>` : ''}
      ${!data.isSelf && ctx.user && p.status !== 'banned' ? `<a class="btn btn-outline btn-sm profile-edit" href="/messages/new/${e(p.username)}">${icon('mail', 15)}${e(ctx.t('dm.new'))}</a>` : ''}
    </section>
    <div class="feed-head">
      <div class="tabs">
        <a class="tab ${data.tab === 'topics' ? 'is-active' : ''}" aria-current="${data.tab === 'topics' ? 'page' : 'false'}" href="/u/${e(p.username)}">${e(ctx.t('user.topics'))}</a>
        <a class="tab ${data.tab === 'replies' ? 'is-active' : ''}" aria-current="${data.tab === 'replies' ? 'page' : 'false'}" href="/u/${e(p.username)}?tab=replies">${e(ctx.t('user.replies'))}</a>
        <a class="tab ${data.tab === 'mentions' ? 'is-active' : ''}" aria-current="${data.tab === 'mentions' ? 'page' : 'false'}" href="/u/${e(p.username)}?tab=mentions">${e(ctx.t('user.mentions'))}</a>
        ${
          data.isSelf
            ? `<a class="tab ${data.tab === 'bookmarks' ? 'is-active' : ''}" aria-current="${data.tab === 'bookmarks' ? 'page' : 'false'}" href="/u/${e(p.username)}?tab=bookmarks">${e(
                ctx.t('user.bookmarks'),
              )}</a>
               <a class="tab ${data.tab === 'following' ? 'is-active' : ''}" aria-current="${data.tab === 'following' ? 'page' : 'false'}" href="/u/${e(p.username)}?tab=following">${e(
                 ctx.t('user.following'),
               )}</a>`
            : ''
        }
      </div>
    </div>
    ${
      data.tab === 'bookmarks' || data.tab === 'following'
        ? bulkTopicList(ctx, data.topics, {
            action: data.tab === 'bookmarks' ? '/bookmarks/bulk' : '/following/bulk',
            label: data.tab === 'bookmarks' ? ctx.t('user.bookmarks') : ctx.t('user.following'),
            removeLabel:
              data.tab === 'bookmarks' ? ctx.t('bulk.removeBookmarks') : ctx.t('bulk.removeFollows'),
          })
        : `<div class="topic-list">${
            data.topics.length
              ? data.topics.map((t) => topicRow(ctx, t)).join('')
              : emptyState(
                  data.tab === 'replies' ? ctx.t('user.replies') : ctx.t('user.topics'),
                  ctx.t('state.empty'),
                )
          }</div>`
    }`;

  // Person：只写页面上真实存在且公开的字段；没有官网 / 头像就不写对应键
  const personUrl = `${ctx.url.origin}/u/${p.username}`;
  // ProfilePage 包裹 Person（Google 个人资料页增强要求 mainEntity）
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'ProfilePage',
    url: personUrl,
    inLanguage: ctx.locale,
    mainEntity: {
      '@type': 'Person',
      '@id': `${personUrl}#person`,
      name: p.display_name,
      alternateName: p.username,
      url: personUrl,
      ...(p.bio ? { description: p.bio } : {}),
      ...(p.website ? { sameAs: [p.website] } : {}),
      ...(p.location ? { homeLocation: { '@type': 'Place', name: p.location } } : {}),
      ...(p.avatar_url ? { image: p.avatar_url } : {}),
      // 加入时间与发帖数是公共主页上可见的数字
      ...(p.created_at ? { memberOf: { '@id': `${ctx.url.origin}/#organization` } } : {}),
    },
  };

  return layout(ctx, {
    body,
    title: p.display_name,
    description: p.bio || undefined,
    jsonLd,
  });
}

/* ------------------------------------------------------------------ 关注板块管理 */

/** 设置页里的「关注的板块」卡片：行内可单独取关，顶部可多选批量取关 */
function followedCategoriesCard(ctx: Ctx, categories: Category[]): string {
  if (!categories.length) {
    return `<div class="card form-card">
      <h2>${e(ctx.t('category.follows'))}</h2>
      <p class="hint">${e(ctx.t('category.noFollows'))}</p>
    </div>`;
  }

  const rows = categories
    .map(
      (c) => `<div class="followed-cat">
        <label class="followed-cat-check">
          <input type="checkbox" name="ids" value="${c.id}" aria-label="${e(categoryName(c, ctx.locale))}" />
        </label>
        <a class="followed-cat-link" href="/c/${e(c.slug)}">
          <span class="cat-dot" style="--c:${e(c.color || '#cc785c')}"></span>
          <span class="followed-cat-name">${e(categoryName(c, ctx.locale))}</span>
        </a>
        <span class="followed-cat-count">${c.topic_count} ${e(ctx.t('home.stats.topics'))}</span>
        <button class="btn btn-ghost btn-sm" type="submit" name="category_id" value="${c.id}"
          formaction="/settings/categories" formnovalidate>${e(ctx.t('category.unfollow'))}</button>
      </div>`,
    )
    .join('');

  return `<div class="card form-card">
    <h2>${e(ctx.t('category.follows'))}</h2>
    <p class="hint">${e(ctx.t('category.followsDesc'))}</p>
    <form method="post" action="/settings/categories" data-bulk-form data-bulk-empty="${e(ctx.t('bulk.noneSelected'))}">
      ${csrfField(ctx)}
      <div class="bulk-bar">
        <label class="bulk-all"><input type="checkbox" data-bulk-all aria-label="${e(ctx.t('bulk.selectAll'))}" /><span>${e(ctx.t('bulk.selectAll'))}</span></label>
        <span class="bulk-count" data-bulk-count data-template="${e(ctx.t('bulk.selected'))}"></span>
        <button class="btn btn-outline btn-sm is-danger-text" type="submit" data-bulk-submit>
          ${icon('trash', 14)}<span>${e(ctx.t('category.unfollow'))}</span>
        </button>
      </div>
      <div class="followed-cat-list">${rows}</div>
    </form>
  </div>`;
}

/* ------------------------------------------------------------------ 设置 */

export function settingsPage(
  ctx: Ctx,
  data: {
    user: User;
    accounts: { provider: string; username: string | null; created_at: number }[];
    followedCategories?: Category[];
    error?: string;
    ok?: string;
  },
): string {
  const u = data.user;
  const providers = enabledProviders(ctx.env);
  const connected = new Map(data.accounts.map((a) => [a.provider, a]));
  const canDisconnect = data.accounts.length > 0 && (u.password_hash || data.accounts.length > 1);
  const emailVerified = u.email_verified === 1;
  const mailReady = mailConfigured(ctx.env);
  const verifyRequired = verificationRequired(ctx.env);

  const body = `<div class="page-head">
      <h1>${e(ctx.t('nav.settings'))}</h1>
    </div>
    ${data.error ? `<div class="alert alert-error">${icon('alert', 16)}<span>${e(data.error)}</span></div>` : ''}
    ${data.ok ? `<div class="alert alert-ok">${icon('check', 16)}<span>${e(data.ok)}</span></div>` : ''}
    <form class="card form-card" method="post" action="/settings/profile">
      ${csrfField(ctx)}
      <h2>${e(ctx.t('user.editProfile'))}</h2>
      <div class="form-grid">
        <div class="field">
          <label class="label">${e(ctx.t('auth.username'))}</label>
          <input class="input" value="${e(u.username)}" disabled />
          <span class="hint">${e(ctx.t('user.usernameReadonly'))}</span>
        </div>
        <div class="field">
          <label class="label" for="display_name">${e(ctx.t('auth.displayName'))}</label>
          <input class="input" id="display_name" name="display_name" value="${e(u.display_name)}" maxlength="40" required />
        </div>
        <div class="field">
          <label class="label" for="email">${e(ctx.t('auth.email'))}</label>
          <input class="input" id="email" name="email" type="email" value="${e(u.email || '')}" maxlength="254" />
        </div>
        <div class="field">
          <label class="label" for="avatar_url">${e(ctx.t('user.avatar'))}</label>
          <input class="input" id="avatar_url" name="avatar_url" type="url" value="${e(u.avatar_url || '')}" placeholder="https://…" />
          <span class="hint">${e(ctx.t('user.avatarHint'))}</span>
        </div>
        <div class="field">
          <label class="label" for="location">${e(ctx.t('user.location'))}</label>
          <input class="input" id="location" name="location" value="${e(u.location || '')}" maxlength="60" />
        </div>
        <div class="field">
          <label class="label" for="website">${e(ctx.t('user.website'))}</label>
          <input class="input" id="website" name="website" type="url" value="${e(u.website || '')}" placeholder="https://…" maxlength="200" />
        </div>
      </div>
      <div class="field">
        <div class="label-row">
          <label class="label" for="bio">${e(ctx.t('user.bio'))}</label>
          <span class="char-count" data-counter-for="bio">0 / 300</span>
        </div>
        <textarea class="textarea" id="bio" name="bio" rows="3" maxlength="300">${e(u.bio || '')}</textarea>
      </div>
      <div class="form-actions"><button class="btn btn-primary" type="submit">${e(ctx.t('user.saveProfile'))}</button></div>
    </form>

    <div class="card form-card profile-preview-card">
      <h2>${e(ctx.t('user.previewTitle'))}</h2>
      <p class="hint">${e(ctx.t('user.previewHint'))}</p>
      <div class="profile-preview" data-profile-preview>
        <div class="pp-avatar" data-pp-avatar>
          ${avatar({ name: u.display_name, username: u.username, url: u.avatar_url, size: 64, className: 'pp-avatar-img' })}
        </div>
        <div class="pp-info">
          <div class="pp-name" data-pp-name>${e(u.display_name)}</div>
          <div class="pp-handle">@${e(u.username)}</div>
          <p class="pp-bio" data-pp-bio data-fallback="${e(ctx.t('user.noBio'))}">${e(u.bio || ctx.t('user.noBio'))}</p>
          <div class="pp-meta">
            <span data-pp-location ${u.location ? '' : 'hidden'}>${e(u.location || '')}</span>
            <a data-pp-website href="${e(u.website || '#')}" target="_blank" rel="nofollow noopener" ${u.website ? '' : 'hidden'}>${e(
              (u.website || '').replace(/^https?:\/\//, ''),
            )}</a>
          </div>
        </div>
      </div>
    </div>

    <div class="card form-card">
      <h2>${e(ctx.t('email.section'))}</h2>
      <div class="email-row">
        <div class="email-row-main">
          <strong>${e(u.email || ctx.t('email.noEmail'))}</strong>
          <span class="muted">${e(
            emailVerified
              ? ctx.t('email.verifiedDesc')
              : mailReady
                ? ctx.t('email.unverifiedDesc')
                : ctx.t('email.notConfiguredDesc'),
          )}</span>
        </div>
        <div class="email-row-actions">
          <span class="badge ${emailVerified ? 'badge-ok' : 'badge-warn'}">${e(
            emailVerified ? ctx.t('email.verified') : ctx.t('email.unverified'),
          )}</span>
          ${
            !emailVerified && u.email && mailReady
              ? `<form method="post" action="/verify-email/resend">
                  ${csrfField(ctx)}
                  <button class="btn btn-outline btn-sm" type="submit">${icon('megaphone', 14)}${e(ctx.t('email.resend'))}</button>
                </form>`
              : ''
          }
        </div>
      </div>
      ${verifyRequired && !emailVerified ? `<p class="hint">${icon('alert', 13)}${e(ctx.t('email.requiredHint'))}</p>` : ''}
    </div>

    ${followedCategoriesCard(ctx, data.followedCategories || [])}

    <div class="card form-card">
      <h2>${e(ctx.t('user.connected'))}</h2>
      <div class="account-list">
        ${
          providers.length
            ? providers
                .map((p) => {
                  const acc = connected.get(p.id);
                  return `<div class="account-row">
                    <span class="oauth-mark" style="--c:${e(p.color)}">${e(p.monogram)}</span>
                    <div class="account-info"><strong>${e(p.label)}</strong><span>${acc ? e(acc.username || '') : '—'}</span></div>
                    ${
                      acc
                        ? `<form method="post" action="/settings/disconnect">
                            ${csrfField(ctx)}<input type="hidden" name="provider" value="${p.id}" />
                            <button class="btn btn-ghost btn-sm" type="submit" ${canDisconnect ? '' : 'disabled'}>${e(
                              ctx.t('user.disconnect'),
                            )}</button>
                          </form>`
                        : `<a class="btn btn-outline btn-sm" href="/auth/${p.id}?next=/settings&link=1">${e(ctx.t('user.connect'))}</a>`
                    }
                  </div>`;
                })
                .join('')
            : `<p class="muted">${e(ctx.t('auth.oauthNotConfigured'))}</p>`
        }
      </div>
    </div>

    ${
      u.password_hash
        ? `<form class="card form-card" method="post" action="/settings/password">
            ${csrfField(ctx)}
            <h2>${e(ctx.t('user.changePassword'))}</h2>
            <div class="form-grid">
              <div class="field">
                <label class="label" for="current">${e(ctx.t('user.currentPassword'))}</label>
                <input class="input" id="current" name="current" type="password" autocomplete="current-password" required />
              </div>
              <div class="field">
                <label class="label" for="fresh">${e(ctx.t('user.newPassword'))}</label>
                <input class="input" id="fresh" name="password" type="password" autocomplete="new-password" minlength="8" required />
              </div>
            </div>
            <span class="hint">${e(ctx.t('user.changePasswordHint'))}</span>
            <div class="form-actions"><button class="btn btn-primary" type="submit">${e(ctx.t('user.changePassword'))}</button></div>
          </form>`
        : ''
    }`;

  return layout(ctx, { body, title: ctx.t('nav.settings') });
}

/* ------------------------------------------------------------------ 通知 */

export function notificationsPage(
  ctx: Ctx,
  data: {
    rows: NotificationRow[];
    unreadOnly?: boolean;
    activeType?: string;
    counts?: Record<string, { total: number; unread: number }>;
  },
): string {
  const { rows, unreadOnly = false, activeType = '', counts = {} } = data;
  const hasUnread = rows.some((r) => !r.is_read);

  /** 构造保留当前筛选的链接 */
  const href = (overrides: { type?: string; unread?: boolean } = {}) => {
    const params = new URLSearchParams();
    const type = overrides.type !== undefined ? overrides.type : activeType;
    const unread = overrides.unread !== undefined ? overrides.unread : unreadOnly;
    if (type) params.set('type', type);
    if (unread) params.set('filter', 'unread');
    const qs = params.toString();
    return qs ? `/notifications?${qs}` : '/notifications';
  };

  // 类型页签：全部 + 四类。数字用未读计数，未读为 0 时不显示角标
  const typeTabs = [
    { key: '', label: ctx.t('notif.typeAll') },
    { key: 'reply', label: ctx.t('notif.typeReply') },
    { key: 'mention', label: ctx.t('notif.typeMention') },
    { key: 'follow', label: ctx.t('notif.typeFollow') },
    { key: 'category', label: ctx.t('notif.typeCategory') },
  ];

  const totalUnread = Object.values(counts).reduce((sum, c) => sum + c.unread, 0);

  const body = `<div class="page-head page-head-row">
      <div><h1>${e(ctx.t('user.notifications'))}</h1><p>${e(ctx.t('notif.emptyDesc'))}</p></div>
    </div>
    <div class="feed-head">
      <div class="tabs">
        <a class="tab ${unreadOnly ? '' : 'is-active'}" aria-current="${unreadOnly ? 'false' : 'page'}" href="${href({ unread: false })}">${e(ctx.t('notif.filterAll'))}</a>
        <a class="tab ${unreadOnly ? 'is-active' : ''}" aria-current="${unreadOnly ? 'page' : 'false'}" href="${href({ unread: true })}">${e(ctx.t('notif.filterUnread'))}</a>
      </div>
      ${totalUnread > 0 ? `<span class="notif-count">${e(ctx.t('notif.new', { count: totalUnread }))}</span>` : ''}
    </div>
    <div class="feed-head notif-type-head">
      <div class="tabs notif-type-tabs">
        ${typeTabs
          .map((tab) => {
            const unread = tab.key ? counts[tab.key]?.unread ?? 0 : totalUnread;
            return `<a class="tab ${activeType === tab.key ? 'is-active' : ''}" aria-current="${activeType === tab.key ? 'page' : 'false'}" href="${href({ type: tab.key })}">${e(
              tab.label,
            )}${unread > 0 ? `<span class="tab-badge">${unread > 99 ? '99+' : unread}</span>` : ''}</a>`;
          })
          .join('')}
      </div>
    </div>
    ${
      rows.length
        ? `<form class="bulk-form notif-bulk" method="post" action="/notifications/delete" data-bulk-form
            data-bulk-empty="${e(ctx.t('bulk.noneSelected'))}">
            ${csrfField(ctx)}
            ${unreadOnly ? '<input type="hidden" name="filter" value="unread" />' : ''}
            ${activeType ? `<input type="hidden" name="type" value="${e(activeType)}" />` : ''}
            <div class="bulk-bar">
              <label class="bulk-all"><input type="checkbox" data-bulk-all aria-label="${e(ctx.t('bulk.selectAll'))}" /><span>${e(ctx.t('bulk.selectAll'))}</span></label>
              <span class="bulk-count" data-bulk-count data-template="${e(ctx.t('bulk.selected'))}"></span>
              <div class="notif-bulk-actions">
                <button class="btn btn-outline btn-sm" type="submit" formaction="/notifications/read" data-bulk-submit>
                  ${icon('check', 14)}<span>${e(ctx.t('notif.markSelected'))}</span>
                </button>
                <button class="btn btn-outline btn-sm is-danger-text" type="submit" data-bulk-submit>
                  ${icon('trash', 14)}<span>${e(ctx.t('notif.deleteSelected'))}</span>
                </button>
              </div>
            </div>
            <div class="notif-list">${rows
              .map(
                (n) => `<div class="notif-row ${n.is_read ? '' : 'is-unread'}">
                  <label class="notif-check">
                    <input type="checkbox" name="ids" value="${n.id}" aria-label="${e(ctx.t('bulk.selectOne'))}" />
                  </label>
                  <a class="notif-item ${n.is_read ? '' : 'is-unread'}" href="/notifications/${n.id}">
                    ${avatar({ name: n.actor_name || ctx.t('notif.systemActor'), username: n.actor_username || '', url: n.actor_avatar, size: 36 })}
                    <div class="notif-body">
                      <div class="notif-text"><strong>${e(n.actor_name || ctx.t('notif.systemActor'))}</strong> ${e(ctx.t('notif.' + n.type))}</div>
                      ${n.topic_title ? `<div class="notif-topic">${e(n.topic_title)}</div>` : ''}
                    </div>
                    <span class="notif-time">${e(formatRelative(n.created_at, ctx.locale, ctx.t))}</span>
                  </a>
                </div>`,
              )
              .join('')}</div>
          </form>
          ${
            hasUnread
              ? `<form class="notif-mark-all" method="post" action="/notifications/read">
                  ${csrfField(ctx)}
                  ${unreadOnly ? '<input type="hidden" name="filter" value="unread" />' : ''}
                  ${activeType ? `<input type="hidden" name="type" value="${e(activeType)}" />` : ''}
                  <button class="btn btn-ghost btn-sm" type="submit">${e(ctx.t('notif.markAll'))}</button>
                </form>`
              : ''
          }`
        : unreadOnly || activeType
          ? emptyState(ctx.t('notif.allRead'), ctx.t('notif.allReadDesc'))
          : emptyState(ctx.t('notif.empty'), ctx.t('notif.emptyDesc'))
    }`;

  return layout(ctx, { body, title: ctx.t('user.notifications') });
}

/* ------------------------------------------------------------------ 收藏 */

export function bookmarksPage(ctx: Ctx, topics: TopicRow[]): string {
  const body = `<div class="page-head"><h1>${e(ctx.t('nav.bookmarks'))}</h1></div>
    ${bulkTopicList(ctx, topics, {
      action: '/bookmarks/bulk',
      label: ctx.t('nav.bookmarks'),
      removeLabel: ctx.t('bulk.removeBookmarks'),
    })}`;
  return layout(ctx, { body, title: ctx.t('nav.bookmarks') });
}

/**
 * 带多选的主题列表：收藏页、用户页的收藏 / 关注 tab 共用。
 * 选择框用原生 checkbox + 一个「全选」勾选框；没有 JS 时逐条勾选也能提交。
 */
export function bulkTopicList(
  ctx: Ctx,
  topics: TopicRow[],
  opts: { action: string; label: string; removeLabel: string },
): string {
  if (!topics.length) return emptyState(opts.label, ctx.t('state.empty'));

  const rows = topics
    .map(
      (t) => `<li class="bulk-item">
        <label class="bulk-check">
          <input type="checkbox" name="ids" value="${t.id}" aria-label="${e(t.title)}" />
        </label>
        <div class="bulk-body">${topicRow(ctx, t)}</div>
      </li>`,
    )
    .join('');

  return `<form class="bulk-form" method="post" action="${e(opts.action)}" data-bulk-form
    data-bulk-empty="${e(ctx.t('bulk.noneSelected'))}">
    ${csrfField(ctx)}
    <div class="bulk-bar">
      <label class="bulk-all">
        <input type="checkbox" data-bulk-all aria-label="${e(ctx.t('bulk.selectAll'))}" />
        <span>${e(ctx.t('bulk.selectAll'))}</span>
      </label>
      <span class="bulk-count" data-bulk-count data-template="${e(ctx.t('bulk.selected'))}"></span>
      <button class="btn btn-outline btn-sm is-danger-text" type="submit" name="action" value="remove" data-bulk-submit>
        ${icon('trash', 14)}<span>${e(opts.removeLabel)}</span>
      </button>
    </div>
    <ul class="bulk-list">${rows}</ul>
  </form>`;
}

/* ------------------------------------------------------------------ 草稿 */

export function draftsPage(ctx: Ctx, drafts: DraftRow[]): string {
  const kindLabel = (kind: string) =>
    kind === 'reply' ? ctx.t('user.draftReply') : kind === 'edit' ? ctx.t('user.draftEdit') : ctx.t('user.draftNew');

  /** 继续编辑的目标地址：新主题→/new，回复→主题页锚点，编辑→编辑页 */
  const continueHref = (d: DraftRow): string => {
    if (d.kind === 'edit' && d.post_id) return `/post/${d.post_id}/edit`;
    if (d.kind === 'reply' && d.topic_id) return topicPath({ id: d.topic_id });
    return '/new';
  };

  const items = drafts
    .map((d) => {
      const preview = d.content.replace(/\s+/g, ' ').trim();
      const snippet = preview.length > 140 ? `${preview.slice(0, 140)}…` : preview || '—';
      // 新主题：标题就是草稿标题；回复 / 编辑：标题用所属主题，避免标签行与大标题重复
      const title =
        d.kind === 'new'
          ? d.title.trim() || ctx.t('user.draftUntitled')
          : (d.topic_title || '').trim() || d.title.trim() || ctx.t('user.draftUntitled');
      return `<article class="draft-card">
        <div class="draft-main">
          <div class="draft-head">
            <span class="pill pill-draft">${e(kindLabel(d.kind))}</span>
            ${
              d.topic_title && d.kind !== 'new'
                ? `<a class="draft-topic" href="${topicPath({ id: d.topic_id! })}">#${d.topic_id}</a>`
                : ''
            }
            <span class="draft-time">${e(formatRelative(d.updated_at, ctx.locale, ctx.t))}</span>
          </div>
          <h2 class="draft-title"><a href="${e(continueHref(d))}">${e(title)}</a></h2>
          <p class="draft-snippet">${e(snippet)}</p>
        </div>
        <div class="draft-actions">
          <a class="btn btn-primary btn-sm" href="${e(continueHref(d))}">${icon('edit', 14)}${e(ctx.t('user.draftContinue'))}</a>
          <form method="post" action="/drafts/${d.id}/delete" data-confirm="${e(ctx.t('admin.confirmDelete'))}">
            ${csrfField(ctx)}
            <button class="btn btn-ghost btn-sm is-danger-text" type="submit">${icon('trash', 14)}${e(ctx.t('user.draftDelete'))}</button>
          </form>
        </div>
      </article>`;
    })
    .join('');

  const body = `<div class="page-head">
      <h1>${e(ctx.t('user.drafts'))}</h1>
      <p>${e(ctx.t('user.draftsDesc'))}</p>
    </div>
    <div class="draft-list">${
      drafts.length ? items : emptyState(ctx.t('user.draftEmpty'), ctx.t('user.draftEmptyDesc'))
    }</div>`;

  return layout(ctx, { body, title: ctx.t('user.drafts'), noindex: true });
}

/* ------------------------------------------------------------------ 搜索 */

export function searchPage(
  ctx: Ctx,
  data: {
    q: string;
    topics: TopicRow[];
    total: number;
    page: number;
    totalPages: number;
    mode?: 'fts' | 'like';
    tookMs?: number;
    categories?: Category[];
    activeCategory?: string;
    activeAuthor?: { username: string; name: string } | null;
    unknownAuthor?: string;
    range?: string;
    order?: 'relevance' | 'latest';
  },
): string {
  const { q, topics, total, page, totalPages, mode, tookMs } = data;
  const categories = data.categories || [];
  const activeCategory = data.activeCategory || '';
  const activeAuthor = data.activeAuthor || null;
  const unknownAuthor = data.unknownAuthor || '';
  const range = data.range || '';
  const order = data.order || 'relevance';
  const hasFilter = !!activeCategory || !!activeAuthor || !!range;

  const terms = q.split(/\s+/).filter(Boolean);

  /** 构造保留当前筛选条件的链接（翻页 / 切换排序用） */
  const buildQuery = (overrides: Record<string, string | null> = {}) => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (activeCategory) params.set('c', activeCategory);
    if (activeAuthor) params.set('u', activeAuthor.username);
    if (range) params.set('t', range);
    if (order === 'latest') params.set('sort', 'latest');
    for (const [key, value] of Object.entries(overrides)) {
      if (value === null || value === '') params.delete(key);
      else params.set(key, value);
    }
    const qs = params.toString();
    return qs ? `/search?${qs}` : '/search';
  };

  const query = new URLSearchParams(buildQuery().split('?')[1] || '');

  const categoryOptions = [
    `<option value="">${e(ctx.t('search.allCategories'))}</option>`,
    ...categories.map(
      (item) =>
        `<option value="${e(item.slug)}" ${item.slug === activeCategory ? 'selected' : ''}>${e(
          categoryName(item, ctx.locale),
        )}</option>`,
    ),
  ].join('');

  const rangeOptions: { key: string; label: string }[] = [
    { key: '', label: ctx.t('search.rangeAny') },
    { key: 'day', label: ctx.t('search.rangeDay') },
    { key: 'week', label: ctx.t('search.rangeWeek') },
    { key: 'month', label: ctx.t('search.rangeMonth') },
  ];

  const activeChips = [
    activeCategory
      ? `<a class="filter-chip" href="${e(buildQuery({ c: null }))}">${e(
          categoryName(categories.find((c) => c.slug === activeCategory) || { name: activeCategory, name_en: null }, ctx.locale),
        )}${icon('close', 12)}</a>`
      : '',
    activeAuthor
      ? `<a class="filter-chip" href="${e(buildQuery({ u: null }))}">@${e(activeAuthor.name)}${icon('close', 12)}</a>`
      : '',
    range
      ? `<a class="filter-chip" href="${e(buildQuery({ t: null }))}">${e(
          rangeOptions.find((item) => item.key === range)?.label || range,
        )}${icon('close', 12)}</a>`
      : '',
  ]
    .filter(Boolean)
    .join('');

  const body = `<div class="page-head">
      <h1>${e(ctx.t('search.title'))}</h1>
      <form class="search-big" action="/search" method="get" role="search">
        ${icon('search', 18)}
        <input type="search" name="q" value="${e(q)}" placeholder="${e(ctx.t('search.placeholder'))}" autofocus />
        <button class="btn btn-primary" type="submit">${e(ctx.t('nav.search'))}</button>
      </form>
      <details class="search-filter-toggle" ${hasFilter ? 'open' : ''}>
        <summary>${icon('settings', 14)}${e(ctx.t('search.filters'))}${hasFilter ? `<span class="filter-badge">${(activeCategory ? 1 : 0) + (activeAuthor ? 1 : 0) + (range ? 1 : 0)}</span>` : ''}</summary>
        <form class="search-filters" action="/search" method="get">
          <input type="hidden" name="q" value="${e(q)}" />
          <label class="filter-field">
            <span>${e(ctx.t('search.filterCategory'))}</span>
            <select class="select select-sm" name="c">${categoryOptions}</select>
          </label>
          <label class="filter-field">
            <span>${e(ctx.t('search.filterAuthor'))}</span>
            <input class="input input-sm" name="u" value="${e(activeAuthor?.username || unknownAuthor)}"
              placeholder="${e(ctx.t('search.filterAuthorPlaceholder'))}" maxlength="40" />
          </label>
          <label class="filter-field">
            <span>${e(ctx.t('search.filterTime'))}</span>
            <select class="select select-sm" name="t">
              ${rangeOptions
                .map((item) => `<option value="${item.key}" ${item.key === range ? 'selected' : ''}>${e(item.label)}</option>`)
                .join('')}
            </select>
          </label>
          <label class="filter-field">
            <span>${e(ctx.t('search.filterSort'))}</span>
            <select class="select select-sm" name="sort">
              <option value="relevance" ${order === 'relevance' ? 'selected' : ''}>${e(ctx.t('search.sortRelevance'))}</option>
              <option value="latest" ${order === 'latest' ? 'selected' : ''}>${e(ctx.t('search.sortLatest'))}</option>
            </select>
          </label>
          <button class="btn btn-outline btn-sm" type="submit">${e(ctx.t('search.apply'))}</button>
          ${hasFilter ? `<a class="btn btn-ghost btn-sm" href="/search${q ? `?q=${encodeURIComponent(q)}` : ''}">${e(ctx.t('search.reset'))}</a>` : ''}
        </form>
      </details>
      ${unknownAuthor ? `<p class="search-warn">${icon('alert', 13)}${e(ctx.t('search.authorNotFound', { name: unknownAuthor }))}</p>` : ''}
      ${activeChips ? `<div class="filter-chips">${activeChips}</div>` : ''}
    </div>
    ${
      q
        ? `<p class="search-summary">${e(ctx.t('search.results', { count: total }))}${
            mode === 'fts' && total > 0
              ? `<span class="search-meta">${icon('sparkles', 12)}${e(
                  order === 'latest' ? ctx.t('search.sortedLatest') : ctx.t('search.relevance'),
                )}${typeof tookMs === 'number' ? ` · ${tookMs}ms` : ''}</span>`
              : ''
          }</p>`
        : ''
    }
    <div class="topic-list">${
      topics.length
        ? topics.map((t) => topicRow(ctx, t, { highlight: terms })).join('')
        : q
          ? emptyState(ctx.t('search.noResults'), ctx.t('search.noResultsDesc'))
          : emptyState(ctx.t('search.title'), ctx.t('search.placeholder'))
    }</div>
    ${pagination(ctx, page, totalPages, '/search', query)}`;
  return layout(ctx, { body, title: ctx.t('search.title'), noindex: true });
}

/* ------------------------------------------------------------------ 其他 */

export function errorPage(ctx: Ctx, status: number, message?: string): string {
  const title = status === 404 ? ctx.t('error.404title') : status === 403 ? ctx.t('error.noPermission') : ctx.t('error.500title');
  const desc = message || (status === 404 ? ctx.t('error.404desc') : ctx.t('error.500desc'));
  const body = `<div class="error-wrap">
      <div class="error-code">${status}</div>
      <h1>${e(title)}</h1>
      <p>${e(desc)}</p>
      <div class="error-actions">
        <a class="btn btn-primary" href="/">${e(ctx.t('error.backHome'))}</a>
        <a class="btn btn-outline" href="javascript:history.back()">${e(ctx.t('action.back'))}</a>
      </div>
    </div>`;
  return layout(ctx, { body, title, noindex: true });
}

export function aboutPage(ctx: Ctx, content: string): string {
  const body = `<div class="page-head"><h1>${e(ctx.t('footer.about'))}</h1></div>
    <article class="card article-card"><div class="md">${content}</div></article>`;
  return layout(ctx, { body, title: ctx.t('footer.about'), description: ctx.t('seo.aboutDesc', { site: ctx.siteName }) });
}

export function replyPreview(html: string): string {
  return `<div class="md">${html}</div>`;
}

export type { Topic };
