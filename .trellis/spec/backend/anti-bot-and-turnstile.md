# 防爬 / 人机验证边界

> 2026-12 升级后，读路径与写路径的防护是**分开的两套**。改任一层的规则前先读这份。

## 1. 分层

| 层 | 位置 | 作用范围 | 拦截依据 |
|---|---|---|---|
| 边缘 | `scripts/edge-guard.mjs` → Cloudflare | 全部请求 | Bot Fight Mode / WAF / AI 爬虫块 |
| 应用 · 扫描路径 | `src/lib/botguard.ts` | 全部请求 | 路径正则（`/wp-admin`、`/.env`…） |
| 应用 · 越权 | `src/lib/botguard.ts` | 仅 UA 命中搜索引擎 / 社交预览 | 路径前缀（`/admin`、`/api/`、`/search`） |
| 应用 · 人机验证 | `src/lib/turnstile.ts` | **仅写路径** | Turnstile token |

## 2. 硬约定

- **读路径不得加人机验证。** sitemap、RSS、正文、板块页必须对匿名（含无 UA、curl）返回 200，
  这是 SEO 与可分享性的前提。
- **不再按 UA 判由来客身份。** AI 爬虫 / 脚本客户端 / 空 UA 的黑名单已退役：
  UA 可伪造，挡不住对手，却会误伤监控探针。新的 UA 规则应加到边缘层。
- **写路径必须过 Turnstile**，当前挂载：注册、登录、初始化管理员、发新帖、回复。
  私信暂不挂载（需要先登录，且没有对外暴露面）。
- Turnstile 的两项配置都配齐才启用；缺任一项整条链路自动关闭（本地与 fork 不需要密钥）。

## 3. 接入写法

服务端校验放在**任何数据库查询之前**，并且失败分支要和该路由的既有失败形态一致：

```ts
// 表单型页面（登录 / 注册 / 初始化）：回渲染页面 + 对应状态码
if (!(await verifyTurnstile(ctx.env, ctx.form?.get('cf-turnstile-response') as string | null, clientIp(ctx.req)))) {
  return ctx.html(authPage(ctx, { /* … */ error: ctx.t('turnstile.failed') }), 403);
}

// 跳转型路由（发帖 / 回复）：带 flash 回到原页面
if (!(await verifyTurnstile(...))) return ctx.redirect(back, 'turnstile.failed', 'error');
```

页面侧：

- 表单里放 `${turnstileWidget(ctx)}`
- `layout(ctx, { …, turnstile: true })` 才会加载官方脚本
- widget 依赖 `cf-turnstile-response` 隐藏字段，**不要**改名

## 4. 本地开发

用 Cloudflare 官方**测试密钥**（永远通过），不要用线上密钥 —— 线上 widget 只绑定生产域名，
在 localhost 会渲染成「无法连接」，看不出真实行为。

```
TURNSTILE_SITE_KEY=1x00000000000000000000AA   # 官方测试 site key（总是通过）
TURNSTILE_SECRET=1x0000000000000000000000000000000AA
```

线上：site key 进 `wrangler.toml` 的 `[vars]`（公开值），secret 只用 `wrangler secret put TURNSTILE_SECRET`。

## 5. 验证清单

- 无 token POST 登录 / 发帖 → 403 或带错误 flash 回跳，且**没有**产生数据库写入
- 真浏览器提交 → 正常成功
- 匿名 GET `/`、`/c/:slug`、`/topics/:id`、`/sitemap.xml`、`/feed.xml` → 200（无 UA 与 curl 也要 200）
- Googlebot UA 打 `/admin` → 403
