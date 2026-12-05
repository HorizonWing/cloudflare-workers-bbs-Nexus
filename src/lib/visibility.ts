import type { User } from './types';

/**
 * 可见性判定内核。
 *
 * 四档语义见 migrations/0006_visibility.sql：
 *   public 所有人 / member 登录 / staff 版主+管理员 / admin 仅管理员
 *
 * 帖子的有效可见性 = topics.visibility ?? categories.visibility。
 *
 * 原则：所有读取路径的过滤都必须从这里取，不允许在路由里手写条件——
 * 一旦有人新增查询时忘了带 viewer，受限内容就会默认泄漏。
 */

export type Visibility = 'public' | 'member' | 'staff' | 'admin';

export const VISIBILITIES: readonly Visibility[] = ['public', 'member', 'staff', 'admin'] as const;

const RANK: Record<Visibility, number> = { public: 0, member: 1, staff: 2, admin: 3 };

export function isVisibility(value: unknown): value is Visibility {
  return typeof value === 'string' && value in RANK;
}

/** 把库里读出的任意字符串收敛成合法档位，未知值按最严档处理（宁可误拦不漏） */
export function normalizeVisibility(value: unknown): Visibility {
  return isVisibility(value) ? value : 'admin';
}

/** 查看者的访问档位：匿名 0（公开档），成员 1，版主 2，管理员 3 */
export function viewerRank(user: User | null | undefined): number {
  if (!user) return RANK.public;
  if (user.role === 'admin') return RANK.admin;
  if (user.role === 'moderator') return RANK.staff;
  return RANK.member;
}

export function canView(visibility: Visibility, user: User | null | undefined): boolean {
  return viewerRank(user) >= RANK[visibility];
}

/** 是否能发到这个档位：自己只能发到「自己看得到」的档，且不得低于板块默认 */
export function canPostAt(visibility: Visibility, user: User | null | undefined): boolean {
  return canView(visibility, user);
}

/** 帖子有效可见性：帖子自设优先，否则继承板块；都缺失时按最严处理 */
export function effectiveVisibility(
  topic: { visibility?: string | null; category_visibility?: string | null } | null | undefined,
  category?: { visibility?: string | null } | null,
): Visibility {
  const own = topic?.visibility ?? null;
  if (own) return normalizeVisibility(own);
  const fromCategory = topic?.category_visibility ?? category?.visibility ?? null;
  return fromCategory ? normalizeVisibility(fromCategory) : 'admin';
}

/** 取更严的一档（发帖/改帖时用于「不得低于板块默认」） */
export function stricter(a: Visibility, b: Visibility): Visibility {
  return RANK[a] >= RANK[b] ? a : b;
}

/**
 * 列表类 SQL 的可见性条件。
 *
 * 要求查询里存在 `topics t JOIN categories c ON c.id = t.category_id`，
 * `TOPIC_SELECT` 满足该前提。
 */
export function visibilityWhere(user: User | null | undefined): { sql: string; params: string[] } {
  const rank = viewerRank(user);
  if (rank >= RANK.admin) return { sql: '', params: [] };
  const allowed = VISIBILITIES.filter((v) => RANK[v] <= rank);
  const placeholders = allowed.map(() => '?').join(',');
  return {
    sql: `COALESCE(t.visibility, c.visibility, 'admin') IN (${placeholders})`,
    params: allowed as string[],
  };
}

/**
 * 按板块可见性过滤的 SQL 条件（板块页 / 板块列表用，不存在 t 别名）。
 * 调用方需把 `c` 指向 categories。
 */
export function categoryVisibilityWhere(user: User | null | undefined, alias = 'c'): { sql: string; params: string[] } {
  const rank = viewerRank(user);
  if (rank >= RANK.admin) return { sql: '', params: [] };
  const allowed = VISIBILITIES.filter((v) => RANK[v] <= rank);
  const placeholders = allowed.map(() => '?').join(',');
  return {
    sql: `COALESCE(${alias}.visibility, 'admin') IN (${placeholders})`,
    params: allowed as string[],
  };
}

/** 某档位的本地化文案键，视图直接用 */
export function visibilityLabelKey(visibility: Visibility): string {
  return `visibility.${visibility}`;
}
