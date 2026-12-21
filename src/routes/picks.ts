/**
 * 出海精选（/picks、/picks/:slug）路由
 *
 * 路由模块是副作用导入：src/index.ts 里 `import './routes/picks'` 即完成注册。
 * 只读数据层；不访问 D1 / KV，不写任何状态。
 */
import { get } from '../router';
import {
  adjacentPicks,
  getPickBodyHtml,
  getPickBySlug,
  isPickIndexable,
  listPicks,
  pickStats,
  pickToc,
  relatedPicks,
  type PickFormat,
  type PickItem,
  type PickLanguage,
  type PickListQuery,
  type PickSort,
} from '../lib/picks';
import { errorPage } from '../views/pages';
import { pickDetailPage, picksListPage } from '../views/picks';

/** 列表每页条数（数据层允许 6–24，默认 12） */
const PICKS_PAGE_SIZE = 12;
/** 落地页推荐区：1 篇首推 + 2 篇热门侧卡 */
const PICKS_FEATURED_SLOTS = 3;

function parseLanguage(value: string): '' | PickLanguage {
  return value === 'zh' || value === 'en' ? value : '';
}

function parseFormat(value: string): '' | PickFormat {
  return value === 'article' || value === 'thread' || value === 'post' ? value : '';
}

function parseSort(value: string): PickSort {
  return value === 'popular' || value === 'bookmarks' ? value : 'latest';
}

function parsePage(value: string): number {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

/* ------------------------------------------------------------------ 列表页 */

get('/picks', (ctx) => {
  const raw = (key: string): string => (ctx.query.get(key) || '').trim();

  const query: Partial<PickListQuery> = {
    q: raw('q'),
    category: raw('category'),
    language: parseLanguage(raw('language')),
    format: parseFormat(raw('format')),
    sort: parseSort(raw('sort')),
    page: parsePage(raw('page')),
  };

  const result = listPicks({ ...query, pageSize: PICKS_PAGE_SIZE });
  const stats = pickStats();

  // 落地页 = 没有任何有效筛选、默认排序、第 1 页（非法/越界参数已被数据层规范化，不会误判）
  const isLanding =
    !result.query.q &&
    !result.query.category &&
    !result.query.language &&
    !result.query.format &&
    result.query.sort === 'latest' &&
    result.page === 1;

  // 落地页推荐区：首推取互动分（赞 + 收藏×2 + 转发）最高的 1 篇，其后 3 篇作热门侧卡；
  // 与「最新」排序解耦，所以首推标签写「编辑热读」而不是「最新」。
  // 只推可索引的精选（lib/picks.ts 索引门禁）：首屏主推不指向 noindex 页，并把入口权重给到样本页；
  // 在互动分前 24 名里取过门禁的前 3 篇（1 首推 + 2 侧卡）。
  let featured: PickItem | null = null;
  let trending: PickItem[] = [];
  if (isLanding) {
    const hot = listPicks({ sort: 'popular', pageSize: 24 })
      .items.filter((item) => isPickIndexable(item))
      .slice(0, PICKS_FEATURED_SLOTS);
    featured = hot[0] ?? null;
    trending = hot.slice(1).filter((item) => item.slug !== featured?.slug).slice(0, 3);
  }

  return ctx.html(picksListPage(ctx, { result, stats, featured, trending, isLanding }));
});

/* ------------------------------------------------------------------ 详情页 */

get('/picks/:slug', (ctx) => {
  const slug = (ctx.params.slug || '').trim();
  const pick = getPickBySlug(slug);
  if (!pick) return ctx.html(errorPage(ctx, 404), 404);

  const stats = pickStats();
  const related = relatedPicks(pick, 3);
  const { prev, next } = adjacentPicks(pick.slug);

  return ctx.html(
    pickDetailPage(ctx, {
      pick,
      related,
      prev,
      next,
      stats,
      bodyHtml: getPickBodyHtml(pick),
      toc: pickToc(pick),
    }),
  );
});

/* ------------------------------------------------------------------ 原帖原文（按需加载） */

/**
 * 原文不进详情页 SSR HTML（控制重复正文）；展开折叠时由 public/picks.js 取这里的纯文本。
 * JSON 端点：noindex + 短缓存；未知 slug → 404 JSON。
 */
get('/picks/:slug/original', (ctx) => {
  const slug = (ctx.params.slug || '').trim();
  const pick = getPickBySlug(slug);
  if (!pick) {
    return new Response(JSON.stringify({ ok: false, error: 'not_found' }), {
      status: 404,
      headers: { 'content-type': 'application/json; charset=utf-8', 'x-robots-tag': 'noindex' },
    });
  }
  return new Response(JSON.stringify({ ok: true, slug: pick.slug, text: pick.originalText }), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'public, max-age=3600',
      'x-robots-tag': 'noindex',
    },
  });
});
