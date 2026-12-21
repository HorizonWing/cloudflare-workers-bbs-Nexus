#!/usr/bin/env node
/**
 * 把采集器的完整原始快照（18MB+）裁剪成 Worker 可直接静态 import 的紧凑数据。
 *
 * 输入：research/dollardance-picks/dollardance-picks.raw.json
 * 输出：src/data/dollardance-picks.json
 *
 * 用法：
 *   node scripts/build-picks-data.mjs
 *   node scripts/build-picks-data.mjs --allow-partial   # 仅本地开发，缺失详情会跳过并提醒
 *
 * 完整性默认严格：83 个唯一 slug、详情 HTTP 200、标题/作者/正文非空，缺一条即失败。
 */
import { mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RAW_PATH = resolve(ROOT, 'research/dollardance-picks/dollardance-picks.raw.json');
const OUT_PATH = resolve(ROOT, 'src/data/dollardance-picks.json');
const EXPECTED_TOTAL = 83;
const allowPartial = process.argv.includes('--allow-partial');

function fail(message, details = []) {
  console.error(`✗ ${message}`);
  for (const line of details.slice(0, 20)) console.error(`  - ${line}`);
  if (details.length > 20) console.error(`  … 另有 ${details.length - 20} 条`);
  process.exit(1);
}

function s(value, fallback = '') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function n(value, fallback = 0) {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) && num >= 0 ? Math.round(num) : fallback;
}

function bool(value) {
  return value === true || value === 1 || value === 'true';
}

function strings(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    const text = s(item);
    if (text && !out.includes(text)) out.push(text);
  }
  return out;
}

function safeHttpsUrl(value) {
  const raw = s(value);
  if (!raw) return '';
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' ? u.toString() : '';
  } catch {
    return '';
  }
}

function mergeUnique(...lists) {
  const out = [];
  for (const list of lists) {
    for (const item of strings(list)) if (!out.includes(item)) out.push(item);
  }
  return out;
}

/**
 * 原帖里的相对路径图片（如 `![](./chart.png)`）在采集页会被解析成采集站域名下的地址，
 * 并不是真实配图：还原为原帖写法（<code>./chart.png</code>），不外链采集站的资源。
 */
const SOURCE_SITE_IMAGE_RE = /<img\b[^>]*\ssrc="https:\/\/dollardance\.app(\/[^"\s>]*)?"[^>]*>/gi;
let sourceSiteImages = 0;

function restoreSourceSiteImages(html) {
  return html.replace(SOURCE_SITE_IMAGE_RE, (_match, path) => {
    sourceSiteImages += 1;
    return path ? `<code>.${path}</code>` : '';
  });
}

const raw = JSON.parse(readFileSync(RAW_PATH, 'utf8'));
if (!raw || !Array.isArray(raw.items)) fail('原始快照缺少 items[]');

const seen = new Set();
const missing = [];
const picks = [];
const categoryLabels = {};
const languageLabels = {};
const formatLabels = {};
let originalEmpty = 0;
let readingEmpty = 0;
let tocEmpty = 0;
let totalReadingBytes = 0;

for (const entry of raw.items) {
  const list = entry?.list || {};
  const detail = entry?.detail || null;
  const slug = s(list.slug || detail?.slug);
  if (!slug) {
    missing.push(`position ${entry?.position ?? '?'}: 缺少 slug`);
    continue;
  }
  if (seen.has(slug)) {
    missing.push(`${slug}: slug 重复`);
    continue;
  }
  seen.add(slug);

  if (!detail || detail.httpStatus !== 200) {
    missing.push(`${slug}: 详情未成功抓取`);
    if (allowPartial) continue;
    continue;
  }

  const loader = detail.rawLoader || {};
  const summary = detail.summary || {};
  const authorRaw = detail.author || {};
  const metricsRaw = detail.metrics || {};
  const readingRaw = detail.reading || {};
  const originalRaw = detail.original || {};
  const categoryCode = s(list.categoryCode || detail.category?.code || loader.category);
  const categoryLabel = s(list.category || detail.category?.label || categoryCode);
  const languageCode = s(list.languageCode || detail.language?.code || loader.language);
  const languageLabelValue = s(list.language || detail.language?.label || languageCode);
  const formatCode = s(list.formatCode || detail.format?.code || loader.contentFormat);
  const formatLabelValue = s(list.format || detail.format?.label || formatCode);

  const title = s(list.title) || s(detail.title) || s(loader.titleZh);
  const readingHtml = restoreSourceSiteImages(s(readingRaw.html) || s(loader.renderedReadingHtml));
  const originalText = s(originalRaw.text) || s(loader.originalText);
  const authorName = s(list.authorName) || s(authorRaw.displayName) || s(loader.author?.displayName);
  if (!title || !authorName || !readingHtml) {
    const reasons = [!title && '标题', !authorName && '作者', !readingHtml && '精读正文'].filter(Boolean);
    missing.push(`${slug}: 缺少${reasons.join('、')}`);
    if (allowPartial) continue;
    continue;
  }

  if (!originalText) originalEmpty += 1;
  if (!readingHtml) readingEmpty += 1;
  totalReadingBytes += Buffer.byteLength(readingHtml, 'utf8');

  const tocSource = Array.isArray(readingRaw.toc) && readingRaw.toc.length ? readingRaw.toc : loader.toc;
  const toc = (Array.isArray(tocSource) ? tocSource : [])
    .map((item) => ({
      id: s(item?.id),
      text: s(item?.text),
      level: n(item?.level, 2),
    }))
    .filter((item) => item.id && item.text && (item.level === 2 || item.level === 3))
    .slice(0, 20);
  if (!toc.length) tocEmpty += 1;

  const publishedAt = s(detail.publishedAt) || s(detail.jsonLdDatePublished) || s(list.publishedAt) || s(loader.tweetPublishedAtIso);
  const modifiedAt = s(detail.dateModified) || s(detail.createdAtIso) || s(loader.updatedAtIso) || publishedAt;
  const charCount = n(detail.wordCount, n(readingRaw.textLength, 0));
  const readingMinutes = Math.max(
    1,
    n(detail.readingMinutes, n(readingRaw.readTimeMinutes, Math.round(charCount / 500))) || 1,
  );

  const relatedSlugs = strings(
    detail.related?.domRelatedPicksSlugs ||
      detail.related?.relatedPicksSlugs ||
      loader.relatedPicks?.map((item) => item?.slug),
  ).filter((slugValue) => slugValue !== slug);

  const likes = n(metricsRaw.likes, n(list.likes));
  const retweets = n(metricsRaw.retweets, n(list.reposts));
  const replies = n(metricsRaw.replies, n(list.replies));
  const bookmarks = n(metricsRaw.bookmarks, n(list.bookmarks));
  const views = n(metricsRaw.views, n(list.views));

  if (categoryCode) categoryLabels[categoryCode] = categoryLabel;
  if (languageCode) languageLabels[languageCode] = languageLabelValue;
  if (formatCode) formatLabels[formatCode] = formatLabelValue;

  picks.push({
    id: s(list.api?.id) || s(loader.id) || slug,
    tweetId: s(list.tweetId) || s(detail.tweetId) || s(loader.tweetId),
    slug,
    sourceUrl: safeHttpsUrl(list.originalPostUrl || detail.originalPostUrl || loader.sourceUrl),
    language: languageCode,
    contentFormat: formatCode,
    category: categoryCode,
    categoryLabel,
    title,
    summary: s(summary.tldr) || s(list.summary) || s(detail.metaDescription) || s(loader.tldrZh),
    keyPoints: strings(summary.keyPoints).length ? strings(summary.keyPoints) : strings(list.bullets),
    takeaways: strings(summary.takeaways),
    tags: mergeUnique(detail.tags, list.tags),
    mediaUrls: mergeUnique(detail.mediaUrls, list.apiMediaUrls).filter((url) => safeHttpsUrl(url)),
    coverImageUrl: safeHttpsUrl(detail.coverImageUrl) || null,
    metrics: { likes, retweets, replies, bookmarks, views },
    featured: bool(detail.featured) || bool(list.featured),
    publishedAt,
    modifiedAt,
    author: {
      handle: s(authorRaw.handle) || s(list.authorHandle),
      displayName: authorName,
      bio: s(authorRaw.bio) || s(list.authorBio),
      profileUrl: safeHttpsUrl(authorRaw.profileUrl || list.authorUrl || loader.author?.profileUrl),
      followersCount: n(authorRaw.followersCount, n(list.authorFollowersCount)),
      isVerified: bool(authorRaw.isVerified) || bool(list.authorIsVerified),
    },
    readingMinutes,
    charCount,
    readingHtml,
    originalText,
    toc,
    relatedSlugs,
  });
}

if (picks.length !== EXPECTED_TOTAL) {
  if (!allowPartial) {
    fail(`详情不完整：仅 ${picks.length}/${EXPECTED_TOTAL} 条可用`, missing);
  }
  console.warn(`! --allow-partial：仅写入 ${picks.length}/${EXPECTED_TOTAL} 条，缺失 ${missing.length} 条（仅用于本地开发）`);
  for (const line of missing.slice(0, 30)) console.warn(`  - ${line}`);
} else if (missing.length) {
  fail(`条目数正确但校验有异常`, missing);
}

if (picks.length === 0) fail('没有可写入的 picks');

const meta = {
  scrapedAt: s(raw.scrapedAt),
  total: picks.length,
  categoryLabels: Object.fromEntries(Object.entries(categoryLabels).sort(([a], [b]) => a.localeCompare(b))),
  languageLabels: Object.fromEntries(Object.entries(languageLabels).sort(([a], [b]) => a.localeCompare(b))),
  formatLabels: Object.fromEntries(Object.entries(formatLabels).sort(([a], [b]) => a.localeCompare(b))),
};

const lines = picks.map((pick) => JSON.stringify(pick));
const output = `{"meta":${JSON.stringify(meta)},"picks":[\n${lines.join(',\n')}\n]}\n`;
mkdirSync(dirname(OUT_PATH), { recursive: true });
writeFileSync(OUT_PATH, output, 'utf8');

const sizeKb = (statSync(OUT_PATH).size / 1024).toFixed(1);
const catCount = {};
const langCount = {};
const formatCount = {};
for (const pick of picks) {
  catCount[pick.categoryLabel] = (catCount[pick.categoryLabel] || 0) + 1;
  langCount[pick.language] = (langCount[pick.language] || 0) + 1;
  formatCount[pick.contentFormat] = (formatCount[pick.contentFormat] || 0) + 1;
}
console.log(`✓ wrote ${OUT_PATH} (${sizeKb} KB, ${picks.length} picks)`);
console.log(`  readingHtml bytes: ${(totalReadingBytes / 1024).toFixed(1)} KB`);
console.log(`  categories: ${JSON.stringify(catCount)}`);
console.log(`  languages: ${JSON.stringify(langCount)}`);
console.log(`  formats: ${JSON.stringify(formatCount)}`);
console.log(`  quality: originalText missing=${originalEmpty}, readingHtml missing=${readingEmpty}, toc empty=${tocEmpty}`);
console.log(`  source-site images restored: ${sourceSiteImages}`);
