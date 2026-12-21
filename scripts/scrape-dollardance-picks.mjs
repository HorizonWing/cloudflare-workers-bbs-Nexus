#!/usr/bin/env node
/**
 * scrape-dollardance-picks.mjs
 * ---------------------------------------------------------------------------
 * Reproducible, dependency-free (no npm install) Playwright scraper for
 * https://dollardance.app/picks (83 curated "出海精选" items, 4 client-side pages).
 *
 * What it does
 *   1. Opens the list page with local Google Chrome + local `playwright` module.
 *   2. Reads page 1 straight from SSR DOM + SSR router loaderData, then clicks
 *      "下一页" three times. Every click triggers a GET /_serverFn/<hash>?payload=...
 *      request; the script captures that response, decodes the TanStack TSR
 *      serialization (t=0/1/2/9/10) and cross-checks it against the freshly
 *      rendered DOM cards (24 + 24 + 24 + 11 = 83 unique slugs).
 *   3. Visits every detail page sequentially in a pool of <=3 pages (120 ms
 *      spacing between task starts per worker), retries failures, extracts the
 *      SSR DOM + window.__TSR_ROUTER__.state loaderData, clicks the "原帖原文"
 *      tab and captures the visible original-post panel.
 *   4. Sanitizes the "中文精读" HTML (strips scripts/styles/iframes/event
 *      handlers/inline styles/tracking query params, forces safe rel on
 *      external links) and keeps the original post as plain text + sanitized
 *      HTML when the site provides renderedOriginalHtml.
 *   5. Writes:
 *        research/dollardance-picks/dollardance-picks.raw.json   (full raw data)
 *        research/dollardance-picks/validation.json              (machine checks)
 *        research/dollardance-picks/SUMMARY.md                   (human summary)
 *        research/dollardance-picks/screenshots/*.png            (with --screenshots)
 *
 * Usage
 *   node scripts/scrape-dollardance-picks.mjs
 *   node scripts/scrape-dollardance-picks.mjs --screenshots
 *
 * Env overrides (all optional):
 *   PLAYWRIGHT_PATH  default /Users/sockstack/node_modules/playwright
 *   CHROME_PATH      default "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
 *   OUT_DIR          default <repo>/research/dollardance-picks
 *   CONCURRENCY      default 3 (clamped 1..3)
 *   DELAY_MS         default 120 (spacing between detail task starts per worker)
 *   MAX_ATTEMPTS     default 3
 *   ONLY_SLUGS       comma separated slugs to re-scrape (debug; validation then
 *                    reports the partial subset explicitly)
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const PLAYWRIGHT_PATH = process.env.PLAYWRIGHT_PATH || '/Users/sockstack/node_modules/playwright';
const CHROME_PATH = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const OUT_DIR = process.env.OUT_DIR || path.join(ROOT, 'research', 'dollardance-picks');
const SHOT_DIR = path.join(OUT_DIR, 'screenshots');
const BASE = 'https://dollardance.app';
const LIST_URL = `${BASE}/picks`;
const RAW_FILE = path.join(OUT_DIR, 'dollardance-picks.raw.json');
const VALIDATION_FILE = path.join(OUT_DIR, 'validation.json');
const SUMMARY_FILE = path.join(OUT_DIR, 'SUMMARY.md');

const ARGV = new Set(process.argv.slice(2));
const TAKE_SCREENSHOTS = ARGV.has('--screenshots');
const CONCURRENCY = Math.min(3, Math.max(1, parseInt(process.env.CONCURRENCY || '3', 10) || 3));
const DELAY_MS = Math.max(0, parseInt(process.env.DELAY_MS || '120', 10) || 120);
const MAX_ATTEMPTS = Math.max(1, parseInt(process.env.MAX_ATTEMPTS || '3', 10) || 3);
const ONLY_SLUGS = (process.env.ONLY_SLUGS || '').split(',').map((s) => s.trim()).filter(Boolean);

const EXPECTED_TOTAL = 83;
const EXPECTED_PAGES = 4;
const EXPECTED_PAGE_COUNTS = [24, 24, 24, 11];
const EXPECTED_CATEGORIES = {
  'SEO 与获客': 37,
  '定价与变现': 16,
  '冷启动与发布': 12,
  '产品与技术': 12,
  '独立开发复盘': 1,
  '踩坑与避雷': 5,
  '出海综合': 0,
};
const CATEGORY_CODE_TO_LABEL = {
  growth_seo: 'SEO 与获客',
  monetization: '定价与变现',
  launch_story: '冷启动与发布',
  product_build: '产品与技术',
  indie_mindset: '独立开发复盘',
  pitfalls: '踩坑与避雷',
};
const LANGUAGE_CODE_TO_LABEL = { zh: '中文原帖', en: '英文精读' };
const FORMAT_CODE_TO_LABEL = { article: 'X 长文', thread: '长帖串联', post: '单帖精选' };

const { chromium } = require(PLAYWRIGHT_PATH);

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowIso = () => new Date().toISOString();
const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a);
const byteLen = (s) => (typeof s === 'string' ? Buffer.byteLength(s, 'utf8') : 0);
const round1 = (n) => Math.round(n * 10) / 10;

function readJsonSafe(file, fallback = null) {
  try { return JSON.parse(fsSync.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function statBytes(file) {
  try { return fsSync.statSync(file).size; } catch { return 0; }
}
function isPresent(v) {
  if (v === null || v === undefined) return false;
  if (typeof v === 'string') return v.trim().length > 0;
  if (Array.isArray(v)) return v.length > 0;
  return true;
}

/**
 * Decode TanStack Start TSR serialized payload (the body of /_serverFn responses).
 * Observed node types in the wild: 0=number, 1=string, 2=special(s:0 null,1 undefined,2 true,3 false),
 * 9=array, 10=object. No back-references were observed in these responses; if one
 * appears we throw loudly instead of silently producing wrong data.
 */
function decodeTsr(node) {
  if (Array.isArray(node)) return node.map(decodeTsr);
  if (node && typeof node === 'object') {
    if (typeof node.t === 'number') {
      const t = node.t;
      if (t === 0) return node.s;
      if (t === 1) return node.s;
      if (t === 2) {
        switch (node.s) {
          case 0: return null;
          case 1: return null; // undefined
          case 2: return true;
          case 3: return false;
          default: throw new Error(`Unknown TSR special flag s=${node.s}`);
        }
      }
      if (t === 9) return (node.a || []).map(decodeTsr);
      if (t === 10) {
        const out = {};
        const keys = node.p?.k || [];
        const vals = node.p?.v || [];
        for (let i = 0; i < keys.length; i++) out[keys[i]] = decodeTsr(vals[i]);
        return out;
      }
      throw new Error(`Unsupported TSR node type t=${t}`);
    }
    const out = {};
    for (const [k, v] of Object.entries(node)) out[k] = decodeTsr(v);
    return out;
  }
  return node;
}

// ---------------------------------------------------------------------------
// List page DOM extraction
// ---------------------------------------------------------------------------
async function extractListDom(page) {
  return page.evaluate(() => {
    const cards = [...document.querySelectorAll('[data-testid="pick-card"]')];
    const out = cards.map((card) => {
      const links = [...card.querySelectorAll('a[href]')].map((a) => a.getAttribute('href'));
      const detailHref = links.find((h) => /^\/picks\/[^/]+$/.test(h || '') && !/^\/picks\/authors\//.test(h || ''));
      const slug = detailHref ? detailHref.split('/').pop() : null;
      const h2 = card.querySelector('h2');
      const title = h2 ? h2.textContent.trim() : null;
      const titleAnchor = h2 ? h2.closest('a') : null;
      const summary = titleAnchor
        ? (titleAnchor.querySelector('p')?.textContent.trim() ?? null)
        : (card.querySelector('p')?.textContent.trim() ?? null);
      const bullets = [...card.querySelectorAll('ul > li')]
        .map((li) => (li.innerText || li.textContent || '').trim())
        .filter(Boolean);
      const authorAnchors = [...card.querySelectorAll('a[href^="/picks/authors/"]')];
      const authorAnchor = authorAnchors.find((a) => !a.querySelector('[data-slot="avatar"]')) || authorAnchors[authorAnchors.length - 1] || null;
      const authorName = authorAnchor ? authorAnchor.textContent.trim() : null;
      const authorCollectionHref = authorAnchor ? authorAnchor.getAttribute('href') : null;
      const authorUrl = card.querySelector('[data-testid="pick-author-x-link"]')?.getAttribute('href') || null;
      const originalPostUrl = card.querySelector('[data-testid="pick-source-x-link"]')?.getAttribute('href') || null;
      let authorHandle = null;
      const atSpan = [...card.querySelectorAll('span')].find((s) => /^@[A-Za-z0-9_]+$/.test(s.textContent.trim()));
      if (atSpan) authorHandle = atSpan.textContent.trim().slice(1);
      if (!authorHandle && authorUrl) {
        const m = authorUrl.match(/x\.com\/([^/]+)/);
        if (m) authorHandle = m[1];
      }
      const dateSpan = [...card.querySelectorAll('span')].find((s) => /^\d{4}\/\d{2}\/\d{2}$/.test(s.textContent.trim()));
      const dateLabel = dateSpan ? dateSpan.textContent.trim() : null;
      const metaTexts = dateSpan && dateSpan.parentElement
        ? [...dateSpan.parentElement.children].map((c) => c.textContent.trim()).filter(Boolean)
        : [];
      const languageLabel = metaTexts.find((t) => ['中文原帖', '英文精读'].includes(t)) || null;
      const formatLabel = metaTexts.find((t) => t !== '·' && !/^\d{4}\/\d{2}\/\d{2}$/.test(t) && t !== languageLabel) || null;
      const badges = [...card.querySelectorAll('[data-slot="badge"]')].map((b) => b.textContent.trim()).filter(Boolean);
      const categoryLabel = badges.length ? badges[badges.length - 1] : null;
      const featured = badges.some((b) => b.includes('精选'));
      const tags = [...new Set([...card.querySelectorAll('span')]
        .map((s) => s.textContent.trim())
        .filter((t) => t.startsWith('#') && t.length > 1)
        .map((t) => t.replace(/^#+/, '').trim())
        .filter(Boolean))];
      const countsDisplay = [...card.querySelectorAll('[title]')]
        .map((el) => ({ label: (el.getAttribute('title') || '').trim(), value: (el.textContent || '').trim() }))
        .filter((x) => x.label && x.value !== '');
      const avatarFallback = card.querySelector('[data-slot="avatar"] [data-slot="avatar-fallback"]')?.textContent.trim() || null;
      const avatarImg = card.querySelector('[data-slot="avatar"] img')?.getAttribute('src') || null;
      const cardImageUrls = [...card.querySelectorAll('img[src]')].map((i) => i.getAttribute('src')).filter(Boolean);
      const cardMediaImageUrls = [...card.querySelectorAll('img[src]')].filter((i) => !i.closest('[data-slot="avatar"]')).map((i) => i.getAttribute('src')).filter(Boolean);
      const coreLabelEl = [...card.querySelectorAll('div')].filter((d) => d.textContent.trim() === '核心总结').pop();
      const summaryLabel = coreLabelEl ? coreLabelEl.textContent.trim() : (summary ? '核心总结' : null);
      return {
        slug,
        detailUrl: detailHref ? new URL(detailHref, location.origin).href : null,
        title, summary, summaryLabel, bullets, tags,
        authorName, authorHandle, authorUrl,
        authorCollectionUrl: authorCollectionHref ? new URL(authorCollectionHref, location.origin).href : null,
        avatarFallback, avatarImg,
        dateLabel, languageLabel, formatLabel, categoryLabel, badges, featured,
        countsDisplay, cardImageUrls, cardMediaImageUrls, rawCardText: card.innerText,
      };
    });
    const bodyText = document.body.innerText;
    const pageMatch = bodyText.match(/第\s*(\d+)\s*\/\s*(\d+)\s*页/);
    const statMatch = bodyText.match(/(\d+)\s*\n\s*已收录干货精选/);
    const allButtonTexts = [...document.querySelectorAll('button')]
      .map((b) => (b.innerText || b.textContent || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const categoryFilters = [...new Set(allButtonTexts.filter((t) =>
      /^全部\s*\(\d+\)$/.test(t) || /^[^()]{2,24}\s*\(\d+\)$/.test(t) || t === '出海综合' || ['中文原帖', '英文精读'].includes(t)))];
    const headings = [...document.querySelectorAll('h1,h2,h3')].slice(0, 8)
      .map((h) => ({ tag: h.tagName, text: (h.innerText || h.textContent || '').trim().slice(0, 240) }));
    const heroEl = document.querySelector('main');
    return {
      url: location.href,
      documentTitle: document.title,
      metaDescription: document.querySelector('meta[name="description"]')?.getAttribute('content') || null,
      page: pageMatch ? Number(pageMatch[1]) : null,
      totalPages: pageMatch ? Number(pageMatch[2]) : null,
      pageText: pageMatch ? pageMatch[0] : null,
      statTotal: statMatch ? Number(statMatch[1]) : null,
      cardCount: out.length,
      cards: out,
      categoryFilters,
      allButtonTexts: allButtonTexts.slice(0, 160),
      headings,
      heroTextHead: heroEl ? (heroEl.innerText || '').slice(0, 1200) : null,
    };
  });
}

async function readInitialListLoader(page) {
  return page.evaluate(() => {
    const R = window.__TSR_ROUTER__;
    const ms = R?.state?.matches || [];
    for (let i = ms.length - 1; i >= 0; i--) {
      const ld = ms[i]?.loaderData;
      if (ld && Array.isArray(ld.items)) return ld;
    }
    return null;
  });
}

/** Click "下一页" and wait for both the DOM page text and the serverFn payload. */
async function clickNextListPage(page, listResponses, targetPage, domPageBefore) {
  const nextBtn = page.locator('button', { hasText: '下一页' }).first();
  await nextBtn.waitFor({ state: 'visible', timeout: 15000 });
  const disabled = await nextBtn.isDisabled().catch(() => false);
  if (disabled) throw new Error(`"下一页" is disabled before reaching page ${targetPage}`);
  await nextBtn.click({ timeout: 15000 });
  await page.waitForFunction((p) => {
    const m = document.body.innerText.match(/第\s*(\d+)\s*\/\s*(\d+)\s*页/);
    return !!m && Number(m[1]) === Number(p);
  }, targetPage, { timeout: 30000 });
  // Wait until the first card slug differs from the previous page (cards replaced).
  await page.waitForFunction((prev) => {
    const first = document.querySelector('[data-testid="pick-card"] h2');
    return !!first && first.textContent.trim() !== prev;
  }, domPageBefore.firstTitle || '', { timeout: 15000 }).catch(() => {});
  const deadline = Date.now() + 20000;
  let api = null;
  while (Date.now() < deadline) {
    api = listResponses.find((r) => r.page === targetPage) || null;
    if (api) break;
    await sleep(150);
  }
  await sleep(250);
  return api;
}

// ---------------------------------------------------------------------------
// Detail page extraction
// ---------------------------------------------------------------------------
async function scrapeDetailOnce(page, slug, attempt) {
  const url = `${BASE}/picks/${slug}`;
  const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const httpStatus = response ? response.status() : null;
  if (httpStatus !== 200) throw new Error(`HTTP ${httpStatus} for ${url}`);
  await page.waitForSelector('#main-content h1, h1', { state: 'attached', timeout: 30000 });
  await page.waitForSelector('[role="tablist"] [role="tab"]', { state: 'attached', timeout: 30000 });
  await page.waitForFunction(() => {
    const R = window.__TSR_ROUTER__;
    const ms = R?.state?.matches || [];
    for (let i = ms.length - 1; i >= 0; i--) {
      const ld = ms[i]?.loaderData;
      if (ld && typeof ld.slug === 'string' && ld.slug) return true;
    }
    return false;
  }, { timeout: 30000 });
  await sleep(220);

  // ---- Phase A: DOM before switching to the original tab -------------------
  const stage1 = await page.evaluate(() => {
    const R = window.__TSR_ROUTER__;
    const ms = R?.state?.matches || [];
    let ld = null;
    for (let i = ms.length - 1; i >= 0; i--) {
      if (ms[i]?.loaderData && ms[i].loaderData.slug) { ld = ms[i].loaderData; break; }
    }
    const article = document.querySelector('#main-content article') || document.querySelector('article');
    const header = article ? article.querySelector('header') : null;
    const h1El = (header && header.querySelector('h1')) || document.querySelector('h1');
    const tablist = document.querySelector('[role="tablist"][aria-label="正文视图切换"]') || document.querySelector('[role="tablist"]');
    const getContent = () => {
      const tl = document.querySelector('[role="tablist"][aria-label="正文视图切换"]') || document.querySelector('[role="tablist"]');
      return tl && tl.parentElement ? tl.parentElement.nextElementSibling : null;
    };
    const content = getContent();
    const tabs = tablist ? [...tablist.querySelectorAll('[role="tab"]')].map((t) => ({
      text: t.textContent.trim(),
      selected: t.getAttribute('aria-selected') === 'true',
    })) : [];
    const headerText = header ? header.innerText : '';
    const badges = header ? [...header.querySelectorAll('[data-slot="badge"]')].map((b) => b.textContent.trim()).filter(Boolean) : [];
    const authorAnchors = header ? [...header.querySelectorAll('a[href^="/picks/authors/"]')] : [];
    const authorAnchor = authorAnchors.find((a) => !a.querySelector('[data-slot="avatar"]')) || authorAnchors[0] || null;
    const authorDisplayFromDom = (() => {
      if (!authorAnchor) return null;
      const clone = authorAnchor.cloneNode(true);
      for (const av of clone.querySelectorAll('[data-slot="avatar"]')) av.remove();
      const name = clone.textContent.replace(/\s+/g, ' ').trim();
      return name || null;
    })();
    const countsDisplay = header ? [...header.querySelectorAll('[title]')].map((el) => ({
      label: (el.getAttribute('title') || '').trim(),
      value: (el.textContent || '').trim(),
    })).filter((x) => x.label && x.value !== '') : [];
    const metaLine = header ? [...header.querySelectorAll('span')].map((s) => s.textContent.trim()).find((t) => t.includes('·') && /(精读|原帖)/.test(t)) || null : null;
    const core = document.querySelector('[data-testid="pick-core-summary"]');
    const coreSummary = core ? {
      label: core.querySelector('span')?.textContent.trim() || null,
      toggleText: core.querySelector('button')?.textContent.trim() || null,
      paragraph: core.querySelector('p')?.textContent.trim() || null,
      bullets: [...core.querySelectorAll('ul > li')].map((li) => (li.innerText || li.textContent || '').trim()).filter(Boolean),
      rawText: core.innerText,
    } : null;
    const tocNav = document.querySelector('nav[aria-label="文章目录"]');
    const tocDisplay = tocNav ? [...tocNav.querySelectorAll('li')].map((li) => (li.innerText || li.textContent || '').trim()).filter(Boolean) : [];
    const tocToggleText = [...document.querySelectorAll('button')].map((b) => (b.innerText || b.textContent || '').replace(/\s+/g, ' ').trim()).find((t) => /^目录\s*\(\d+\)$/.test(t)) || null;
    const checklistEl = document.querySelector('[data-testid="pick-action-checklist"]');
    const actionChecklist = checklistEl ? {
      heading: checklistEl.querySelector('h2')?.textContent.trim() || null,
      items: [...checklistEl.querySelectorAll('li')].map((li) => {
        const spans = [...li.querySelectorAll(':scope > span')];
        return (spans.length > 1 ? spans[spans.length - 1].textContent : li.textContent.replace(/^\s*\d+\s*/, '')).trim();
      }).filter(Boolean),
      rawText: checklistEl.innerText,
    } : null;
    const resourcesEl = document.querySelector('[data-testid="pick-resources-section"]');
    const resourcesDom = resourcesEl ? {
      heading: resourcesEl.querySelector('h2')?.textContent.trim() || null,
      rawText: resourcesEl.innerText,
      links: [...resourcesEl.querySelectorAll('a[href]')].map((a) => ({
        href: a.getAttribute('href'), text: (a.innerText || a.textContent || '').replace(/\s+/g, ' ').trim(), rawText: (a.textContent || '').trim(),
      })),
    } : null;
    const ratingEl = document.querySelector('section[aria-label="读者评价"]');
    const readerRating = ratingEl ? {
      question: ratingEl.querySelector('h2')?.textContent.trim() || null,
      hint: ratingEl.querySelector('p')?.textContent.trim() || null,
      options: [...ratingEl.querySelectorAll('button')].map((b) => ({
        text: b.textContent.trim(), disabled: b.disabled === true, pressed: b.getAttribute('aria-pressed'),
      })),
      rawText: ratingEl.innerText,
    } : null;
    const footerEl = article ? article.querySelector('footer') : null;
    const footerInfo = footerEl ? {
      rawText: footerEl.innerText,
      links: [...footerEl.querySelectorAll('a[href]')].map((a) => ({ href: a.getAttribute('href'), text: a.textContent.trim() })),
      email: footerEl.querySelector('a[href^="mailto:"]')?.textContent.trim() || null,
    } : null;
    const bottom = document.querySelector('[data-testid="pick-bottom-related"]');
    const relatedSections = bottom ? [...bottom.querySelectorAll(':scope > section')].map((sec) => ({
      ariaLabel: sec.getAttribute('aria-label'),
      heading: sec.querySelector('h2')?.textContent.trim() || null,
      viewAllHref: (() => { const a = sec.querySelector('a[href^="/picks/authors/"], a[href="/picks"]'); return a ? a.getAttribute('href') : null; })(),
      cards: [...sec.querySelectorAll('a[href]')].filter((a) => /^\/picks\/[^/]+$/.test(a.getAttribute('href') || '')).map((a) => ({
        slug: a.getAttribute('href').split('/').pop(),
        href: a.getAttribute('href'),
        title: a.querySelector('h3')?.textContent.trim() || null,
        summary: a.querySelector('p')?.textContent.trim() || null,
        rawText: a.innerText,
      })),
    })) : [];
    const rail = document.querySelector('[data-testid="pick-right-rail"]');
    const rightRail = rail ? {
      rawText: rail.innerText,
      links: [...rail.querySelectorAll('a[href]')].map((a) => ({ href: a.getAttribute('href'), text: a.textContent.trim() })),
      followersText: (rail.innerText.match(/([\d.,]+\s*[KkMm万千]?)\s*关注者/) || [])[1] || null,
      bio: (() => { const p = rail.querySelector('p'); return p ? p.textContent.trim() : null; })(),
    } : null;
    const figureImgs = article ? [...article.querySelectorAll('figure img')].map((i) => ({ src: i.getAttribute('src'), alt: i.getAttribute('alt') || '' })) : [];
    const coverFigure = figureImgs.length ? figureImgs[0] : null;
    const getMeta = (sel) => document.querySelector(sel)?.getAttribute('content') ?? null;
    let jsonLd = null;
    let jsonLdParseError = null;
    const ldScript = document.querySelector('script[type="application/ld+json"]');
    if (ldScript) {
      try { jsonLd = JSON.parse(ldScript.textContent); } catch (e) { jsonLdParseError = String(e.message || e); jsonLd = { __raw: ldScript.textContent }; }
    }
    return {
      ld,
      readingDomHtml: content ? content.innerHTML : '',
      readingDomText: content ? content.innerText : '',
      dom: {
        documentTitle: document.title,
        h1: h1El ? h1El.textContent.trim() : null,
        headerText,
        badges,
        authorName: authorDisplayFromDom,
        authorCollectionHref: authorAnchor ? authorAnchor.getAttribute('href') : null,
        authorCollectionUrl: authorAnchor ? new URL(authorAnchor.getAttribute('href'), location.origin).href : null,
        dateLabel: (headerText.match(/发布于\s*(\d{4}\/\d{2}\/\d{2})/) || [])[1] || null,
        wordCountLabel: ((headerText.match(/约\s*([\d.,]+\s*[KkMm万千]?)\s*字/) || [])[1] || '').replace(/\s+/g, '') || null,
        readingLabel: (headerText.match(/约\s*(\d+)\s*分钟阅读/) || [])[1] || null,
        metaLine,
        countsDisplay,
        tabs,
        coreSummary,
        tocDisplay,
        tocToggleText,
        actionChecklist,
        resourcesDom,
        readerRating,
        footerInfo,
        relatedSections,
        rightRail,
        figureImgs,
        coverFigure: coverFigure || null,
        canonicalUrl: document.querySelector('link[rel="canonical"]')?.href || null,
        robots: getMeta('meta[name="robots"]'),
        meta: {
          description: getMeta('meta[name="description"]'),
          ogTitle: getMeta('meta[property="og:title"]'),
          ogDescription: getMeta('meta[property="og:description"]'),
          ogImage: getMeta('meta[property="og:image"]'),
          ogUrl: getMeta('meta[property="og:url"]'),
          ogType: getMeta('meta[property="og:type"]'),
          ogLocale: getMeta('meta[property="og:locale"]'),
          ogLocaleAlternate: getMeta('meta[property="og:locale:alternate"]'),
          ogSiteName: getMeta('meta[property="og:site_name"]'),
          twitterCard: getMeta('meta[name="twitter:card"]'),
          twitterTitle: getMeta('meta[name="twitter:title"]'),
          twitterDescription: getMeta('meta[name="twitter:description"]'),
          twitterImage: getMeta('meta[name="twitter:image"]'),
        },
        jsonLd,
        jsonLdParseError,
        bodyTextHead: (document.body.innerText || '').slice(0, 2500),
      },
    };
  });
  if (!stage1 || !stage1.ld) throw new Error('loaderData not found in window.__TSR_ROUTER__.state');
  if (stage1.ld.slug !== slug) throw new Error(`loaderData slug mismatch: expected ${slug}, got ${stage1.ld.slug}`);

  // ---- Phase B: click the "原帖原文" tab -----------------------------------
  const originalTab = page.locator('[role="tablist"] [role="tab"]').filter({ hasText: '原帖原文' }).first();
  await originalTab.click({ timeout: 10000 });
  // Wait until the "原帖原文" tab is the selected one. Do NOT require the panel
  // text to differ from the reading panel: for several Chinese originals the
  // first paragraphs of 精读 and 原帖原文 are identical (e.g. axu_ai-…, lievancool-…),
  // so a "text changed" heuristic never settles. The selected tab flips in the
  // same React commit that swaps the panel; a short settle delay is enough.
  await page.waitForFunction(() => {
    const tabs = [...document.querySelectorAll('[role="tablist"] [role="tab"]')];
    const sel = tabs.find((t) => t.getAttribute('aria-selected') === 'true');
    if (!sel || !/原帖原文/.test(sel.textContent || '')) return false;
    const tl = document.querySelector('[role="tablist"][aria-label="正文视图切换"]') || document.querySelector('[role="tablist"]');
    const c = tl && tl.parentElement ? tl.parentElement.nextElementSibling : null;
    return !!c && (c.innerText || '').trim().length > 0;
  }, { timeout: 15000 });
  await sleep(320);

  // ---- Phase C: capture original DOM + sanitize everything -----------------
  const stage2 = await page.evaluate((args) => {
    const { readingApiRaw, originalApiRaw, readingDomHtml, readingDomText } = args;
    // ---- sanitizer ---------------------------------------------------------
    const DROP = new Set(['script', 'style', 'noscript', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'select', 'textarea', 'svg', 'canvas', 'template', 'link', 'meta', 'base', 'video', 'audio', 'source', 'track', 'applet', 'frame', 'frameset']);
    const ALLOWED = new Set(['h2', 'h3', 'h4', 'h5', 'h6', 'p', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'a', 'img', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'ins', 'hr', 'br', 'figure', 'figcaption', 'span', 'div', 'details', 'summary', 'sup', 'sub', 'mark', 'kbd']);
    const TRACKING_PARAMS = [/^utm_/i, /^fbclid$/i, /^gclid$/i, /^dclid$/i, /^msclkid$/i, /^mc_cid$/i, /^mc_eid$/i, /^_hsenc$/i, /^_hsmi$/i, /^igshid$/i, /^ref_src$/i, /^ref_url$/i, /^twclid$/i, /^srsltid$/i, /^vero_id$/i, /^oly_anon_id$/i, /^oly_enc_id$/i];
    const cleanUrl = (href) => {
      if (!href) return null;
      const h = String(href).trim();
      if (!h) return null;
      if (/^(javascript|data|vbscript|file):/i.test(h)) return null;
      if (h.startsWith('#')) return h;
      if (h.startsWith('mailto:')) return h;
      if (h.startsWith('/')) return h;
      try {
        const u = new URL(h, location.origin);
        if (!/^https?:$/.test(u.protocol)) return null;
        for (const k of [...u.searchParams.keys()]) {
          if (TRACKING_PARAMS.some((r) => r.test(k))) u.searchParams.delete(k);
        }
        return u.toString();
      } catch { return null; }
    };
    const sanitizeHtml = (raw) => {
      if (!raw) return '';
      const doc = new DOMParser().parseFromString('<div id="__san_root__">' + raw + '</div>', 'text/html');
      const root = doc.getElementById('__san_root__');
      const walk = (el) => {
        for (const child of [...el.childNodes]) {
          if (child.nodeType === 8) { child.remove(); continue; }
          if (child.nodeType !== 1) continue;
          const tag = child.tagName.toLowerCase();
          if (DROP.has(tag)) { child.remove(); continue; }
          walk(child);
          if (!ALLOWED.has(tag)) {
            const parent = child.parentNode;
            while (child.firstChild) parent.insertBefore(child.firstChild, child);
            child.remove();
            continue;
          }
          const attrs = {};
          for (const a of [...child.attributes]) attrs[a.name.toLowerCase()] = a.value;
          for (const name of [...child.getAttributeNames()]) child.removeAttribute(name);
          if (tag === 'a') {
            const href = cleanUrl(attrs.href);
            if (href) child.setAttribute('href', href);
            if (attrs.title) child.setAttribute('title', attrs.title);
            if (href && /^https?:/i.test(href)) {
              child.setAttribute('target', '_blank');
              child.setAttribute('rel', 'noopener noreferrer nofollow');
            }
          } else if (tag === 'img') {
            const src = cleanUrl(attrs.src);
            const w = parseInt(attrs.width || '0', 10);
            const h = parseInt(attrs.height || '0', 10);
            if (!src || (w > 0 && w <= 2) || (h > 0 && h <= 2)) { child.remove(); continue; }
            child.setAttribute('src', src);
            child.setAttribute('alt', attrs.alt || '');
            if (attrs.title) child.setAttribute('title', attrs.title);
            child.setAttribute('loading', 'lazy');
            child.setAttribute('decoding', 'async');
          } else if (/^h[2-6]$/.test(tag)) {
            if (attrs.id && /^[\w\u4e00-\u9fff\-:.%]+$/u.test(attrs.id)) child.setAttribute('id', attrs.id);
          } else if (tag === 'code') {
            if (attrs.class && /^language-[\w+#.-]+$/.test(attrs.class)) child.setAttribute('class', attrs.class);
          } else if (tag === 'th' || tag === 'td') {
            for (const k of ['colspan', 'rowspan', 'align']) {
              if (attrs[k] && /^[a-z0-9]+$/i.test(attrs[k])) child.setAttribute(k, attrs[k]);
            }
          } else if (tag === 'ol') {
            if (attrs.start && /^\d+$/.test(attrs.start)) child.setAttribute('start', attrs.start);
          }
        }
      };
      walk(root);
      return root.innerHTML.trim();
    };
    const analyze = (html) => {
      if (!html) {
        return { text: '', textLength: 0, headings: [], links: [], images: [], structures: { tables: 0, codeBlocks: 0, inlineCodes: 0, blockquotes: 0, lists: 0, paragraphs: 0, links: 0, images: 0, headings: 0 } };
      }
      const d = document.createElement('div');
      d.innerHTML = html;
      const links = [...d.querySelectorAll('a[href]')].map((a) => ({ href: a.getAttribute('href'), text: a.textContent.trim().slice(0, 300), external: /^https?:/i.test(a.getAttribute('href') || '') }));
      const images = [...d.querySelectorAll('img[src]')].map((i) => ({ src: i.getAttribute('src'), alt: i.getAttribute('alt') || '' }));
      const headings = [...d.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((h) => ({ level: Number(h.tagName[1]), id: h.getAttribute('id') || null, text: h.textContent.trim() }));
      const text = (d.textContent || '').replace(/\u00a0/g, ' ');
      return {
        text, textLength: text.length, headings, links, images,
        structures: {
          tables: d.querySelectorAll('table').length,
          codeBlocks: d.querySelectorAll('pre').length,
          inlineCodes: d.querySelectorAll('code').length,
          blockquotes: d.querySelectorAll('blockquote').length,
          lists: d.querySelectorAll('ul,ol').length,
          paragraphs: d.querySelectorAll('p').length,
          links: links.length,
          images: images.length,
          headings: headings.length,
        },
      };
    };

    const getContent = () => {
      const tl = document.querySelector('[role="tablist"][aria-label="正文视图切换"]') || document.querySelector('[role="tablist"]');
      return tl && tl.parentElement ? tl.parentElement.nextElementSibling : null;
    };
    const content = getContent();
    const originalDomHtmlRaw = content ? content.innerHTML : '';
    const originalDomText = content ? (content.innerText || '') : '';
    const tabsFinal = [...document.querySelectorAll('[role="tablist"] [role="tab"]')].map((t) => ({ text: t.textContent.trim(), selected: t.getAttribute('aria-selected') === 'true' }));
    const selectedTab = tabsFinal.find((t) => t.selected)?.text || null;
    let originalDomKind = 'empty';
    if (originalDomText.trim()) {
      const first = content.firstElementChild;
      originalDomKind = (first && first.classList.contains('prose')) || content.classList.contains('prose') ? 'html-prose' : 'plain-text';
    }
    const readingHtmlApi = sanitizeHtml(readingApiRaw || '');
    const readingHtmlDom = sanitizeHtml(readingDomHtml || '');
    const originalHtmlApi = originalApiRaw ? sanitizeHtml(originalApiRaw) : null;
    const originalHtmlDom = originalDomHtmlRaw ? sanitizeHtml(originalDomHtmlRaw) : '';
    const readingPrimarySource = readingHtmlApi ? 'loader.renderedReadingHtml' : (readingHtmlDom ? 'dom.readingPanel' : null);
    const readingPrimary = readingHtmlApi || readingHtmlDom;
    const originalPrimarySource = originalHtmlApi ? 'loader.renderedOriginalHtml' : (originalDomKind === 'html-prose' ? 'dom.originalPanel' : null);
    const originalPrimary = originalHtmlApi || (originalDomKind === 'html-prose' ? originalHtmlDom : '');
    return {
      selectedTab,
      tabsFinal,
      readingDomTextLength: (readingDomText || '').length,
      originalDom: {
        kind: originalDomKind,
        text: originalDomText,
        textLength: originalDomText.length,
        htmlRawLength: originalDomHtmlRaw.length,
        html: originalHtmlDom,
        htmlLength: originalHtmlDom.length,
      },
      sanitized: {
        readingHtmlApi, readingHtmlApiLength: readingHtmlApi.length,
        readingHtmlDom, readingHtmlDomLength: readingHtmlDom.length,
        originalHtmlApi, originalHtmlApiLength: originalHtmlApi ? originalHtmlApi.length : 0,
        originalHtmlDom, originalHtmlDomLength: originalHtmlDom.length,
      },
      reading: { source: readingPrimarySource, ...analyze(readingPrimary), html: readingPrimary, htmlLength: readingPrimary.length },
      originalHtml: { source: originalPrimarySource, ...analyze(originalPrimary), html: originalPrimary || null, htmlLength: originalPrimary.length },
    };
  }, {
    readingApiRaw: stage1.ld.renderedReadingHtml || '',
    originalApiRaw: stage1.ld.renderedOriginalHtml || '',
    readingDomHtml: stage1.readingDomHtml,
    readingDomText: stage1.readingDomText,
  });

  if (!stage2 || stage2.originalDom.kind === 'empty') throw new Error('Original post panel is empty after clicking 原帖原文');
  const readingText = stage2.reading.text || stage1.readingDomText || '';
  if (!readingText || readingText.trim().length < 20) throw new Error('Chinese reading body is empty');

  return { ok: true, slug, httpStatus, url: page.url(), attempt, stage1, stage2 };
}

async function scrapeDetailWithRetry(page, slug) {
  const errors = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const r = await scrapeDetailOnce(page, slug, attempt);
      return r;
    } catch (e) {
      errors.push({ attempt, at: nowIso(), message: String(e && e.message ? e.message : e).slice(0, 600) });
      log(`  ! ${slug} attempt ${attempt}/${MAX_ATTEMPTS} failed: ${String(e.message || e).slice(0, 180)}`);
      try { await page.goto('about:blank', { timeout: 10000 }); } catch { /* ignore */ }
      await sleep(600 * attempt);
    }
  }
  return { ok: false, slug, errors };
}

// ---------------------------------------------------------------------------
// Node-side assembly
// ---------------------------------------------------------------------------
function buildListItem(card, apiItem, pageNo, indexOnPage, position) {
  const m = apiItem?.metrics || {};
  return {
    position,
    page: pageNo,
    indexOnPage,
    slug: card.slug,
    detailUrl: card.detailUrl,
    title: card.title,
    summary: card.summary,
    summaryLabel: card.summaryLabel,
    bullets: card.bullets,
    tags: card.tags,
    authorName: card.authorName,
    authorHandle: card.authorHandle,
    authorUrl: card.authorUrl,
    authorCollectionUrl: card.authorCollectionUrl,
    authorBio: apiItem?.author?.bio ?? null,
    authorFollowersCount: apiItem?.author?.followersCount ?? null,
    authorIsVerified: apiItem?.author?.isVerified ?? null,
    authorAvatarUrl: apiItem?.author?.avatarUrl ?? null,
    avatarFallback: card.avatarFallback,
    avatarImg: card.avatarImg,
    publishedAt: apiItem?.tweetPublishedAtIso ?? null,
    dateLabel: card.dateLabel,
    language: card.languageLabel || (apiItem?.language ? LANGUAGE_CODE_TO_LABEL[apiItem.language] || null : null),
    languageCode: apiItem?.language ?? null,
    format: card.formatLabel || (apiItem?.contentFormat ? FORMAT_CODE_TO_LABEL[apiItem.contentFormat] || null : null),
    formatCode: apiItem?.contentFormat ?? null,
    category: card.categoryLabel || (apiItem?.category ? CATEGORY_CODE_TO_LABEL[apiItem.category] || null : null),
    categoryCode: apiItem?.category ?? null,
    badges: card.badges,
    featured: apiItem?.featured ?? card.featured,
    likes: m.likes ?? null,
    bookmarks: m.bookmarks ?? null,
    reposts: m.retweets ?? null,
    replies: m.replies ?? null,
    views: m.views ?? null,
    valueScore: apiItem?.valueScore ?? null,
    outboundClicks: apiItem?.outboundClicks ?? null,
    countsDisplay: card.countsDisplay,
    tweetId: apiItem?.tweetId ?? null,
    originalPostUrl: card.originalPostUrl || apiItem?.sourceUrl || null,
    mentionedDomains: apiItem?.mentionedDomains ?? null,
    apiMediaUrls: apiItem?.mediaUrls ?? null,
    cardImageUrls: card.cardImageUrls,
    cardMediaImageUrls: card.cardMediaImageUrls ?? [],
    rawCardText: card.rawCardText,
    api: apiItem ?? null,
  };
}

function buildDetailItem(position, listSlug, raw) {
  const { httpStatus, url, attempt, stage1, stage2 } = raw;
  const ld = stage1.ld || {};
  const dom = stage1.dom || {};
  const author = ld.author || {};
  const resourcesApi = ld.extractedResources || null;
  const relatedSections = dom.relatedSections || [];
  const moreSection = relatedSections.find((s) => /其他精选/.test(s.ariaLabel || s.heading || '')) || null;
  const sameSection = relatedSections.find((s) => /同类/.test(s.ariaLabel || s.heading || '')) || null;
  const originalText = typeof ld.originalText === 'string' ? ld.originalText : null;
  const readingHtml = stage2.reading.html || '';
  const readingText = stage2.reading.text || stage1.readingDomText || '';
  const originalDom = stage2.originalDom;
  const htmlSource = stage2.reading.source;
  const originalHtmlSource = stage2.originalHtml.source;
  const articleCategories = (ld.category && CATEGORY_CODE_TO_LABEL[ld.category]) || null;
  const apiLangLabel = ld.language ? LANGUAGE_CODE_TO_LABEL[ld.language] || null : null;
  const apiFormatLabel = ld.contentFormat ? FORMAT_CODE_TO_LABEL[ld.contentFormat] || null : null;

  // Header badges order may be [category, 编辑精选] or only [category].
  const categoryBadge = dom.badges.find((b) => b !== '编辑精选') || null;

  return {
    position,
    listSlug,
    detail: {
      url: url || `${BASE}/picks/${listSlug}`,
      httpStatus,
      fetchedAt: nowIso(),
      attempt,
      slug: ld.slug ?? null,
      title: dom.h1 || ld.titleZh || null,
      titleApi: ld.titleZh ?? null,
      documentTitle: dom.documentTitle ?? null,
      metaDescription: dom.meta?.description ?? null,
      canonicalUrl: dom.canonicalUrl ?? null,
      robots: dom.robots ?? null,
      headerText: dom.headerText ?? null,
      meta: dom.meta ?? null,
      jsonLd: dom.jsonLd ?? null,
      jsonLdParseError: dom.jsonLdParseError ?? null,
      publishedAt: ld.tweetPublishedAtIso ?? null,
      dateLabel: dom.dateLabel ?? null,
      createdAtIso: ld.createdAtIso ?? null,
      dateModified: ld.updatedAtIso ?? null,
      jsonLdDatePublished: dom.jsonLd?.datePublished ?? null,
      jsonLdDateModified: dom.jsonLd?.dateModified ?? null,
      author: {
        displayName: dom.authorName || author.displayName || null,
        handle: author.handle ?? null,
        bio: author.bio ?? dom.rightRail?.bio ?? null,
        avatarUrl: author.avatarUrl ?? null,
        profileUrl: author.profileUrl ?? null,
        authorXUrl: dom.rightRail?.links?.find((l) => /^https:\/\/x\.com\//.test(l.href || ''))?.href || (author.handle ? `https://x.com/${author.handle}` : null),
        followersCount: author.followersCount ?? null,
        followersDisplay: dom.rightRail?.followersText ?? null,
        isVerified: author.isVerified ?? null,
        collectionUrl: dom.authorCollectionUrl ?? null,
        railText: dom.rightRail?.rawText ?? null,
      },
      category: { label: categoryBadge || articleCategories, code: ld.category ?? null, apiLabel: articleCategories },
      language: { label: dom.metaLine ? ((dom.metaLine.split('·')[0] || '').trim() || apiLangLabel) : apiLangLabel, code: ld.language ?? null, apiLabel: apiLangLabel },
      format: { label: dom.metaLine ? ((dom.metaLine.split('·').slice(1).join('·') || '').trim() || apiFormatLabel) : apiFormatLabel, code: ld.contentFormat ?? null, apiLabel: apiFormatLabel },
      badges: dom.badges ?? [],
      featured: ld.featured ?? null,
      tags: ld.tags ?? null,
      wordCount: ld.readingStats?.charCount ?? null,
      readingMinutes: ld.readingStats?.readTimeMinutes ?? null,
      wordCountLabel: dom.wordCountLabel ?? null,
      readingLabel: dom.readingLabel ?? null,
      metrics: ld.metrics ?? null,
      countsDisplay: dom.countsDisplay ?? [],
      originalPostUrl: ld.sourceUrl ?? null,
      tweetId: ld.tweetId ?? null,
      valueScore: ld.valueScore ?? null,
      outboundClicks: ld.outboundClicks ?? null,
      mediaUrls: ld.mediaUrls ?? null,
      coverImageUrl: ld.coverImageUrl ?? null,
      // DOM figure whose src exactly equals loaderData.coverImageUrl (null if the hydrated DOM
      // renders the cover elsewhere / not as a <figure>). Loader coverImageUrl is authoritative.
      coverFigureDom: ld.coverImageUrl
        ? ((dom.figureImgs || []).find((f) => f.src === ld.coverImageUrl) || null)
        : null,
      galleryImageUrls: ld.galleryImageUrls ?? null,
      inlineImageUrls: ld.inlineImageUrls ?? null,
      allLightboxUrls: ld.allLightboxUrls ?? null,
      figureImgsDom: dom.figureImgs ?? null,
      mentionedDomains: ld.mentionedDomains ?? null,
      summary: {
        label: dom.coreSummary?.label ?? null,
        tldr: dom.coreSummary?.paragraph ?? ld.tldrZh ?? null,
        tldrApi: ld.tldrZh ?? null,
        keyPoints: dom.coreSummary?.bullets ?? null,
        keyPointsApi: ld.keyPoints ?? null,
        takeaways: ld.takeaways ?? null,
        toggleText: dom.coreSummary?.toggleText ?? null,
        rawText: dom.coreSummary?.rawText ?? null,
      },
      reading: {
        tabLabel: (stage2.tabsFinal.find((t) => !/原帖原文/.test(t.text)) || {}).text || (dom.tabs.find((t) => !/原帖原文/.test(t.text)) || {}).text || null,
        tabsInitial: dom.tabs ?? [],
        tabsFinal: stage2.tabsFinal ?? [],
        source: htmlSource,
        html: readingHtml,
        htmlLength: readingHtml.length,
        htmlBytes: byteLen(readingHtml),
        htmlApiSanitized: stage2.sanitized.readingHtmlApi,
        htmlDomSanitized: stage2.sanitized.readingHtmlDom,
        text: readingText,
        textLength: readingText.length,
        domTextLength: stage1.readingDomText.length,
        markdown: ld.readingMdZh ?? null,
        markdownLength: typeof ld.readingMdZh === 'string' ? ld.readingMdZh.length : 0,
        headings: stage2.reading.headings ?? [],
        links: stage2.reading.links ?? [],
        images: stage2.reading.images ?? [],
        structures: stage2.reading.structures ?? null,
        toc: ld.toc ?? null,
        tocDisplay: dom.tocDisplay ?? [],
        tocToggleText: dom.tocToggleText ?? null,
      },
      original: {
        tabLabel: '原帖原文',
        available: !!(originalText || originalDom.text),
        source: originalHtmlSource || `dom.originalPanel(${originalDom.kind})`,
        text: originalText ?? originalDom.text ?? null,
        textLength: originalText ? originalText.length : (originalDom.text || '').length,
        textBytes: byteLen(originalText || originalDom.text || ''),
        html: stage2.originalHtml.html,
        htmlSource: originalHtmlSource,
        htmlLength: stage2.originalHtml.htmlLength,
        htmlBytes: byteLen(stage2.originalHtml.html || ''),
        htmlApiSanitized: stage2.sanitized.originalHtmlApi,
        renderedOriginalHtmlAvailable: !!ld.renderedOriginalHtml,
        dom: {
          kind: originalDom.kind,
          text: originalDom.text,
          textLength: originalDom.textLength,
          html: originalDom.html,
          htmlLength: originalDom.htmlLength,
          htmlApiRawPresent: !!ld.renderedOriginalHtml,
        },
        links: stage2.originalHtml.links ?? [],
        images: stage2.originalHtml.images ?? [],
        structures: stage2.originalHtml.structures ?? null,
      },
      actionChecklist: dom.actionChecklist ?? null,
      resources: {
        api: resourcesApi,
        dom: dom.resourcesDom ?? null,
      },
      readerRating: dom.readerRating ?? null,
      footer: dom.footerInfo ?? null,
      related: {
        moreFromAuthorSlugs: (ld.moreFromAuthor || []).map((x) => x.slug),
        relatedPicksSlugs: (ld.relatedPicks || []).map((x) => x.slug),
        allSlugs: [...new Set([...(ld.moreFromAuthor || []).map((x) => x.slug), ...(ld.relatedPicks || []).map((x) => x.slug)])],
        moreFromAuthor: ld.moreFromAuthor ?? [],
        relatedPicks: ld.relatedPicks ?? [],
        domSections: relatedSections,
        domMoreFromAuthorSlugs: (moreSection?.cards || []).map((c) => c.slug),
        domRelatedPicksSlugs: (sameSection?.cards || []).map((c) => c.slug),
      },
      rightRail: dom.rightRail ?? null,
      matchedRadarSites: ld.matchedRadarSites ?? [],
      bodyTextHead: dom.bodyTextHead ?? null,
      rawLoader: ld,
    },
  };
}

// ---------------------------------------------------------------------------
// Validation + summary
// ---------------------------------------------------------------------------
function getPath(obj, pathStr) {
  return pathStr.split('.').reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), obj);
}

function distribution(items, getter) {
  const out = {};
  for (const it of items) {
    const k = getter(it);
    const key = k === null || k === undefined ? '(null)' : String(k);
    out[key] = (out[key] || 0) + 1;
  }
  return out;
}

function sortedDistribution(dist) {
  return Object.fromEntries(Object.entries(dist).sort((a, b) => b[1] - a[1]));
}

function buildValidation(raw) {
  const items = raw.items || [];
  const checks = [];
  const addCheck = (name, pass, detail) => checks.push({ name, pass: !!pass, detail });
  const total = raw.list?.stats?.total ?? null;
  addCheck('list.total == 83', total === EXPECTED_TOTAL, `total=${total}`);
  const pageCounts = (raw.list?.pages || []).map((p) => p.count);
  addCheck('list page counts == [24,24,24,11]', JSON.stringify(pageCounts) === JSON.stringify(EXPECTED_PAGE_COUNTS), `pageCounts=${JSON.stringify(pageCounts)}`);
  addCheck('list pages == 4', (raw.list?.pages || []).length === EXPECTED_PAGES, `pages=${(raw.list?.pages || []).length}`);
  const slugs = items.map((i) => i.list.slug);
  const uniqueSlugs = new Set(slugs);
  addCheck('83 unique slugs', slugs.length === EXPECTED_TOTAL && uniqueSlugs.size === EXPECTED_TOTAL, `count=${slugs.length}, unique=${uniqueSlugs.size}`);
  const domApiSlugMatch = (raw.list?.pages || []).every((p) => p.domApiSlugMatch === true);
  addCheck('DOM card slugs == serverFn payload slugs on every page', domApiSlugMatch, JSON.stringify((raw.list?.pages || []).map((p) => ({ page: p.page, dom: p.count, api: p.apiCount, match: p.domApiSlugMatch }))));

  // details presence
  const present200 = items.filter((i) => i.detail && i.detail.httpStatus === 200);
  addCheck('all details HTTP 200', present200.length === items.length, `${present200.length}/${items.length}`);
  const emptyTitle = items.filter((i) => !isPresent(i.detail?.title));
  const emptyAuthor = items.filter((i) => !isPresent(i.detail?.author?.displayName) || !isPresent(i.detail?.author?.handle));
  const emptyReading = items.filter((i) => !isPresent(i.detail?.reading?.html) || !isPresent(i.detail?.reading?.text));
  const emptyOriginal = items.filter((i) => !isPresent(i.detail?.original?.text) && !isPresent(i.detail?.original?.dom?.text));
  addCheck('detail title non-empty for all', emptyTitle.length === 0, `missing=${emptyTitle.length} ${emptyTitle.slice(0, 5).map((i) => i.list.slug).join(',')}`);
  addCheck('detail author non-empty for all', emptyAuthor.length === 0, `missing=${emptyAuthor.length} ${emptyAuthor.slice(0, 5).map((i) => i.list.slug).join(',')}`);
  addCheck('detail reading body non-empty for all', emptyReading.length === 0, `missing=${emptyReading.length} ${emptyReading.slice(0, 5).map((i) => i.list.slug).join(',')}`);
  addCheck('detail original-post body non-empty for all', emptyOriginal.length === 0, `missing=${emptyOriginal.length} ${emptyOriginal.slice(0, 5).map((i) => i.list.slug).join(',')}`);
  const slugMatch = items.filter((i) => i.detail?.slug === i.list.slug && i.detail?.slug === i.listSlug);
  addCheck('detail loader slug == list slug for all', slugMatch.length === items.length, `${slugMatch.length}/${items.length}`);
  const titleMismatch = items.filter((i) => (i.detail?.title || '').trim() !== (i.list?.title || '').trim()).map((i) => ({ slug: i.list.slug, list: i.list.title, detail: i.detail?.title }));
  addCheck('list title == detail h1 for all', titleMismatch.length === 0, `mismatches=${titleMismatch.length} ${JSON.stringify(titleMismatch.slice(0, 3))}`);
  const canonicalMismatch = items.filter((i) => i.detail?.canonicalUrl !== i.list.detailUrl).map((i) => ({ slug: i.list.slug, canonical: i.detail?.canonicalUrl, detailUrl: i.list.detailUrl }));
  addCheck('canonical URL == list detailUrl for all', canonicalMismatch.length === 0, `mismatches=${canonicalMismatch.length} ${JSON.stringify(canonicalMismatch.slice(0, 3))}`);
  const origUrlMatch = items.filter((i) => i.detail?.originalPostUrl && i.list?.originalPostUrl && i.detail.originalPostUrl === i.list.originalPostUrl).length;
  addCheck('originalPostUrl consistent list vs detail', origUrlMatch === items.length, `${origUrlMatch}/${items.length}`);
  const tabsOk = items.filter((i) => /原帖原文/.test(i.detail?.original?.tabLabel || '') && i.detail?.original?.available === true && i.detail?.original?.dom?.kind !== 'empty').length;
  addCheck('原帖原文 tab captured visible panel for all', tabsOk === items.length, `${tabsOk}/${items.length}`);
  const sanitizeOk = items.every((i) => {
    const h = i.detail?.reading?.html || '';
    return !/<script|<style|<iframe|\son[a-z]+\s*=|javascript:/i.test(h);
  });
  addCheck('reading HTML sanitized (no script/style/iframe/event attrs/javascript:)', sanitizeOk, 'regex scan over all sanitized reading HTML');
  const jsonLdOk = items.filter((i) => i.detail?.jsonLd && !i.detail?.jsonLdParseError && i.detail.jsonLd['@type']).length;
  addCheck('JSON-LD parsed for all details', jsonLdOk === items.length, `${jsonLdOk}/${items.length}`);

  // category distribution
  const catDist = distribution(items, (i) => i.list.category);
  const catCodeDist = distribution(items, (i) => i.list.categoryCode);
  const apiCategoryCounts = raw.list?.pages?.find((p) => p.apiResult && p.apiResult.categoryCounts)?.apiResult?.categoryCounts || null;
  const categoryChecks = Object.entries(EXPECTED_CATEGORIES).map(([label, expected]) => ({
    label, expected, actual: catDist[label] ?? 0, pass: (catDist[label] ?? 0) === expected,
  }));
  addCheck('category counts match page filter labels (incl. 出海综合=0)', categoryChecks.every((c) => c.pass), JSON.stringify(categoryChecks));
  const apiCatLabels = apiCategoryCounts ? Object.fromEntries(Object.entries(apiCategoryCounts).map(([code, n]) => [CATEGORY_CODE_TO_LABEL[code] || code, n])) : null;
  addCheck('API categoryCounts maps onto DOM labels', !!apiCatLabels && Object.entries(apiCatLabels).every(([label, n]) => (catDist[label] ?? 0) === n), JSON.stringify(apiCatLabels));

  // per-item consistency detail vs list distributions
  const detailCatDist = distribution(items, (i) => i.detail?.category?.apiLabel ?? i.detail?.category?.label);
  const detailLangDist = distribution(items, (i) => i.detail?.language?.code);
  const detailFormatDist = distribution(items, (i) => i.detail?.format?.code);
  const listCodeCat = distribution(items, (i) => CATEGORY_CODE_TO_LABEL[i.list.categoryCode] || i.list.categoryCode);
  const listCodeLang = distribution(items, (i) => i.list.languageCode);
  const listCodeFormat = distribution(items, (i) => i.list.formatCode);
  addCheck('detail category distribution == list distribution', JSON.stringify(sortedDistribution(detailCatDist)) === JSON.stringify(sortedDistribution(listCodeCat)), JSON.stringify({ detailCatDist, listCodeCat }));
  addCheck('detail language distribution == list distribution', JSON.stringify(sortedDistribution(detailLangDist)) === JSON.stringify(sortedDistribution(listCodeLang)), JSON.stringify({ detailLangDist, listCodeLang }));
  addCheck('detail format distribution == list distribution', JSON.stringify(sortedDistribution(detailFormatDist)) === JSON.stringify(sortedDistribution(listCodeFormat)), JSON.stringify({ detailFormatDist, listCodeFormat }));

  // missing-field statistics
  const listFields = ['slug', 'detailUrl', 'title', 'summary', 'bullets', 'authorName', 'authorHandle', 'authorUrl', 'publishedAt', 'dateLabel', 'language', 'languageCode', 'format', 'formatCode', 'category', 'categoryCode', 'tags', 'likes', 'bookmarks', 'reposts', 'replies', 'views', 'originalPostUrl', 'apiMediaUrls', 'cardImageUrls', 'cardMediaImageUrls'];
  const detailFields = ['slug', 'title', 'metaDescription', 'publishedAt', 'dateModified', 'author.displayName', 'author.handle', 'author.profileUrl', 'category.label', 'category.code', 'language.label', 'language.code', 'format.label', 'format.code', 'tags', 'readingMinutes', 'wordCount', 'metrics.likes', 'metrics.bookmarks', 'metrics.views', 'originalPostUrl', 'mediaUrls', 'coverImageUrl', 'reading.html', 'reading.text', 'reading.markdown', 'reading.toc', 'reading.headings', 'original.text', 'original.html', 'summary.tldr', 'summary.keyPoints', 'summary.takeaways', 'actionChecklist.items', 'resources.api.tools', 'resources.api.links', 'related.relatedPicksSlugs', 'related.moreFromAuthorSlugs'];
  const missing = { list: {}, detail: {} };
  for (const f of listFields) missing.list[f] = items.filter((i) => !isPresent(getPath(i.list, f))).length;
  for (const f of detailFields) missing.detail[f] = items.filter((i) => !isPresent(getPath(i.detail, f))).length;

  // volume stats
  const nums = (arr) => {
    const a = arr.filter((n) => typeof n === 'number' && Number.isFinite(n)).sort((x, y) => x - y);
    if (!a.length) return { count: 0, total: 0, avg: 0, min: 0, max: 0, median: 0 };
    return { count: a.length, total: a.reduce((s, x) => s + x, 0), avg: round1(a.reduce((s, x) => s + x, 0) / a.length), min: a[0], max: a[a.length - 1], median: a[Math.floor(a.length / 2)] };
  };
  const volume = {
    readingHtmlBytes: nums(items.map((i) => i.detail?.reading?.htmlBytes)),
    readingTextChars: nums(items.map((i) => i.detail?.reading?.textLength)),
    readingMarkdownChars: nums(items.map((i) => i.detail?.reading?.markdownLength)),
    originalTextChars: nums(items.map((i) => i.detail?.original?.textLength)),
    originalHtmlBytes: nums(items.map((i) => i.detail?.original?.htmlBytes)),
  };
  const totals = {
    readingHtmlBytesTotal: volume.readingHtmlBytes.total,
    readingHtmlCharsTotal: items.reduce((s, i) => s + (i.detail?.reading?.htmlLength || 0), 0),
    readingTextCharsTotal: volume.readingTextChars.total,
    readingMarkdownCharsTotal: volume.readingMarkdownChars.total,
    originalTextCharsTotal: volume.originalTextChars.total,
    originalHtmlBytesTotal: volume.originalHtmlBytes.total,
  };
  const structureTotals = {
    tables: items.reduce((s, i) => s + (i.detail?.reading?.structures?.tables || 0), 0),
    codeBlocks: items.reduce((s, i) => s + (i.detail?.reading?.structures?.codeBlocks || 0), 0),
    inlineCodes: items.reduce((s, i) => s + (i.detail?.reading?.structures?.inlineCodes || 0), 0),
    blockquotes: items.reduce((s, i) => s + (i.detail?.reading?.structures?.blockquotes || 0), 0),
    lists: items.reduce((s, i) => s + (i.detail?.reading?.structures?.lists || 0), 0),
    paragraphs: items.reduce((s, i) => s + (i.detail?.reading?.structures?.paragraphs || 0), 0),
    links: items.reduce((s, i) => s + (i.detail?.reading?.structures?.links || 0), 0),
    images: items.reduce((s, i) => s + (i.detail?.reading?.structures?.images || 0), 0),
    headings: items.reduce((s, i) => s + (i.detail?.reading?.structures?.headings || 0), 0),
    itemsWithTables: items.filter((i) => (i.detail?.reading?.structures?.tables || 0) > 0).length,
    itemsWithCodeBlocks: items.filter((i) => (i.detail?.reading?.structures?.codeBlocks || 0) > 0).length,
    itemsWithBlockquotes: items.filter((i) => (i.detail?.reading?.structures?.blockquotes || 0) > 0).length,
    itemsWithInlineImages: items.filter((i) => (i.detail?.reading?.structures?.images || 0) > 0).length,
    itemsWithOriginalHtml: items.filter((i) => i.detail?.original?.renderedOriginalHtmlAvailable).length,
    itemsWithGallery: items.filter((i) => (i.detail?.galleryImageUrls?.length || 0) > 0).length,
    itemsWithCover: items.filter((i) => !!i.detail?.coverImageUrl).length,
    itemsWithTags: items.filter((i) => (i.detail?.tags?.length || 0) > 0).length,
    itemsWithChecklist: items.filter((i) => (i.detail?.actionChecklist?.items?.length || 0) > 0).length,
    itemsWithResources: items.filter((i) => ((i.detail?.resources?.api?.tools?.length || 0) + (i.detail?.resources?.api?.links?.length || 0)) > 0).length,
    itemsWithRelated: items.filter((i) => (i.detail?.related?.relatedPicksSlugs?.length || 0) > 0).length,
  };
  // related slugs inside vs outside catalog
  const catalog = new Set(slugs);
  const allRelated = new Set();
  items.forEach((i) => (i.detail?.related?.allSlugs || []).forEach((s) => allRelated.add(s)));
  const relatedOutside = [...allRelated].filter((s) => !catalog.has(s));
  const relatedInside = [...allRelated].filter((s) => catalog.has(s));

  // double-encoding / mojibake sanity
  const badText = items.filter((i) => /Ã.|â€|�/.test(i.detail?.title || '') || /Ã.|â€|�/.test((i.detail?.reading?.text || '').slice(0, 500))).map((i) => i.list.slug);

  // screenshots info
  const screenshotFiles = fsSync.existsSync(SHOT_DIR) ? fsSync.readdirSync(SHOT_DIR).filter((f) => f.endsWith('.png')) : [];

  const failedItems = items.filter((i) => !i.detail || i.detail.httpStatus !== 200 || !isPresent(i.detail.title) || !isPresent(i.detail.reading?.text)).map((i) => i.list.slug);

  const passed = checks.every((c) => c.pass);
  return {
    generatedAt: nowIso(),
    passed,
    checks,
    failedItems,
    categoryChecks,
    categoryDistribution: sortedDistribution(catDist),
    categoryCodeDistribution: sortedDistribution(catCodeDist),
    apiCategoryCounts,
    languageDistribution: sortedDistribution(distribution(items, (i) => i.list.language)),
    languageCodeDistribution: sortedDistribution(distribution(items, (i) => i.list.languageCode)),
    detailLanguageDistribution: sortedDistribution(detailLangDist),
    formatDistribution: sortedDistribution(distribution(items, (i) => i.list.format)),
    formatCodeDistribution: sortedDistribution(distribution(items, (i) => i.list.formatCode)),
    detailFormatDistribution: sortedDistribution(detailFormatDist),
    missingFieldCounts: missing,
    volume,
    totals,
    structureTotals,
    related: { distinctTotal: allRelated.size, insideCatalog: relatedInside.length, outsideCatalog: relatedOutside.length, outsideCatalogSlugs: relatedOutside },
    textSanity: { mojibakeSuspected: badText },
    titleMismatch,
    canonicalMismatch,
    screenshots: screenshotFiles.map((f) => ({ file: `screenshots/${f}`, bytes: statBytes(path.join(SHOT_DIR, f)) })),
    zeroCategoryProbe: raw.list?.zeroCategoryProbe ?? null,
    fileSizes: {
      rawJsonBytes: statBytes(RAW_FILE),
      validationJsonBytes: 0, // filled after write
      summaryMdBytes: 0,
    },
  };
}

function fmtBytes(n) {
  if (n === null || n === undefined) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB (${n.toLocaleString('en-US')} B)`;
  return `${(n / 1024 / 1024).toFixed(2)} MB (${n.toLocaleString('en-US')} B)`;
}

function renderSummary(raw, validation) {
  const v = validation;
  const items = raw.items || [];
  const L = [];
  const okMark = (b) => (b ? '✅ PASS' : '❌ FAIL');
  L.push('# DollarDance「出海精选」全量数据采集摘要');
  L.push('');
  L.push(`- **来源**：${raw.sourceUrl}`);
  L.push(`- **采集时间（UTC）**：${raw.scrapedAt}`);
  L.push(`- **采集时间（Asia/Shanghai）**：${new Date(raw.scrapedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}`);
  L.push(`- **采集脚本**：\`scripts/scrape-dollardance-picks.mjs\`（Node ${raw.environment?.node || process.version} + 本机 Playwright + 本机 Google Chrome，无 npm install）`);
  L.push(`- **总校验结果**：${okMark(v.passed)}（${v.checks.filter((c) => c.pass).length}/${v.checks.length} 项通过）`);
  L.push('');
  L.push('## 1. 总量与分页');
  L.push('');
  L.push(`- 列表页显示总数：**${raw.list?.stats?.total}**（页面统计卡片「已收录干货精选」=${raw.list?.stats?.headerStatTotal ?? '—'}）`);
  L.push(`- 唯一 slug：**${new Set(items.map((i) => i.list.slug)).size}** / ${items.length}`);
  L.push(`- 页数：**${raw.list?.pages?.length}**，页面文本「第 1 / 4 页」…「第 4 / 4 页」`);
  L.push('');
  L.push('| 页码 | 页面文本 | DOM 卡片数 | 翻页接口返回条数 | DOM≡接口 slug | 首条 slug | 末条 slug |');
  L.push('|---|---|---|---|---|---|---|');
  for (const p of raw.list?.pages || []) {
    L.push(`| ${p.page} | ${p.pageText || '—'} | ${p.count} | ${p.apiCount ?? '—'} | ${p.domApiSlugMatch ? '是' : '否'} | \`${(p.slugs || [])[0] || '—'}\` | \`${(p.slugs || []).slice(-1)[0] || '—'}\` |`);
  }
  L.push('');
  L.push(`- 翻页接口 \`GET /_serverFn/…\` 返回：\`total=${raw.list?.stats?.apiTotal}\`, \`totalPublished=${raw.list?.stats?.apiTotalPublished}\`, \`totalPages=${raw.list?.stats?.apiTotalPages}\`, \`limit=${raw.list?.stats?.apiLimit}\``);
  L.push(`- 详情页：${items.filter((i) => i.detail?.httpStatus === 200).length}/${items.length} 返回 HTTP 200；重试记录：失败条目 ${v.failedItems.length} 个${v.failedItems.length ? '（' + v.failedItems.join(', ') + '）' : ''}`);
  L.push('');
  L.push('## 2. 分类 / 语言 / 形式分布');
  L.push('');
  L.push('### 分类（与页面筛选标签对照）');
  L.push('');
  L.push('| 分类 | 页面显示 | 采集计数 | 结果 |');
  L.push('|---|---|---|---|');
  for (const c of v.categoryChecks) L.push(`| ${c.label} | ${c.expected} | ${c.actual} | ${c.pass ? '✅' : '❌'} |`);
  L.push('');
  L.push(`- 分类 code 分布：\`${JSON.stringify(v.categoryCodeDistribution)}\``);
  L.push(`- 翻页接口 \`categoryCounts\`：\`${JSON.stringify(v.apiCategoryCounts)}\``);
  if (raw.list?.zeroCategoryProbe) L.push(`- 「出海综合」实测点击探测：\`${JSON.stringify(raw.list.zeroCategoryProbe)}\``);
  L.push('');
  L.push('### 语言');
  L.push('');
  L.push('| 语言 | 条数 |'); L.push('|---|---|');
  for (const [k, n] of Object.entries(v.languageDistribution)) L.push(`| ${k} | ${n} |`);
  L.push(''); L.push(`- 语言 code 分布：\`${JSON.stringify(v.languageCodeDistribution)}\`；详情页 code 分布：\`${JSON.stringify(v.detailLanguageDistribution)}\``);
  L.push('');
  L.push('### 形式');
  L.push('');
  L.push('| 形式 | 条数 |'); L.push('|---|---|');
  for (const [k, n] of Object.entries(v.formatDistribution)) L.push(`| ${k} | ${n} |`);
  L.push(''); L.push(`- 形式 code 分布：\`${JSON.stringify(v.formatCodeDistribution)}\`；详情页 code 分布：\`${JSON.stringify(v.detailFormatDistribution)}\``);
  L.push('');
  L.push('## 3. 字段缺失统计（非空条数 = 总数 - 缺失数）');
  L.push('');
  L.push('### 列表字段');
  L.push('');
  L.push('| 字段 | 缺失条数 | 非空条数 |'); L.push('|---|---|---|');
  for (const [f, n] of Object.entries(v.missingFieldCounts.list)) L.push(`| \`${f}\` | ${n} | ${items.length - n} |`);
  L.push('');
  L.push('> 说明：列表卡片 DOM 不展示封面/媒体缩略图（`cardMediaImageUrls` 全空，缺失 83）；`cardImageUrls` 捕获的是卡片头像 `<img>`（76 条有头像图，7 条为 `avatarFallback` 首字母）。每条原帖媒体 URL 在 `list.apiMediaUrls` 与 `detail.mediaUrls` 中保留（10 条原帖无媒体）。列表卡片只显示「点赞/书签/转发」三项（部分条目舍入为 1.2K 这类显示值，原值在 `likes/bookmarks/reposts` 与 `countsDisplay` 同时保留）。`views`、`replies` 只来自翻页接口与详情页。卡片只预览 2 条要点，完整 4–6 条见详情 `summary.keyPoints`。');
  L.push('');
  L.push('### 详情字段');
  L.push('');
  L.push('| 字段 | 缺失条数 | 非空条数 |'); L.push('|---|---|---|');
  for (const [f, n] of Object.entries(v.missingFieldCounts.detail)) L.push(`| \`${f}\` | ${n} | ${items.length - n} |`);
  L.push('');
  L.push('> 说明：`original.html` 仅在站点提供 `renderedOriginalHtml` 时非空（原帖为富文本 HTML 的条目）；其余条目「原帖原文」是纯文本面板（`original.text` + `original.dom.text`，`original.dom.kind="plain-text"`）。`coverImageUrl` 为空表示原帖无媒体封面。所有缺失均为站点未提供，未做任何编造。');
  L.push('');
  L.push('## 4. 正文数据量');
  L.push('');
  L.push(`- **原始 JSON 文件**：${fmtBytes(v.fileSizes.rawJsonBytes)}`);
  L.push(`- **清理后的中文精读 HTML**：合计 ${fmtBytes(v.totals.readingHtmlBytesTotal)} / ${v.volume.readingHtmlBytes.count} 篇；单篇平均 ${v.volume.readingHtmlBytes.avg.toLocaleString('en-US')} B，最小 ${v.volume.readingHtmlBytes.min.toLocaleString('en-US')} B，最大 ${v.volume.readingHtmlBytes.max.toLocaleString('en-US')} B，中位 ${v.volume.readingHtmlBytes.median.toLocaleString('en-US')} B`);
  L.push(`- **中文精读纯文本**：合计 ${v.totals.readingTextCharsTotal.toLocaleString('en-US')} 字符（篇均 ${v.volume.readingTextChars.avg.toLocaleString('en-US')}，最短 ${v.volume.readingTextChars.min.toLocaleString('en-US')}，最长 ${v.volume.readingTextChars.max.toLocaleString('en-US')}）`);
  L.push(`- **中文精读 Markdown 原文（readingMdZh）**：合计 ${v.totals.readingMarkdownCharsTotal.toLocaleString('en-US')} 字符`);
  L.push(`- **原帖原文（originalText）**：合计 ${v.totals.originalTextCharsTotal.toLocaleString('en-US')} 字符（篇均 ${v.volume.originalTextChars.avg.toLocaleString('en-US')}，最短 ${v.volume.originalTextChars.min.toLocaleString('en-US')}，最长 ${v.volume.originalTextChars.max.toLocaleString('en-US')}）`);
  L.push(`- **原帖原文富文本 HTML（renderedOriginalHtml，已清理）**：${v.structureTotals.itemsWithOriginalHtml} 篇提供；合计 ${fmtBytes(v.totals.originalHtmlBytesTotal)}`);
  L.push(`- 正文 HTML 结构合计：标题 ${v.structureTotals.headings} 个、段落 ${v.structureTotals.paragraphs} 个、列表 ${v.structureTotals.lists} 个、引用 ${v.structureTotals.blockquotes} 个、表格 ${v.structureTotals.tables} 个、代码块 ${v.structureTotals.codeBlocks} 个、行内代码 ${v.structureTotals.inlineCodes} 个、链接 ${v.structureTotals.links} 个、图片 ${v.structureTotals.images} 个`);
  L.push(`- 含表格条目 ${v.structureTotals.itemsWithTables}，含代码块条目 ${v.structureTotals.itemsWithCodeBlocks}，含引用条目 ${v.structureTotals.itemsWithBlockquotes}，含正文内嵌图条目 ${v.structureTotals.itemsWithInlineImages}，带封面条目 ${v.structureTotals.itemsWithCover}，带相册条目 ${v.structureTotals.itemsWithGallery}`);
  L.push(`- 带 TL;DR + 要点 ${items.filter((i) => isPresent(i.detail?.summary?.tldr)).length} 篇；带可落地行动清单 ${v.structureTotals.itemsWithChecklist} 篇；带工具/链接资源 ${v.structureTotals.itemsWithResources} 篇；带相关推荐 ${v.structureTotals.itemsWithRelated} 篇；带标签 ${v.structureTotals.itemsWithTags} 篇`);
  L.push(`- 相关推荐 slug：去重后 ${v.related.distinctTotal} 个，其中在 83 条目录内 ${v.related.insideCatalog} 个、目录外（推荐了未收录/已下线精选）${v.related.outsideCatalog} 个${v.related.outsideCatalog ? '：' + v.related.outsideCatalogSlugs.map((s) => '`' + s + '`').join('、') : ''}`);
  L.push('');
  L.push('## 5. 质量校验明细');
  L.push('');
  L.push('| 检查项 | 结果 | 证据 |'); L.push('|---|---|---|');
  for (const c of v.checks) L.push(`| ${c.name} | ${c.pass ? '✅' : '❌'} | ${String(c.detail ?? '').replace(/\|/g, '\\|').slice(0, 300)} |`);
  L.push('');
  if (v.titleMismatch.length) L.push(`- 标题差异（列表 vs 详情 h1）：\`${JSON.stringify(v.titleMismatch).slice(0, 1500)}\``);
  if (v.textSanity.mojibakeSuspected.length) L.push(`- 疑似乱码条目：${v.textSanity.mojibakeSuspected.map((s) => '`' + s + '`').join('、')}`);
  else L.push('- 乱码扫描：未发现 `Ã.` / `â€` / `�` 等典型乱码。');
  L.push('');
  L.push('## 6. 已知站点特性 / 抓取要点');
  L.push('');
  for (const n of raw.siteNotes || []) L.push(`- ${n}`);
  L.push('');
  L.push('## 7. 产物文件');
  L.push('');
  L.push('| 文件 | 大小 | 内容 |'); L.push('|---|---|---|');
  L.push(`| \`research/dollardance-picks/dollardance-picks.raw.json\` | ${fmtBytes(v.fileSizes.rawJsonBytes)} | 完整原始结构化数据：sourceUrl、scrapedAt、列表4页原始 loaderData、83 条列表卡片+接口原值、83 条详情 DOM 提取+清理 HTML+原始 loaderData |`);
  L.push(`| \`research/dollardance-picks/validation.json\` | ${fmtBytes(v.fileSizes.validationJsonBytes || statBytes(VALIDATION_FILE))} | 机器校验结果、分布、缺失统计、数据量、相关推荐分析 |`);
  L.push(`| \`research/dollardance-picks/SUMMARY.md\` | ${fmtBytes(v.fileSizes.summaryMdBytes || statBytes(SUMMARY_FILE))} | 本摘要 |`);
  L.push(`| \`research/dollardance-picks/gitnexus-data-log.md\` | ${fmtBytes(statBytes(path.join(OUT_DIR, 'gitnexus-data-log.md')))} | gitnexus 调用与结论记录 |`);
  L.push(`| \`scripts/scrape-dollardance-picks.mjs\` | ${fmtBytes(statBytes(path.join(ROOT, 'scripts', 'scrape-dollardance-picks.mjs')))} | 可复现 Playwright 爬虫 |`);
  if (v.screenshots.length) for (const s of v.screenshots) L.push(`| \`research/dollardance-picks/${s.file}\` | ${fmtBytes(s.bytes)} | 列表页截图（证据） |`);
  L.push('');
  L.push('## 8. 复跑命令');
  L.push('');
  L.push('```bash');
  L.push('cd "' + ROOT + '"');
  L.push('node scripts/scrape-dollardance-picks.mjs --screenshots');
  L.push('# 仅重跑指定 slug（调试）：');
  L.push('# ONLY_SLUGS="addyosmani-04760171" node scripts/scrape-dollardance-picks.mjs');
  L.push('# 可选环境变量：CONCURRENCY=3 DELAY_MS=120 MAX_ATTEMPTS=3 PLAYWRIGHT_PATH=... CHROME_PATH=... OUT_DIR=...');
  L.push('```');
  L.push('');
  L.push('> 脚本不依赖 npm 包；使用本机 `' + PLAYWRIGHT_PATH + '` 与本机 Chrome `' + CHROME_PATH + '`。每次运行会重新走一遍真实点击翻页 + 逐条详情页打开 + 点击「原帖原文」Tab，并覆盖生成 raw JSON / validation.json / SUMMARY.md。');
  L.push('');
  return L.join('\n');
}

const SITE_NOTES = [
  '列表页是 TanStack Start + React 的 SSR 客户端翻页页；初始 SSR HTML 直接渲染 24 张 `[data-testid="pick-card"]` 卡片，底部显示「第 1 / 4 页」。',
  '点击「下一页」时页面 URL 不变（仍是 `/picks`），React 通过 `GET https://dollardance.app/_serverFn/<hash>?payload=<urlencoded JSON>` 拉取下一页；payload 形如 `{"category":undefined,"language":"all","format":"all","search":undefined,"sort":"latest","page":N,"limit":24}`。`<hash>` 是构建产物哈希，重新部署可能变化，因此脚本不硬编码接口，而是点击按钮并捕获真实响应。',
  '翻页接口响应是 TanStack TSR 序列化 JSON（`x-tss-serialized: true`），节点类型实测只有 `t=0` number、`t=1` string、`t=2` special（s:0 null / s:1 undefined / s:2 true / s:3 false）、`t=9` array、`t=10` object；脚本内置 `decodeTsr()` 解码，无引用节点。',
  '踩坑：点击翻页后 `window.__TSR_ROUTER__.state.matches[last].loaderData` 仍停留在第 1 页的旧快照（store 也未更新），但 DOM 已替换成新页；因此第 2–4 页的原始数据必须从 `_serverFn` 响应解码，不能读客户端 router state。第 1 页可以直接从 SSR router state 读 loaderData。',
  '列表接口每页返回 `{items,total,totalPublished,page,limit,totalPages,categoryCounts,featuredAuthors}`；`total=totalPublished=83`、`totalPages=4`、`limit=24`。每项 `items[i]` 含完整字段：id、tweetId、slug、sourceUrl、language、contentFormat、category、titleZh、tldrZh、keyPoints、takeaways、tags、mentionedDomains、mediaUrls、metrics{likes,retweets,replies,bookmarks,views}、valueScore、outboundClicks、featured、tweetPublishedAtIso、createdAtIso、author{id,handle,displayName,avatarUrl,bio,profileUrl,language,followersCount,isVerified}。',
  '列表卡片 DOM 字段：`[data-testid="pick-card"]` → h2 标题、核心总结 p、要点 ul>li、#标签 span、日期 span「YYYY/MM/DD」、语言/形式标签、徽章「精选」「分类」、互动计数 span[title=点赞/书签/转发]、`data-testid="pick-author-x-link"`（作者 X 主页）、`data-testid="pick-source-x-link"`（原帖）、`/picks/<slug>` 精读链接。卡片不展示封面/媒体缩略图：`cardMediaImageUrls` 全为空；76 张卡片的唯一 `<img>` 是 `[data-slot="avatar"]` 里的作者头像（`avatarImg`，7 张无头像用首字母 fallback `avatarFallback`），`cardImageUrls` 即这些头像 URL。',
  '语言显示标签：`中文原帖`（code=zh）/`英文精读`（code=en）；形式标签：`X 长文`（article）/`长帖串联`（thread）/`单帖精选`（post）；分类 code→标签：growth_seo→SEO 与获客、monetization→定价与变现、launch_story→冷启动与发布、product_build→产品与技术、indie_mindset→独立开发复盘、pitfalls→踩坑与避雷；「出海综合」在筛选栏显示但无计数、接口 categoryCounts 无此 key，实际 0 条。',
  '列表卡片互动计数是舍入显示（如 1.2K / 2.1K）；接口与详情页 `loaderData.metrics` 提供精确整数，同时详情页头部展示带 title（原帖点赞/原帖书签/原帖转发）的显示值，两者都保留。列表卡片只显示点赞/书签/转发；浏览 views 与回复 replies 仅接口/详情提供。',
  '列表卡片只预览 2 条要点（83 条卡片 DOM 的 `list.bullets` 均为 2 条），完整要点为 4–6 条，取自详情页「核心速览」DOM（`detail.summary.keyPoints`，纯文本）与 loaderData.keyPoints（`summary.keyPointsApi`，保留 `**加粗**` Markdown 标记）。卡片摘要与详情 `tldrZh` 83/83 完全一致。',
  '详情页 `/picks/<slug>` 为 SSR，HTTP 200；`<link rel="canonical">` 指向自身；包含 `application/ld+json`（@type=Article，headline、description、inLanguage、url、isAccessibleForFree、image、datePublished、dateModified、author/publisher 为 DollarDance 机构而非博主）。页面 `<title>` 形如「标题 | 出海精选 · DollarDance 出海赚美元」。',
  '详情页 SSR 的 `window.__TSR_ROUTER__.state.matches[last].loaderData` 直接包含完整原始 pick 对象：id、tweetId、slug、sourceUrl、language、contentFormat、category、titleZh、tldrZh、keyPoints、takeaways、tags、mentionedDomains、mediaUrls、metrics、valueScore、outboundClicks、featured、tweetPublishedAtIso、createdAtIso、author、readingMdZh、renderedReadingHtml、renderedOriginalHtml、originalText、toc[{id,text,level}]、readingStats{charCount,readTimeMinutes}、inlineImageUrls、coverImageUrl、galleryImageUrls、allLightboxUrls、extractedResources{tools,links}、updatedAtIso、moreFromAuthor、relatedPicks、matchedRadarSites。脚本整对象保存在每条 `detail.rawLoader`，未裁剪。',
  '阅读 Tab 名称与语言相关：英文原帖（英文精读）显示「中文精读」，中文原帖显示「精读正文」（43 条 zh→精读正文、40 条 en→中文精读）；另一个 Tab 固定为「原帖原文」。点击「原帖原文」不发新网络请求（内容已随 SSR 下发）：若 `renderedOriginalHtml` 非空（27 条）则渲染为 `.prose.dd-article-prose` HTML；否则渲染为 `.whitespace-pre-wrap` 纯文本面板（`originalText`，56 条）。脚本逐条真实点击并校验面板非空。',
  '详情页头部：分类徽章、可选「编辑精选」徽章（对应 loaderData.featured）、「语言 · 形式」行、h1 标题、作者名+日期「发布于 YYYY/MM/DD」+「约 X 字」+「约 N 分钟阅读」+ 原帖点赞/书签/转发显示值。`readingStats.charCount` 是中文精读字数，`readTimeMinutes` 是预计阅读分钟。',
  '详情页主体顺序：头部 → 核心速览 `[data-testid="pick-core-summary"]`（`tldrZh` + `keyPoints` 列表 + 「收起要点」）→ 封面/相册图 → Tab 切换 +「目录 (N)」→ 中文精读 / 原帖原文 → 可落地行动清单 `[data-testid="pick-action-checklist"]`（`takeaways`）→ 文中提到的工具与链接 `[data-testid="pick-resources-section"]`（`extractedResources`）→ 读者评价（有帮助/一般/没帮助，未登录时按钮 disabled）→ 版权来源 footer（原帖归原博主、联系邮箱 mailto）→ 底部相关推荐 `[data-testid="pick-bottom-related"]`（「@handle 的其他精选」`moreFromAuthor` + 「同类出海经验推荐」`relatedPicks`）→ 右侧栏 `[data-testid="pick-right-rail"]`（作者头像/名/@handle/关注者数/简介/X 关注链接/查看全部收录 + 文章目录 + 阅读进度）。',
  '相关推荐 slug 理论上可能指向未收录精选；本次 83 条采集到的去重相关 slug 全部落在 83 条目录内（relatedPicks 328 次引用、moreFromAuthor 62 次引用；`relatedPicks` 有 1 条为空，`moreFromAuthor` 有 50 条为空）。原样保留 loaderData 的推荐对象。',
  '页面右下角有「沉浸/返回顶部」浮层按钮；无懒加载正文——中文精读、目录、要点、资源均已在初始 DOM 中。',
];
// append notes into raw on write

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  const tStart = Date.now();
  await fs.mkdir(OUT_DIR, { recursive: true });
  if (TAKE_SCREENSHOTS) await fs.mkdir(SHOT_DIR, { recursive: true });
  log(`Playwright: ${PLAYWRIGHT_PATH}`);
  log(`Chrome: ${CHROME_PATH}`);
  log(`Output: ${OUT_DIR}`);
  log(`Concurrency=${CONCURRENCY}, delay=${DELAY_MS}ms, maxAttempts=${MAX_ATTEMPTS}${ONLY_SLUGS.length ? ', ONLY_SLUGS=' + ONLY_SLUGS.join(',') : ''}`);

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking', '--disable-component-update', '--no-first-run'],
  });
  let raw = null;
  try {
    // ======================= PHASE 1: LIST PAGES ============================
    const listCtx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
    const listPage = await listCtx.newPage();
    const listResponses = [];
    const listDecodeErrors = [];
    listPage.on('response', (resp) => {
      (async () => {
        try {
          if (!resp.url().includes('/_serverFn/')) return;
          const ct = (resp.headers()['content-type'] || '');
          const txt = await resp.text();
          if (!txt || !txt.trim().startsWith('{')) return;
          const decoded = decodeTsr(JSON.parse(txt));
          const result = decoded && decoded.result ? decoded.result : decoded;
          if (result && Array.isArray(result.items) && typeof result.page === 'number') {
            listResponses.push({ page: result.page, at: nowIso(), result });
            log(`  captured list serverFn payload: page=${result.page}, items=${result.items.length}`);
          }
        } catch (e) {
          listDecodeErrors.push({ url: resp.url().slice(0, 200), message: String(e.message || e).slice(0, 300) });
        }
      })();
    });
    log(`Opening list page ${LIST_URL}`);
    const listResp = await listPage.goto(LIST_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    if (!listResp || listResp.status() !== 200) throw new Error(`List page HTTP ${listResp ? listResp.status() : 'null'}`);
    await listPage.waitForSelector('[data-testid="pick-card"]', { timeout: 30000 });
    await sleep(1000);

    const initialLoader = await readInitialListLoader(listPage);
    log(`Initial SSR loaderData: page=${initialLoader?.page}, items=${initialLoader?.items?.length}, total=${initialLoader?.total}, totalPages=${initialLoader?.totalPages}`);
    if (initialLoader?.page !== 1) throw new Error('Initial loaderData page is not 1');

    const pageRecords = [];
    const allCards = [];
    let headerMeta = null;
    for (let p = 1; p <= EXPECTED_PAGES; p++) {
      if (p > 1) {
        const before1 = await listPage.evaluate(() => document.querySelector('[data-testid="pick-card"] h2')?.textContent?.trim() || '');
        const api = await clickNextListPage(listPage, listResponses, p, { firstTitle: before1 });
        if (!api) log(`  WARN: no decoded serverFn payload captured for page ${p}`);
      }
      await listPage.waitForFunction((pp) => {
        const m = document.body.innerText.match(/第\s*(\d+)\s*\/\s*(\d+)\s*页/);
        return !!m && Number(m[1]) === Number(pp);
      }, p, { timeout: 15000 });
      const dom = await extractListDom(listPage);
      if (dom.page !== p) throw new Error(`DOM page mismatch: expected ${p}, got ${dom.page}`);
      const apiResult = p === 1 ? initialLoader : (listResponses.find((r) => r.page === p)?.result || null);
      const apiSlugs = apiResult ? apiResult.items.map((it) => it.slug) : [];
      const domSlugs = dom.cards.map((c) => c.slug);
      const domApiSlugMatch = !!apiResult && JSON.stringify(apiSlugs) === JSON.stringify(domSlugs);
      if (p === 1) headerMeta = {
        documentTitle: dom.documentTitle,
        metaDescription: dom.metaDescription,
        statTotal: dom.statTotal,
        totalPages: dom.totalPages,
        categoryFilters: dom.categoryFilters,
        headings: dom.headings,
        heroTextHead: dom.heroTextHead,
        allButtonTexts: dom.allButtonTexts,
      };
      log(`Page ${p}: DOM cards=${dom.cards.length}, API items=${apiResult ? apiResult.items.length : 0}, slugMatch=${domApiSlugMatch}`);
      pageRecords.push({
        page: p,
        pageText: dom.pageText,
        totalPages: dom.totalPages,
        count: dom.cards.length,
        slugs: domSlugs,
        firstSlug: domSlugs[0] || null,
        lastSlug: domSlugs[domSlugs.length - 1] || null,
        domSlugs,
        apiCount: apiResult ? apiResult.items.length : null,
        apiSlugs,
        domApiSlugMatch,
        apiResult,
        domSnapshot: {
          documentTitle: dom.documentTitle,
          metaDescription: dom.metaDescription,
          statTotal: dom.statTotal,
          categoryFilters: dom.categoryFilters,
          headings: dom.headings,
          heroTextHead: p === 1 ? dom.heroTextHead : undefined,
        },
      });
      if (TAKE_SCREENSHOTS) {
        const shot = path.join(SHOT_DIR, `list-page-${p}.png`);
        await listPage.screenshot({ path: shot, fullPage: false });
        log(`  screenshot ${shot}`);
      }
      for (let i = 0; i < dom.cards.length; i++) {
        const card = dom.cards[i];
        const apiItem = apiResult ? apiResult.items.find((it) => it.slug === card.slug) || null : null;
        allCards.push({ card, apiItem, page: p, indexOnPage: i, position: allCards.length + 1 });
      }
    }

    // Probe the zero-count category "出海综合" on the list page.
    let zeroCategoryProbe = null;
    try {
      const zBtn = listPage.locator('button', { hasText: '出海综合' }).first();
      if (await zBtn.count()) {
        await zBtn.click({ timeout: 5000 });
        await sleep(1200);
        zeroCategoryProbe = await listPage.evaluate(() => {
          const cards = document.querySelectorAll('[data-testid="pick-card"]').length;
          const text = (document.querySelector('main')?.innerText || '').replace(/\s+/g, ' ').slice(0, 400);
          return { label: '出海综合', cardCount: cards, mainTextHead: text };
        });
        zeroCategoryProbe.label = '出海综合';
        log(`Zero-category probe 出海综合: cards=${zeroCategoryProbe.cardCount}, text="${(zeroCategoryProbe.mainTextHead || '').slice(0, 120)}"`);
      }
    } catch (e) {
      zeroCategoryProbe = { label: '出海综合', error: String(e.message || e).slice(0, 200) };
    }
    await listCtx.close();

    const listItems = allCards.map((x) => buildListItem(x.card, x.apiItem, x.page, x.indexOnPage, x.position));
    const slugs = listItems.map((i) => i.slug);
    if (new Set(slugs).size !== slugs.length) throw new Error('Duplicate slugs in list');
    log(`List complete: ${listItems.length} items, unique slugs=${new Set(slugs).size}`);

    // ======================= PHASE 2: DETAILS ================================
    const detailCtx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
    // Keep HTML/CSS/JS/fetch enabled. Images are answered locally with a 1x1
    // transparent GIF (fast, offline-safe, and keeps the site's <img>/<figure>
    // React components mounted so the DOM still exposes src/alt); fonts and
    // media are aborted.
    const TINY_GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
    await detailCtx.route('**/*', (route) => {
      const type = route.request().resourceType();
      if (type === 'image') return route.fulfill({ status: 200, contentType: 'image/gif', body: TINY_GIF }).catch(() => {});
      if (['font', 'media'].includes(type)) return route.abort().catch(() => {});
      return route.continue().catch(() => {});
    });
    const targetItems = ONLY_SLUGS.length ? listItems.filter((i) => ONLY_SLUGS.includes(i.slug)) : listItems;
    const detailBySlug = new Map();
    const queue = targetItems.map((it) => ({ slug: it.slug }));
    let doneCount = 0;
    const detailStart = Date.now();
    const workers = Array.from({ length: Math.min(CONCURRENCY, targetItems.length || 1) }, (_, w) => (async () => {
      const page = await detailCtx.newPage();
      page.setDefaultTimeout(20000);
      let lastStart = 0;
      while (queue.length) {
        const { slug } = queue.shift();
        const wait = DELAY_MS - (Date.now() - lastStart);
        if (wait > 0) await sleep(wait);
        lastStart = Date.now();
        const r = await scrapeDetailWithRetry(page, slug);
        doneCount++;
        if (r.ok) {
          detailBySlug.set(slug, r);
          log(`  [${doneCount}/${targetItems.length}] ✓ ${slug} (${r.stage1.ld.titleZh?.slice(0, 28)}…) attempt=${r.attempt}`);
        } else {
          detailBySlug.set(slug, r);
          log(`  [${doneCount}/${targetItems.length}] ✗ ${slug} FAILED after ${r.errors.length} attempts`);
        }
      }
      await page.close();
    })());
    await Promise.all(workers);
    await detailCtx.close();
    log(`Details finished in ${round1((Date.now() - detailStart) / 1000)}s; ok=${[...detailBySlug.values()].filter((r) => r.ok).length}/${targetItems.length}`);

    const failedDetailItems = [];
    const items = listItems.map((li, idx) => {
      const rawDetail = detailBySlug.get(li.slug);
      if (!rawDetail) {
        // ONLY_SLUGS partial run: keep placeholder marked as skipped.
        return { position: idx + 1, listSlug: li.slug, list: li, detail: null, detailError: { message: 'not scraped in this partial run' } };
      }
      if (!rawDetail.ok) {
        const rec = { position: idx + 1, listSlug: li.slug, list: li, detail: null, detailError: { errors: rawDetail.errors } };
        failedDetailItems.push({ slug: li.slug, errors: rawDetail.errors });
        return rec;
      }
      return { position: idx + 1, listSlug: li.slug, list: li, ...buildDetailItem(idx + 1, li.slug, rawDetail) };
    });

    // ---- assemble raw JSON ------------------------------------------------
    const listStats = {
      total: initialLoader?.total ?? null,
      totalPublished: initialLoader?.totalPublished ?? null,
      totalPages: initialLoader?.totalPages ?? null,
      limit: initialLoader?.limit ?? null,
      apiTotal: pageRecords.find((p) => p.apiResult)?.apiResult?.total ?? null,
      apiTotalPublished: pageRecords.find((p) => p.apiResult)?.apiResult?.totalPublished ?? null,
      apiTotalPages: pageRecords.find((p) => p.apiResult)?.apiResult?.totalPages ?? null,
      apiLimit: pageRecords.find((p) => p.apiResult)?.apiResult?.limit ?? null,
      headerStatTotal: headerMeta?.statTotal ?? null,
      categoryCountsApi: pageRecords.find((p) => p.apiResult?.categoryCounts)?.apiResult?.categoryCounts ?? null,
      categoryFiltersDom: headerMeta?.categoryFilters ?? null,
      pageCounts: pageRecords.map((p) => p.count),
      uniqueSlugCount: new Set(listItems.map((i) => i.slug)).size,
      detailOkCount: items.filter((i) => i.detail && i.detail.httpStatus === 200).length,
    };
    raw = {
      sourceUrl: LIST_URL,
      sourceBase: BASE,
      scrapedAt: nowIso(),
      durationSeconds: null,
      generator: 'scripts/scrape-dollardance-picks.mjs',
      environment: {
        node: process.version,
        platform: process.platform,
        playwrightPath: PLAYWRIGHT_PATH,
        chromePath: CHROME_PATH,
        headless: true,
        viewport: '1440x1000',
        locale: 'zh-CN',
        timezoneId: 'Asia/Shanghai',
        concurrency: CONCURRENCY,
        delayMs: DELAY_MS,
        maxAttempts: MAX_ATTEMPTS,
        onlySlugs: ONLY_SLUGS.length ? ONLY_SLUGS : null,
        screenshots: TAKE_SCREENSHOTS,
      },
      siteNotes: SITE_NOTES,
      list: {
        url: LIST_URL,
        header: headerMeta,
        stats: listStats,
        pages: pageRecords.map((p) => ({ ...p, apiResult: p.apiResult })),
        zeroCategoryProbe,
        serverFnDecodeErrors: listDecodeErrors,
      },
      detailErrors: failedDetailItems,
      items,
    };
    raw.durationSeconds = round1((Date.now() - tStart) / 1000);

    // ---- write raw JSON ---------------------------------------------------
    // Write to temp then rename for atomicity.
    const tmpRaw = `${RAW_FILE}.tmp`;
    await fs.writeFile(tmpRaw, JSON.stringify(raw, null, 1), 'utf8');
    await fs.rename(tmpRaw, RAW_FILE);
    const rawBytes = statBytes(RAW_FILE);
    log(`Wrote ${RAW_FILE} (${fmtBytes(rawBytes)})`);

    // ---- validation + summary --------------------------------------------
    const validation = buildValidation(raw);
    validation.fileSizes.rawJsonBytes = rawBytes;
    await fs.writeFile(VALIDATION_FILE, JSON.stringify(validation, null, 1), 'utf8');
    validation.fileSizes.validationJsonBytes = statBytes(VALIDATION_FILE);
    const summaryMd = renderSummary(raw, validation);
    await fs.writeFile(SUMMARY_FILE, summaryMd, 'utf8');
    validation.fileSizes.summaryMdBytes = statBytes(SUMMARY_FILE);
    // Rewrite validation with final sizes (summary size stable enough; include anyway).
    await fs.writeFile(VALIDATION_FILE, JSON.stringify(validation, null, 1), 'utf8');

    log(`Validation: ${validation.passed ? 'PASS' : 'FAIL'} (${validation.checks.filter((c) => c.pass).length}/${validation.checks.length})`);
    for (const c of validation.checks) log(`  ${c.pass ? 'PASS' : 'FAIL'}  ${c.name}  — ${typeof c.detail === 'string' ? c.detail.slice(0, 180) : ''}`);
    log(`Categories: ${JSON.stringify(validation.categoryDistribution)}`);
    log(`Languages: ${JSON.stringify(validation.languageDistribution)}`);
    log(`Formats: ${JSON.stringify(validation.formatDistribution)}`);
    log(`Volume: readingHtml=${fmtBytes(validation.totals.readingHtmlBytesTotal)}, readingText=${validation.totals.readingTextCharsTotal} chars, originalText=${validation.totals.originalTextCharsTotal} chars, markdown=${validation.totals.readingMarkdownCharsTotal} chars`);
    log(`Summary: ${SUMMARY_FILE}`);
    log(`Done in ${round1((Date.now() - tStart) / 1000)}s`);
    if (!validation.passed) process.exitCode = 2;
  } catch (e) {
    console.error('[FATAL]', e);
    process.exitCode = 1;
  } finally {
    await browser.close().catch(() => {});
  }
}

main();
