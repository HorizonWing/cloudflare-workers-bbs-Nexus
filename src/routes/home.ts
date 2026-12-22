import { get } from '../router';
import {
  getTrendingTopics,
  getUserByUsername,
  hasUsers,
  isFollowingCategory,
  listTopics,
  popularTags,
  stats as fetchStats,
  visibleCategories,
} from '../lib/db';
import { buildSidebar } from '../views/layout';
import { aboutPage, categoriesPage, categoryPage, errorPage, homePage, searchPage } from '../views/pages';
import { parseIntParam } from '../lib/utils';
import { renderMarkdown } from '../lib/markdown';
import { searchTopics } from '../lib/search';
import { isPickIndexable, listPicks } from '../lib/picks';

get('/', async (ctx) => {
  if (!(await hasUsers(ctx.env))) return ctx.redirect('/setup');

  const rawSort = ctx.query.get('sort');
  const sort = rawSort === 'hot' ? 'hot' : rawSort === 'unanswered' ? 'unanswered' : 'latest';
  const page = parseIntParam(ctx.query.get('page'), 1);

  const categories = await visibleCategories(ctx.env, ctx.user);
  const [feed, siteStats, trending, tags] = await Promise.all([
    listTopics(ctx.env, { sort, page, perPage: 20, viewer: ctx.user }),
    fetchStats(ctx.env),
    getTrendingTopics(ctx.env, 5, ctx.user),
    popularTags(ctx.env, 12, ctx.user),
  ]);
  const sidebar = await buildSidebar(ctx, categories, trending, siteStats, tags);
  // 首页「出海精选」横条：与 /picks 落地页同一规则（互动分前 24 名里过索引门禁的前 3 篇），只链可索引页
  const homePicks = listPicks({ sort: 'popular', pageSize: 24 })
    .items.filter(isPickIndexable)
    .slice(0, 3);

  const html = homePage(ctx, {
    categories,
    topics: feed.topics,
    total: feed.total,
    page: feed.page,
    totalPages: feed.totalPages,
    sort,
    announcement: ctx.settings.announcement || '',
    sidebar,
    picks: homePicks,
  });
  return ctx.html(html);
});

get('/categories', async (ctx) => {
  const categories = await visibleCategories(ctx.env, ctx.user);
  return ctx.html(await categoriesPage(ctx, categories));
});

get('/c/:slug', async (ctx) => {
  const categories = await visibleCategories(ctx.env, ctx.user);
  const category = categories.find((c) => c.slug === ctx.params.slug) || null;
  // 板块本身不可见时与不存在同等处理，不泄漏存在性
  if (!category) return ctx.html(errorPage(ctx, 404), 404);

  const sort = ctx.query.get('sort') === 'hot' ? 'hot' : 'latest';
  const page = parseIntParam(ctx.query.get('page'), 1);
  const [feed, sidebar, followingCategory] = await Promise.all([
    listTopics(ctx.env, { categoryId: category.id, sort, page, perPage: 20, viewer: ctx.user }),
    buildSidebar(ctx, categories),
    isFollowingCategory(ctx.env, ctx.user?.id ?? null, category.id),
  ]);

  return ctx.html(
    categoryPage(ctx, {
      category,
      topics: feed.topics,
      page: feed.page,
      totalPages: feed.totalPages,
      sort,
      sidebar,
      followingCategory,
    }),
  );
});

get('/search', async (ctx) => {
  const q = (ctx.query.get('q') || '').trim().slice(0, 80);
  const page = parseIntParam(ctx.query.get('page'), 1);

  // 筛选条件：板块 / 作者 / 时间窗 / 排序
  const categories = await visibleCategories(ctx.env, ctx.user);
  const rawCategory = (ctx.query.get('c') || '').trim();
  const category = rawCategory ? categories.find((item) => item.slug === rawCategory) || null : null;
  const authorName = (ctx.query.get('u') || '').trim().slice(0, 40);
  const author = authorName ? await getUserByUsername(ctx.env, authorName) : null;
  const range = ctx.query.get('t') || '';
  const now = Date.now();
  const DAY = 86400000;
  const since = range === 'day' ? now - DAY : range === 'week' ? now - 7 * DAY : range === 'month' ? now - 30 * DAY : 0;
  const order = ctx.query.get('sort') === 'latest' ? 'latest' : 'relevance';

  const filter = {
    categoryId: category?.id,
    authorId: author?.id,
    since,
  };

  const result = q
    ? await searchTopics(ctx.env, q, { page, perPage: 20, filter, order, viewer: ctx.user })
    : { topics: [], total: 0, page: 1, totalPages: 1, mode: 'fts' as const, tookMs: 0 };

  return ctx.html(
    searchPage(ctx, {
      q,
      ...result,
      categories,
      activeCategory: category?.slug || '',
      activeAuthor: author ? { username: author.username, name: author.display_name } : null,
      // 用户输入了用户名但查不到人时给出提示，而不是静默忽略
      unknownAuthor: authorName && !author ? authorName : '',
      range,
      order,
    }),
  );
});

get('/about', (ctx) => {
  const zh = `# 关于 ${ctx.siteName}

${ctx.siteName} 是一个面向**独立开发者与出海站长**的中文 SEO 关键词研究社区：分享找词方法、搜索意图判断、竞争度评估与 Google Search Console 实操。社区运行在 **Cloudflare Workers + D1** 之上，边缘渲染、包体轻、支持 Markdown 与多种第三方登录。

# 运营者

本站由 **林舟**（[@linzhou](/u/linzhou)）独立开发与维护——从站点代码到内容更新都由站长本人负责。建站初衷：把「独立开发者出海如何做 SEO」这件事里零散的方法论、踩坑记录与可复制的操作步骤，沉淀成可以持续讨论和更新的中文帖子。

# 联系方式

- **站内私信**：登录后私信 [@linzhou](/u/linzhou)（最推荐，通常 1-2 个工作日内回复）
- **内容纠错 / 合作 / 广告**：同样请先通过站内私信联系，说明来意
- 站点问题与功能建议：欢迎直接发帖到「[站点公告](/c/announcements)」板块

# 社区准则

1. 保持友善，尊重不同观点
2. 不发布违法、侵权或骚扰内容
3. 发帖前先搜索，避免重复
4. 广告与推广请先联系管理员
5. 分享实操经验时请尽量给出数据来源与操作步骤，方便他人复现

# 隐私与数据

- 本站仅使用必要的 Cookie：登录会话、CSRF 防护与语言偏好
- 访问统计使用 Cloudflare Web Analytics（匿名聚合，不用于识别个人）
- 注册时提供的邮箱仅用于登录与必要的账户通知，不向第三方出售或共享
- 如需查询或删除你的账户数据，请通过站内私信联系运营者

# 版权与转载

本站原创内容版权归作者所有。转载请注明作者与原文链接（本站帖子 URL）；商业转载或批量采集请先联系运营者。

# 技术栈

- 运行时：Cloudflare Workers + D1 + R2
- 渲染：服务端直出 HTML，爬虫无需执行 JavaScript 即可读取正文
- 已向 Google Search Console 与 Bing Webmaster Tools 提交站点地图
- 支持 GitHub / Google / GitLab / Gitee / Discord / OIDC 登录与 Markdown 写作`;

  const en = `# About ${ctx.siteName}

${ctx.siteName} is a Chinese-language community for **indie developers and go-global site owners** doing SEO keyword research: finding keywords, judging search intent, assessing competition, and hands-on Google Search Console work. It runs on **Cloudflare Workers + D1** with edge rendering and Markdown support.

# Operator

The site is independently built and maintained by **Linzhou (林舟)** — [@linzhou](/u/linzhou). The goal: turn scattered go-global SEO know-how into durable, discussable Chinese-language posts.

# Contact

- **Direct message**: sign in and DM [@linzhou](/u/linzhou) (preferred)
- Corrections, partnerships and advertising: please DM first

# Guidelines

1. Be kind and respect different opinions
2. No illegal, infringing or harassing content
3. Search before posting to avoid duplicates
4. Contact admins before advertising
5. Share sources and reproducible steps when posting hands-on experience

# Privacy

- Only necessary cookies are used: session, CSRF protection and language preference
- Traffic analytics: Cloudflare Web Analytics (anonymous aggregate)
- Email addresses are used only for sign-in and essential account notices; never sold or shared
- To request account data access or deletion, DM the operator

# Copyright

Original content is owned by its authors. Repost with attribution and a link to the original topic; contact the operator for commercial or bulk reuse.

# Stack

- Cloudflare Workers + D1 + R2
- Server-rendered HTML — crawlers can read full content without executing JavaScript
- Sitemaps submitted to Google Search Console and Bing Webmaster Tools
- Markdown authoring and GitHub / Google / GitLab / Gitee / Discord / OIDC sign-in`;

  return ctx.html(aboutPage(ctx, renderMarkdown(ctx.locale === 'zh-CN' ? zh : en)));
});
