import type { Ctx } from '../types';
import type { Category, User } from '../lib/types';
import { categoryName, formatDate, formatDateTime, formatRelative } from '../lib/i18n';
import { isMuted } from '../lib/db';
import { escapeHtml as e, excerptOf, topicPath } from '../lib/utils';
import { avatar, csrfField, emptyState, icon, pagination, roleBadge } from './ui';
import { layout } from './layout';
import { VISIBILITIES, visibilityLabelKey } from '../lib/visibility';
import { visibilityChipsForm } from './visibility';

function adminNav(ctx: Ctx, active: string): string {
  const isAdminUser = ctx.user?.role === 'admin';
  const items = [
    { key: 'overview', label: ctx.t('admin.dashboard'), href: '/admin', icon: 'home' },
    { key: 'users', label: ctx.t('admin.users'), href: '/admin/users', icon: 'users' },
    { key: 'topics', label: ctx.t('admin.topics'), href: '/admin/topics', icon: 'message' },
    { key: 'categories', label: ctx.t('admin.categories'), href: '/admin/categories', icon: 'listIcon' },
    { key: 'reports', label: ctx.t('admin.reports'), href: '/admin/reports', icon: 'alert' },
    { key: 'settings', label: ctx.t('admin.siteSettings'), href: '/admin/settings', icon: 'settings' },
    ...(isAdminUser ? [{ key: 'audit', label: ctx.t('audit.title'), href: '/admin/audit', icon: 'file' }] : []),
  ];
  return `<nav class="admin-nav">
    ${items
      .map(
        (i) => `<a class="admin-nav-link ${active === i.key ? 'is-active' : ''}" href="${i.href}">${icon(i.icon, 17)}${e(
          i.label,
        )}</a>`,
      )
      .join('')}
  </nav>`;
}

/**
 * 后台页面外框。`headAction` 可选：传了就渲染成「标题 + 右侧操作」一行，
 * 不传时输出与原先完全一致，其余后台页面不受影响。
 */
function shell(ctx: Ctx, active: string, title: string, body: string, headAction?: string): string {
  const head = headAction
    ? `<div class="page-head page-head-row"><h1>${e(title)}</h1><div class="page-head-actions">${headAction}</div></div>`
    : `<div class="page-head"><h1>${e(title)}</h1></div>`;
  return layout(ctx, {
    title: `${ctx.t('admin.title')} · ${title}`,
    noindex: true,
    body: `${head}<div class="admin-grid">${adminNav(ctx, active)}<div class="admin-main">${body}</div></div>`,
  });
}

export function adminOverview(
  ctx: Ctx,
  data: {
    stats: { users: number; topics: number; posts: number; likes: number; online: number; newUsers: number };
    pending: number;
    recentUsers: User[];
    recentTopics: { id: number; title: string; created_at: number; author_name: string }[];
  },
): string {
  const card = (label: string, value: number | string, iconName: string, hint?: string) =>
    `<div class="metric-card">
      <div class="metric-icon">${icon(iconName, 18)}</div>
      <div><div class="metric-value">${e(value)}</div><div class="metric-label">${e(label)}</div></div>
      ${hint ? `<span class="metric-hint">${e(hint)}</span>` : ''}
    </div>`;

  const body = `<div class="metric-grid">
      ${card(ctx.t('admin.totalUsers'), data.stats.users, 'users', `+${data.stats.newUsers} / 7d`)}
      ${card(ctx.t('admin.totalTopics'), data.stats.topics, 'message')}
      ${card(ctx.t('admin.totalPosts'), data.stats.posts, 'reply')}
      ${card(ctx.t('admin.totalLikes'), data.stats.likes, 'heart')}
      ${card(ctx.t('admin.pendingReports'), data.pending, 'alert')}
      ${card(ctx.t('home.stats.online'), data.stats.online, 'eye')}
    </div>
    <div class="admin-cols">
      <section class="card">
        <div class="card-head"><h2>${e(ctx.t('admin.recentUsers'))}</h2><a href="/admin/users">${e(ctx.t('action.viewAll'))}</a></div>
        <div class="user-rows">
          ${data.recentUsers
            .map(
              (u) => `<a class="user-row" href="/u/${e(u.username)}">
                ${avatar({ name: u.display_name, username: u.username, url: u.avatar_url, size: 32 })}
                <div class="user-row-info"><strong>${e(u.display_name)}</strong><span>@${e(u.username)}</span></div>
                <span class="user-row-time">${e(formatDate(u.created_at, ctx.locale))}</span>
              </a>`,
            )
            .join('')}
        </div>
      </section>
      <section class="card">
        <div class="card-head"><h2>${e(ctx.t('home.latest'))}</h2><a href="/">${e(ctx.t('action.viewAll'))}</a></div>
        <div class="user-rows">
          ${data.recentTopics
            .map(
              (t) => `<a class="user-row" href="${topicPath({ id: t.id })}">
                <div class="user-row-info"><strong>${e(t.title)}</strong><span>${e(t.author_name)}</span></div>
                <span class="user-row-time">${e(formatDate(t.created_at, ctx.locale))}</span>
              </a>`,
            )
            .join('')}
        </div>
      </section>
    </div>`;
  return shell(ctx, 'overview', ctx.t('admin.overview'), body);
}

export function adminUsers(
  ctx: Ctx,
  data: { users: User[]; q: string; page: number; totalPages: number },
): string {
  const rows = data.users
    .map((u) => {
      const isSelf = ctx.user?.id === u.id;
      return `<tr>
        <td>
          <div class="table-user">
            ${avatar({ name: u.display_name, username: u.username, url: u.avatar_url, size: 32 })}
            <div><a href="/u/${e(u.username)}"><strong>${e(u.display_name)}</strong></a><span>@${e(u.username)}${u.email ? ' · ' + e(u.email) : ''}</span></div>
          </div>
        </td>
        <td>${roleBadge(ctx, u.role) || `<span class="muted">${e(ctx.t('role.member'))}</span>`}</td>
        <td>${
          u.status === 'banned'
            ? `<span class="badge badge-danger">${e(ctx.t('admin.ban'))}</span>`
            : isMuted(u)
              ? `<span class="badge badge-warn">${e(ctx.t('admin.mutedUntil', { time: formatDateTime(u.muted_until!, ctx.locale) }))}</span>`
              : `<span class="badge badge-ok">${e(ctx.t('admin.statusActive'))}</span>`
        }</td>
        <td class="num">${u.topic_count}</td>
        <td class="num">${u.post_count}</td>
        <td class="num muted">${e(formatDate(u.created_at, ctx.locale))}</td>
        <td>
          ${
            isSelf
              ? '<span class="muted">—</span>'
              : `<details class="dropdown row-actions">
                  <summary class="btn btn-ghost btn-xs">${icon('settings', 14)}${e(ctx.t('admin.actions'))}</summary>
                  <div class="dropdown-panel">
                    <form method="post" action="/admin/users/${u.id}/role">
                      ${csrfField(ctx)}
                      <input type="hidden" name="role" value="admin" />
                      <button class="dropdown-item" type="submit">${icon('shield', 15)}${e(ctx.t('admin.makeAdmin'))}</button>
                    </form>
                    <form method="post" action="/admin/users/${u.id}/role">
                      ${csrfField(ctx)}
                      <input type="hidden" name="role" value="moderator" />
                      <button class="dropdown-item" type="submit">${icon('user', 15)}${e(ctx.t('admin.makeModerator'))}</button>
                    </form>
                    <form method="post" action="/admin/users/${u.id}/role">
                      ${csrfField(ctx)}
                      <input type="hidden" name="role" value="member" />
                      <button class="dropdown-item" type="submit">${icon('user', 15)}${e(ctx.t('admin.makeMember'))}</button>
                    </form>
                    <div class="dropdown-sep"></div>
                    <form method="post" action="/admin/users/${u.id}/mute" class="dropdown-mute">
                      ${csrfField(ctx)}
                      ${isMuted(u)
                        ? `<input type="hidden" name="action" value="unmute" />
                           <button class="dropdown-item" type="submit">${icon('unlock', 15)}${e(ctx.t('admin.unmute'))}</button>`
                        : `<input type="hidden" name="action" value="mute" />
                           <button class="dropdown-item is-danger" type="submit">${icon('lock', 15)}${e(ctx.t('admin.mute'))}</button>
                           <div class="mute-opts">
                             <label><input type="radio" name="duration" value="1h" />1h</label>
                             <label><input type="radio" name="duration" value="24h" checked />24h</label>
                             <label><input type="radio" name="duration" value="7d" />7d</label>
                             <label><input type="radio" name="duration" value="30d" />30d</label>
                           </div>`}
                    </form>
                    <form method="post" action="/admin/users/${u.id}/status">
                      ${csrfField(ctx)}
                      <input type="hidden" name="status" value="${u.status === 'banned' ? 'active' : 'banned'}" />
                      <button class="dropdown-item is-danger" type="submit">${icon('lock', 15)}${e(
                        u.status === 'banned' ? ctx.t('admin.unban') : ctx.t('admin.ban'),
                      )}</button>
                    </form>
                  </div>
                </details>`
          }
        </td>
      </tr>`;
    })
    .join('');

  const body = `<section class="card">
      <div class="card-head">
        <h2>${e(ctx.t('admin.users'))}</h2>
        <form class="inline-search" method="get" action="/admin/users">
          ${icon('search', 15)}<input type="search" name="q" value="${e(data.q)}" placeholder="${e(ctx.t('admin.userSearch'))}" />
        </form>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr>
            <th>${e(ctx.t('admin.user'))}</th><th>${e(ctx.t('admin.role'))}</th><th>${e(ctx.t('admin.status'))}</th>
            <th>${e(ctx.t('user.topics'))}</th><th>${e(ctx.t('user.replies'))}</th><th>${e(ctx.t('user.joined', { date: '' }).trim() || 'Joined')}</th><th></th>
          </tr></thead>
          <tbody>${rows || `<tr><td colspan="7" class="empty-cell">${e(ctx.t('state.empty'))}</td></tr>`}</tbody>
        </table>
      </div>
      ${pagination(ctx, data.page, data.totalPages, '/admin/users', new URLSearchParams(data.q ? { q: data.q } : {}))}
    </section>`;
  return shell(ctx, 'users', ctx.t('admin.users'), body);
}

/* ------------------------------------------------------------------ 帖子管理 */

export interface AdminTopicRow {
  id: number;
  title: string;
  is_pinned: number;
  is_locked: number;
  is_featured: number;
  is_deleted: number;
  reply_count: number;
  like_count: number;
  views: number;
  created_at: number;
  author_username: string;
  author_name: string;
  category_id: number;
  category_name: string;
  /** 帖子自设值；NULL = 继承板块 */
  own_visibility?: string | null;
  /** 有效可见性（COALESCE） */
  visibility?: string;
  category_visibility?: string | null;
}

const topicStatusBadges = (ctx: Ctx, t: AdminTopicRow): string =>
  [
    t.is_pinned ? `<span class="pill pill-pin">${icon('pin', 11)}${e(ctx.t('admin.statusPinned'))}</span>` : '',
    t.is_featured ? `<span class="pill pill-feature">${icon('sparkles', 11)}${e(ctx.t('admin.statusFeatured'))}</span>` : '',
    t.is_locked ? `<span class="pill pill-lock">${icon('lock', 11)}${e(ctx.t('admin.statusLocked'))}</span>` : '',
  ]
    .filter(Boolean)
    .join('');

function topicActionForm(
  ctx: Ctx,
  t: AdminTopicRow,
  action: string,
  label: string,
  opts: { danger?: boolean; icon?: string; confirm?: boolean; className?: string } = {},
): string {
  return `<form method="post" action="/admin/topics/${t.id}"${opts.confirm ? ` data-confirm="${e(ctx.t('admin.confirmDelete'))}"` : ''}>
    ${csrfField(ctx)}
    <input type="hidden" name="action" value="${action}" />
    <input type="hidden" name="q" value="${e(ctx.query.get('q') || '')}" />
    <input type="hidden" name="status" value="${e(ctx.query.get('status') || '')}" />
    <input type="hidden" name="page" value="${e(ctx.query.get('page') || '')}" />
    <button class="${opts.className || 'dropdown-item'}${opts.danger ? ' is-danger' : ''}" type="submit">${
      opts.icon ? icon(opts.icon, 15) : ''
    }${e(label)}</button>
  </form>`;
}

function topicVisibilityForm(ctx: Ctx, t: AdminTopicRow): string {
  return `<div class="admin-panel-group">
    <div class="admin-panel-label">${e(ctx.t('visibility.label'))}</div>
    ${visibilityChipsForm(ctx, {
      action: `/admin/topics/${t.id}/visibility`,
      csrf: ctx.csrf,
      current: t.own_visibility || '',
      hidden: { q: ctx.query.get('q') || '', status: ctx.query.get('status') || '', page: ctx.query.get('page') || '' },
      idPrefix: `vis-topic-${t.id}`,
    })}
  </div>`;
}

/** 改板块：目标板块与当前相同时服务端直接回跳、不写库；可见性由服务端按「取严」收敛 */
function topicCategoryForm(ctx: Ctx, t: AdminTopicRow, categories: Category[]): string {
  const options = categories
    .map(
      (c) =>
        `<option value="${c.id}"${c.id === t.category_id ? ' selected' : ''}>${e(
          categoryName({ name: c.name, name_en: c.name_en }, ctx.locale),
        )}</option>`,
    )
    .join('');
  return `<div class="admin-panel-group">
    <div class="admin-panel-label">${e(ctx.t('admin.moveCategory'))}</div>
    <form class="admin-move-form" method="post" action="/admin/topics/${t.id}">
      ${csrfField(ctx)}
      <input type="hidden" name="action" value="category" />
      <input type="hidden" name="q" value="${e(ctx.query.get('q') || '')}" />
      <input type="hidden" name="status" value="${e(ctx.query.get('status') || '')}" />
      <input type="hidden" name="page" value="${e(ctx.query.get('page') || '')}" />
      <select class="select select-sm" name="category_id" aria-label="${e(ctx.t('admin.moveTo'))}">${options}</select>
      <button class="btn btn-primary btn-xs" type="submit">${icon('check', 14)}${e(ctx.t('action.save'))}</button>
    </form>
  </div>`;
}

export function adminTopics(
  ctx: Ctx,
  data: {
    tab: 'topics' | 'replies';
    q: string;
    status: string;
    page: number;
    totalPages: number;
    total: number;
    topics: AdminTopicRow[];
    replies: any[];
    /** 改板块的目标列表；回复 tab 用不到，可缺省 */
    categories?: Category[];
  },
): string {
  const tabHref = (tab: 'topics' | 'replies') =>
    `/admin/topics?tab=${tab}${data.q ? `&q=${encodeURIComponent(data.q)}` : ''}`;

  const tabs = `<div class="tabs" role="tablist">
    <a class="tab ${data.tab === 'topics' ? 'is-active' : ''}" role="tab" aria-selected="${data.tab === 'topics'}" href="${tabHref('topics')}">${icon('message', 15)}${e(ctx.t('admin.tabTopics'))}</a>
    <a class="tab ${data.tab === 'replies' ? 'is-active' : ''}" role="tab" aria-selected="${data.tab === 'replies'}" href="${tabHref('replies')}">${icon('reply', 15)}${e(ctx.t('admin.tabReplies'))}</a>
  </div>`;

  const statusFilter = (key: string, label: string) =>
    `<a class="chip ${data.status === key ? 'is-active' : ''}" href="/admin/topics?tab=${data.tab}${data.q ? `&q=${encodeURIComponent(data.q)}` : ''}${key ? `&status=${key}` : ''}">${e(label)}</a>`;

  const topicRows = data.topics
    .map((t) => {
      const staffActions = [
        topicActionForm(ctx, t, t.is_pinned ? 'unpin' : 'pin', ctx.t(t.is_pinned ? 'admin.unpin' : 'admin.pin'), {
          icon: 'pin',
          className: 'admin-panel-item',
        }),
        topicActionForm(ctx, t, t.is_locked ? 'unlock' : 'lock', ctx.t(t.is_locked ? 'admin.unlock' : 'admin.lock'), {
          icon: t.is_locked ? 'unlock' : 'lock',
          className: 'admin-panel-item',
        }),
        topicActionForm(ctx, t, 'feature', ctx.t(t.is_featured ? 'admin.unfeature' : 'admin.feature'), {
          icon: 'sparkles',
          className: 'admin-panel-item',
        }),
        topicActionForm(ctx, t, 'delete', ctx.t('admin.delete'), {
          icon: 'trash',
          danger: true,
          confirm: true,
          className: 'admin-panel-item',
        }),
      ].join('');
      // 整行是 <details>：展开面板参与文档流，把下面的行推开，任何视口高度都点得到全部操作。
      // summary 的内容模型是 phrasing content，所以行内元素统一用 span（CSS 负责布局），
      // 不能放 div —— 浏览器能渲染，但标记本身是非法的。
      return `<details class="admin-row admin-row-topic">
        <summary class="admin-row-line">
          <span class="admin-row-main">
            <a class="admin-row-title" href="${topicPath({ id: t.id })}">${e(t.title)}</a>
            <span class="admin-row-meta">
              <a href="/u/${e(t.author_username)}">${e(t.author_name)}</a>
              <span class="meta-dot">·</span>
              <span>${e(t.category_name)}</span>
              <span class="meta-dot">·</span>
              <time datetime="${new Date(t.created_at).toISOString()}">${e(formatRelative(t.created_at, ctx.locale, ctx.t))}</time>
              ${
                t.visibility && t.visibility !== 'public'
                  ? `<span class="pill pill-lock">${icon('shield', 11)}${e(
                      ctx.t(visibilityLabelKey(t.visibility as 'public')),
                    )}${t.own_visibility ? '' : ` · ${e(ctx.t('visibility.inheritShort'))}`}</span>`
                  : ''
              }
            </span>
          </span>
          <span class="admin-row-status">${topicStatusBadges(ctx, t) || `<span class="muted admin-status-none">—</span>`}</span>
          <span class="admin-row-stats">
            <span class="admin-stat"><b>${t.reply_count}</b>${e(ctx.t('user.replies'))}</span>
            <span class="admin-stat"><b>${t.views}</b>${e(ctx.t('home.stats.views'))}</span>
          </span>
          <span class="admin-row-toggle btn btn-ghost btn-xs" aria-hidden="true">${icon('more', 15)}<span class="row-actions-label">${e(
            ctx.t('admin.actions'),
          )}</span></span>
        </summary>
        <div class="admin-row-panel">
          <div class="admin-panel-col">
            ${topicCategoryForm(ctx, t, data.categories || [])}
            ${topicVisibilityForm(ctx, t)}
          </div>
          <div class="admin-panel-col admin-panel-actions">
            <div class="admin-panel-label">${e(ctx.t('admin.actions'))}</div>
            ${staffActions}
          </div>
        </div>
      </details>`;
    })
    .join('');

  const replyRows = data.replies
    .map((p) => {
      const excerpt = excerptOf(String(p.content || ''), 110);
      return `<article class="admin-row${p.is_deleted ? ' is-muted-row' : ''}">
        <div class="admin-row-main">
          <div class="admin-row-meta admin-row-byline">
            ${avatar({ name: p.author_name, username: p.author_username, url: p.author_avatar, size: 26 })}
            <a href="/u/${e(p.author_username)}"><strong>${e(p.author_name)}</strong></a>
            <span class="meta-dot">·</span>
            <a href="${topicPath({ id: p.topic_id })}#p${p.id}">${e(ctx.t('admin.inTopic', { id: p.topic_id }))}</a>
            <span class="meta-dot">·</span>
            <time datetime="${new Date(p.created_at).toISOString()}">${e(formatRelative(p.created_at, ctx.locale, ctx.t))}</time>
            ${p.is_deleted ? `<span class="badge badge-danger">${e(ctx.t('admin.statusDeleted'))}</span>` : ''}
          </div>
          <p class="admin-row-excerpt">${e(excerpt || '—')}</p>
        </div>
        <div class="admin-row-status"></div>
        <div class="admin-row-stats"></div>
        ${
          p.is_deleted
            ? '<span class="muted">—</span>'
            : `<form method="post" action="/admin/posts/${p.id}/delete" data-confirm="${e(ctx.t('admin.confirmDelete'))}" class="row-actions">${csrfField(ctx)}<button class="btn btn-ghost btn-xs is-danger-text" type="submit">${icon('trash', 14)}<span class="row-actions-label">${e(ctx.t('admin.delete'))}</span></button></form>`
        }
      </article>`;
    })
    .join('');

  const isEmpty = data.tab === 'topics' ? data.topics.length === 0 : data.replies.length === 0;

  const body = `<section class="card">
      <div class="admin-toolbar">
        ${tabs}
        <form class="inline-search" method="get" action="/admin/topics" role="search">
          <input type="hidden" name="tab" value="${data.tab}" />
          ${data.tab === 'topics' && data.status ? `<input type="hidden" name="status" value="${e(data.status)}" />` : ''}
          ${icon('search', 15)}<input type="search" name="q" value="${e(data.q)}" placeholder="${e(
            ctx.t(data.tab === 'topics' ? 'admin.topicSearch' : 'admin.replySearch'),
          )}" aria-label="${e(ctx.t(data.tab === 'topics' ? 'admin.topicSearch' : 'admin.replySearch'))}" />
        </form>
      </div>
      ${
        data.tab === 'topics'
          ? `<div class="admin-filters">
              <div class="chip-row">${statusFilter('', ctx.t('admin.filterAll'))}${statusFilter('locked', ctx.t('admin.statusLocked'))}${statusFilter('pinned', ctx.t('admin.statusPinned'))}${statusFilter('featured', ctx.t('admin.statusFeatured'))}</div>
              <span class="admin-count">${e(ctx.t('admin.resultCount', { count: data.total }))}</span>
            </div>`
          : `<div class="admin-filters"><span class="admin-count">${e(ctx.t('admin.resultCount', { count: data.total }))}</span></div>`
      }
      ${isEmpty ? emptyState(ctx.t('state.empty'), ctx.t(data.q ? 'admin.searchEmpty' : 'admin.listEmpty')) : `<div class="admin-list ${data.tab === 'replies' ? 'admin-list-replies' : ''}">${data.tab === 'topics' ? topicRows : replyRows}</div>`}
      ${pagination(ctx, data.page, data.totalPages, '/admin/topics', new URLSearchParams({ tab: data.tab, ...(data.q ? { q: data.q } : {}), ...(data.status && data.tab === 'topics' ? { status: data.status } : {}) }))}
    </section>`;

  return shell(ctx, 'topics', ctx.t('admin.topics'), body);
}

export function adminCategories(
  ctx: Ctx,
  data: { categories: Category[]; edit?: Category | null; isNew?: boolean },
): string {
  const edit = data.edit || null;
  // 弹窗默认关闭；带 ?edit= / ?new=1 进来时（无 JS 回退）直接展开
  const dialogOpen = Boolean(edit || data.isNew);
  const title = edit ? ctx.t('admin.editCategory') : ctx.t('admin.newCategory');
  const submitLabel = edit ? ctx.t('admin.saveCategory') : ctx.t('admin.createCategory');

  const form = `<form class="modal-form" method="post" action="${edit ? `/admin/categories/${edit.id}` : '/admin/categories'}">
      ${csrfField(ctx)}
      <header class="modal-head">
        <h2 data-modal-title>${e(title)}</h2>
        <a class="modal-close" href="/admin/categories" data-dialog-close aria-label="${e(ctx.t('action.close'))}">${icon('close', 18)}</a>
      </header>
      <div class="modal-body">
        <div class="form-grid">
          <div class="field">
            <label class="label" for="cat_name">${e(ctx.t('admin.categoryName'))}</label>
            <input class="input" id="cat_name" name="name" required maxlength="40" value="${e(edit?.name || '')}" />
          </div>
          <div class="field">
            <label class="label" for="cat_name_en">${e(ctx.t('admin.categoryNameEn'))}</label>
            <input class="input" id="cat_name_en" name="name_en" maxlength="40" value="${e(edit?.name_en || '')}" />
          </div>
          <div class="field">
            <label class="label" for="cat_slug">${e(ctx.t('admin.categorySlug'))}</label>
            <input class="input" id="cat_slug" name="slug" required pattern="[a-z0-9-]+" maxlength="40" value="${e(edit?.slug || '')}" />
          </div>
          <div class="field">
            <label class="label" for="cat_icon">${e(ctx.t('admin.icon'))}</label>
            <select class="select" id="cat_icon" name="icon">
              ${['chat', 'code', 'lifebuoy', 'box', 'coffee', 'megaphone', 'fire', 'sparkles']
                .map((n) => `<option value="${n}" ${edit?.icon === n ? 'selected' : ''}>${n}</option>`)
                .join('')}
            </select>
          </div>
          <div class="field">
            <label class="label" for="cat_color">${e(ctx.t('admin.color'))}</label>
            <input class="input input-color" id="cat_color" name="color" type="color" value="${e(edit?.color || '#cc785c')}" />
          </div>
          <div class="field">
            <label class="label" for="cat_position">${e(ctx.t('admin.position'))}</label>
            <input class="input" id="cat_position" name="position" type="number" min="0" max="999" value="${edit?.position ?? 0}" />
          </div>
        </div>
        <div class="field">
          <label class="label" for="cat_description">${e(ctx.t('admin.categoryDesc'))}</label>
          <input class="input" id="cat_description" name="description" maxlength="160" value="${e(edit?.description || '')}" />
        </div>
        <div class="field">
          <label class="label" for="cat_description_en">${e(ctx.t('admin.categoryDescEn'))}</label>
          <input class="input" id="cat_description_en" name="description_en" maxlength="160" value="${e(edit?.description_en || '')}" />
        </div>
        <div class="field">
          <label class="label" for="cat_visibility">${e(ctx.t('visibility.label'))}</label>
          <select class="select" id="cat_visibility" name="visibility">
            ${VISIBILITIES.map(
              (v) => `<option value="${v}" ${(edit?.visibility || 'public') === v ? 'selected' : ''}>${e(ctx.t(visibilityLabelKey(v)))}</option>`,
            ).join('')}
          </select>
          <span class="hint">${e(ctx.t('visibility.hint'))}</span>
        </div>
      </div>
      <footer class="modal-foot">
        <a class="btn btn-ghost" href="/admin/categories" data-dialog-close>${e(ctx.t('action.cancel'))}</a>
        <button class="btn btn-primary" type="submit" data-modal-submit>${e(submitLabel)}</button>
      </footer>
    </form>`;

  // 文案走 data-*，前端切换模式时直接复用同一份本地化字符串
  const dialog = `<dialog class="modal" id="catDialog" aria-label="${e(title)}"${dialogOpen ? ' open' : ''}
      data-new-label="${e(ctx.t('admin.newCategory'))}" data-edit-label="${e(ctx.t('admin.editCategory'))}"
      data-create-label="${e(ctx.t('admin.createCategory'))}" data-save-label="${e(ctx.t('admin.saveCategory'))}">
      ${form}
    </dialog>`;

  const rows = data.categories
    .map((c) => {
      // 行数据给前端填充弹窗用；无 JS 时链接本身仍会带上 ?edit=id
      const payload = JSON.stringify({
        id: c.id,
        name: c.name,
        name_en: c.name_en || '',
        slug: c.slug,
        icon: c.icon || 'chat',
        color: c.color || '#cc785c',
        position: c.position,
        description: c.description || '',
        description_en: c.description_en || '',
        visibility: c.visibility || 'public',
        admin_only: c.admin_only ? 1 : 0,
      });
      return `<article class="admin-row">
        <span class="admin-row-cat" style="--c:${e(c.color || '#cc785c')}" aria-hidden="true">${icon(c.icon || 'chat', 20)}</span>
        <div class="admin-row-main">
          <a class="admin-row-title" href="/c/${e(c.slug)}">${e(c.name)}</a>
          <div class="admin-row-meta">
            <span>${e(c.slug)}${c.name_en ? ` · ${e(c.name_en)}` : ''}</span>
            <span class="meta-dot">·</span>
            <span>${e(ctx.t('admin.position'))} ${c.position}</span>
            ${c.visibility !== 'public' ? `<span class="pill pill-lock">${icon('lock', 11)}${e(ctx.t(visibilityLabelKey(c.visibility as 'public')))}</span>` : ''}
          </div>
        </div>
        <div class="admin-row-stats">
          <span class="admin-stat"><b>${c.topic_count}</b>${e(ctx.t('home.stats.topics'))}</span>
          <span class="admin-stat"><b>${c.post_count}</b>${e(ctx.t('home.stats.posts'))}</span>
        </div>
        <details class="dropdown row-actions">
          <summary class="btn btn-ghost btn-xs" aria-label="${e(ctx.t('admin.actions'))}">${icon('more', 15)}<span class="row-actions-label">${e(ctx.t('admin.actions'))}</span></summary>
          <div class="dropdown-panel">
            <a class="dropdown-item" href="/admin/categories?edit=${c.id}" data-dialog="catDialog" data-cat="${e(payload)}">${icon('edit', 15)}${e(
              ctx.t('action.edit'),
            )}</a>
            <div class="dropdown-sep"></div>
            <form method="post" action="/admin/categories/${c.id}/delete" data-confirm="${e(ctx.t('admin.confirmDelete'))}">
              ${csrfField(ctx)}
              <button class="dropdown-item is-danger" type="submit">${icon('trash', 15)}${e(ctx.t('action.delete'))}</button>
            </form>
          </div>
        </details>
      </article>`;
    })
    .join('');

  const body = `<section class="card">
      <div class="card-head"><h2>${e(ctx.t('admin.categories'))}</h2><span class="muted">${data.categories.length}</span></div>
      <div class="admin-list admin-list-cats">
        ${rows || `<div class="empty-cell">${e(ctx.t('state.empty'))}</div>`}
      </div>
    </section>
    ${dialog}`;

  const headAction = `<a class="btn btn-primary btn-sm" href="/admin/categories?new=1" data-dialog="catDialog">${icon(
    'plus',
    14,
  )}${e(ctx.t('admin.newCategory'))}</a>`;

  return shell(ctx, 'categories', ctx.t('admin.categories'), body, headAction);
}

export function adminReports(
  ctx: Ctx,
  reports: {
    id: number;
    target_type: string;
    target_id: number;
    reason: string;
    detail: string | null;
    status: string;
    created_at: number;
    reporter_name: string;
    reporter_username: string;
    topic_id: number | null;
    topic_title: string | null;
  }[],
): string {
  const statusLabel = (s: string) =>
    s === 'pending' ? ctx.t('admin.pending') : s === 'resolved' ? ctx.t('admin.resolved') : ctx.t('admin.dismissed');

  // 举报理由是固定枚举，展示成可读文案；未知值原样显示，方便排查
  const reasonLabel = (reason: string) => {
    const key = `report.reason.${reason}`;
    const text = ctx.t(key);
    return text === key ? reason : text;
  };

  const body = `<section class="card">
      <div class="card-head"><h2>${e(ctx.t('admin.reportsList'))}</h2></div>
      ${
        reports.length
          ? `<div class="report-list">
              ${reports
                .map(
                  (r) => `<div class="report-item">
                    <div class="report-head">
                      <span class="badge ${r.status === 'pending' ? 'badge-warn' : 'badge-ok'}">${e(statusLabel(r.status))}</span>
                      <strong>${e(reasonLabel(r.reason))}</strong>
                      <span class="muted">· ${e(r.target_type)} #${r.target_id}</span>
                      <span class="report-time">${e(formatDateTime(r.created_at, ctx.locale))}</span>
                    </div>
                    ${r.detail ? `<p class="report-detail">${e(r.detail)}</p>` : ''}
                    <div class="report-meta">
                      <span>${e(ctx.t('admin.reporter'))}: <a href="/u/${e(r.reporter_username)}">${e(r.reporter_name)}</a></span>
                      ${r.topic_id ? `<a href="${topicPath({ id: r.topic_id })}" target="_blank">${e(r.topic_title || '#')} ${icon('share', 12)}</a>` : ''}
                    </div>
                    ${
                      r.status === 'pending'
                        ? `<div class="report-actions">
                            <form method="post" action="/admin/reports/${r.id}">
                              ${csrfField(ctx)}<input type="hidden" name="status" value="resolved" />
                              <button class="btn btn-outline btn-xs" type="submit">${e(ctx.t('admin.resolve'))}</button>
                            </form>
                            <form method="post" action="/admin/reports/${r.id}">
                              ${csrfField(ctx)}<input type="hidden" name="status" value="dismissed" />
                              <button class="btn btn-ghost btn-xs" type="submit">${e(ctx.t('admin.dismiss'))}</button>
                            </form>
                          </div>`
                        : ''
                    }
                  </div>`,
                )
                .join('')}
            </div>`
          : emptyState(ctx.t('admin.noReports'), ctx.t('notif.emptyDesc'))
      }
    </section>`;
  return shell(ctx, 'reports', ctx.t('admin.reports'), body);
}

export function adminSettings(ctx: Ctx, settings: Record<string, string>): string {
  const body = `<form class="card form-card" method="post" action="/admin/settings">
      ${csrfField(ctx)}
      <h2>${e(ctx.t('admin.siteSettings'))}</h2>
      <div class="field">
        <label class="label" for="site_name">${e(ctx.t('admin.siteName'))}</label>
        <input class="input" id="site_name" name="site_name" value="${e(settings.site_name || ctx.siteName)}" maxlength="40" />
      </div>
      <div class="field">
        <label class="label" for="announcement">${e(ctx.t('admin.announcement'))}</label>
        <textarea class="textarea" id="announcement" name="announcement" rows="3" maxlength="300">${e(
          settings.announcement || '',
        )}</textarea>
        <span class="hint">${e(ctx.t('admin.announcementHint'))}</span>
      </div>
      <label class="checkbox"><input type="checkbox" name="allow_registration" value="1" ${
        settings.allow_registration !== 'false' ? 'checked' : ''
      } /><span>${e(ctx.t('admin.allowRegistration'))}</span></label>
      <div class="form-actions"><button class="btn btn-primary" type="submit">${e(ctx.t('admin.saveSettings'))}</button></div>
    </form>
    <section class="card form-card">
      <h2>${e(ctx.t('auth.linkTitle'))}</h2>
      <div class="account-list">
        <div class="account-row"><span class="oauth-mark" style="--c:#24292f">D1</span><div class="account-info"><strong>Cloudflare D1</strong><span>SQLite · edge</span></div></div>
        <div class="account-row"><span class="oauth-mark" style="--c:#f38020">CF</span><div class="account-info"><strong>Cloudflare Workers</strong><span>V8 isolate</span></div></div>
      </div>
    </section>`;
  return shell(ctx, 'settings', ctx.t('admin.siteSettings'), body);
}

/* ------------------------------------------------------------------ 审计日志 */

const AUDIT_ACTION_KEYS: Record<string, string> = {
  'user.role': 'audit.user.role',
  'user.ban': 'audit.user.ban',
  'user.unban': 'audit.user.unban',
  'user.mute': 'audit.user.mute',
  'user.mute.1h': 'audit.user.muteTime',
  'user.mute.24h': 'audit.user.muteTime',
  'user.mute.7d': 'audit.user.muteTime',
  'user.mute.30d': 'audit.user.muteTime',
  'user.unmute': 'audit.user.unmute',
  'topic.pin': 'audit.topic.pin',
  'topic.unpin': 'audit.topic.unpin',
  'topic.lock': 'audit.topic.lock',
  'topic.unlock': 'audit.topic.unlock',
  'topic.feature': 'audit.topic.feature',
  'topic.delete': 'audit.topic.delete',
  'topic.restore': 'audit.topic.restore',
  'topic.category': 'audit.topic.category',
  'topic.visibility': 'audit.topic.visibility',
  'post.delete': 'audit.post.delete',
  'category.create': 'audit.category.create',
  'category.update': 'audit.category.update',
  'category.delete': 'audit.category.delete',
  'report.resolved': 'audit.report.resolved',
  'report.dismissed': 'audit.report.dismissed',
};

export function adminAudit(ctx: Ctx, logs: any[]): string {
  const rows = logs
    .map((a) => {
      const key = AUDIT_ACTION_KEYS[a.action] || 'audit.unknown';
      const detail = a.action.startsWith('user.mute.')
        ? ctx.t('audit.muteDetail', { duration: a.action.split('.')[2] || '' })
        : a.action === 'user.role'
          ? ctx.t('audit.roleDetail', { role: a.detail })
          : a.detail;
      const targetLink =
        a.target_type === 'topic' && a.target_id
          ? `<a href="${topicPath({ id: Number(a.target_id) })}">#${e(a.target_id)}</a>`
          : a.target_type === 'user' && a.target_id
            ? `<code class="muted">${e(String(a.target_id).slice(0, 8))}…</code>`
            : a.target_id
              ? `<code class="muted">${e(a.target_id)}</code>`
              : '';
      return `<tr>
        <td>
          <div class="table-user">
            ${avatar({ name: a.actor_name || '?', username: a.actor_username || '', url: a.actor_avatar, size: 26 })}
            <span>${a.actor_username ? `<a href="/u/${e(a.actor_username)}">${e(a.actor_name || a.actor_username)}</a>` : `<span class="muted">${e(a.actor_name || '?')}</span>`}</span>
          </div>
        </td>
        <td><span class="badge">${e(ctx.t(key))}</span></td>
        <td>${targetLink}</td>
        <td class="muted">${e(detail)}</td>
        <td class="num muted">${e(formatDateTime(a.created_at, ctx.locale))}</td>
      </tr>`;
    })
    .join('');

  const body = `<section class="card">
      <div class="card-head"><h2>${e(ctx.t('audit.title'))}</h2><span class="muted">${e(ctx.t('audit.desc'))}</span></div>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr>
            <th>${e(ctx.t('audit.actor'))}</th><th>${e(ctx.t('audit.action'))}</th>
            <th>${e(ctx.t('audit.target'))}</th><th>${e(ctx.t('audit.detail'))}</th><th>${e(ctx.t('admin.date'))}</th>
          </tr></thead>
          <tbody>${rows || `<tr><td colspan="5" class="empty-cell">${e(ctx.t('state.empty'))}</td></tr>`}</tbody>
        </table>
      </div>
    </section>`;

  return shell(ctx, 'audit', ctx.t('audit.title'), body);
}
