import type { Env } from '../env';

/**
 * 轻量级 bot / 爬虫防护。
 *
 * 分工（2026-12 升级后）：
 *   - **写路径**由 Cloudflare Turnstile 负责（见 lib/turnstile.ts）——平台原生、
 *     只校验提交动作，不拦匿名阅读；
 *   - 这里只保留两件不依赖 UA 判断的事：**扫描路径拦截**（漏洞扫描器打 /wp-admin
 *     这类路径，命中即 403 且不查库）与**搜索引擎 / 社交预览的越权拦截**
 *     （它们不得进入 /admin、/api、/search）。
 *
 * 已退役的规则：AI 爬虫 / 脚本客户端 UA 黑名单。
 * 原因：UA 可随意伪造，挡不住真正的对手；却会误伤监控探针、合法的匿名抓取，
 * 也让「读路径匿名可抓」的 SEO 约定变脆。数量级防护交给边缘层
 * （Cloudflare Bot Fight Mode + 限流规则，见 README「防爬虫」一节）。
 */

/** 搜索引擎：放行（收录需要），但禁止其访问后台与 API */
const SEARCH_ENGINES =
  /(Googlebot|Google-InspectionTool|Storebot-Google|Bingbot|BingPreview|Baiduspider|YandexBot|DuckDuckBot|Sogou (web|inst|spider)|360Spider|HaosouSpider|Applebot|NaverBot|Yeti)/i;

/** 社交平台链接预览：放行（分享卡片依赖它） */
const SOCIAL_PREVIEW =
  /(Twitterbot|facebookexternalhit|TelegramBot|Discordbot|Slackbot|LinkedInBot|WhatsApp|Pinterestbot|redditbot|Mastodon|Embedly|SkypeUriPreview)/i;

/** 典型漏洞扫描路径：命中即拒，且不触发任何数据库查询 */
const SCAN_PATHS =
  /^\/(wp-admin|wp-login\.php|wp-content|wp-includes|wp-json|xmlrpc\.php|\.env|\.git|\.svn|\.hg|phpmyadmin|pma|myadmin|admin\.php|administrator|config\.(json|php|ya?ml|xml)|actuator|solr|jmx-console|web-console|console|vendor\/|\.aws|\.ssh|backup|bak|db\.sql|dump\.sql|database\.sql|\.DS_Store|HNAP1|cgi-bin|owa|autodiscover|ecp|\.well-known\/security\.txt|server-status|telescope|_ignition|\.idea|\.vscode)/i;

const BOT_HEADERS: Record<string, string> = {
  'content-type': 'text/plain; charset=utf-8',
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex, nofollow',
};

function deny(reason: string, status = 403, message = 'Forbidden'): Response {
  return new Response(message, { status, headers: { ...BOT_HEADERS, 'x-bot-guard': reason } });
}

export interface GuardDecision {
  blocked: boolean;
  reason?: string;
  /** 是否已通过搜索引擎 / 社交预览验证（用于放宽限流） */
  trustedBot?: boolean;
}

/**
 * 纯判定函数，不产生副作用，方便单测与在 index.ts 里复用。
 */
export function inspectRequest(req: Request, env: Env): GuardDecision {
  // 允许用 BOT_GUARD=off 临时关闭（例如接入监控探针时）
  if ((env.BOT_GUARD || '').toLowerCase() === 'off') return { blocked: false };

  const url = new URL(req.url);
  const path = url.pathname;

  // RFC 9116 security.txt：审计发现被下方 scan-path 规则 403 误伤，先于扫描路径判断放行
  if (path === '/security.txt' || path === '/.well-known/security.txt') {
    return { blocked: false, trustedBot: true };
  }

  if (SCAN_PATHS.test(path)) return { blocked: true, reason: 'scan-path' };

  // 健康检查允许空 UA（监控系统常用）；robots / sitemap / feed 对所有 UA 开放，
  // 既不查库，也让守规矩的爬虫能读到我们的规则。
  if (path === '/healthz') return { blocked: false };
  if (path === '/robots.txt' || path === '/sitemap.xml' || path === '/feed.xml') {
    return { blocked: false, trustedBot: true };
  }

  // UA 只用于识别「搜索引擎 / 社交预览」并限制其越权访问，不再作为拦截依据
  const ua = (req.headers.get('user-agent') || '').trim();

  if (ua && SEARCH_ENGINES.test(ua)) {
    // 搜索引擎不得进入后台 / API / 搜索页（防止被当成内容抓取入口）
    if (path.startsWith('/admin') || path.startsWith('/api/') || path.startsWith('/search')) {
      return { blocked: true, reason: 'search-bot-offlimits' };
    }
    return { blocked: false, trustedBot: true };
  }

  if (ua && SOCIAL_PREVIEW.test(ua)) {
    if (path.startsWith('/admin') || path.startsWith('/api/')) {
      return { blocked: true, reason: 'social-bot-offlimits' };
    }
    return { blocked: false, trustedBot: true };
  }

  return { blocked: false };
}

/**
 * 直接返回响应（命中拦截时）或 null（放行）。
 */
export function guardRequest(req: Request, env: Env): Response | null {
  const decision = inspectRequest(req, env);
  if (!decision.blocked) return null;
  return deny(decision.reason || 'blocked');
}

/** 429：给匿名突发流量降速时使用，附带 Retry-After */
export function tooManyRequests(retryAfter: number): Response {
  return new Response('Too Many Requests', {
    status: 429,
    headers: {
      ...BOT_HEADERS,
      'retry-after': String(Math.max(1, retryAfter)),
      'x-bot-guard': 'rate-limit',
    },
  });
}
