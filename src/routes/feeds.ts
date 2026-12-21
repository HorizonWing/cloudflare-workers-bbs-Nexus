import type { Ctx } from '../types';
import { get } from '../router';
import {
  listFeedTopics,
  listTopics,
  topicsByTag,
  visibleCategories,
  type FeedTopicRow,
  type TopicRow,
} from '../lib/db';
import { categoryName, siteTagline } from '../lib/i18n';
import { topicPath } from '../lib/utils';
import { indexablePicks, pickPath } from '../lib/picks';

function xmlEscape(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

interface FeedInfo {
  /** 频道标题，例如「Nexus」或「Nexus · 技术分享」 */
  title: string;
  /** 频道描述 */
  description: string;
  /** 当前 feed 自身的路径；另一个格式的路径由它推导，用于互相声明 */
  selfPath: string;
  /** 对应的网页路径 */
  linkPath: string;
  /** 另一个格式的 feed 路径（RSS ↔ Atom） */
  alternatePath: string;
}

const FEED_CACHE = 'public, max-age=300';

function feedResponse(body: string, kind: 'rss' | 'atom'): Response {
  return new Response(body, {
    headers: {
      'content-type': kind === 'rss' ? 'application/rss+xml; charset=utf-8' : 'application/atom+xml; charset=utf-8',
      'cache-control': FEED_CACHE,
    },
  });
}

function rss(items: TopicRow[], info: FeedInfo, origin: string, locale: string): string {
  const entries = items
    .map(
      (t) => `    <item>
      <title>${xmlEscape(t.title)}</title>
      <link>${origin}${topicPath(t)}</link>
      <guid isPermaLink="true">${origin}${topicPath(t)}</guid>
      <pubDate>${new Date(t.created_at).toUTCString()}</pubDate>
      <description>${xmlEscape(t.excerpt || '')}</description>
      <author>${xmlEscape(t.author_name)}</author>
      <category>${xmlEscape(categoryName({ name: t.category_name, name_en: t.category_name_en }, locale as 'zh-CN'))}</category>
    </item>`,
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${xmlEscape(info.title)}</title>
    <link>${origin}${info.linkPath}</link>
    <atom:link href="${origin}${info.selfPath}" rel="self" type="application/rss+xml" />
    <atom:link href="${origin}${info.alternatePath}" rel="alternate" type="application/atom+xml" />
    <description>${xmlEscape(info.description)}</description>
    <language>${locale}</language>
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${entries}
  </channel>
</rss>`;
}

function atom(items: FeedTopicRow[], info: FeedInfo, origin: string, locale: string): string {
  const latest = items.length ? Math.max(...items.map((t) => t.last_post_at)) : Date.now();
  const entries = items
    .map(
      (t) => `  <entry>
    <title>${xmlEscape(t.title)}</title>
    <link href="${origin}${topicPath(t)}" />
    <id>${origin}${topicPath(t)}</id>
    <published>${new Date(t.created_at).toISOString()}</published>
    <updated>${new Date(t.last_post_at).toISOString()}</updated>
    <author><name>${xmlEscape(t.author_name)}</name><uri>${origin}/u/${encodeURIComponent(t.author_username)}</uri></author>
    <summary type="text">${xmlEscape(t.excerpt || '')}</summary>${
      // 有正文就给全文；超过 20k 字符的极长帖交给读者点进原文，避免 feed 变成几 MB
      t.opening_content && t.opening_content.length <= 20000
        ? `
    <content type="text">${xmlEscape(t.opening_content)}</content>`
        : ''
    }
  </entry>`,
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="${locale}">
  <title>${xmlEscape(info.title)}</title>
  <subtitle>${xmlEscape(info.description)}</subtitle>
  <link href="${origin}${info.linkPath}" rel="alternate" />
  <link href="${origin}${info.selfPath}" rel="self" />
  <link href="${origin}${info.alternatePath}" rel="alternate" type="application/rss+xml" />
  <id>${origin}${info.linkPath}</id>
  <updated>${new Date(latest).toISOString()}</updated>
  <generator uri="${origin}">cf-bbs</generator>
${entries}
</feed>`;
}

function renderFeed(kind: 'rss' | 'atom', items: any[], info: FeedInfo, ctx: Ctx): Response {
  const body = kind === 'rss' ? rss(items, info, ctx.url.origin, ctx.locale) : atom(items, info, ctx.url.origin, ctx.locale);
  return feedResponse(body, kind);
}

/* ------------------------------------------------------------------ 全站 */

function siteInfo(ctx: Ctx, kind: 'rss' | 'atom'): FeedInfo {
  return {
    title: ctx.siteName,
    description: siteTagline(ctx),
    selfPath: `/feed.${kind === 'rss' ? 'xml' : 'atom'}`,
    alternatePath: `/feed.${kind === 'rss' ? 'atom' : 'xml'}`,
    linkPath: '/',
  };
}

async function siteFeed(ctx: Ctx, kind: 'rss' | 'atom'): Promise<Response> {
  const topics = await listFeedTopics(ctx.env, { limit: 30 });
  return renderFeed(kind, topics, siteInfo(ctx, kind), ctx);
}

get('/feed.xml', (ctx) => siteFeed(ctx, 'rss'));
get('/feed.atom', (ctx) => siteFeed(ctx, 'atom'));

/* ------------------------------------------------------------------ 分板块 */

async function categoryFeed(ctx: Ctx, kind: 'rss' | 'atom'): Promise<Response> {
  // feed 是匿名渠道：非公开板块与不存在同等处理
  const category = (await visibleCategories(ctx.env, null)).find((c) => c.slug === ctx.params.slug);
  if (!category) return new Response('Not Found', { status: 404 });

  const topics = await listFeedTopics(ctx.env, { categoryId: category.id, limit: 30 });
  const name = categoryName(category, ctx.locale);
  const info: FeedInfo = {
    title: `${ctx.siteName} · ${name}`,
    description: category.description || name,
    selfPath: `/c/${category.slug}/feed.${kind === 'rss' ? 'xml' : 'atom'}`,
    alternatePath: `/c/${category.slug}/feed.${kind === 'rss' ? 'atom' : 'xml'}`,
    linkPath: `/c/${category.slug}`,
  };
  return renderFeed(kind, topics, info, ctx);
}

get('/c/:slug/feed.xml', (ctx) => categoryFeed(ctx, 'rss'));
get('/c/:slug/feed.atom', (ctx) => categoryFeed(ctx, 'atom'));

/* ------------------------------------------------------------------ 分标签 */

async function tagFeed(ctx: Ctx, kind: 'rss' | 'atom'): Promise<Response> {
  const tag = (ctx.params.name || '').trim().slice(0, 40);
  if (!tag) return new Response('Not Found', { status: 404 });

  // 匿名渠道用严格口径：帖子自设档位也要生效，不能把受限帖子的标题送去站外
  const data = await topicsByTag(ctx.env, tag, 1, 30, null, 'strict');
  const encoded = encodeURIComponent(tag);
  const info: FeedInfo = {
    title: `${ctx.siteName} · #${tag}`,
    description: `#${tag}`,
    selfPath: `/tags/${encoded}/feed.${kind === 'rss' ? 'xml' : 'atom'}`,
    alternatePath: `/tags/${encoded}/feed.${kind === 'rss' ? 'atom' : 'xml'}`,
    linkPath: `/tags/${encoded}`,
  };
  return renderFeed(kind, data.topics, info, ctx);
}

get('/tags/:name/feed.xml', (ctx) => tagFeed(ctx, 'rss'));
get('/tags/:name/feed.atom', (ctx) => tagFeed(ctx, 'atom'));

/* ------------------------------------------------------------------ SEO 文件 */

get('/sitemap.xml', async (ctx) => {
  const origin = ctx.url.origin;
  const [categories, latest] = await Promise.all([
    // sitemap 是匿名公开文件：板块与主题都按匿名严格口径过滤
    visibleCategories(ctx.env, null),
    listTopics(ctx.env, { sort: 'latest', perPage: 500, viewer: null, scope: 'strict' }),
  ]);

  // 只收录近期主题里真正出现过的标签，避免为冷门/历史标签生成入口
  const tagSet = new Set<string>();
  for (const t of latest.topics) {
    for (const raw of (t.tags || '').split(',')) {
      const name = raw.trim();
      if (name) tagSet.add(name);
    }
  }

  const urls = [
    `<url><loc>${origin}</loc><changefreq>hourly</changefreq><priority>1.0</priority></url>`,
    `<url><loc>${origin}/picks</loc><changefreq>daily</changefreq><priority>0.9</priority></url>`,
    `<url><loc>${origin}/categories</loc><changefreq>weekly</changefreq><priority>0.6</priority></url>`,
    `<url><loc>${origin}/tags</loc><changefreq>daily</changefreq><priority>0.5</priority></url>`,
    `<url><loc>${origin}/about</loc><changefreq>monthly</changefreq><priority>0.3</priority></url>`,
    ...categories.map(
      (c) => `<url><loc>${origin}/c/${c.slug}</loc><changefreq>daily</changefreq><priority>0.7</priority></url>`,
    ),
    ...[...tagSet].sort().map(
      (tag) =>
        `<url><loc>${origin}/tags/${encodeURIComponent(tag)}</loc><changefreq>weekly</changefreq><priority>0.4</priority></url>`,
    ),
    ...latest.topics.map(
      (t) =>
        `<url><loc>${origin}${topicPath(t)}</loc><lastmod>${new Date(t.last_post_at).toISOString()}</lastmod><priority>0.8</priority></url>`,
    ),
    // 精选详情只放可索引的（lib/picks.ts 索引门禁：字数 + 首批样本名单），priority 低于论坛帖的 0.8，
    // 让原创帖优先；规则与扩批见 docs/picks-seo-indexing.md
    ...indexablePicks().map(
      (p) =>
        `<url><loc>${origin}${pickPath(p.slug)}</loc><lastmod>${new Date(p.modifiedAt || p.publishedAt).toISOString()}</lastmod><priority>0.6</priority></url>`,
    ),
  ];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>`;

  return new Response(xml, {
    headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=600' },
  });
});

// RFC 9116 security.txt。联系方式未确认前只指向 /about（Verified-Facts 门禁：不编造邮箱）
const securityTxt = [
  'Contact: https://linzhou.dev/about',
  'Preferred-Languages: zh-CN, en-US',
  'Expires: 2027-12-31T00:00:00.000Z',
].join('\n');
const securityTxtHeaders = { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=86400' };
get('/security.txt', () => new Response(securityTxt, { headers: securityTxtHeaders }));
get('/.well-known/security.txt', () => new Response(securityTxt, { headers: securityTxtHeaders }));

// ---------------------------------------------------------------------------
// 爬虫策略（用户指令：开启所有爬虫 bot 的访问权限）
//   - 所有搜索、AI 引用、AI 训练、SEO 工具爬虫一律 Allow（仅保留后台/私有路径的通用 Disallow）
//   - 不再有按 UA 区分的 Disallow: / 规则
// ---------------------------------------------------------------------------
// IndexNow 密钥（Bing/IndexNow 协议：密钥文件即所有权证明，可公开）
const INDEXNOW_KEY = 'cc9ab7dc8d9adbf54697f3c50c04132d';

get('/robots.txt', (ctx) => {
  const body = `# 所有爬虫（搜索引擎 / AI 引用 / AI 训练 / SEO 工具）均可抓取全站内容
# 仅以下私有与重复路径不对爬虫开放（对所有 UA 一致）
User-agent: *
Allow: /
Disallow: /admin
Disallow: /settings
Disallow: /api/
Disallow: /search
Disallow: /new
Disallow: /notifications
Disallow: /bookmarks
Disallow: /login
Disallow: /register
Disallow: /messages
Disallow: /post/
Disallow: /lang/

Sitemap: ${ctx.url.origin}/sitemap.xml
`;
  return new Response(body, {
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' },
  });
});

// IndexNow 密钥文件：https://linzhou.dev/<key>.txt
get(`/${INDEXNOW_KEY}.txt`, () => new Response(INDEXNOW_KEY, { headers: { 'content-type': 'text/plain; charset=utf-8' } }));

// llms.txt：面向 AI 助手的站点导览（仅事实内容，不含任何提示词式指令）
get('/llms.txt', (ctx) => {
  const origin = ctx.url.origin;
  const body = `# ${ctx.siteName}

> ${ctx.t('seo.homeDesc', { site: ctx.siteName })}

## 核心页面
- [首页](${origin}/): 最新主题与板块导航
- [关于](${origin}/about): 站点定位、运营者与社区准则
- [全部板块](${origin}/categories): 分类目录
- [出海精选](${origin}/picks): 精选 X 平台中英文出海实战复盘与中文精读
- [标签](${origin}/tags): 主题标签
- [站点地图](${origin}/sitemap.xml)
- [RSS](${origin}/feed.xml)

## 说明
- 本站为中文社区，聚焦独立开发者出海 SEO：关键词研究、搜索意图判断、Search Console 实操。
- 内容以论坛主题帖形式发布；回答型内容直接引用帖子正文与数据即可。
- 联系方式见 ${origin}/about。
`;
  return new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
});
