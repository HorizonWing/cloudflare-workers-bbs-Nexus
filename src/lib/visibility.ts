import type { User } from './types';

/**
 * 可见性判定内核。
 *
 * 四档语义见 migrations/0006_visibility.sql：
 *   public 所有人 / member 登录 / staff 版主+管理员 / admin 仅管理员
 *
 * 帖子的有效可见性 = topics.visibility ?? categories.visibility。
 *
 * 两种用途要分开：
 *   - 站内列表只按板块过滤（`visibilityWhere(user, 'list')`），帖子自设档位不影响它是否出现在列表里，
 *     否则受限帖子连标题都看不到、也无法解释「为什么列表里没有这条帖子」。
 *   - 详情页与机器出口（feed / sitemap / API）按帖子有效可见性拦（`canView` / 默认 'strict'）。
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

/**
 * 帖子有效可见性：帖子自设与板块默认取更严的一档。
 *
 * 板块是硬约束——「受限板块里的公开帖」不能因为帖子自己写了 public 就对外可见。
 * 写入侧已经用 `stricter()` 拦过，这里是读取侧的兜底（存量数据 / 后台误改都可能绕过）。
 * 拿不到板块档位时（查询没 join categories）保持旧语义，避免把页面误判成无权。
 */
export function effectiveVisibility(
  topic: { visibility?: string | null; category_visibility?: string | null } | null | undefined,
  category?: { visibility?: string | null } | null,
): Visibility {
  const own = topic?.visibility ? normalizeVisibility(topic.visibility) : null;
  const fromCategory = topic?.category_visibility ?? category?.visibility ?? null;
  const cat = fromCategory ? normalizeVisibility(fromCategory) : null;
  if (own && cat) return stricter(own, cat);
  return own ?? cat ?? 'admin';
}

/** 取更严的一档（发帖/改帖时用于「不得低于板块默认」） */
export function stricter(a: Visibility, b: Visibility): Visibility {
  return RANK[a] >= RANK[b] ? a : b;
}

/**
 * 两种过滤口径：
 *   - `strict`：帖子有效可见性（帖子自设优先，否则继承板块）。详情页以外的机器出口用。
 *   - `list`：只看板块可见性。站内列表（首页 / 板块 / 搜索 / 标签 / 用户主页）用这个——
 *     帖子只要在看得见的板块里就照常列出标题与摘要，帖子自设的档位只在点进详情时生效。
 */
export type VisibilityScope = 'list' | 'strict';

/**
 * 列表类 SQL 的可见性条件。
 *
 * 默认要求查询里存在 `topics t JOIN categories c ON c.id = t.category_id`，
 * `TOPIC_SELECT` 满足该前提；别的上下文（如 EXISTS 子查询）可传 aliases 指定别名。
 */
export function visibilityWhere(
  user: User | null | undefined,
  scope: VisibilityScope = 'strict',
  aliases: { topic?: string; category?: string } = {},
): { sql: string; params: string[] } {
  const rank = viewerRank(user);
  if (rank >= RANK.admin) return { sql: '', params: [] };
  const allowed = VISIBILITIES.filter((v) => RANK[v] <= rank);
  const placeholders = allowed.map(() => '?').join(',');
  const t = aliases.topic ?? 't';
  const c = aliases.category ?? 'c';
  const catExpr = `COALESCE(${c}.visibility, 'admin')`;
  if (scope === 'list') {
    return { sql: `${catExpr} IN (${placeholders})`, params: allowed as string[] };
  }
  // 严格口径：板块与帖子两道都要过。
  // 只判有效可见性会漏掉「受限板块里设成了 public 的帖子」——它继承不到板块的限制就会被送出去。
  const ownExpr = `COALESCE(${t}.visibility, ${c}.visibility, 'admin')`;
  return {
    sql: `${catExpr} IN (${placeholders}) AND ${ownExpr} IN (${placeholders})`,
    params: [...allowed, ...allowed] as string[],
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
