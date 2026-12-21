import type { Ctx, TopicRow } from '../types';
import type { Category } from '../lib/types';
import { categoryDesc, categoryName, siteTagline } from '../lib/i18n';
import { escapeHtml as e, topicPath } from '../lib/utils';
import { avatar, icon } from './ui';
import { stats as fetchStats, topMembers } from '../lib/db';
import { mailConfigured } from '../lib/mail';
import { verificationRequired } from '../lib/emailverify';
import { turnstileScript } from '../lib/turnstile';

export interface LayoutOptions {
  title?: string;
  description?: string;
  body: string;
  active?: string;
  sidebar?: string;
  noindex?: boolean;
  bodyClass?: string;
  wide?: boolean;
  /** 页面自己的订阅源（板块 / 标签页），不填则只声明全站 feed */
  feed?: { rss: string; atom: string; title: string };
  /** 页面里有写路径表单（登录 / 注册 / 发帖 / 回复）时加载 Turnstile 脚本 */
  turnstile?: boolean;
  /** 文章类页面（主题页）：og:type 用 article，并带上发布时间 / 作者 / 首图 */
  article?: {
    url: string;
    publishedAt: number;
    modifiedAt: number;
    author?: string;
    /** 站内绝对路径或完整 URL；仅当页面里真的出现了这张图才传 */
    image?: string;
    section?: string;
    tags?: string[];
  };
  /** 结构化数据：由调用方构造并保证与页面内容一致，layout 只负责输出 */
  jsonLd?: Record<string, unknown>;
}

const C = {
  brandMark: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8 8 0 0 1-8 8H7l-4 3V11.5a8 8 0 0 1 8-8h2a8 8 0 0 1 8 8Z"/><path d="M8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01"/></svg>`,
};

function langSwitch(ctx: Ctx): string {
  const other = ctx.locale === 'zh-CN' ? 'en-US' : 'zh-CN';
  const label = other === 'zh-CN' ? '中文' : 'EN';
  const next = encodeURIComponent(ctx.url.pathname + ctx.url.search);
  return `<a class="footer-link" href="/lang/${other}?next=${next}" hreflang="${other}">${icon('globe', 14)}${label}</a>`;
}

export function header(ctx: Ctx, activeKey?: string): string {
  const u = ctx.user;
  const active = activeKey;
  const picksLabel = ctx.locale === 'zh-CN' ? '出海精选' : 'Picks';
  const picksMenu =
    ctx.locale === 'zh-CN'
      ? {
          kicker: 'X 长文 · 中文精读',
          featureTitle: '把一线出海实战，读成可复用的方法。',
          featureDesc: 'X 长文与长帖的中文精读、要点提炼，直达原作者。',
          featureCta: '浏览全部精选',
          footLead: '按你的方式读',
          categories: [
            { code: 'growth_seo', label: 'SEO 与获客', desc: '搜索增长与 AI 引用', tone: 1 },
            { code: 'monetization', label: '定价与变现', desc: '订阅、转化与收入复盘', tone: 2 },
            { code: 'launch_story', label: '冷启动与发布', desc: '从 0 到 1 与首发打法', tone: 3 },
            { code: 'product_build', label: '产品与技术', desc: 'AI 编程与工程实践', tone: 5 },
            { code: 'pitfalls', label: '踩坑与避雷', desc: '合规、封号与失败教训', tone: 4 },
            { code: 'indie_mindset', label: '独立开发复盘', desc: '一人公司的真实账本', tone: 6 },
          ],
          sorts: [
            { value: 'latest', label: '最新发布' },
            { value: 'popular', label: '最受欢迎' },
            { value: 'bookmarks', label: '收藏最多' },
          ],
        }
      : {
          kicker: 'X long-form · Close readings',
          featureTitle: 'Field notes from builders going global.',
          featureDesc: 'Close readings and key points from X long-form posts, with the original authors one click away.',
          featureCta: 'Browse all picks',
          footLead: 'Read your way',
          categories: [
            { code: 'growth_seo', label: 'SEO & Growth', desc: 'Search growth and AI citations', tone: 1 },
            { code: 'monetization', label: 'Pricing & Revenue', desc: 'Subscriptions, funnels and revenue', tone: 2 },
            { code: 'launch_story', label: 'Launch & Cold Start', desc: 'Zero-to-one and first launches', tone: 3 },
            { code: 'product_build', label: 'Product & Tech', desc: 'AI coding and engineering craft', tone: 5 },
            { code: 'pitfalls', label: 'Pitfalls', desc: 'Compliance, bans and hard lessons', tone: 4 },
            { code: 'indie_mindset', label: 'Indie Retrospectives', desc: 'The real books of solo builders', tone: 6 },
          ],
          sorts: [
            { value: 'latest', label: 'Latest' },
            { value: 'popular', label: 'Most popular' },
            { value: 'bookmarks', label: 'Most bookmarked' },
          ],
        };
  const navItem = (href: string, label: string, key: string) =>
    `<a class="main-nav-link ${active === key ? 'is-active' : ''}" href="${href}">${label}</a>`;
  const picksCategories = picksMenu.categories
    .map(
      (cat) =>
        `<a class="nav-menu-cat" href="/picks?category=${encodeURIComponent(cat.code)}" style="--dot:var(--chart-${cat.tone})"><strong>${e(
          cat.label,
        )}</strong><span>${e(cat.desc)}</span></a>`,
    )
    .join('');
  const picksSorts = picksMenu.sorts
    .map(
      (sort) =>
        `<a href="${sort.value === 'latest' ? '/picks' : `/picks?sort=${encodeURIComponent(sort.value)}`}">${e(sort.label)}</a>`,
    )
    .join('');
  const picksNav = `<details class="dropdown nav-menu">
      <summary class="main-nav-link nav-menu-trigger ${active === 'picks' ? 'is-active' : ''}">${e(picksLabel)}${icon('chevronDown', 13)}</summary>
      <div class="nav-menu-panel">
        <div class="nav-menu-grid">
          <a class="nav-menu-feature" href="/picks">
            <span class="nav-menu-kicker">${e(picksMenu.kicker)}</span>
            <strong>${e(picksMenu.featureTitle)}</strong>
            <span class="nav-menu-feature-desc">${e(picksMenu.featureDesc)}</span>
            <span class="nav-menu-feature-cta">${e(picksMenu.featureCta)}${icon('chevronRight', 13)}</span>
          </a>
          <div class="nav-menu-cats">${picksCategories}</div>
        </div>
        <div class="nav-menu-foot">
          <span class="nav-menu-foot-label">${e(picksMenu.footLead)}</span>
          <div class="nav-menu-foot-links">${picksSorts}</div>
        </div>
      </div>
    </details>`;
  const mobilePicksCategories = picksMenu.categories
    .map((cat) => `<a href="/picks?category=${encodeURIComponent(cat.code)}">${e(cat.label)}</a>`)
    .join('');

  return `<header class="site-header">
  <div class="container header-inner">
    <a class="brand" href="/" aria-label="${e(ctx.siteName)}">
      <span class="brand-mark">${C.brandMark}</span>
      <span class="brand-name">${e(ctx.siteName)}</span>
    </a>
    <nav class="main-nav" aria-label="Main">
      ${navItem('/', ctx.t('nav.home'), 'home')}
      ${navItem('/?sort=hot', ctx.t('nav.hot'), 'hot')}
      ${navItem('/categories', ctx.t('nav.categories'), 'categories')}
      ${picksNav}
    </nav>
    <form class="header-search" action="/search" method="get" role="search">
      ${icon('search', 16)}
      <input type="search" name="q" placeholder="${e(ctx.t('search.placeholder'))}" aria-label="${e(ctx.t('nav.search'))}" autocomplete="off" />
    </form>
    <div class="header-actions">
      <button class="icon-btn theme-toggle" type="button" data-theme-toggle aria-label="${e(ctx.t('nav.theme'))}" title="${e(ctx.t('nav.theme'))}"
        data-theme-labels="${e(ctx.t('theme.system'))}|${e(ctx.t('theme.light'))}|${e(ctx.t('theme.dark'))}">
        <span class="theme-icon theme-icon-light">${icon('sun', 18)}</span>
        <span class="theme-icon theme-icon-dark">${icon('moon', 18)}</span>
      </button>
      ${
        u
          ? `<a class="btn btn-primary btn-sm header-new" href="/new">${icon('plus', 16)}<span>${e(ctx.t('nav.newTopic'))}</span></a>
             <a class="icon-btn bell-btn" href="/messages" aria-label="${e(ctx.t('nav.messages'))}">
               ${icon('mail', 19)}${(ctx.unreadDm ?? 0) > 0 ? `<span class="bell-dot">${(ctx.unreadDm ?? 0) > 99 ? '99+' : ctx.unreadDm}</span>` : ''}
             </a>
             <a class="icon-btn bell-btn" href="/notifications" aria-label="${e(ctx.t('nav.notifications'))}">
               ${icon('bell', 19)}${ctx.unread > 0 ? `<span class="bell-dot">${ctx.unread > 99 ? '99+' : ctx.unread}</span>` : ''}
             </a>
             <details class="dropdown">
               <summary class="avatar-summary" aria-label="${e(u.display_name)}">
                 ${avatar({ name: u.display_name, username: u.username, url: u.avatar_url, size: 32 })}
                 ${icon('chevronDown', 14, 'summary-caret')}
               </summary>
               <div class="dropdown-panel">
                 <div class="dropdown-user">
                   <div class="dropdown-name">${e(u.display_name)}</div>
                   <div class="dropdown-handle">@${e(u.username)}</div>
                 </div>
                 <a class="dropdown-item" href="/u/${e(u.username)}">${icon('user', 16)}${e(ctx.t('nav.profile'))}</a>
                 <a class="dropdown-item" href="/messages">${icon('mail', 16)}${e(ctx.t('nav.messages'))}${(ctx.unreadDm ?? 0) > 0 ? ` <span class="dropdown-badge">${ctx.unreadDm}</span>` : ''}</a>
                 <a class="dropdown-item" href="/bookmarks">${icon('bookmark', 16)}${e(ctx.t('nav.bookmarks'))}</a>
                 <a class="dropdown-item" href="/drafts">${icon('file', 16)}${e(ctx.t('user.drafts'))}</a>
                 <a class="dropdown-item" href="/settings">${icon('settings', 16)}${e(ctx.t('nav.settings'))}</a>
                 ${u.role === 'admin' || u.role === 'moderator' ? `<a class="dropdown-item" href="/admin">${icon('shield', 16)}${e(ctx.t('nav.admin'))}</a>` : ''}
                 <div class="dropdown-sep"></div>
                 <form method="post" action="/logout">
                   <input type="hidden" name="_csrf" value="${e(ctx.csrf)}" />
                   <button class="dropdown-item is-danger" type="submit">${icon('logout', 16)}${e(ctx.t('nav.logout'))}</button>
                 </form>
               </div>
             </details>`
          : `<a class="btn btn-ghost btn-sm header-login" href="/login">${e(ctx.t('nav.login'))}</a>
             <a class="btn btn-primary btn-sm" href="/register">${e(ctx.t('nav.register'))}</a>`
      }
      <button class="icon-btn mobile-only" type="button" data-nav-toggle aria-label="${e(ctx.t('nav.menu'))}" aria-expanded="false">
        ${icon('menu', 20)}
      </button>
    </div>
  </div>
  <div class="mobile-menu" id="mobileMenu" hidden>
    <form class="mobile-search" action="/search" method="get" role="search">
      ${icon('search', 16)}
      <input type="search" name="q" placeholder="${e(ctx.t('search.placeholder'))}" />
    </form>
    <a class="mobile-link" href="/">${icon('home', 17)}${e(ctx.t('nav.home'))}</a>
    <a class="mobile-link" href="/?sort=hot">${icon('fire', 17)}${e(ctx.t('nav.hot'))}</a>
    <a class="mobile-link" href="/categories">${icon('listIcon', 17)}${e(ctx.t('nav.categories'))}</a>
    <a class="mobile-link" href="/picks">${icon('sparkles', 17)}${e(picksLabel)}</a>
    <div class="mobile-subnav" aria-label="${e(picksLabel)}">${mobilePicksCategories}</div>
    <a class="mobile-link" href="/new">${icon('plus', 17)}${e(ctx.t('nav.newTopic'))}</a>
    ${u ? `<a class="mobile-link" href="/drafts">${icon('file', 17)}${e(ctx.t('user.drafts'))}</a>` : ''}
    ${u ? `<a class="mobile-link" href="/notifications">${icon('bell', 17)}${e(ctx.t('nav.notifications'))}</a>
    <a class="mobile-link" href="/messages">${icon('mail', 17)}${e(ctx.t('nav.messages'))}${(ctx.unreadDm ?? 0) > 0 ? ` (${ctx.unreadDm})` : ''}</a>` : ''}
  </div>
</header>`;
}

export function flashBanner(ctx: Ctx): string {
  if (!ctx.flash) return '';
  return `<div class="flash flash-${ctx.flash.type}" role="status">${icon(ctx.flash.type === 'ok' ? 'check' : 'alert', 16)}<span>${e(
    ctx.flash.text,
  )}</span></div>`;
}

/** 未验证邮箱时的常驻提示（发信可用或强制验证时才出现） */
export function emailBanner(ctx: Ctx): string {
  const user = ctx.user;
  if (!user || user.email_verified === 1) return '';
  if (!user.email) return '';
  if (!mailConfigured(ctx.env) && !verificationRequired(ctx.env)) return '';
  const required = verificationRequired(ctx.env);
  return `<div class="flash flash-warn email-banner" role="status">${icon('alert', 16)}<span>${e(
    ctx.t(required ? 'email.banner' : 'email.bannerSoft'),
  )}</span><a class="email-banner-link" href="/settings">${e(ctx.t('email.bannerAction'))}</a></div>`;
}

export function footer(ctx: Ctx): string {
  const picksLabel = ctx.locale === 'zh-CN' ? '出海精选' : 'Picks';
  return `<footer class="site-footer">
  <div class="container footer-inner">
    <div class="footer-brand">
      <a class="brand" href="/"><span class="brand-mark">${C.brandMark}</span><span class="brand-name">${e(ctx.siteName)}</span></a>
    </div>
    <div class="footer-col">
      <h2>${e(ctx.t('footer.community'))}</h2>
      <a class="footer-link" href="/">${e(ctx.t('nav.home'))}</a>
      <a class="footer-link" href="/categories">${e(ctx.t('nav.categories'))}</a>
      <a class="footer-link" href="/picks">${e(picksLabel)}</a>
      <a class="footer-link" href="/search">${e(ctx.t('nav.search'))}</a>
      <a class="footer-link" href="/tags">${e(ctx.t('tags.title'))}</a>
    </div>
    <div class="footer-col">
      <h2>${e(ctx.t('footer.links'))}</h2>
      <a class="footer-link" href="/feed.xml">${icon('link', 14)}${e(ctx.t('footer.rss'))}</a>
      <a class="footer-link" href="/sitemap.xml">Sitemap</a>
      <a class="footer-link" href="/about">${e(ctx.t('footer.about'))}</a>
    </div>
    <div class="footer-col">
      <h2>${e(ctx.t('footer.language'))}</h2>
      ${langSwitch(ctx)}
      <button class="footer-link" type="button" data-theme-toggle
        data-theme-labels="${e(ctx.t('theme.system'))}|${e(ctx.t('theme.light'))}|${e(ctx.t('theme.dark'))}">${icon('sun', 14)}${e(ctx.t('nav.theme'))}</button>
      <span class="footer-copy">© ${new Date().getFullYear()} ${e(ctx.siteName)}</span>
    </div>
  </div>
</footer>`;
}

export function layout(ctx: Ctx, opts: LayoutOptions): string {
  const title = opts.title ? `${opts.title} · ${ctx.siteName}` : `${ctx.siteName} · ${siteTagline(ctx)}`;
  const desc = opts.description || siteTagline(ctx);
  // 审计修复：og:image 全站缺失（9/9 采样页）。默认分享图兜底；帖子含首图时仍优先首图。
  const ogImage = opts.article?.image || `${ctx.url.origin}/og-default.png`;
  // 根路径规范 URL 不带尾斜杠（对齐 Google 已选形态；GSC URL Inspection 实测 canonical 冲突修复）
  const canonicalUrl = opts.article?.url || (ctx.url.pathname === '/' ? ctx.url.origin : `${ctx.url.origin}${ctx.url.pathname}`);
  const bodyClass = ['page', opts.bodyClass || ''].filter(Boolean).join(' ');
  const main = `<main id="main" class="${opts.wide ? 'container-wide' : ''}">
      ${emailBanner(ctx)}
      ${flashBanner(ctx)}
      ${opts.body}
    </main>`;

  return `<!doctype html>
<html lang="${ctx.locale}" dir="ltr">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>${e(title)}</title>
<meta name="description" content="${e(desc)}" />
${opts.noindex ? '<meta name="robots" content="noindex,nofollow" />' : ''}
<meta name="theme-color" content="#faf9f5" media="(prefers-color-scheme: light)" />
<meta name="theme-color" content="#121110" media="(prefers-color-scheme: dark)" />
<meta property="og:type" content="${opts.article ? 'article' : 'website'}" />
<meta property="og:site_name" content="${e(ctx.siteName)}" />
<meta property="og:title" content="${e(title)}" />
<meta property="og:description" content="${e(desc)}" />
<meta property="og:url" content="${e(canonicalUrl)}" />
${
  opts.article?.image
    ? `<meta property="og:image" content="${e(opts.article.image)}" />
<meta property="og:image:alt" content="${e(title)}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:image" content="${e(opts.article.image)}" />`
    : `<meta property="og:image" content="${e(ogImage)}" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:image:alt" content="${e(ctx.siteName)} · ${e(siteTagline(ctx))}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:image" content="${e(ogImage)}" />`
}
${
  opts.article
    ? `<meta property="article:published_time" content="${new Date(opts.article.publishedAt).toISOString()}" />
<meta property="article:modified_time" content="${new Date(opts.article.modifiedAt).toISOString()}" />
${opts.article.author ? `<meta property="article:author" content="${e(opts.article.author)}" />` : ''}
${opts.article.section ? `<meta property="article:section" content="${e(opts.article.section)}" />` : ''}
${(opts.article.tags || []).map((tag) => `<meta property="article:tag" content="${e(tag)}" />`).join('\n')}`
    : ''
}
<link rel="canonical" href="${e(canonicalUrl)}" />
<link rel="alternate" type="application/rss+xml" title="${e(ctx.siteName)}" href="/feed.xml" />
<link rel="alternate" type="application/atom+xml" title="${e(ctx.siteName)}" href="/feed.atom" />
${
  opts.feed
    ? `<link rel="alternate" type="application/rss+xml" title="${e(opts.feed.title)}" href="${e(opts.feed.rss)}" />
<link rel="alternate" type="application/atom+xml" title="${e(opts.feed.title)}" href="${e(opts.feed.atom)}" />`
    : ''
}
<link rel="icon" href="/favicon.svg" type="image/svg+xml" />
<link rel="stylesheet" href="/app.css" />
<script src="/theme.js"></script>
${
  opts.jsonLd
    ? // 序列化后 escape < 防止提前闭合 script（JSON 里本来不该有 HTML）
      `<script type="application/ld+json">${JSON.stringify(opts.jsonLd).replace(/</g, '\\u003c')}</script>`
    : ''
}
</head>
<body class="${bodyClass}"${ctx.user ? ' data-auth="1"' : ''}>
<div id="lbLabels" hidden
  data-title="${e(ctx.t('lightbox.title'))}" data-close="${e(ctx.t('lightbox.close'))}"></div>
<a class="skip-link" href="#main">${ctx.locale === 'zh-CN' ? '跳到主要内容' : 'Skip to content'}</a>
${header(ctx, opts.active)}
<div class="container shell ${opts.sidebar ? 'has-sidebar' : ''}">
  ${main}
  ${opts.sidebar ? `<aside class="sidebar">${opts.sidebar}</aside>` : ''}
</div>
${footer(ctx)}
${opts.turnstile ? turnstileScript(ctx) : ''}
<script src="/app.js" defer></script>
</body>
</html>`;
}

/* ------------------------------------------------------------------ 侧边栏 */

// 侧栏模块开关：false = 该模块不参与渲染（HTML 中完全不出现，非 display:none）。
// 代码保留在此，未来要重新启用把对应项改为 true 即可。
const SIDEBAR_FEATURES = {
  siteOverview: false, // 「站点概览」栏
  activeMembers: false, // 「活跃成员」栏
} as const;

export async function buildSidebar(
  ctx: Ctx,
  categories: Category[],
  trending: TopicRow[] = [],
  siteStatsIn?: { topics: number; posts: number; users: number; online: number },
  tags: { name: string; count: number }[] = [],
): Promise<string> {
  const [fetched, members] = await Promise.all([
    SIDEBAR_FEATURES.siteOverview
      ? siteStatsIn
        ? Promise.resolve(null)
        : fetchStats(ctx.env, ctx.user)
      : Promise.resolve(null),
    SIDEBAR_FEATURES.activeMembers ? topMembers(ctx.env, 6) : Promise.resolve([] as Awaited<ReturnType<typeof topMembers>>),
  ]);
  const siteStats = siteStatsIn || (fetched as { topics: number; posts: number; users: number; online: number });
  const activeSlug = ctx.params.slug;

  const catList = categories
    .map(
      (c) => `<a class="cat-link ${activeSlug === c.slug ? 'is-active' : ''}" href="/c/${e(c.slug)}" style="--c:${e(c.color || '#cc785c')}">
        <span class="cat-dot"></span>
        <span class="cat-name" title="${e(categoryDesc(c, ctx.locale))}">${e(categoryName(c, ctx.locale))}</span>
        <span class="cat-count">${c.topic_count}</span>
      </a>`,
    )
    .join('');

  const trendList = trending
    .map(
      (t, i) => `<a class="trend-item" href="${topicPath(t)}">
        <span class="trend-rank">${i + 1}</span>
        <span class="trend-title">${e(t.title)}</span>
        <span class="trend-meta">${t.reply_count}</span>
      </a>`,
    )
    .join('');

  const sections: string[] = [];

  // 1) 热门讨论（首页右侧布局调整：热门置顶）
  if (trendList) {
    sections.push(`<section class="side-card">
      <div class="side-head"><span>${icon('fire', 15)}${e(ctx.t('home.trending'))}</span></div>
      <div class="trend-list">${trendList}</div>
    </section>`);
  }

  // 2) 板块导航
  sections.push(`<section class="side-card">
      <div class="side-head"><span>${icon('listIcon', 15)}${e(ctx.t('home.categories'))}</span><a href="/categories">${e(ctx.t('action.viewAll'))}</a></div>
      <nav class="cat-nav">${catList}</nav>
    </section>`);

  // 3) 标签（首页右侧）：热门标签 chip 云，入口从顶部导航移到这里；调用方传 tags 才渲染
  const tagList = tags
    .slice(0, 12)
    .map(
      (t) => `<a class="side-tag" href="/tags/${encodeURIComponent(t.name)}">${e(t.name)}<span>${t.count}</span></a>`,
    )
    .join('');
  if (tagList) {
    sections.push(`<section class="side-card">
      <div class="side-head"><span>${icon('tag', 15)}${e(ctx.t('tags.title'))}</span><a href="/tags">${e(ctx.t('tags.all'))}</a></div>
      <div class="side-tags">${tagList}</div>
    </section>`);
  }

  // 4) 站点概览（已隐藏：不渲染）
  if (SIDEBAR_FEATURES.siteOverview) {
    sections.push(`<section class="side-card">
      <div class="side-head"><span>${icon('users', 15)}${e(ctx.t('admin.overview'))}</span></div>
      <div class="mini-stats">
        <div><strong>${siteStats.topics}</strong><span>${e(ctx.t('home.stats.topics'))}</span></div>
        <div><strong>${siteStats.posts}</strong><span>${e(ctx.t('home.stats.posts'))}</span></div>
        <div><strong>${siteStats.users}</strong><span>${e(ctx.t('home.stats.members'))}</span></div>
        <div><strong>${siteStats.online}</strong><span>${e(ctx.t('home.stats.online'))}</span></div>
      </div>
    </section>`);
  }

  // 5) 活跃成员（已隐藏：不渲染）
  if (SIDEBAR_FEATURES.activeMembers && members.length) {
    sections.push(`<section class="side-card">
      <div class="side-head"><span>${icon('users', 15)}${e(ctx.t('home.members'))}</span></div>
      <div class="member-list">
        ${members
          .map(
            (m) => `<a class="member-item" href="/u/${e(m.username)}" title="${e(m.display_name)}">
              ${avatar({ name: m.display_name, username: m.username, url: m.avatar_url, size: 30 })}
              <span class="member-name">${e(m.display_name)}</span>
            </a>`,
          )
          .join('')}
      </div>
    </section>`);
  }

  // 6) 加入社区 CTA
  sections.push(`<section class="side-card side-cta">
      <h2>${e(ctx.t('home.join'))}</h2>
      <p>${e(ctx.t('home.joinDesc'))}</p>
      ${
        ctx.user
          ? `<a class="btn btn-primary btn-block" href="/new">${icon('plus', 16)}${e(ctx.t('nav.newTopic'))}</a>`
          : `<a class="btn btn-primary btn-block" href="/register">${e(ctx.t('auth.submitRegister'))}</a>`
      }
    </section>`);

  return sections.join('\n');
}
