import type { Env } from '../env';
import { escapeHtml } from './utils';

/**
 * Cloudflare Turnstile：平台原生的 bot 验证。
 *
 * 与 `botguard.ts` 的分工：
 *   - botguard 是应用层 UA 黑名单，读路径也拦（会误伤监控脚本 / 合法的匿名抓取）；
 *   - Turnstile 只挂在**写路径**（注册 / 登录 / 发帖 / 回复），读路径保持匿名可抓，
 *     SEO 与 sitemap / RSS 完全不受影响。
 *
 * 未配置 SITE_KEY / SECRET 时整条链路自动关闭（本地开发、fork 自部署都不需要先申请密钥）。
 */

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/** 前端 widget 的 script（CSP 里已放行该域） */
export const TURNSTILE_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js';

export function turnstileEnabled(env: Env): boolean {
  return !!(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET);
}

/**
 * 服务端校验 token。网络失败按「未通过」处理（fail-closed），
 * 但会打日志，避免 Cloudflare 侧故障时完全无法发言却查不到原因。
 */
export async function verifyTurnstile(env: Env, token: string | null | undefined, ip?: string | null): Promise<boolean> {
  if (!turnstileEnabled(env)) return true;
  if (!token) return false;

  const body = new FormData();
  body.append('secret', env.TURNSTILE_SECRET as string);
  body.append('response', token);
  if (ip) body.append('remoteip', ip);

  try {
    const res = await fetch(SITEVERIFY, { method: 'POST', body });
    if (!res.ok) {
      console.error('turnstile_http_error', res.status);
      return false;
    }
    const data = (await res.json()) as { success?: boolean; 'error-codes'?: string[] };
    if (!data.success) {
      console.warn('turnstile_rejected', (data['error-codes'] || []).join(','));
      return false;
    }
    return true;
  } catch (err) {
    console.error('turnstile_verify_failed', err);
    return false;
  }
}

/**
 * 表单里的 widget 片段。
 * div 上的 `cf-turnstile` class 由前端脚本接管；无 JS 时 script 不加载，
 * 服务端校验会失败，因此这里额外给一个 `noscript` 提示，而不是静默失败。
 */
export function turnstileWidget(ctx: { env: Env; t: (k: string) => string }): string {
  if (!turnstileEnabled(ctx.env)) return '';
  const key = escapeHtml(ctx.env.TURNSTILE_SITE_KEY as string);
  return (
    `<div class="cf-turnstile" data-sitekey="${key}" data-language="auto"></div>` +
    `<noscript><p class="hint hint-error">${escapeHtml(ctx.t('turnstile.required'))}</p></noscript>`
  );
}

/** 页面底部的脚本标签（每个页面加载一次即可） */
export function turnstileScript(ctx: { env: Env }): string {
  if (!turnstileEnabled(ctx.env)) return '';
  return `<script src="${TURNSTILE_SCRIPT}" async defer></script>`;
}
