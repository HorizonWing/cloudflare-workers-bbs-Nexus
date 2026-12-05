import type { Ctx } from '../types';
import { escapeHtml as e } from '../lib/utils';
import { icon } from './ui';
import {
  VISIBILITIES,
  canPostAt,
  normalizeVisibility,
  visibilityLabelKey,
  type Visibility,
} from '../lib/visibility';

/**
 * 可见性分段按钮（chips）。
 *
 * 无 JS 依赖：原生 radio + label，键盘 Tab/方向键由浏览器负责。
 * 服务端先渲染 `.is-active`，`:has(:checked)` 作即时反馈的补充。
 */

export const VISIBILITY_ICONS: Record<Visibility, string> = {
  public: 'globe',
  member: 'user',
  staff: 'shield',
  admin: 'lock',
};

export interface ChipsOptions {
  /** 表单字段名，默认 visibility */
  name?: string;
  /** 当前选中档位 */
  selected: Visibility;
  /** 可选档位；不传 = 按当前用户权限过滤 */
  options?: readonly Visibility[];
  /** 同页多个表单时避免 id 冲突 */
  idPrefix?: string;
  /** 是否提供「继承板块」选项（详情页用），值为空串 */
  allowInherit?: boolean;
  /** 「继承板块」是否为当前状态；为 true 时 chips 全部不选中 */
  inheritSelected?: boolean;
  /** 尺寸：sm 用于下拉面板 */
  size?: 'md' | 'sm';
}

export function visibilityChips(ctx: Ctx, opts: ChipsOptions): string {
  const name = opts.name || 'visibility';
  const prefix = opts.idPrefix || name;
  const size = opts.size || 'md';
  const options = (opts.options || VISIBILITIES.filter((v) => canPostAt(v, ctx.user))).filter((v) =>
    canPostAt(v, ctx.user),
  );

  const chips = options
    .map((value) => {
      const id = `${prefix}-${value}`;
      const checked = !opts.inheritSelected && opts.selected === value;
      return `<label class="vis-chip ${checked ? 'is-active' : ''} vis-chip-${size}" for="${e(id)}">
        <input type="radio" id="${e(id)}" name="${e(name)}" value="${e(value)}"${checked ? ' checked' : ''} />
        ${icon(VISIBILITY_ICONS[value] || 'globe', size === 'sm' ? 13 : 15)}
        <span>${e(ctx.t(visibilityLabelKey(value)))}</span>
      </label>`;
    })
    .join('');

  const inherit = opts.allowInherit
    ? `<label class="vis-inherit${opts.inheritSelected ? ' is-active' : ''}" for="${e(prefix)}-inherit">
        <input type="radio" id="${e(prefix)}-inherit" name="${e(name)}" value=""${opts.inheritSelected ? ' checked' : ''} />
        <span>${e(ctx.t('visibility.inherit'))}</span>
      </label>`
    : '';

  return `<fieldset class="vis-fieldset vis-fieldset-${size}">
      <legend class="vis-legend">${e(ctx.t('visibility.label'))}</legend>
      <div class="vis-chips">${chips}${inherit}</div>
    </fieldset>`;
}

/** 供前端联动用：板块默认可见性写进 option 的 data-* */
export function visibilityDefaultFor(categoryVisibility: string | null | undefined): Visibility {
  return normalizeVisibility(categoryVisibility || 'public');
}

/* ------------------------------------------------------------------ 下拉内竖列表 */

export interface ListFormOptions {
  /** 表单 POST 地址 */
  action: string;
  /** 当前值；空串表示「继承板块」 */
  current: string;
  /** CSRF 令牌 */
  csrf: string;
  /** 额外隐藏字段（后台的 q / status / action 等） */
  hidden?: Record<string, string>;
  /** 字段名，默认 visibility */
  name?: string;
  /** 是否提供「继承板块」行；默认 true */
  allowInherit?: boolean;
  /** 分组标签，默认「可见性」 */
  label?: string;
}

/**
 * 下拉面板里的可见性竖列表：每行本身就是提交按钮，点击立即生效。
 *
 * 之所以不用分段按钮：下拉面板只有 ~208px 宽，四档横向并排会被截断成
 * 「继承板块（」这种残字；竖列表在同样宽度下能完整表达，且省掉保存按钮。
 */
export function visibilityListForm(ctx: Ctx, opts: ListFormOptions): string {
  const name = opts.name || 'visibility';
  const allowInherit = opts.allowInherit !== false;
  const options = VISIBILITIES.filter((v) => canPostAt(v, ctx.user));

  const row = (value: string, label: string, iconName: string, isCurrent: boolean) =>
    `<button class="vis-list-item${isCurrent ? ' is-current' : ''}" type="submit"
        name="${e(name)}" value="${e(value)}"${isCurrent ? ' aria-current="true"' : ''}>
        <span class="vis-list-icon">${icon(iconName, 15)}</span>
        <span class="vis-list-label">${e(label)}</span>
        <span class="vis-list-check">${icon('check', 14)}</span>
      </button>`;

  const rows = [
    allowInherit ? row('', ctx.t('visibility.inherit'), 'listIcon', opts.current === '') : '',
    ...options.map((v) => row(v, ctx.t(visibilityLabelKey(v)), VISIBILITY_ICONS[v] || 'globe', opts.current === v)),
  ].join('');

  const hidden = Object.entries(opts.hidden || {})
    .map(([k, v]) => `<input type="hidden" name="${e(k)}" value="${e(v)}" />`)
    .join('');

  return `<form method="post" action="${e(opts.action)}">
      <input type="hidden" name="_csrf" value="${e(opts.csrf)}" />
      ${hidden}
      <div class="vis-list" role="group" aria-label="${e(opts.label || ctx.t('visibility.label'))}">${rows}</div>
    </form>`;
}
