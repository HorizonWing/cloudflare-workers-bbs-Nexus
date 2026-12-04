import type { Env } from '../env';
import { isValidObjectKey, mimeForKey } from '../lib/uploads';

/**
 * 站内图片读取。
 *
 * bucket 不开 r2.dev 公共域名，所有图片都从这里出去，好处是：
 *   - 缓存头由我们控制（一年 + immutable，因为对象键随机生成，内容永不改写）
 *   - 单张图可以随时下线（删 R2 对象即可 404）
 *   - 不暴露 bucket 名与内部结构
 *
 * 对象键里有随机串，等于不可猜的公共 URL；因此这里不要求登录，
 * 否则外链到站外的图片会 401，邮件 / 客户端里也打不开。
 *
 * 注意：路由匹配按路径段数比较，而对象键自带 2026/12/ 前缀（4 段），
 * 所以这里不走 router，由 index.ts 在 dispatch 之前直接调用。
 */
export async function serveMedia(env: Env, pathname: string): Promise<Response | null> {
  if (!pathname.startsWith('/media/')) return null;
  if (!env.UPLOADS) return new Response('Not Found', { status: 404 });

  const key = pathname.slice('/media/'.length);
  if (!isValidObjectKey(key)) return new Response('Not Found', { status: 404 });

  const obj = await env.UPLOADS.get(key);
  if (!obj) return new Response('Not Found', { status: 404 });

  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('content-type', obj.httpMetadata?.contentType || mimeForKey(key));
  headers.set('cache-control', 'public, max-age=31536000, immutable');
  if (obj.httpEtag) headers.set('etag', obj.httpEtag);
  // 用户上传内容：只允许按图片解析。这里不加 CSP —— 直接打开图片时浏览器的
  // 图片查看器会因 default-src 'none' 报一堆控制台错误，而 nosniff 加上正确的
  // image/* Content-Type 已经足够阻止它被当成 HTML / 脚本执行。
  headers.set('x-content-type-options', 'nosniff');
  headers.set('content-disposition', 'inline');

  return new Response(obj.body, { headers });
}
