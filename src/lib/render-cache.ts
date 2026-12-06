import type { Env } from '../env';
import { RENDERER_VERSION, renderMarkdown, normalizeHeadingLevels } from './markdown';

/**
 * content_html / body_html 的「读时自愈缓存」。
 *
 * 历史做法是写入时固化 HTML，代价是每次改渲染器都要跑一遍回填脚本
 * （以及线上数据一旦没回填就永远停在旧样式）。现在改为：
 *
 *   - 写入时仍把渲染结果存进库（热数据零成本）；
 *   - 读路径比对 renderer_version，版本不一致就现算一次、后台回写。
 *
 * 判定顺序刻意是「版本号」而不是「内容哈希」：版本号是 O(1) 字符串比较，
 * 而 bump 版本正是「渲染器变了」的唯一信号。
 */

export interface Rendered {
  html: string;
  /** 现算过（未命中版本）时为 true，调用方据此决定是否回写 */
  stale: boolean;
}

/**
 * 把一行（post / message）的正文解析成可直接输出的 HTML。
 *
 * @param content    原始 Markdown 正文（缺省时只能用已存 HTML）
 * @param storedHtml 库里存的 HTML
 * @param version    库里存的 renderer_version
 * @param onStale    版本未命中且现算成功时回调（用于 waitUntil 回写）
 */
export function renderCached(
  content: string | null | undefined,
  storedHtml: string | null | undefined,
  version: string | null | undefined,
  onStale?: (html: string) => void,
): string {
  const stored = storedHtml || '';
  const source = content || '';

  // 没有正文可重算时只能信已存 HTML（例如历史数据 content 被清空）
  if (!source) return normalizeHeadingLevels(stored);

  if (stored && version === RENDERER_VERSION) return normalizeHeadingLevels(stored);

  try {
    const html = renderMarkdown(source);
    onStale?.(html);
    return normalizeHeadingLevels(html);
  } catch (err) {
    // 渲染失败绝不能出空白：退回旧 HTML（哪怕样式是旧的），至少内容还在
    console.warn('render_cached_failed', err);
    return normalizeHeadingLevels(stored);
  }
}

/** 回写 posts.content_html。并发首访会重复写同样内容，幂等无害。 */
export function refreshPostHtml(env: Env, exec: ExecutionContext, postId: number, html: string): void {
  exec.waitUntil(
    env.DB.prepare('UPDATE posts SET content_html = ?, renderer_version = ? WHERE id = ?')
      .bind(html, RENDERER_VERSION, postId)
      .run()
      .catch((err: unknown) => console.warn('render_backfill_post_failed', postId, err)),
  );
}

/** 回写 messages.body_html。 */
export function refreshMessageHtml(env: Env, exec: ExecutionContext, messageId: number, html: string): void {
  exec.waitUntil(
    env.DB.prepare('UPDATE messages SET body_html = ?, renderer_version = ? WHERE id = ?')
      .bind(html, RENDERER_VERSION, messageId)
      .run()
      .catch((err: unknown) => console.warn('render_backfill_message_failed', messageId, err)),
  );
}
