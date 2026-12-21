/**
 * 出海精选（DollarDance picks）数据层
 *
 * 数据来源：src/data/dollardance-picks.json（构建时静态 import，随 Worker 一起打包）。
 * 本文件只做「读 + 规范化 + 检索/排序/分页 + 相关阅读 + 正文清洗」，不写任何数据。
 *
 * 约定：
 *   - JSON 里缺失/异常字段一律收敛为安全默认值，不伪造条目；
 *   - 所有返回给视图的字符串都保持原文，转义由视图层统一负责（escapeHtml）；
 *   - getPickBodyHtml() 是唯一产出「可信 HTML」的入口，必须经过 sanitize-html 白名单。
 */
import sanitizeHtml from 'sanitize-html';
import picksData from '../data/dollardance-picks.json';
import { escapeHtml as e } from './utils';

/* ------------------------------------------------------------------ 类型 */

export interface PickMetrics {
  likes: number;
  retweets: number;
  replies: number;
  bookmarks: number;
  views: number;
}

export interface PickAuthor {
  handle: string;
  displayName: string;
  bio: string;
  profileUrl: string;
  followersCount: number;
  isVerified: boolean;
}

export interface PickTocItem {
  id: string;
  text: string;
  level: number;
}

export type PickLanguage = 'zh' | 'en';
export type PickFormat = 'article' | 'thread' | 'post';
export type PickSort = 'latest' | 'popular' | 'bookmarks';

export interface PickItem {
  id: string;
  tweetId: string;
  slug: string;
  sourceUrl: string;
  language: PickLanguage;
  contentFormat: PickFormat;
  category: string;
  categoryLabel: string;
  title: string;
  summary: string;
  keyPoints: string[];
  takeaways: string[];
  tags: string[];
  mediaUrls: string[];
  coverImageUrl: string | null;
  metrics: PickMetrics;
  featured: boolean;
  publishedAt: string;
  modifiedAt: string;
  author: PickAuthor;
  readingMinutes: number;
  charCount: number;
  readingHtml: string;
  originalText: string;
  toc: PickTocItem[];
  relatedSlugs: string[];
}

/** 规范化后的列表查询（约定值；不合法输入在 listPicks 内回落为默认值） */
export interface PickListQuery {
  q: string;
  category: string;
  language: '' | PickLanguage;
  format: '' | PickFormat;
  sort: PickSort;
  page: number;
}

export interface PickListResult {
  items: PickItem[];
  total: number;
  page: number;
  totalPages: number;
  pageSize: number;
  query: { q: string; category: string; language: '' | PickLanguage; format: '' | PickFormat; sort: PickSort };
}

export interface PickFacet {
  code: string;
  label: string;
  count: number;
}

export interface PickTagCount {
  name: string;
  count: number;
}

export interface PickAuthorStat {
  name: string;
  handle: string;
  count: number;
  likes: number;
  profileUrl: string;
}

export interface PickStats {
  total: number;
  authorCount: number;
  categories: PickFacet[];
  languages: PickFacet[];
  formats: PickFacet[];
  topTags: PickTagCount[];
  topAuthors: PickAuthorStat[];
  updatedAt: string;
}

/** listPicks 的入参：Partial<PickListQuery> 再加可选的 pageSize（6–24，默认 12） */
export type PickListInput = Partial<PickListQuery> & { pageSize?: number };

/* ------------------------------------------------------------------ 常量与规范化工具 */

const DEFAULT_PAGE_SIZE = 12;
const MIN_PAGE_SIZE = 6;
const MAX_PAGE_SIZE = 24;
const MAX_Q_LENGTH = 80;
const TOP_TAG_LIMIT = 14;
const TOP_AUTHOR_LIMIT = 6;
const TOC_LIMIT = 14;
const RELATED_DEFAULT_LIMIT = 3;

const DEFAULT_LANGUAGE_LABELS: Record<PickLanguage, string> = { zh: '中文原帖', en: '英文精读' };
const DEFAULT_FORMAT_LABELS: Record<PickFormat, string> = { article: 'X 长文', thread: '长帖串联', post: '单帖精选' };

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function asString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function asNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function asCount(value: unknown): number {
  return Math.max(0, Math.round(asNumber(value)));
}

function asBoolean(value: unknown): boolean {
  return value === true || value === 1 || value === 'true';
}

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const s = asString(item).trim();
    if (s) out.push(s);
  }
  return out;
}

function asStringMap(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, raw] of Object.entries(asRecord(value))) {
    const s = asString(raw);
    if (key && s) out[key] = s;
  }
  return out;
}

/** ISO 时间 → 毫秒；无法解析时视为 0（排序时沉底，且保持稳定） */
function timeOf(iso: string): number {
  const t = Date.parse(iso || '');
  return Number.isFinite(t) ? t : 0;
}

function hasOwn(record: Record<string, string>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

/* ------------------------------------------------------------------ 原始 JSON 读取 */

interface RawPicksFile {
  meta?: unknown;
  picks?: unknown;
}

const RAW_FILE = picksData as unknown as RawPicksFile;
const RAW_META = asRecord(RAW_FILE.meta);
const RAW_PICKS: unknown[] = Array.isArray(RAW_FILE.picks) ? RAW_FILE.picks : [];

const CATEGORY_LABELS = asStringMap(RAW_META.categoryLabels);
const LANGUAGE_LABELS: Record<string, string> = { ...DEFAULT_LANGUAGE_LABELS, ...asStringMap(RAW_META.languageLabels) };
const FORMAT_LABELS: Record<string, string> = { ...DEFAULT_FORMAT_LABELS, ...asStringMap(RAW_META.formatLabels) };
const META_SCRAPED_AT = asString(RAW_META.scrapedAt).trim();

function languageLabel(code: string): string {
  return hasOwn(LANGUAGE_LABELS, code) ? LANGUAGE_LABELS[code] : code;
}

function formatLabel(code: string): string {
  return hasOwn(FORMAT_LABELS, code) ? FORMAT_LABELS[code] : code;
}

/* ------------------------------------------------------------------ 规范化 */

function normalizeLanguage(value: unknown): '' | PickLanguage {
  const code = asString(value).trim().toLowerCase();
  return code === 'zh' || code === 'en' ? code : '';
}

function normalizeFormat(value: unknown): '' | PickFormat {
  const code = asString(value).trim().toLowerCase();
  return code === 'article' || code === 'thread' || code === 'post' ? code : '';
}

function normalizeSort(value: unknown): PickSort {
  const code = asString(value).trim().toLowerCase();
  return code === 'popular' || code === 'bookmarks' ? code : 'latest';
}

function normalizePageSize(value: unknown): number {
  const n = asNumber(value);
  if (n <= 0) return DEFAULT_PAGE_SIZE;
  return Math.min(MAX_PAGE_SIZE, Math.max(MIN_PAGE_SIZE, Math.trunc(n)));
}

function normalizePick(raw: Record<string, unknown>): PickItem {
  const authorRaw = asRecord(raw.author);
  const metricsRaw = asRecord(raw.metrics);

  const category = asString(raw.category).trim() || 'uncategorized';
  const rawLanguage = asString(raw.language).trim().toLowerCase();
  const language: PickLanguage = rawLanguage === 'en' ? 'en' : 'zh';
  const rawFormat = asString(raw.contentFormat).trim().toLowerCase();
  const contentFormat: PickFormat = rawFormat === 'thread' ? 'thread' : rawFormat === 'post' ? 'post' : 'article';

  const toc: PickTocItem[] = [];
  if (Array.isArray(raw.toc)) {
    for (const entry of raw.toc) {
      const rec = asRecord(entry);
      toc.push({ id: asString(rec.id).trim(), text: asString(rec.text).trim(), level: Math.trunc(asNumber(rec.level)) });
    }
  }

  const seenTags = new Set<string>();
  const tags = asStringList(raw.tags).filter((tag) => {
    const key = tag.toLowerCase();
    if (seenTags.has(key)) return false;
    seenTags.add(key);
    return true;
  });

  const publishedAt = asString(raw.publishedAt).trim();
  const modifiedAt = asString(raw.modifiedAt).trim() || publishedAt;
  const cover = asString(raw.coverImageUrl).trim();
  const slug = asString(raw.slug).trim();

  return {
    id: asString(raw.id).trim() || slug,
    tweetId: asString(raw.tweetId).trim(),
    slug,
    sourceUrl: asString(raw.sourceUrl).trim(),
    language,
    contentFormat,
    category,
    categoryLabel: CATEGORY_LABELS[category] || asString(raw.categoryLabel).trim() || category,
    title: asString(raw.title).trim(),
    summary: asString(raw.summary).trim(),
    keyPoints: asStringList(raw.keyPoints),
    takeaways: asStringList(raw.takeaways),
    tags,
    mediaUrls: asStringList(raw.mediaUrls),
    coverImageUrl: cover || null,
    metrics: {
      likes: asCount(metricsRaw.likes),
      retweets: asCount(metricsRaw.retweets),
      replies: asCount(metricsRaw.replies),
      bookmarks: asCount(metricsRaw.bookmarks),
      views: asCount(metricsRaw.views),
    },
    featured: asBoolean(raw.featured),
    publishedAt: publishedAt || modifiedAt,
    modifiedAt: modifiedAt || publishedAt,
    author: {
      handle: asString(authorRaw.handle).trim(),
      displayName: asString(authorRaw.displayName).trim() || asString(authorRaw.handle).trim(),
      bio: asString(authorRaw.bio).trim(),
      profileUrl: asString(authorRaw.profileUrl).trim(),
      followersCount: asCount(authorRaw.followersCount),
      isVerified: asBoolean(authorRaw.isVerified) || asBoolean(authorRaw.verified),
    },
    readingMinutes: asCount(raw.readingMinutes),
    charCount: asCount(raw.charCount),
    readingHtml: typeof raw.readingHtml === 'string' ? raw.readingHtml : '',
    originalText: typeof raw.originalText === 'string' ? raw.originalText : '',
    toc,
    relatedSlugs: asStringList(raw.relatedSlugs),
  };
}

/* ------------------------------------------------------------------ 索引（惰性构建） */

let cachedPicks: PickItem[] | null = null;

/** 全部精选，按 publishedAt 降序稳定排序（同分保持 JSON 原始顺序） */
function sortedPicks(): PickItem[] {
  if (!cachedPicks) {
    const seen = new Set<string>();
    const list: PickItem[] = [];
    for (const entry of RAW_PICKS) {
      if (entry === null || typeof entry !== 'object') continue;
      const pick = normalizePick(asRecord(entry));
      if (!pick.slug || seen.has(pick.slug)) continue;
      seen.add(pick.slug);
      list.push(pick);
    }
    cachedPicks = list
      .map((pick, index) => ({ pick, index }))
      .sort((a, b) => {
        const diff = timeOf(b.pick.publishedAt) - timeOf(a.pick.publishedAt);
        return diff !== 0 ? diff : a.index - b.index;
      })
      .map((entry) => entry.pick);
  }
  return cachedPicks;
}

/** 返回副本，避免调用方排序/修改时污染模块级索引 */
export function allPicks(): PickItem[] {
  return sortedPicks().slice();
}

export function getPickBySlug(slug: string): PickItem | null {
  const key = (slug || '').trim();
  if (!key) return null;
  return sortedPicks().find((pick) => pick.slug === key) ?? null;
}

/* ------------------------------------------------------------------ 索引门禁（SEO） */

/**
 * 详情页索引门禁：决定哪些精选页允许被搜索引擎索引并进入 sitemap。
 * 规则、首批名单与扩批方法见 docs/picks-seo-indexing.md。
 *   - thin：精读正文字数 < PICK_INDEX_MIN_CHARS → noindex,follow，不进 sitemap
 *   - batch-pending：过字数门禁但不在首批名单 → noindex,follow，不进 sitemap（样本 gate 通过后扩批）
 *   - index：过字数门禁且在首批名单 → 可索引，进 sitemap
 * 字数下限是 engineering_added 的操作化建议值（非来源阈值）。首批名单按「落地页热读位里过门禁的
 * 5 篇 + 每个分类过门禁里排最前的 1 篇 + 长帖串联形式 1 篇」选出，覆盖 6 个分类 / 中英双语 / 3 种形式。
 */
export const PICK_INDEX_MIN_CHARS = 1500;

/**
 * 首批可索引样本（10 篇）。样本 gate 通过（见 docs/picks-seo-indexing.md §4）后改成 null，
 * 即对全部过字数门禁的精选开放索引。
 */
export const PICK_INDEX_BATCH: ReadonlySet<string> | null = new Set<string>([
  // 落地页「编辑热读」位里过门禁的 5 篇（已是站内入口）
  'lievancool-affiliate-site-google-ads-6-steps-25495390',
  'ethanplusai-14336263',
  'tibo_maker-saas-growth-playbook-0-to-200k-mrr-07159730',
  'addyosmani-96353512',
  'addyosmani-04760171',
  // 每个分类过门禁里排最前的 1 篇
  'axu_ai-saas-template-117k-recap-07922803',
  'lievancool-ai-monetization-five-paths-review-10294689',
  'aq37377-78357066',
  'guojifanbill-36411965',
  // 长帖串联形式 1 篇（三种形式全覆盖）
  'stringers_cn-40219060',
]);

export type PickIndexState = 'index' | 'batch-pending' | 'thin';

export function pickIndexState(pick: PickItem): PickIndexState {
  if ((pick.charCount || 0) < PICK_INDEX_MIN_CHARS) return 'thin';
  if (PICK_INDEX_BATCH === null || PICK_INDEX_BATCH.has(pick.slug)) return 'index';
  return 'batch-pending';
}

export function isPickIndexable(pick: PickItem): boolean {
  return pickIndexState(pick) === 'index';
}

/** 可索引精选（与 allPicks() 同序，publishedAt 降序）；sitemap 与落地页热读位使用 */
export function indexablePicks(): PickItem[] {
  return sortedPicks().filter(isPickIndexable);
}

/* ------------------------------------------------------------------ 检索 / 排序 / 分页 */

function searchHaystack(pick: PickItem): string {
  return [
    pick.title,
    pick.summary,
    ...pick.keyPoints,
    ...pick.takeaways,
    ...pick.tags,
    pick.author.displayName,
    pick.author.handle,
    pick.categoryLabel,
  ]
    .join('\n')
    .toLowerCase();
}

/** 互动分：点赞 + 收藏×2 + 转发 */
function popularityScore(pick: PickItem): number {
  return pick.metrics.likes + pick.metrics.bookmarks * 2 + pick.metrics.retweets;
}

function sortPicks(picks: PickItem[], sort: PickSort): PickItem[] {
  if (sort === 'latest') return picks;
  const indexed = picks.map((pick, index) => ({ pick, index }));
  if (sort === 'popular') {
    indexed.sort((a, b) => popularityScore(b.pick) - popularityScore(a.pick) || a.index - b.index);
  } else {
    indexed.sort((a, b) => b.pick.metrics.bookmarks - a.pick.metrics.bookmarks || a.index - b.index);
  }
  return indexed.map((entry) => entry.pick);
}

export function listPicks(query: PickListInput = {}): PickListResult {
  const stats = pickStats();

  const q = (query.q ?? '').trim().slice(0, MAX_Q_LENGTH);
  const needle = q.toLowerCase();

  const rawCategory = (query.category ?? '').trim();
  const category = rawCategory && stats.categories.some((c) => c.code === rawCategory) ? rawCategory : '';
  const language = normalizeLanguage(query.language);
  const format = normalizeFormat(query.format);
  const sort = normalizeSort(query.sort);
  const pageSize = normalizePageSize(query.pageSize);

  let filtered = sortedPicks().filter(
    (pick) =>
      (!category || pick.category === category) &&
      (!language || pick.language === language) &&
      (!format || pick.contentFormat === format),
  );
  if (needle) filtered = filtered.filter((pick) => searchHaystack(pick).includes(needle));

  const sorted = sortPicks(filtered, sort);
  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const requested = typeof query.page === 'number' && Number.isFinite(query.page) ? Math.trunc(query.page) : 1;
  const page = Math.min(totalPages, Math.max(1, requested));

  const start = (page - 1) * pageSize;

  return {
    items: sorted.slice(start, start + pageSize),
    total,
    page,
    totalPages,
    pageSize,
    query: { q, category, language, format, sort },
  };
}

/* ------------------------------------------------------------------ 统计 */

let cachedStats: PickStats | null = null;

function authorKey(author: PickAuthor): string {
  return (author.handle || author.displayName).trim().toLowerCase();
}

function languageOrder(code: string): number {
  return code === 'zh' ? 0 : code === 'en' ? 1 : 2;
}

function formatOrder(code: string): number {
  return code === 'article' ? 0 : code === 'thread' ? 1 : code === 'post' ? 2 : 3;
}

function countBy<T extends { count: number }>(map: Map<string, T>, key: string, create: () => T): void {
  const current = map.get(key) ?? create();
  current.count += 1;
  map.set(key, current);
}

export function pickStats(): PickStats {
  if (cachedStats) return cachedStats;

  const picks = sortedPicks();
  const authorKeys = new Set<string>();
  const categoryMap = new Map<string, PickFacet>();
  const languageMap = new Map<string, PickFacet>();
  const formatMap = new Map<string, PickFacet>();
  const tagMap = new Map<string, PickTagCount>();
  const authorMap = new Map<string, PickAuthorStat>();
  let latestStamp = '';

  for (const pick of picks) {
    const key = authorKey(pick.author);
    if (key) authorKeys.add(key);

    countBy(categoryMap, pick.category, () => ({ code: pick.category, label: pick.categoryLabel || pick.category, count: 0 }));
    countBy(languageMap, pick.language, () => ({ code: pick.language, label: languageLabel(pick.language), count: 0 }));
    countBy(formatMap, pick.contentFormat, () => ({
      code: pick.contentFormat,
      label: formatLabel(pick.contentFormat),
      count: 0,
    }));

    for (const tag of pick.tags) {
      const tagKey = tag.toLowerCase();
      const entry = tagMap.get(tagKey) ?? { name: tag, count: 0 };
      entry.count += 1;
      tagMap.set(tagKey, entry);
    }

    const authorStatKey = key || `~${pick.slug}`;
    const authorStat = authorMap.get(authorStatKey) ?? {
      name: pick.author.displayName || pick.author.handle,
      handle: pick.author.handle,
      count: 0,
      likes: 0,
      profileUrl: pick.author.profileUrl,
    };
    authorStat.count += 1;
    authorStat.likes += pick.metrics.likes;
    if (!authorStat.profileUrl && pick.author.profileUrl) authorStat.profileUrl = pick.author.profileUrl;
    authorMap.set(authorStatKey, authorStat);

    const stamp = pick.modifiedAt || pick.publishedAt;
    if (stamp && (!latestStamp || timeOf(stamp) > timeOf(latestStamp))) latestStamp = stamp;
  }

  cachedStats = {
    total: picks.length,
    authorCount: authorKeys.size,
    categories: [...categoryMap.values()].sort((a, b) => b.count - a.count || a.code.localeCompare(b.code)),
    languages: [...languageMap.values()].sort((a, b) => languageOrder(a.code) - languageOrder(b.code) || b.count - a.count),
    formats: [...formatMap.values()].sort((a, b) => formatOrder(a.code) - formatOrder(b.code) || b.count - a.count),
    topTags: [...tagMap.values()]
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'))
      .slice(0, TOP_TAG_LIMIT),
    topAuthors: [...authorMap.values()]
      .sort((a, b) => b.count - a.count || b.likes - a.likes || a.name.localeCompare(b.name, 'zh-CN'))
      .slice(0, TOP_AUTHOR_LIMIT),
    updatedAt: META_SCRAPED_AT || latestStamp,
  };
  return cachedStats;
}

/* ------------------------------------------------------------------ 正文清洗 */

const PICK_BODY_TAGS = [
  'h2', 'h3', 'h4',
  'p', 'ul', 'ol', 'li', 'strong', 'b', 'em', 'i', 'blockquote',
  'a', 'img', 'figure', 'figcaption',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'hr', 'br', 'code', 'pre', 'span',
];

const SAFE_HREF_RE = /^(https?:\/\/|mailto:|\/(?!\/)|#)/i;
const LANGUAGE_CLASS_RE = /^language-[a-z0-9_+#.-]+$/i;

const PICK_BODY_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: PICK_BODY_TAGS,
  allowedAttributes: {
    h2: ['id'],
    h3: ['id'],
    h4: ['id'],
    a: ['href', 'title', 'target', 'rel'],
    img: ['src', 'alt', 'title', 'loading', 'decoding'],
    th: ['colspan', 'rowspan'],
    td: ['colspan', 'rowspan'],
    code: ['class'],
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: { img: ['https'] },
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  transformTags: {
    // 外链强制新窗口 + noopener noreferrer nofollow；没有可用地址的 <a> 降级为 <span>（保留文字）
    a: (tagName, attribs) => {
      const href = (attribs.href || '').trim();
      if (!href || !SAFE_HREF_RE.test(href)) return { tagName: 'span', attribs: {} };
      const next: Record<string, string> = { href };
      if (attribs.title) next.title = attribs.title;
      if (/^https?:\/\//i.test(href)) {
        next.target = '_blank';
        next.rel = 'noopener noreferrer nofollow';
      }
      return { tagName, attribs: next };
    },
    // 图片只保留 https 地址 + 替代文字，并强制懒加载
    img: (tagName, attribs) => {
      const src = (attribs.src || '').trim();
      const next: Record<string, string> = { alt: attribs.alt || '', loading: 'lazy', decoding: 'async' };
      if (src) next.src = src;
      if (attribs.title) next.title = attribs.title;
      return { tagName, attribs: next };
    },
    // 代码块只保留 language-* 类名
    code: (tagName, attribs) => {
      const classes = (attribs.class || '').split(/\s+/).filter((name) => LANGUAGE_CLASS_RE.test(name));
      const next: Record<string, string> = {};
      if (classes.length) next.class = classes[0];
      return { tagName, attribs: next };
    },
  },
  // 被剥掉 src（非 https）的图片直接移除，避免留下空 <img>
  exclusiveFilter: (frame) => frame.tag === 'img' && !/^https:\/\//i.test((frame.attribs.src || '').trim()),
};

const bodyHtmlCache = new Map<string, string>();

/**
 * 清洗后的正文 HTML（可信输出，可直接插入视图）。
 * 按 slug 记忆化；清洗结果为空时回退为摘要段落。
 */
export function getPickBodyHtml(pick: PickItem): string {
  const cached = bodyHtmlCache.get(pick.slug);
  if (cached !== undefined) return cached;

  let html = '';
  const source = pick.readingHtml || '';
  if (source.trim()) {
    try {
      html = sanitizeHtml(source, PICK_BODY_OPTIONS).trim();
    } catch {
      html = '';
    }
  }
  const result = html || `<p>${e(pick.summary)}</p>`;
  bodyHtmlCache.set(pick.slug, result);
  return result;
}

/* ------------------------------------------------------------------ 目录 */

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ldquo: '\u201c',
  rdquo: '\u201d',
  lsquo: '\u2018',
  rsquo: '\u2019',
  mdash: '\u2014',
  ndash: '\u2013',
  hellip: '\u2026',
  middot: '\u00b7',
  times: '\u00d7',
  copy: '\u00a9',
};

function decodeEntities(text: string): string {
  return text.replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g, (match, body: string) => {
    if (body.charAt(0) === '#') {
      const isHex = body.charAt(1) === 'x' || body.charAt(1) === 'X';
      const code = Number.parseInt(body.slice(isHex ? 2 : 1), isHex ? 16 : 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return match;
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    }
    const named = NAMED_ENTITIES[body.toLowerCase()];
    return named !== undefined ? named : match;
  });
}

function isUsableAnchorId(id: string): boolean {
  return !!id && !/[\s"'<>]/.test(id);
}

const HEADING_RE = /<h([23])\b([^>]*)>([\s\S]*?)<\/h\1\s*>/gi;
const ID_ATTR_RE = /\bid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;

function extractTocFromHtml(html: string): PickTocItem[] {
  const out: PickTocItem[] = [];
  HEADING_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while (out.length < TOC_LIMIT && (match = HEADING_RE.exec(html)) !== null) {
    const level = Number(match[1]);
    if (level !== 2 && level !== 3) continue;
    const idMatch = ID_ATTR_RE.exec(match[2] || '');
    const id = (idMatch ? idMatch[1] ?? idMatch[2] ?? idMatch[3] ?? '' : '').trim();
    const text = decodeEntities((match[3] || '').replace(/<[^>]*>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
    if (!isUsableAnchorId(id) || !text) continue;
    out.push({ id, text, level });
  }
  return out;
}

const ANY_ID_ATTR_RE = /\sid\s*=\s*"([^"]*)"/g;

/** 清洗后正文里真实存在的锚点 id（实体已解码，便于与 JSON 里的 toc.id 对齐） */
function collectAnchorIds(html: string): Set<string> {
  const ids = new Set<string>();
  ANY_ID_ATTR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ANY_ID_ATTR_RE.exec(html)) !== null) {
    const id = decodeEntities(match[1] || '').trim();
    if (id) ids.add(id);
  }
  return ids;
}

/**
 * 目录：优先使用数据里的 toc（仅 level 2/3、id 非空，且该 id 必须真实存在于清洗后的正文里，
 * 否则锚点会指向不存在的标题）；数据 toc 不可用时从正文 HTML 提取 h2/h3。最多 14 项。
 */
export function pickToc(pick: PickItem): PickTocItem[] {
  const bodyHtml = getPickBodyHtml(pick);
  const anchorIds = collectAnchorIds(bodyHtml);
  const declared: PickTocItem[] = [];
  for (const item of pick.toc) {
    const id = item.id.trim();
    const text = item.text.trim();
    const level = Math.trunc(item.level);
    if (!text || (level !== 2 && level !== 3) || !isUsableAnchorId(id)) continue;
    if (!anchorIds.has(id)) continue;
    declared.push({ id, text, level });
    if (declared.length >= TOC_LIMIT) break;
  }
  if (declared.length) return declared;
  return extractTocFromHtml(bodyHtml);
}

/* ------------------------------------------------------------------ 相关阅读 / 上下篇 */

function sameAuthor(a: PickAuthor, b: PickAuthor): boolean {
  const left = authorKey(a);
  const right = authorKey(b);
  return !!left && left === right;
}

/**
 * 相关阅读：共享分类 +5，每个共同标签 +2，同作者 +3，同语言 +1；
 * 同分按 publishedAt 降序；不足 limit 时用最新的其他文章补齐；结果去重且排除自身。
 */
export function relatedPicks(pick: PickItem, limit = RELATED_DEFAULT_LIMIT): PickItem[] {
  const max = Math.max(0, Math.min(12, Math.trunc(Number.isFinite(limit) ? limit : RELATED_DEFAULT_LIMIT)));
  if (max === 0) return [];

  const pool = sortedPicks().filter((candidate) => candidate.slug !== pick.slug);
  const myTags = new Set(pick.tags.map((tag) => tag.toLowerCase()));

  const scored = pool.map((candidate, index) => {
    let score = 0;
    if (candidate.category === pick.category) score += 5;
    if (myTags.size) {
      let shared = 0;
      for (const tag of candidate.tags) if (myTags.has(tag.toLowerCase())) shared += 1;
      score += shared * 2;
    }
    if (sameAuthor(candidate.author, pick.author)) score += 3;
    if (candidate.language === pick.language) score += 1;
    return { candidate, score, index };
  });

  // pool 本身按 publishedAt 降序，index 即「同分时的发布时间降序」
  scored.sort((a, b) => b.score - a.score || a.index - b.index);

  const picked: PickItem[] = [];
  const chosen = new Set<string>();
  for (const entry of scored) {
    if (picked.length >= max) break;
    if (entry.score <= 0) break;
    picked.push(entry.candidate);
    chosen.add(entry.candidate.slug);
  }
  if (picked.length < max) {
    for (const candidate of pool) {
      if (picked.length >= max) break;
      if (chosen.has(candidate.slug)) continue;
      chosen.add(candidate.slug);
      picked.push(candidate);
    }
  }
  return picked;
}

/**
 * 上下篇（在 allPicks 顺序里，即 publishedAt 降序）：
 *   prev = 更新的一篇（列表里更靠前）；next = 更旧的一篇（列表里更靠后）。
 */
export function adjacentPicks(slug: string): { prev: PickItem | null; next: PickItem | null } {
  const list = sortedPicks();
  const index = list.findIndex((pick) => pick.slug === slug);
  if (index < 0) return { prev: null, next: null };
  return {
    prev: index > 0 ? list[index - 1] : null,
    next: index < list.length - 1 ? list[index + 1] : null,
  };
}

/* ------------------------------------------------------------------ 展示工具 */

export function pickPath(slug: string): string {
  return `/picks/${encodeURIComponent(slug)}`;
}

/** YYYY/MM/DD（固定 UTC，避免不同时区渲染出不同日期）；无法解析时返回空串 */
export function formatPickDate(iso: string, _locale: string = 'zh-CN'): string {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return '';
  const d = new Date(t);
  const year = String(d.getUTCFullYear()).padStart(4, '0');
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}/${month}/${day}`;
}

let compactFormatter: Intl.NumberFormat | null = null;

function trimZero(value: number): string {
  const fixed = value.toFixed(1);
  return fixed.endsWith('.0') ? fixed.slice(0, -2) : fixed;
}

/** 互动数字的紧凑展示：优先 Intl（zh-CN compact），运行时不支持时退回 K/M 风格 */
export function formatPickCount(n: number): string {
  const value = typeof n === 'number' && Number.isFinite(n) ? Math.max(0, n) : 0;
  try {
    if (!compactFormatter) {
      compactFormatter = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 });
    }
    return compactFormatter.format(value);
  } catch {
    if (value >= 100_000_000) return `${trimZero(value / 100_000_000)}亿`;
    if (value >= 10_000) return `${trimZero(value / 10_000)}万`;
    if (value >= 1_000) return `${trimZero(value / 1_000)}K`;
    return String(Math.round(value));
  }
}

/** 取名字的首字符并大写（中文 / 英文 / 数字均可）；空名回退 '?' */
export function pickInitials(name: string): string {
  const first = Array.from((name || '').trim())[0];
  return first ? first.toUpperCase() : '?';
}
