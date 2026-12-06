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

/* ------------------------------------------------------------------ 下拉内分段按钮（紧凑） */

export interface ChipsFormOptions {
  /** 表单 POST 地址 */
  action: string;
  /** 当前值；空串表示「继承板块」 */
  current: string;
  /** CSRF 令牌 */
  csrf: string;
  /** 额外隐藏字段（back / action 等） */
  hidden?: Record<string, string>;
  /** 字段名，默认 visibility */
  name?: string;
  /** 是否提供「继承板块」选项；默认 true */
  allowInherit?: boolean;
  /** id 前缀，同一页多个表单时避免冲突 */
  idPrefix?: string;
}

/**
 * 详情页操作面板里的可见性：两行 chips + 保存。
 *
 * 之前用竖列表（每行即按钮），面板高度约 395px，移动端会把底部的删除项顶出视口。
 * chips 排成两行后高度减半，并且保留「不点即不提交」的显式保存语义——
 * 下拉面板里误触一档就改掉帖子权限，代价比多点一次保存大。
 */
export function visibilityChipsForm(ctx: Ctx, opts: ChipsFormOptions): string {
  const name = opts.name || 'visibility';
  const prefix = opts.idPrefix || `vis-panel-${name}`;
  const current = opts.current;

  // 当前档位高于查看者可选范围时（例如站务打开一帖 admin 档、而 chips 只渲染到 staff），
  // 没有任何 radio 会被 checked。此时直接点「保存」会提交空串，服务端按「继承板块」处理，
  // 等于把帖子静默降级——补一个同名默认值，保证不改选时保存的是原值。
  // 放在 chips 之后：若用户改选了某档，checked 的 radio 在文档序里更靠前，仍会优先被读取。
  const selectable = VISIBILITIES.filter((v) => canPostAt(v, ctx.user));
  const fallback =
    current !== '' && !selectable.includes(normalizeVisibility(current)) ? normalizeVisibility(current) : null;

  const hidden = Object.entries(opts.hidden || {})
    .map(([k, v]) => `<input type="hidden" name="${e(k)}" value="${e(v)}" />`)
    .join('');

  return `<form class="vis-panel-form" method="post" action="${e(opts.action)}">
      <input type="hidden" name="_csrf" value="${e(opts.csrf)}" />
      ${hidden}
      ${visibilityChips(ctx, {
        name,
        selected: normalizeVisibility(current),
        inheritSelected: current === '',
        allowInherit: opts.allowInherit !== false,
        idPrefix: prefix,
        size: 'sm',
      })}
      ${fallback ? `<input type="hidden" name="${e(name)}" value="${e(fallback)}" />` : ''}
      <button class="btn btn-primary btn-xs vis-panel-save" type="submit">${e(ctx.t('action.save'))}</button>
    </form>`;
}
