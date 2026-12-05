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
