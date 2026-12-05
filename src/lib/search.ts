import type { Env } from '../env';
import type { TopicRow } from '../types';
import type { User } from './types';
import { all, first, getTopicsByIds, searchFilterSql, type SearchFilter } from './db';
import { visibilityWhere } from './visibility';
import { escapeHtml } from './utils';

/**
 * 全文搜索
 *
 * 首选 FTS5（migrations/0003_search_fts.sql 的 search_index，trigram 分词）。
 * trigram 要求查询词 >= 3 个字符，中文两字词、单字查询会自动回退到 LIKE，
 * 索引异常（例如迁移未执行）时同样回退，保证搜索永远有结果而不是 500。
 */

export interface SearchResult {
  topics: TopicRow[];
  total: number;
  page: number;
  perPage: number;
  totalPages: number;
  /** fts = 相关度排序；like = 兜底模糊匹配 */
  mode: 'fts' | 'like';
  tookMs: number;
}

const MARK_START = '\u0001';
const MARK_END = '\u0002';
const FTS_ROW_LIMIT = 500;

export function buildMatchQuery(query: string): string | null {
  const terms = query
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 6);
  if (!terms.length) return null;
  // trigram 分词器无法处理短于 3 字符的词，交给 LIKE 兜底
  if (terms.some((t) => Array.from(t).length < 3)) return null;
  return terms.map((t) => `"${t.replace(/"/g, '""')}"`).join(' ');
}

/** 把 FTS 的 snippet 转成安全 HTML：先转义，再把标记换成 <mark> */
export function formatSnippet(raw: string | null | undefined): string {
  if (!raw) return '';
  // 片段取自原始 Markdown，表格会留下 `| 名称 |` 与 `--- | :--:` 这类噪声。
  // 分隔线只由 - 和 : 组成且至少两个 -，所以 `40-80ms` 这类正文不会被误删。
  const cleaned = raw
    // 图表块的 JSON 对搜索摘要没有意义，整块丢掉（fence 可能被截断，允许没有结尾）
    .replace(/```[ \t]*chart[ \t]*\r?\n[\s\S]*?(?:```|$)/gi, ' ')
    .replace(/\|/g, ' ')
    .replace(/(^|[\s…]):?-{2,}:?(?=[\s…]|$)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return escapeHtml(cleaned).split(MARK_START).join('<mark>').split(MARK_END).join('</mark>');
}

function emptyResult(page: number, perPage: number, mode: 'fts' | 'like', tookMs: number): SearchResult {
  return { topics: [], total: 0, page, perPage, totalPages: 1, mode, tookMs };
}

export async function searchTopics(
  env: Env,
  rawQuery: string,
  opts: {
    page?: number;
    perPage?: number;
    filter?: SearchFilter;
    order?: 'relevance' | 'latest';
    /** 查看者；不传 = 匿名，只搜 public */
    viewer?: User | null;
  } = {},
): Promise<SearchResult> {
  const query = (rawQuery || '').trim().slice(0, 80);
  const page = Math.max(1, opts.page || 1);
  const perPage = Math.min(Math.max(opts.perPage || 20, 1), 50);
  const filter = opts.filter || {};
  const order = opts.order === 'latest' ? 'latest' : 'relevance';
  const viewer = opts.viewer ?? null;
  const started = Date.now();

  if (!query) return emptyResult(page, perPage, 'fts', 0);

  // 可见性条件：FTS 子查询与计数都要拼上，否则命中数会把无权主题算进去
  const vis = visibilityWhere(viewer, 'list');
  const visSql = vis.sql ? ` AND ${vis.sql}` : '';

  const match = buildMatchQuery(query);
  if (match) {
    try {
      const filterSql = searchFilterSql(filter);
      const rows = await all<{ topic_id: number; score: number; snip: string }>(
        env,
        `SELECT topic_id,
                bm25(search_index, 8.0, 1.0) AS score,
                snippet(search_index, 1, ?, ?, '…', 18) AS snip
           FROM search_index
          WHERE search_index MATCH ?
            AND topic_id IN (SELECT t.id FROM topics t JOIN categories c ON c.id = t.category_id
                             WHERE t.is_deleted = 0${filterSql.sql}${visSql})
          ORDER BY score ASC
          LIMIT ?`,
        MARK_START,
        MARK_END,
        match,
        ...filterSql.params,
        ...vis.params,
        FTS_ROW_LIMIT,
      );

      if (rows.length) {
        // 同一主题的多条回复命中只保留得分最高的一条
        const best = new Map<number, { score: number; snip: string }>();
        for (const row of rows) {
          const topicId = Number(row.topic_id);
          if (!topicId) continue;
          const current = best.get(topicId);
          if (!current || row.score < current.score) best.set(topicId, { score: row.score, snip: row.snip });
        }

        // 相关度顺序由 bm25 决定；「最新优先」需要额外取 created_at 重排
        let ordered: { id: number; score: number }[] = [...best.entries()].map(([id, v]) => ({ id, score: v.score }));

        const countRow = await first<{ n: number }>(
          env,
          `SELECT COUNT(DISTINCT topic_id) AS n FROM search_index
            WHERE search_index MATCH ?
              AND topic_id IN (SELECT t.id FROM topics t JOIN categories c ON c.id = t.category_id
                               WHERE t.is_deleted = 0${filterSql.sql}${visSql})`,
          match,
          ...filterSql.params,
          ...vis.params,
        );
        const total = countRow?.n ?? ordered.length;

        if (order === 'latest' && ordered.length > 1) {
          // 先补齐 id 的创建时间，再按时间倒序截取当前页，避免先切片再排序
          const idRows = await all<{ id: number; created_at: number }>(
            env,
            `SELECT id, created_at FROM topics WHERE id IN (${ordered.map(() => '?').join(',')})`,
            ...ordered.map((r) => r.id),
          );
          const times = new Map(idRows.map((r) => [Number(r.id), Number(r.created_at)]));
          ordered = ordered.sort((a, b) => (times.get(b.id) ?? 0) - (times.get(a.id) ?? 0));
        } else {
          ordered = ordered.sort((a, b) => a.score - b.score);
        }

        const pageIds = ordered.slice((page - 1) * perPage, page * perPage).map((r) => r.id);
        const topics = await getTopicsByIds(env, pageIds, viewer);
        const byId = new Map(topics.map((t) => [t.id, t]));

        return {
          // 命中在标题上时 snippet 会给出一段无高亮的正文开头，这类片段直接丢弃，
          // 交给标题高亮 + 摘要展示更清楚
          topics: pageIds
            .map((id) => byId.get(id))
            .filter((t): t is TopicRow => !!t)
            .map((t) => {
              const raw = best.get(t.id)?.snip || '';
              return { ...t, search_snippet: raw.includes(MARK_START) ? formatSnippet(raw) : '' };
            }),
          total,
          page,
          perPage,
          totalPages: Math.max(1, Math.ceil(total / perPage)),
          mode: 'fts',
          tookMs: Date.now() - started,
        };
      }
    } catch (err) {
      console.error('fts_search_failed', err);
    }
  }

  return likeSearch(env, query, page, perPage, started, filter, order, viewer);
}

async function likeSearch(
  env: Env,
  query: string,
  page: number,
  perPage: number,
  started: number,
  filter: SearchFilter = {},
  // LIKE 兜底没有相关度分数，两种排序在这里等价，保留参数只为对齐调用签名
  _order: 'relevance' | 'latest' = 'latest',
  viewer: User | null = null,
): Promise<SearchResult> {
  // 多词时按 AND 组合，词内对标题/摘要/标签/正文做 OR
  const terms = query
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 6);
  const clause = `(t.title LIKE ? ESCAPE '\\' OR t.excerpt LIKE ? ESCAPE '\\'
        OR t.tags LIKE ? ESCAPE '\\' OR p.content LIKE ? ESCAPE '\\')`;
  const filterSql = searchFilterSql(filter);
  const vis = visibilityWhere(viewer, 'list');
  const where = `FROM topics t
      JOIN categories c ON c.id = t.category_id
      LEFT JOIN posts p ON p.topic_id = t.id AND p.is_deleted = 0
     WHERE t.is_deleted = 0
       AND ${terms.map(() => clause).join(' AND ')}${filterSql.sql}${vis.sql ? ` AND ${vis.sql}` : ''}`;
  const params = terms.flatMap((term) => {
    const pattern = `%${term.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    return [pattern, pattern, pattern, pattern];
  });
  params.push(...(filterSql.params as string[]), ...vis.params);

  // LIKE 兜底没有相关度分数，默认按最近活动倒序；relevance 与 latest 在此等价
  const [rows, countRow] = await Promise.all([
    all<{ id: number }>(
      env,
      `SELECT t.id AS id, MAX(t.last_post_at) AS ts ${where} GROUP BY t.id ORDER BY ts DESC LIMIT ? OFFSET ?`,
      ...params,
      perPage,
      (page - 1) * perPage,
    ),
    first<{ n: number }>(env, `SELECT COUNT(DISTINCT t.id) AS n ${where}`, ...params),
  ]);

  const ids = rows.map((r) => Number(r.id));
  const topics = await getTopicsByIds(env, ids, viewer);
  const total = countRow?.n ?? topics.length;

  return {
    topics,
    total,
    page,
    perPage,
    totalPages: Math.max(1, Math.ceil(total / perPage)),
    mode: 'like',
    tookMs: Date.now() - started,
  };
}
