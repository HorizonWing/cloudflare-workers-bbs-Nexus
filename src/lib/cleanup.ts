import type { Env } from '../env';
import { all } from './db';

/**
 * R2 孤儿对象清理。
 *
 * 什么时候会产生孤儿：
 *   - 对象已写入 R2，但紧接着写 uploads 表失败（Worker 被中断 / D1 抖动）
 *   - 以后加了删除入口，删了记录却没删对象
 *
 * 判定标准：R2 里存在、uploads 表里没有、且对象已超过 7 天。
 * 「7 天」是给「写了库但记录暂时查不到」留的缓冲，避免误删刚上传的图。
 *
 * 只在 cron 里跑：R2 的 list 是分页的，配上对象多的时候会占用不少 CPU，
 * 放进用户请求里不合适。
 */

const ORPHAN_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const LIST_LIMIT = 500;

export interface CleanupResult {
  scanned: number;
  deleted: number;
  /** 达到本轮的扫描上限就停下，剩下的交给下一天 */
  truncated: boolean;
}

export async function cleanupOrphanUploads(
  env: Env,
  // 仅测试用：允许覆盖「多久算旧」，生产走默认 7 天
  maxAgeMs: number = ORPHAN_AGE_MS,
): Promise<CleanupResult> {
  if (!env.UPLOADS) return { scanned: 0, deleted: 0, truncated: false };

  const cutoff = Date.now() - maxAgeMs;
  let cursor: string | undefined;
  let scanned = 0;
  let deleted = 0;
  let truncated = false;

  do {
    const page = await env.UPLOADS.list({ limit: LIST_LIMIT, cursor });

    const candidates = (page.objects || []).filter((obj) => {
      // uploaded 是 R2 记录的写入时间
      const uploaded = obj.uploaded ? new Date(obj.uploaded).getTime() : 0;
      return uploaded > 0 && uploaded < cutoff;
    });
    scanned += page.objects?.length ?? 0;

    if (candidates.length) {
      // 一次性查这些 key 是否还有数据库记录
      const keys = candidates.map((o) => o.key);
      const placeholders = keys.map(() => '?').join(',');
      const known = await all<{ key: string }>(env, `SELECT key FROM uploads WHERE key IN (${placeholders})`, ...keys);
      const knownSet = new Set(known.map((r) => r.key));

      const orphans = keys.filter((k) => !knownSet.has(k));
      // 逐个删：R2 没有批量删除，但孤儿数量通常很少
      for (const key of orphans) {
        try {
          await env.UPLOADS.delete(key);
          deleted++;
        } catch (err) {
          console.error('r2_orphan_delete_failed', key, err);
        }
      }
    }

    cursor = page.truncated ? page.cursor : undefined;
    // 安全阀：单次 cron 最多扫 5000 个对象，避免把 CPU 配额耗光
    if (scanned >= 5000) {
      truncated = true;
      break;
    }
  } while (cursor);

  return { scanned, deleted, truncated };
}
