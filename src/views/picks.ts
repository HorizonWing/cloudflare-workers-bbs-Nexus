/**
 * 出海精选（/picks 列表 + /picks/:slug 详情）服务端视图
 *
 * 约定：
 *   - 文案自带 zh / en 两套本地 copy（不改 i18n.ts）；数据内容（标题、摘要、作者…）保持原文；
 *   - bodyHtml 是 lib/picks.ts getPickBodyHtml() 清洗后的可信 HTML，直接插入；
 *     其余所有动态字段一律经过 escapeHtml；
 *   - 交互只输出 data-* 钩子（public/picks.js 负责渐进增强），不写内联脚本、不写 CSS；
 *   - JSON-LD 交给 layout() 序列化（其内部已把 `<` 转义为 \u003c）。
 */
import type { Ctx } from '../types';
import {
  formatPickCount,
  formatPickDate,
  isPickIndexable,
  pickInitials,
  pickPath,
  pickStats,
  type PickFacet,
  type PickItem,
  type PickListQuery,
  type PickListResult,
  type PickStats,
  type PickTocItem,
} from '../lib/picks';
import { escapeHtml as e } from '../lib/utils';
import { layout } from './layout';
import { icon } from './ui';

/* ------------------------------------------------------------------ 本地文案 */

const zh = {
  eyebrow: 'X 长文 · 中文精读',
  title: '出海精选',
  pageTitle: '出海精选',
  shortName: '出海精选',
  home: '首页',
  deck: '从 X（Twitter）上关于海外增长、SEO 获客、产品构建与独立开发的一线长文和长帖里，挑出值得慢读的那几篇：中文精读、要点提炼、原作者直达。',
  statPicks: '篇精选',
  statAuthors: '位作者',
  statCategories: '个主题',
  noteUpdated: '更新于',
  seoDesc: (n: number) =>
    `出海精选：精选 X（Twitter）平台上海外增长、SEO 获客、产品构建与独立开发领域的高质量长文与长帖，提供中文精读、核心要点、原作者与原帖直达，共 ${n} 篇，持续更新。`,
  featureLabel: '编辑热读',
  featureKicker: '编辑热读',
  pointPrefix: '要点',
  searchLabel: '搜索精选',
  searchPlaceholder: '搜标题、要点、标签或作者…',
  searchSubmit: '搜索',
  filterCategory: '按主题筛选',
  filterLanguage: '语言',
  filterFormat: '形式',
  filterSort: '排序',
  allCategories: '全部主题',
  allLanguages: '全部语言',
  allFormats: '全部形式',
  sortLatest: '最新发布',
  sortPopular: '最受欢迎',
  sortBookmarks: '收藏最多',
  clearAll: '清除全部筛选',
  found: (n: number) => `找到 ${n} 篇`,
  pageN: (n: number) => `第 ${n} 页`,
  indexAll: '全部精选',
  homeMore: (n: number) => `全部 ${n} 篇精选`,
  indexFiltered: '筛选结果',
  indexCount: (n: number) => `共 ${n} 篇`,
  emptyTitle: '没有找到匹配的精选',
  emptyDesc: '换个关键词，或者清除筛选后浏览全部精选。',
  emptyAction: '清除全部筛选',
  railLabel: '侧栏',
  railTags: '热门标签',
  railAuthors: '常驻作者',
  railData: '关于这些数据',
  railDataText: (picks: number, authors: number) => `共收录 ${picks} 篇精选，来自 ${authors} 位作者；互动数字为采集时的快照。`,
  authorStat: (count: number, likes: number) => `${count} 篇 · ${formatPickCount(likes)} 赞`,
  likes: '赞',
  retweets: '转发',
  replies: '回复',
  bookmarks: '收藏',
  views: '浏览',
  readMinutes: (m: number) => `${m} 分钟阅读`,
  charCount: (n: number) => `${n.toLocaleString('en-US')} 字符`,
  pagination: '分页',
  prevPage: '上一页',
  nextPage: '下一页',
  // 详情
  back: '返回出海精选',
  toolsLabel: '文章工具',
  fontDec: '缩小正文字号',
  fontReset: '默认正文字号',
  fontInc: '放大正文字号',
  copyLink: '复制链接',
  copied: '已复制链接',
  copyFailed: '复制失败，请手动复制地址栏链接',
  viewSource: '查看 X 原帖',
  breadcrumb: '面包屑导航',
  tldrLabel: '速读',
  keyPointsTitle: '核心要点',
  takeawaysTitle: '可以带走的做法',
  toc: '目录',
  tocCount: (n: number) => `目录 · ${n} 节`,
  originalToggle: '查看作者原帖文字',
  originalHint: '原文在展开时按需加载，也可以直接到 X 原帖查看：',
  sourceLabel: '原作者与来源',
  followOnX: (handle: string) => `去 X 关注 @${handle}`,
  sourceNote:
    '原文与译文版权归原作者及原平台所有，本站仅作学习索引与中文精读摘录；欢迎前往 X 查看原帖并关注作者。',
  verified: '已认证',
  followers: (n: number) => `${formatPickCount(n)} 位关注者`,
  railLabelArticle: '文章侧栏',
  snapshotTitle: '数据快照',
  snapReading: '阅读时长',
  snapLikes: '点赞',
  snapBookmarks: '收藏',
  snapReplies: '回复',
  snapViews: '浏览',
  snapCollected: '采集时间',
  prevLabel: '上一篇',
  nextLabel: '下一篇',
  prevNextLabel: '相邻文章',
  relatedTitle: '延伸阅读',
  tagsLabel: '标签',
};

const en: typeof zh = {
  eyebrow: 'X long-form · Close readings',
  title: 'Picks',
  pageTitle: 'Picks',
  shortName: 'Picks',
  home: 'Home',
  deck: 'Slow-read long-form posts and threads from X on going global — growth, SEO, product building and indie hacking. Close-read in Chinese, distilled into key points, with the original authors one click away.',
  statPicks: 'picks',
  statAuthors: 'authors',
  statCategories: 'topics',
  noteUpdated: 'Updated',
  seoDesc: (n: number) =>
    `Picks: curated long-form posts from X on going global, growth, SEO, product building and indie hacking — Chinese close readings, key points, original authors and source links. ${n} picks and counting.`,
  featureLabel: "Editor's hot reads",
  featureKicker: "Editor's pick",
  pointPrefix: 'Key point',
  searchLabel: 'Search picks',
  searchPlaceholder: 'Search titles, key points, tags or authors…',
  searchSubmit: 'Search',
  filterCategory: 'Filter by topic',
  filterLanguage: 'Language',
  filterFormat: 'Format',
  filterSort: 'Sort',
  allCategories: 'All topics',
  allLanguages: 'All languages',
  allFormats: 'All formats',
  sortLatest: 'Latest',
  sortPopular: 'Most popular',
  sortBookmarks: 'Most bookmarked',
  clearAll: 'Clear all filters',
  found: (n: number) => `${n} picks found`,
  pageN: (n: number) => `Page ${n}`,
  indexAll: 'All picks',
  homeMore: (n: number) => `All ${n} picks`,
  indexFiltered: 'Filtered results',
  indexCount: (n: number) => `${n} picks`,
  emptyTitle: 'No picks match your filters',
  emptyDesc: 'Try another keyword, or clear the filters to browse every pick.',
  emptyAction: 'Clear all filters',
  railLabel: 'Sidebar',
  railTags: 'Popular tags',
  railAuthors: 'Most featured authors',
  railData: 'About this data',
  railDataText: (picks: number, authors: number) =>
    `${picks} picks from ${authors} authors; engagement numbers are a snapshot taken at collection time.`,
  authorStat: (count: number, likes: number) => `${count} picks · ${formatPickCount(likes)} likes`,
  likes: 'likes',
  retweets: 'reposts',
  replies: 'replies',
  bookmarks: 'bookmarks',
  views: 'views',
  readMinutes: (m: number) => `${m} min read`,
  charCount: (n: number) => `${n.toLocaleString('en-US')} characters`,
  pagination: 'Pagination',
  prevPage: 'Previous',
  nextPage: 'Next',
  back: 'Back to Picks',
  toolsLabel: 'Article tools',
  fontDec: 'Decrease text size',
  fontReset: 'Reset text size',
  fontInc: 'Increase text size',
  copyLink: 'Copy link',
  copied: 'Link copied',
  copyFailed: 'Copy failed — please copy the address bar URL',
  viewSource: 'View original on X',
  breadcrumb: 'Breadcrumb',
  tldrLabel: 'TL;DR',
  keyPointsTitle: 'Key points',
  takeawaysTitle: 'Takeaways',
  toc: 'Contents',
  tocCount: (n: number) => `Contents · ${n} sections`,
  originalToggle: "Read the author's original text",
  originalHint: 'The original text loads on demand, or read it on X: ',
  sourceLabel: 'Author & source',
  followOnX: (handle: string) => `Follow @${handle} on X`,
  sourceNote:
    'Original posts and Chinese close readings remain the property of their authors and platforms; this page is a study index. Please read the original on X and follow the author.',
  verified: 'Verified',
  followers: (n: number) => `${formatPickCount(n)} followers`,
  railLabelArticle: 'Article sidebar',
  snapshotTitle: 'Data snapshot',
  snapReading: 'Reading time',
  snapLikes: 'Likes',
  snapBookmarks: 'Bookmarks',
  snapReplies: 'Replies',
  snapViews: 'Views',
  snapCollected: 'Collected',
  prevLabel: 'Previous',
  nextLabel: 'Next',
  prevNextLabel: 'Adjacent articles',
  relatedTitle: 'Further reading',
  tagsLabel: 'Tags',
};

type PicksCopy = typeof zh;

const LANGUAGE_FALLBACK: Record<string, string> = { zh: '中文原帖', en: '英文精读' };
const FORMAT_FALLBACK: Record<string, string> = { article: 'X 长文', thread: '长帖串联', post: '单帖精选' };

/* ------------------------------------------------------------------ <head> 微调（仅 Picks 视图） */

const ROBOTS_NOFOLLOW = '<meta name="robots" content="noindex,nofollow" />';
const ROBOTS_FOLLOW = '<meta name="robots" content="noindex,follow" />';
const CANONICAL_LINE_RE = /\n<link rel="canonical" href="[^"]*" \/>/;

/**
 * 不改 layout()（全站 CRITICAL 符号），只在 Picks 页面对其 <head> 输出做两处微调：
 *   - follow：layout() 的 noindex 固定带 nofollow；精选的参数页 / 样本外详情页要保留 follow，
 *     让页内链接继续把权重传给可索引的精选与论坛页；
 *   - dropCanonical：非落地页的 canonical 被 layout() 固定指向 /picks（跨页 canonical），
 *     与 noindex 互相矛盾，整行去掉。详情页的 canonical 是自指的，不需要去。
 * 依赖 layout() 的现有输出格式（robots meta 与 canonical link 各占一行）。
 */
function patchHead(html: string, opts: { follow: boolean; dropCanonical: boolean }): string {
  let out = html;
  if (opts.follow) out = out.replace(ROBOTS_NOFOLLOW, ROBOTS_FOLLOW);
  if (opts.dropCanonical) out = out.replace(CANONICAL_LINE_RE, '');
  return out;
}

/* ------------------------------------------------------------------ 视图数据类型 */

export interface PicksListData {
  result: PickListResult;
  stats: PickStats;
  featured: PickItem | null;
  trending: PickItem[];
  isLanding: boolean;
}

export interface PickDetailData {
  pick: PickItem;
  related: PickItem[];
  /** 更新的一篇（allPicks 顺序里更靠前） */
  prev: PickItem | null;
  /** 更旧的一篇（allPicks 顺序里更靠后） */
  next: PickItem | null;
  stats: PickStats;
  /** 已经过 sanitize-html 清洗的可信正文 HTML */
  bodyHtml: string;
  toc: PickTocItem[];
}

/* ------------------------------------------------------------------ 小工具 */

function safeHttpUrl(raw: string | null | undefined): string {
  const url = (raw || '').trim();
  return /^https?:\/\//i.test(url) ? url : '';
}

function facetLabel(facets: PickFacet[], code: string, fallback: Record<string, string>): string {
  const found = facets.find((facet) => facet.code === code);
  if (found) return found.label;
  return Object.prototype.hasOwnProperty.call(fallback, code) ? fallback[code] : code;
}

function languageLabel(stats: PickStats, code: string): string {
  return facetLabel(stats.languages, code, LANGUAGE_FALLBACK);
}

function formatLabel(stats: PickStats, code: string): string {
  return facetLabel(stats.formats, code, FORMAT_FALLBACK);
}

/** 分类色轮转（0–7）：按 stats.categories 的稳定顺序取模，同一分类同一色，不伪造分类 */
function toneOf(stats: PickStats, category: string): number {
  const index = stats.categories.findIndex((facet) => facet.code === category);
  return index < 0 ? 0 : index % 8;
}

function monogram(name: string, className = 'picks-monogram'): string {
  return `<span class="${className}" aria-hidden="true">${e(pickInitials(name))}</span>`;
}

/** 互动数字：title 放原始值，可见文本用 formatPickCount 紧凑展示 */
function metricSpan(iconName: string, value: number, label: string): string {
  return `<span title="${value}">${icon(iconName, 13)}<span class="picks-metric-num">${e(formatPickCount(value))}</span><span class="visually-hidden"> ${e(
    label,
  )}</span></span>`;
}

function statline(pick: PickItem, L: PicksCopy, full = false): string {
  const m = pick.metrics;
  const parts: string[] = [metricSpan('heart', m.likes, L.likes), metricSpan('share', m.retweets, L.retweets)];
  if (full) parts.push(metricSpan('reply', m.replies, L.replies));
  parts.push(metricSpan('bookmark', m.bookmarks, L.bookmarks));
  if (full) parts.push(metricSpan('eye', m.views, L.views));
  return `<span class="picks-statline">${parts.join('')}</span>`;
}

function byline(pick: PickItem): string {
  return `<span class="picks-byline">${monogram(pick.author.displayName)}<span class="picks-byline-text"><span class="picks-byline-name">${e(
    pick.author.displayName,
  )}</span><span class="picks-byline-handle">@${e(pick.author.handle)}</span></span></span>`;
}

function tagLinks(pick: PickItem, limit = 0): string {
  const tags = limit > 0 ? pick.tags.slice(0, limit) : pick.tags;
  return tags
    // 标签筛选页是 noindex 的站内搜索页，加 nofollow 不把内链权重花在它上面（用户照常可点）
    .map(
      (tag) =>
        `<a class="pick-tag" href="/picks?q=${e(encodeURIComponent(tag))}" rel="nofollow">#${e(tag)}</a>`,
    )
    .join('');
}

function tocItems(toc: PickTocItem[]): string {
  return toc
    .map(
      (item) =>
        `<li><a class="picks-toc-link${item.level === 3 ? ' is-sub' : ''}" href="#${e(item.id)}">${e(item.text)}</a></li>`,
    )
    .join('');
}

type ListQueryPatch = Partial<{ q: string; category: string; language: string; format: string; sort: string; page: number | null }>;

/** 构造 /picks 站内链接：保留当前筛选，按 patch 覆盖；page ≤ 1 与默认值不写入查询串 */
function listUrl(current: PickListQuery, patch: ListQueryPatch = {}): string {
  const nextQ = patch.q !== undefined ? patch.q : current.q;
  const nextCategory = patch.category !== undefined ? patch.category : current.category;
  const nextLanguage = patch.language !== undefined ? patch.language : current.language;
  const nextFormat = patch.format !== undefined ? patch.format : current.format;
  const nextSort = patch.sort !== undefined ? patch.sort : current.sort;
  const nextPage = patch.page !== undefined ? patch.page : current.page;

  const params = new URLSearchParams();
  if (nextQ) params.set('q', nextQ);
  if (nextCategory) params.set('category', nextCategory);
  if (nextLanguage) params.set('language', nextLanguage);
  if (nextFormat) params.set('format', nextFormat);
  if (nextSort && nextSort !== 'latest') params.set('sort', nextSort);
  if (typeof nextPage === 'number' && nextPage > 1) params.set('page', String(nextPage));
  const qs = params.toString();
  return qs ? `/picks?${qs}` : '/picks';
}

/** 分页页码序列：首尾 + 当前页前后各一页，中间用省略号 */
function pageSequence(page: number, totalPages: number): (number | 'gap')[] {
  const wanted = new Set<number>([1, totalPages, page - 1, page, page + 1]);
  const numbers = [...wanted].filter((n) => n >= 1 && n <= totalPages).sort((a, b) => a - b);
  const out: (number | 'gap')[] = [];
  for (const n of numbers) {
    const last = out.length ? out[out.length - 1] : null;
    if (typeof last === 'number' && n - last > 1) out.push('gap');
    out.push(n);
  }
  return out;
}

/* ------------------------------------------------------------------ 列表页 */

function featureCard(pick: PickItem, opts: { lead: boolean; tone: number; lang: string; L: PicksCopy }): string {
  const { lead, tone, lang, L } = opts;
  const headingTag = lead ? 'h2' : 'h3';
  const points = lead
    ? pick.keyPoints.length
      ? `<ul class="picks-feature-points">${pick.keyPoints.slice(0, 3).map((point) => `<li>${e(point)}</li>`).join('')}</ul>`
      : ''
    : '';
  return `<article class="picks-feature-card${lead ? ' picks-feature-card--lead' : ''}" data-category="${e(
    pick.category,
  )}" style="--pick-tone:${tone}">
    <div class="picks-feature-kicker"><span class="picks-cat">${e(pick.categoryLabel)}</span><span class="picks-feature-kicker-note">${e(
      lead ? L.featureKicker : lang,
    )}</span></div>
    <${headingTag} class="picks-feature-title"><a href="${pickPath(pick.slug)}">${e(pick.title)}</a></${headingTag}>
    <p class="picks-feature-summary">${e(pick.summary)}</p>
    ${points}
    <div class="picks-feature-footer">
      ${byline(pick)}
      ${statline(pick, L, false)}
    </div>
  </article>`;
}

function pickCard(
  pick: PickItem,
  opts: { num: string; tone: number; lang: string; format: string; locale: string; L: PicksCopy },
): string {
  const { num, tone, lang, format, locale, L } = opts;
  const m = pick.metrics;
  const firstPoint = pick.keyPoints[0];
  const tags = tagLinks(pick, 4);
  const dateText = formatPickDate(pick.publishedAt, locale);
  return `<article class="pick-card" data-category="${e(pick.category)}" style="--pick-tone:${tone}">
    <span class="pick-card-num" aria-hidden="true">${e(num)}</span>
    <div class="pick-card-body">
      <div class="pick-card-kicker">
        <span class="picks-cat">${e(pick.categoryLabel)}</span>
        <span class="pick-card-kicker-item">${e(lang)}</span>
        <span class="pick-card-kicker-item">${e(format)}</span>
      </div>
      <h3 class="pick-card-title"><a href="${pickPath(pick.slug)}">${e(pick.title)}</a></h3>
      <p class="pick-card-summary">${e(pick.summary)}</p>
      ${firstPoint ? `<p class="pick-card-point"><span class="pick-card-point-label">${e(L.pointPrefix)}</span>${e(firstPoint)}</p>` : ''}
      ${tags ? `<div class="pick-card-tags">${tags}</div>` : ''}
      <div class="pick-card-foot">
        <span class="pick-card-author">${monogram(pick.author.displayName)}<span class="pick-card-author-name">${e(
          pick.author.displayName,
        )}</span><span class="pick-card-handle">@${e(pick.author.handle)}</span></span>
        <span class="pick-card-meta">
          <time datetime="${e(pick.publishedAt)}">${e(dateText)}</time>
          ${pick.readingMinutes > 0 ? `<span>${icon('clock', 12)}${e(L.readMinutes(pick.readingMinutes))}</span>` : ''}
          ${metricSpan('heart', m.likes, L.likes)}
          ${metricSpan('bookmark', m.bookmarks, L.bookmarks)}
        </span>
        <span class="pick-card-arrow" aria-hidden="true">→</span>
      </div>
    </div>
  </article>`;
}

export function picksListPage(ctx: Ctx, data: PicksListData): string {
  const L: PicksCopy = ctx.locale === 'zh-CN' ? zh : en;
  const { result, stats, featured, trending, isLanding } = data;
  const query = result.query;
  const current: PickListQuery = { ...query, page: result.page };
  const origin = ctx.url.origin;
  const description = L.seoDesc(stats.total);

  const hasActiveFilter = !!(query.q || query.category || query.language || query.format || query.sort !== 'latest');
  const showClear = hasActiveFilter || result.page > 1;

  /* ---------- Masthead ---------- */
  const statsHtml = [
    { num: String(stats.total), label: L.statPicks },
    { num: String(stats.authorCount), label: L.statAuthors },
    { num: String(stats.categories.length), label: L.statCategories },
  ]
    .map(
      (item) =>
        `<div class="picks-stat"><span class="picks-stat-num">${e(item.num)}</span><span class="picks-stat-label">${e(item.label)}</span></div>`,
    )
    .join('');
  const updatedText = formatPickDate(stats.updatedAt, ctx.locale);
  const masthead = `<header class="picks-masthead">
    <p class="picks-eyebrow">${e(L.eyebrow)}</p>
    <div class="picks-masthead-copy">
      <h1 class="picks-masthead-title">${e(L.title)}</h1>
      <p class="picks-masthead-deck">${e(L.deck)}</p>
    </div>
    <div class="picks-masthead-stats">${statsHtml}</div>
    ${
      updatedText
        ? `<p class="picks-masthead-note">${e(L.noteUpdated)} <time datetime="${e(stats.updatedAt)}">${e(
            updatedText,
          )}</time></p>`
        : ''
    }
  </header>`;

  /* ---------- Landing 推荐区（仅无筛选落地页） ---------- */
  const featureHtml =
    isLanding && featured
      ? `<section class="picks-feature" aria-label="${e(L.featureLabel)}">
    <div class="picks-feature-main">
      ${featureCard(featured, { lead: true, tone: toneOf(stats, featured.category), lang: languageLabel(stats, featured.language), L })}
    </div>
    ${
      trending.length
        ? `<div class="picks-feature-side">${trending
            .filter((item) => item.slug !== featured.slug)
            // 与 routes/picks.ts 的 PICKS_FEATURED_SLOTS 对齐：1 首推 + 2 侧卡
            .slice(0, 2)
            .map((item) =>
              featureCard(item, { lead: false, tone: toneOf(stats, item.category), lang: languageLabel(stats, item.language), L }),
            )
            .join('')}</div>`
        : ''
    }
  </section>`
      : '';

  /* ---------- 筛选控件 ---------- */
  const languageOptions = [
    `<option value="">${e(L.allLanguages)}</option>`,
    ...stats.languages.map(
      (facet) =>
        `<option value="${e(facet.code)}"${query.language === facet.code ? ' selected' : ''}>${e(facet.label)} · ${facet.count}</option>`,
    ),
  ].join('');
  const formatOptions = [
    `<option value="">${e(L.allFormats)}</option>`,
    ...stats.formats.map(
      (facet) =>
        `<option value="${e(facet.code)}"${query.format === facet.code ? ' selected' : ''}>${e(facet.label)} · ${facet.count}</option>`,
    ),
  ].join('');
  const sortChoices: { value: string; label: string }[] = [
    { value: 'latest', label: L.sortLatest },
    { value: 'popular', label: L.sortPopular },
    { value: 'bookmarks', label: L.sortBookmarks },
  ];
  const sortOptions = sortChoices
    .map(
      (choice) => `<option value="${e(choice.value)}"${query.sort === choice.value ? ' selected' : ''}>${e(choice.label)}</option>`,
    )
    .join('');

  const categoryChips = [
    `<a class="picks-category-chip${query.category === '' ? ' is-active' : ''}" href="${e(
      listUrl(current, { category: '', page: null }),
    )}"${query.category === '' ? ' aria-current="page"' : ''}>${e(L.allCategories)}<span class="picks-chip-count">${
      stats.total
    }</span></a>`,
    ...stats.categories.map(
      (facet) =>
        `<a class="picks-category-chip${query.category === facet.code ? ' is-active' : ''}" href="${e(
          listUrl(current, { category: facet.code, page: null }),
        )}"${query.category === facet.code ? ' aria-current="page"' : ''}>${e(facet.label)}<span class="picks-chip-count">${
          facet.count
        }</span></a>`,
    ),
  ].join('');

  const controls = `<form class="picks-controls" method="get" action="/picks" role="search" data-picks-filter-form>
    <div class="picks-search-row">
      <div class="picks-search">
        ${icon('search', 16)}
        <label class="visually-hidden" for="picks-q">${e(L.searchLabel)}</label>
        <input id="picks-q" type="search" name="q" value="${e(query.q)}" placeholder="${e(
          L.searchPlaceholder,
        )}" maxlength="80" autocomplete="off" />
      </div>
      <button class="btn btn-primary picks-submit" type="submit">${e(L.searchSubmit)}</button>
    </div>
    <input type="hidden" name="category" value="${e(query.category)}" />
    <div class="picks-filters">
      <label class="visually-hidden" for="picks-language">${e(L.filterLanguage)}</label>
      <select class="picks-select" id="picks-language" name="language" data-picks-autosubmit>${languageOptions}</select>
      <label class="visually-hidden" for="picks-format">${e(L.filterFormat)}</label>
      <select class="picks-select" id="picks-format" name="format" data-picks-autosubmit>${formatOptions}</select>
      <label class="visually-hidden" for="picks-sort">${e(L.filterSort)}</label>
      <select class="picks-select" id="picks-sort" name="sort" data-picks-autosubmit>${sortOptions}</select>
      ${showClear ? `<a class="picks-clear" href="/picks">${e(L.clearAll)}</a>` : ''}
    </div>
    <nav class="picks-category-row" aria-label="${e(L.filterCategory)}">${categoryChips}</nav>
  </form>`;

  /* ---------- 当前筛选摘要 ---------- */
  let activeSummary = '';
  if (!isLanding) {
    const bits: string[] = [];
    if (query.q) bits.push(`“${query.q}”`);
    if (query.category) {
      const facet = stats.categories.find((c) => c.code === query.category);
      bits.push(facet ? facet.label : query.category);
    }
    if (query.language) bits.push(languageLabel(stats, query.language));
    if (query.format) bits.push(formatLabel(stats, query.format));
    if (query.sort !== 'latest') {
      bits.push(sortChoices.find((choice) => choice.value === query.sort)?.label || query.sort);
    }
    if (result.page > 1) bits.push(L.pageN(result.page));
    activeSummary = `<p class="picks-active-summary" role="status">${e(L.found(result.total))}${
      bits.length ? ` · ${e(bits.join(' · '))}` : ''
    }</p>`;
  }

  /* ---------- 卡片列表 / 空态 / 分页 ---------- */
  const listHtml = result.items.length
    ? `<div class="picks-list">${result.items
        .map((pick, index) =>
          pickCard(pick, {
            num: String((result.page - 1) * result.pageSize + index + 1).padStart(2, '0'),
            tone: toneOf(stats, pick.category),
            lang: languageLabel(stats, pick.language),
            format: formatLabel(stats, pick.contentFormat),
            locale: ctx.locale,
            L,
          }),
        )
        .join('')}</div>`
    : `<div class="picks-empty">
        <h2 class="picks-empty-title">${e(L.emptyTitle)}</h2>
        <p class="picks-empty-desc">${e(L.emptyDesc)}</p>
        <a class="btn btn-primary" href="/picks">${e(L.emptyAction)}</a>
      </div>`;

  const paginationHtml =
    result.totalPages > 1
      ? `<nav class="picks-pagination" aria-label="${e(L.pagination)}">
    ${
      result.page > 1
        ? `<a class="picks-page-link" href="${e(listUrl(current, { page: result.page - 1 }))}" rel="prev">${e(L.prevPage)}</a>`
        : `<span class="picks-page-link is-disabled" aria-disabled="true">${e(L.prevPage)}</span>`
    }
    ${pageSequence(result.page, result.totalPages)
      .map((entry) => {
        if (entry === 'gap') return `<span class="picks-page-ellipsis" aria-hidden="true">…</span>`;
        if (entry === result.page) {
          return `<span class="picks-page-num is-active" aria-current="page">${entry}</span>`;
        }
        return `<a class="picks-page-num" href="${e(listUrl(current, { page: entry }))}">${entry}</a>`;
      })
      .join('')}
    ${
      result.page < result.totalPages
        ? `<a class="picks-page-link" href="${e(listUrl(current, { page: result.page + 1 }))}" rel="next">${e(L.nextPage)}</a>`
        : `<span class="picks-page-link is-disabled" aria-disabled="true">${e(L.nextPage)}</span>`
    }
  </nav>`
      : '';

  const indexTitle = isLanding ? L.indexAll : L.indexFiltered;

  /* ---------- 侧栏 ---------- */
  const tagCloud = stats.topTags.length
    ? `<div class="picks-tag-cloud">${stats.topTags
        .map(
          (tag) =>
            `<a class="pick-tag" href="/picks?q=${e(encodeURIComponent(tag.name))}" rel="nofollow">#${e(tag.name)}<span class="pick-tag-count">${
              tag.count
            }</span></a>`,
        )
        .join('')}</div>`
    : '';
  const authorRows = stats.topAuthors
    .map(
      (author) =>
        `<a class="picks-author-row" href="/picks?q=${e(encodeURIComponent(author.handle || author.name))}" rel="nofollow">${monogram(
          author.name,
          'picks-author-avatar',
        )}<span class="picks-author-meta"><span class="picks-author-name">${e(author.name)}</span><span class="picks-author-sub">@${e(
          author.handle,
        )} · ${e(L.authorStat(author.count, author.likes))}</span></span></a>`,
    )
    .join('');

  const railHtml = `<aside class="picks-rail" aria-label="${e(L.railLabel)}">
    ${
      tagCloud
        ? `<section class="picks-rail-card">
      <h2 class="picks-rail-title">${e(L.railTags)}</h2>
      ${tagCloud}
    </section>`
        : ''
    }
    ${
      authorRows
        ? `<section class="picks-rail-card">
      <h2 class="picks-rail-title">${e(L.railAuthors)}</h2>
      <div class="picks-author-list">${authorRows}</div>
    </section>`
        : ''
    }
    <section class="picks-rail-card">
      <h2 class="picks-rail-title">${e(L.railData)}</h2>
      <p class="picks-rail-text">${e(L.railDataText(stats.total, stats.authorCount))}</p>
      ${
        updatedText
          ? `<p class="picks-rail-text"><time datetime="${e(stats.updatedAt)}">${e(L.noteUpdated)} ${e(updatedText)}</time></p>`
          : ''
      }
    </section>
  </aside>`;

  /* ---------- 组装 ---------- */
  const body = `<div class="picks-page">
  ${masthead}
  ${featureHtml}
  ${controls}
  ${activeSummary}
  <div class="picks-layout">
    <div class="picks-main">
      <div class="picks-index-head">
        <h2 class="picks-index-title">${e(indexTitle)}</h2>
        <span class="picks-index-count">${e(L.indexCount(result.total))}</span>
      </div>
      ${listHtml}
      ${paginationHtml}
    </div>
    ${railHtml}
  </div>
</div>
<script src="/picks.js" defer></script>`;

  const jsonLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': `${origin}/picks#collection`,
        name: L.shortName,
        description,
        url: `${origin}/picks`,
        inLanguage: ctx.locale,
        isPartOf: { '@type': 'WebSite', '@id': `${origin}/#website`, name: ctx.siteName, url: `${origin}/` },
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: result.total,
          itemListElement: result.items.map((item, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            url: `${origin}${pickPath(item.slug)}`,
            name: item.title,
          })),
        },
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${origin}/picks#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: L.home, item: `${origin}/` },
          { '@type': 'ListItem', position: 2, name: L.shortName, item: `${origin}/picks` },
        ],
      },
    ],
  };

  // 非落地页（筛选 / 排序 / 分页 / 搜索）一律 noindex,follow：参数组合页不参与索引，但保留 follow，
  // 页内卡片与侧栏链接继续把权重传给可索引的精选；layout() 对这些页面固定输出跨页 canonical（→ /picks），
  // 与 noindex 互相矛盾，整行去掉（见 patchHead）。
  const html = layout(ctx, {
    body,
    title: L.pageTitle,
    description,
    active: 'picks',
    wide: true,
    noindex: !isLanding,
    jsonLd,
  });
  return isLanding ? html : patchHead(html, { follow: true, dropCanonical: true });
}

/* ------------------------------------------------------------------ 首页横条 */

/**
 * 首页「出海精选」横条：3 张侧卡式精选卡 + 全部精选入口（放在帖子列表 tabs 上方）。
 * 只放可索引的精选（routes/home.ts 已按索引门禁筛选），让首页这个全站权重最高的页面把内链给到样本页。
 * 卡片复用 featureCard 的侧卡形态与 .picks-feature-card 样式，外层样式见 app.css 的 .picks-home*。
 */
export function picksHomeBand(ctx: Ctx, picks: PickItem[]): string {
  if (!picks.length) return '';
  const L: PicksCopy = ctx.locale === 'zh-CN' ? zh : en;
  const stats = pickStats();
  const cards = picks
    .map((item) =>
      featureCard(item, { lead: false, tone: toneOf(stats, item.category), lang: languageLabel(stats, item.language), L }),
    )
    .join('');
  return `<section class="picks-home" aria-labelledby="picks-home-title">
    <div class="picks-home-head">
      <h2 class="picks-home-title" id="picks-home-title">${icon('sparkles', 15)}<span>${e(L.shortName)}</span><span class="picks-home-kicker">${e(
        L.featureKicker,
      )}</span></h2>
      <a class="picks-home-more" href="/picks">${e(L.homeMore(stats.total))}${icon('chevronRight', 13)}</a>
    </div>
    <div class="picks-home-grid">${cards}</div>
  </section>`;
}

/* ------------------------------------------------------------------ 详情页 */

function isoOrEmpty(iso: string): string {
  const t = Date.parse(iso || '');
  return Number.isFinite(t) ? new Date(t).toISOString() : '';
}

export function pickDetailPage(ctx: Ctx, data: PickDetailData): string {
  const L: PicksCopy = ctx.locale === 'zh-CN' ? zh : en;
  const { pick, related, prev, next, stats, bodyHtml, toc } = data;
  const origin = ctx.url.origin;
  const articleUrl = `${origin}${pickPath(pick.slug)}`;
  const sourceUrl = safeHttpUrl(pick.sourceUrl);
  const authorUrl = safeHttpUrl(pick.author.profileUrl);

  const datePublished = isoOrEmpty(pick.publishedAt) || isoOrEmpty(pick.modifiedAt) || new Date().toISOString();
  const dateModified = isoOrEmpty(pick.modifiedAt) || datePublished;
  const publishedTs = Date.parse(datePublished);
  const modifiedTs = Date.parse(dateModified);
  const publishedText = formatPickDate(pick.publishedAt || datePublished, ctx.locale);
  const image = pick.coverImageUrl || undefined;

  const langName = languageLabel(stats, pick.language);
  const fmtName = formatLabel(stats, pick.contentFormat);

  /* ---------- 工具栏（进度条 + 字号 / 复制 / 原帖） ---------- */
  const toolbar = `<div class="picks-progress" data-picks-progress aria-hidden="true"><div class="picks-progress-bar"></div></div>
  <nav class="picks-toolbar" aria-label="${e(L.toolsLabel)}">
    <a class="picks-back" href="/picks">${icon('arrowLeft', 15)}<span>${e(L.back)}</span></a>
    <div class="picks-tools">
      <button type="button" class="picks-tool-btn" data-picks-font="dec" aria-label="${e(L.fontDec)}" title="${e(L.fontDec)}">A−</button>
      <button type="button" class="picks-tool-btn" data-picks-font="reset" aria-label="${e(L.fontReset)}" title="${e(L.fontReset)}">A</button>
      <button type="button" class="picks-tool-btn" data-picks-font="inc" aria-label="${e(L.fontInc)}" title="${e(L.fontInc)}">A+</button>
      <span class="visually-hidden" role="status" aria-live="polite" data-picks-reader-status></span>
      <button type="button" class="picks-tool-btn" data-picks-copy data-copy-url="${e(articleUrl)}" data-copy-label="${e(L.copied)}" data-failed-label="${e(
        L.copyFailed,
      )}" aria-label="${e(L.copyLink)}" title="${e(L.copyLink)}">${icon('link', 14)}<span data-copy-text>${e(L.copyLink)}</span></button>
      ${
        sourceUrl
          ? `<a class="picks-tool-btn" href="${e(sourceUrl)}" target="_blank" rel="noopener noreferrer nofollow">${icon('share', 14)}<span>${e(
              L.viewSource,
            )}</span></a>`
          : ''
      }
    </div>
  </nav>`;

  /* ---------- 文章头 ---------- */
  const header = `<header class="picks-header">
    <nav class="picks-breadcrumb" aria-label="${e(L.breadcrumb)}">
      <a href="/">${e(L.home)}</a>${icon('chevronRight', 12)}<a href="/picks">${e(L.shortName)}</a>${icon('chevronRight', 12)}<span aria-current="page">${e(
        pick.title,
      )}</span>
    </nav>
    <div class="picks-kicker">
      <span class="picks-cat">${e(pick.categoryLabel)}</span>
      <span class="picks-kicker-sep" aria-hidden="true">·</span><span>${e(langName)}</span>
      <span class="picks-kicker-sep" aria-hidden="true">·</span><span>${e(fmtName)}</span>
    </div>
    <h1 class="picks-title">${e(pick.title)}</h1>
    <p class="picks-deck">${e(pick.summary)}</p>
    <div class="picks-meta">
      ${byline(pick)}
      ${
        publishedText
          ? `<span class="picks-meta-item">${icon('clock', 14)}<time datetime="${e(pick.publishedAt || datePublished)}">${e(publishedText)}</time></span>`
          : ''
      }
      ${pick.readingMinutes > 0 ? `<span class="picks-meta-item">${e(L.readMinutes(pick.readingMinutes))}</span>` : ''}
      ${pick.charCount > 0 ? `<span class="picks-meta-item">${e(L.charCount(pick.charCount))}</span>` : ''}
      ${statline(pick, L, true)}
    </div>
  </header>`;

  /* ---------- 速读摘要 ---------- */
  const keyPoints = pick.keyPoints.length
    ? `<h2 class="picks-tldr-sub">${e(L.keyPointsTitle)}</h2>
      <ul class="picks-keypoints">${pick.keyPoints.map((point) => `<li>${e(point)}</li>`).join('')}</ul>`
    : '';
  const takeaways = pick.takeaways.length
    ? `<h2 class="picks-tldr-sub">${e(L.takeawaysTitle)}</h2>
      <ul class="picks-keypoints picks-takeaways">${pick.takeaways.map((item) => `<li>${e(item)}</li>`).join('')}</ul>`
    : '';
  /* 速读框不再重复摘要（标题下的 deck 已是同一段 summary），只放要点与可带走的做法 */
  const tldr = `<section class="picks-tldr" aria-labelledby="picks-tldr-label">
    <div class="picks-tldr-label" id="picks-tldr-label">${icon('sparkles', 14)}${e(L.tldrLabel)}</div>
    ${keyPoints}
    ${takeaways}
  </section>`;

  /* ---------- 目录（移动端 details + 侧栏 nav） ---------- */
  const mobileToc = toc.length
    ? `<details class="picks-mobile-toc">
    <summary>${icon('listIcon', 14)}${e(L.tocCount(toc.length))}</summary>
    <ol class="picks-toc-list">${tocItems(toc)}</ol>
  </details>`
    : '';
  const railToc = toc.length
    ? `<nav class="picks-toc" aria-label="${e(L.toc)}">
      <h2 class="picks-rail-title">${e(L.toc)}</h2>
      <ol class="picks-toc-list">${tocItems(toc)}</ol>
    </nav>`
    : '';

  /* ---------- 正文（可信 HTML，直接插入） ---------- */
  const prose = `<div class="picks-prose">${bodyHtml}</div>`;

  /* ---------- 原帖原文折叠（按需加载） ----------
   * 原文不进 SSR HTML：页面正文以中文精读为主，避免被原帖复本占满（重复正文占比）；
   * 展开时由 public/picks.js 从 /picks/:slug/original 取纯文本（textContent 写入，无注入面）；
   * 无 JS 时保留 X 原帖直达作为兜底。 */
  const hasOriginal = pick.originalText.trim().length > 0;
  const originalHintHtml = `<p class="picks-original-hint">${e(L.originalHint)}${
    sourceUrl ? ` <a href="${e(sourceUrl)}" target="_blank" rel="noopener noreferrer nofollow">${e(L.viewSource)}</a>` : ''
  }</p>`;
  const original = hasOriginal
    ? `<details class="picks-original" data-picks-original data-picks-original-src="${e(pickPath(pick.slug))}/original">
    <summary>${icon('quote', 14)}${e(L.originalToggle)}</summary>
    <div class="picks-original-text" lang="${pick.language === 'zh' ? 'zh-CN' : 'en'}" data-picks-original-text>${originalHintHtml}</div>
  </details>`
    : '';

  /* ---------- 来源卡 ---------- */
  const followersText = pick.author.followersCount > 0 ? `<span class="picks-source-followers">${e(L.followers(pick.author.followersCount))}</span>` : '';
  const sourceCard = `<section class="picks-source-card" aria-label="${e(L.sourceLabel)}">
    <div class="picks-source-head">
      ${monogram(pick.author.displayName, 'picks-author-avatar')}
      <div class="picks-source-who">
        <div class="picks-source-name"><strong>${e(pick.author.displayName)}</strong>${
          pick.author.isVerified
            ? `<span class="picks-verified" title="${e(L.verified)}">${icon('check', 12)}<span class="visually-hidden">${e(L.verified)}</span></span>`
            : ''
        }<span class="picks-source-handle">@${e(pick.author.handle)}</span></div>
        ${pick.author.bio ? `<p class="picks-author-bio">${e(pick.author.bio)}</p>` : ''}
        ${followersText}
      </div>
    </div>
    <div class="picks-source-actions">
      ${
        authorUrl
          ? `<a class="btn btn-primary btn-sm" href="${e(authorUrl)}" target="_blank" rel="noopener noreferrer nofollow">${e(
              L.followOnX(pick.author.handle),
            )}</a>`
          : ''
      }
    </div>
    <p class="picks-source-note">${e(L.sourceNote)}</p>
  </section>`;

  /* ---------- 标签 ---------- */
  const detailTags = pick.tags.length
    ? `<div class="picks-detail-tags" role="group" aria-label="${e(L.tagsLabel)}">${tagLinks(pick)}</div>`
    : '';

  /* ---------- 上一篇 / 下一篇 ---------- */
  const navCards = [
    prev
      ? `<a class="picks-navcard picks-navcard--prev" href="${pickPath(prev.slug)}">
      <span class="picks-navcard-label">${icon('arrowLeft', 14)}${e(L.prevLabel)}</span>
      <span class="picks-navcard-title">${e(prev.title)}</span>
      <span class="picks-navcard-meta">${e(prev.author.displayName)} · ${e(formatPickDate(prev.publishedAt, ctx.locale))}</span>
    </a>`
      : '',
    next
      ? `<a class="picks-navcard picks-navcard--next" href="${pickPath(next.slug)}">
      <span class="picks-navcard-label">${e(L.nextLabel)}${icon('chevronRight', 14)}</span>
      <span class="picks-navcard-title">${e(next.title)}</span>
      <span class="picks-navcard-meta">${e(next.author.displayName)} · ${e(formatPickDate(next.publishedAt, ctx.locale))}</span>
    </a>`
      : '',
  ]
    .filter(Boolean)
    .join('');
  const prevNext = navCards ? `<nav class="picks-prevnext" aria-label="${e(L.prevNextLabel)}">${navCards}</nav>` : '';

  /* ---------- 延伸阅读 ---------- */
  const relatedHtml = related.length
    ? `<section class="picks-related" aria-labelledby="picks-related-title">
    <h2 class="picks-related-heading" id="picks-related-title">${e(L.relatedTitle)}</h2>
    <div class="picks-related-grid">
      ${related
        .map(
          (item) => `<article class="picks-related-card" data-category="${e(item.category)}" style="--pick-tone:${toneOf(
            stats,
            item.category,
          )}">
        <div class="picks-related-kicker"><span class="picks-cat">${e(item.categoryLabel)}</span><span>${e(
          languageLabel(stats, item.language),
        )}</span></div>
        <h3 class="picks-related-title"><a href="${pickPath(item.slug)}">${e(item.title)}</a></h3>
        <p class="picks-related-summary">${e(item.summary)}</p>
        <div class="picks-related-meta">${monogram(item.author.displayName)}<span class="picks-related-author">${e(
          item.author.displayName,
        )}</span><time datetime="${e(item.publishedAt)}">${e(formatPickDate(item.publishedAt, ctx.locale))}</time></div>
      </article>`,
        )
        .join('')}
    </div>
  </section>`
    : '';

  /* ---------- 侧栏 ---------- */
  const authorCard = `<section class="picks-author-card" aria-label="${e(L.sourceLabel)}">
      ${monogram(pick.author.displayName, 'picks-author-avatar')}
      <div class="picks-author-card-who">
        <div class="picks-author-card-name"><strong>${e(pick.author.displayName)}</strong>${
          pick.author.isVerified
            ? `<span class="picks-verified" title="${e(L.verified)}">${icon('check', 12)}<span class="visually-hidden">${e(L.verified)}</span></span>`
            : ''
        }</div>
        <div class="picks-author-handle">@${e(pick.author.handle)}</div>
      </div>
      ${pick.author.bio ? `<p class="picks-author-bio">${e(pick.author.bio)}</p>` : ''}
      ${
        authorUrl
          ? `<a class="picks-author-link" href="${e(authorUrl)}" target="_blank" rel="noopener noreferrer nofollow">${e(
              L.followOnX(pick.author.handle),
            )}</a>`
          : ''
      }
    </section>`;

  const snapshot = `<section class="picks-rail-card">
      <h2 class="picks-rail-title">${e(L.snapshotTitle)}</h2>
      <dl class="picks-snapshot">
        <div class="picks-snapshot-row"><dt>${e(L.snapReading)}</dt><dd>${e(L.readMinutes(pick.readingMinutes))}</dd></div>
        <div class="picks-snapshot-row"><dt>${e(L.snapLikes)}</dt><dd title="${pick.metrics.likes}">${e(formatPickCount(pick.metrics.likes))}</dd></div>
        <div class="picks-snapshot-row"><dt>${e(L.snapBookmarks)}</dt><dd title="${pick.metrics.bookmarks}">${e(
          formatPickCount(pick.metrics.bookmarks),
        )}</dd></div>
        <div class="picks-snapshot-row"><dt>${e(L.snapReplies)}</dt><dd title="${pick.metrics.replies}">${e(formatPickCount(pick.metrics.replies))}</dd></div>
        <div class="picks-snapshot-row"><dt>${e(L.snapViews)}</dt><dd title="${pick.metrics.views}">${e(formatPickCount(pick.metrics.views))}</dd></div>
        ${
          updatedText(stats.updatedAt, ctx.locale)
            ? `<div class="picks-snapshot-row"><dt>${e(L.snapCollected)}</dt><dd><time datetime="${e(stats.updatedAt)}">${e(
                updatedText(stats.updatedAt, ctx.locale),
              )}</time></dd></div>`
            : ''
        }
      </dl>
    </section>`;

  const railHtml = `<aside class="picks-detail-rail" aria-label="${e(L.railLabelArticle)}">
    <div class="picks-rail-sticky">
      ${authorCard}
      ${railToc}
      ${snapshot}
    </div>
  </aside>`;

  /* ---------- 组装 ---------- */
  const body = `<article class="picks-detail">
  ${toolbar}
  <div class="picks-detail-grid">
    <div class="picks-article">
      ${header}
      ${tldr}
      ${mobileToc}
      ${prose}
      ${original}
      ${sourceCard}
      ${detailTags}
      ${prevNext}
      ${relatedHtml}
    </div>
    ${railHtml}
  </div>
</article>
<script src="/picks.js" defer></script>`;

  /* ---------- JSON-LD ---------- */
  const graph: Record<string, unknown>[] = [
    {
      '@type': 'Article',
      '@id': `${articleUrl}#article`,
      headline: pick.title,
      description: pick.summary,
      datePublished,
      dateModified,
      inLanguage: 'zh-CN',
      url: articleUrl,
      mainEntityOfPage: { '@type': 'WebPage', '@id': articleUrl },
      ...(image ? { image } : {}),
      articleSection: pick.categoryLabel,
      ...(pick.tags.length ? { keywords: pick.tags.join(', ') } : {}),
      author: { '@type': 'Person', name: pick.author.displayName, url: pick.author.profileUrl },
      publisher: { '@type': 'Organization', name: ctx.siteName, url: origin },
      isBasedOn: pick.sourceUrl,
      isAccessibleForFree: true,
    },
    {
      '@type': 'BreadcrumbList',
      '@id': `${articleUrl}#breadcrumb`,
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: L.home, item: `${origin}/` },
        { '@type': 'ListItem', position: 2, name: L.shortName, item: `${origin}/picks` },
        { '@type': 'ListItem', position: 3, name: pick.title, item: articleUrl },
      ],
    },
  ];
  const jsonLd: Record<string, unknown> = { '@context': 'https://schema.org', '@graph': graph };

  // 索引门禁（lib/picks.ts pickIndexState）：样本外 / 精读过短的详情页 noindex,follow——
  // 保留 follow 让上下篇与延伸阅读继续传权重；canonical 是自指的（article.url = 本页），不构成跨页矛盾，保留。
  const indexable = isPickIndexable(pick);
  const html = layout(ctx, {
    body,
    title: pick.title,
    description: pick.summary,
    active: 'picks',
    wide: true,
    noindex: !indexable,
    article: {
      url: articleUrl,
      publishedAt: publishedTs,
      modifiedAt: modifiedTs,
      author: pick.author.displayName,
      section: pick.categoryLabel,
      image,
      tags: pick.tags,
    },
    jsonLd,
  });
  return indexable ? html : patchHead(html, { follow: true, dropCanonical: false });
}

/** 采集时间展示（UTC YYYY/MM/DD）；空值返回空串 */
function updatedText(iso: string, locale: string): string {
  return formatPickDate(iso, locale);
}
