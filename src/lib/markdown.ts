import { Marked } from 'marked';
import sanitizeHtml from 'sanitize-html';
import { escapeHtml } from './utils';

/**
 * Markdown 渲染器（marked 内核 + sanitize-html 输出过滤）
 *
 * 支持：标题 / 加粗 / 斜体 / 删除线 / 行内代码 / 代码块 / 链接 / 图片 / 引用 /
 *       有序无序列表 / 分割线 / 表格（GFM）/ @提及 / 自动链接 / ```chart 图表块
 *
 * 安全模型：
 *   marked 官方声明不做 XSS 过滤，DOMPurify 又需要 DOM（Workers 无 DOM），
 *   所以最终 HTML 必须过一遍 sanitize-html，白名单只放开本渲染器实际产出的标签。
 *
 * 版本号：
 *   RENDERER_VERSION 变更后，读路径发现存量 content_html 的版本不匹配就会重渲染并回写，
 *   因此「改渲染器」= 改常量 + 部署，不需要批量迁移脚本。
 */

export const RENDERER_VERSION = 'v-marked-2';

/** 正文长度上限（与旧实现保持一致） */
const MAX_INPUT = 60000;

/* ------------------------------------------------------------------ 图表 */

/**
 * ```chart 代码块：内容是声明式 JSON，服务端只做校验 + 生成占位，
 * SVG 由 public/app.js 在浏览器里绘制（零依赖，CSP script-src 'self' 下可用）。
 *
 * 为什么不在服务端画：content_html 会缓存，图表样式/算法会迭代，
 * 固化后的 SVG 无法跟随；占位 + 客户端绘制则历史内容自动获得新样式。
 * 校验不过时返回 null，调用方退回普通代码块 —— 用户至少能看到原文。
 */

interface ChartSpec {
  type: 'line' | 'bar';
  title?: string;
  x: string[];
  series: { name: string; data: (number | null)[]; axis?: 'left' | 'right' }[];
}

const CHART_TYPES = new Set(['line', 'bar']);
const MAX_CHART_BYTES = 20000;
const MAX_CHART_POINTS = 240;
const MAX_CHART_SERIES = 8;

function parseChartSpec(raw: string): ChartSpec | null {
  if (!raw || raw.length > MAX_CHART_BYTES) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const o = obj as Record<string, unknown>;
  const type = typeof o.type === 'string' ? o.type.toLowerCase() : '';
  if (!CHART_TYPES.has(type)) return null;

  const x = o.x;
  if (!Array.isArray(x) || !x.length || x.length > MAX_CHART_POINTS) return null;
  const labels = x.map((v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : null));
  if (labels.some((v) => v === null)) return null;

  const rawSeries = o.series;
  if (!Array.isArray(rawSeries) || !rawSeries.length || rawSeries.length > MAX_CHART_SERIES) return null;
  const series: ChartSpec['series'] = [];
  for (const s of rawSeries) {
    if (!s || typeof s !== 'object') return null;
    const rec = s as Record<string, unknown>;
    if (!Array.isArray(rec.data) || rec.data.length !== labels.length) return null;
    const data = rec.data.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null));
    const name = typeof rec.name === 'string' ? rec.name.slice(0, 60) : '';
    const axis = rec.axis === 'right' ? 'right' : undefined;
    series.push({ name, data, axis });
  }
  // 至少要有可画的点，避免空图
  if (!series.some((s) => s.data.some((v) => v !== null))) return null;

  const title = typeof o.title === 'string' ? o.title.slice(0, 120) : '';
  return { type: type as ChartSpec['type'], ...(title ? { title } : {}), x: labels as string[], series };
}

function renderChartBlock(lang: string, code: string): string | null {
  if (lang !== 'chart') return null;
  const spec = parseChartSpec(code);
  if (!spec) return null;
  const json = JSON.stringify(spec);
  const label = spec.title || spec.series.map((s) => s.name).filter(Boolean).join(' / ') || 'chart';
  return (
    `<figure class="md-chart" data-chart="${escapeHtml(json)}">` +
    (spec.title ? `<figcaption class="md-chart-title">${escapeHtml(spec.title)}</figcaption>` : '') +
    `<div class="md-chart-canvas" role="img" aria-label="${escapeHtml(label)}"></div>` +
    chartDataTable(spec) +
    `</figure>`
  );
}

/**
 * 审计修复：图表数据的静态 HTML 表格（原 noscript 只回退 JSON 原文，数值不可读）。
 * 爬虫与无 JS 用户直接读到真实数值；浏览器端 JS 绘图成功后由 app.js 隐藏，避免重复展示。
 */
function chartDataTable(spec: ChartSpec): string {
  const head =
    `<thead><tr><th scope="col">${escapeHtml(spec.title || 'x')}</th>` +
    spec.series.map((s) => `<th scope="col">${escapeHtml(s.name || 'series')}</th>`).join('') +
    '</tr></thead>';
  const rows = spec.x
    .map((x, i) => {
      const cells = spec.series
        .map((s) => {
          const v = s.data[i];
          return `<td>${v === null || v === undefined ? '' : escapeHtml(String(v))}</td>`;
        })
        .join('');
      return `<tr><th scope="row">${escapeHtml(x)}</th>${cells}</tr>`;
    })
    .join('');
  return `<div class="md-chart-data"><table>${head}<tbody>${rows}</tbody></table></div>`;
}

/* ------------------------------------------------------------------ 链接 */

function safeUrl(raw: string): string | null {
  const url = String(raw || '').trim();
  if (/^https?:\/\//i.test(url) || url.startsWith('/')) return url;
  return null;
}

const isExternal = (url: string): boolean => /^https?:\/\//i.test(url);

/* ------------------------------------------------------------------ 渲染 */

const marked = new Marked({ gfm: true, breaks: true });

// marked 只允许在模块顶层 use() 一次（官方警告：反复 use 会叠加扩展）
marked.use({
  renderer: {
    heading({ tokens, depth }) {
      // 页面自身已有 h1，正文从 h2 起；上限 h5 与旧渲染器（只认 #{1,4}）和既有 CSS 对齐，
      // 不允许跳级由 normalizeHeadingLevels 兜底
      const level = Math.min(5, depth + 1);
      const inner = this.parser.parseInline(tokens);
      return `<h${level}>${inner}</h${level}>\n`;
    },

    code({ text, lang }) {
      const language = (lang || '').trim();
      const chart = renderChartBlock(language.toLowerCase(), text);
      if (chart) return chart + '\n';
      return `<pre class="code-block" data-lang="${escapeHtml(language)}"><code>${escapeHtml(
        text.replace(/\n$/, ''),
      )}</code></pre>\n`;
    },

    codespan({ text }) {
      return `<code class="inline-code">${escapeHtml(text)}</code>`;
    },

    table(token) {
      let head = '<thead><tr>';
      for (const cell of token.header) {
        head += `<th${alignStyle(cell.align)}>${this.parser.parseInline(cell.tokens)}</th>`;
      }
      head += '</tr></thead>';

      let body = '';
      if (token.rows.length) {
        body = '<tbody>';
        for (const row of token.rows) {
          body += '<tr>';
          for (const cell of row) {
            body += `<td${alignStyle(cell.align)}>${this.parser.parseInline(cell.tokens)}</td>`;
          }
          body += '</tr>';
        }
        body += '</tbody>';
      }
      // 窄屏靠 .table-wrap 横向滚动，避免表格撑破正文栏
      return `<div class="table-wrap"><table class="md-table">${head}${body}</table></div>\n`;
    },

    link({ href, title, tokens }) {
      const safe = safeUrl(href);
      if (!safe) return this.parser.parseInline(tokens);
      const label = this.parser.parseInline(tokens);
      const ext = isExternal(safe) ? ' target="_blank" rel="nofollow noopener noreferrer"' : '';
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
      return `<a href="${escapeHtml(safe)}"${titleAttr}${ext}>${label}</a>`;
    },

    image({ href, title, text }) {
      const safe = safeUrl(href);
      if (!safe) return escapeHtml(text || '');
      // 可选尺寸语法：![alt](/img/x.png "=1200x630") —— 输出 width/height 供浏览器预留比例，避免 CLS
      let dims = '';
      let cleanTitle = title || '';
      const m = cleanTitle.match(/^=(\d{2,5})x(\d{2,5})$/);
      if (m) {
        dims = ` width="${m[1]}" height="${m[2]}"`;
        cleanTitle = '';
      }
      const titleAttr = cleanTitle ? ` title="${escapeHtml(cleanTitle)}"` : '';
      return `<img src="${escapeHtml(safe)}" alt="${escapeHtml(text || '')}"${titleAttr}${dims} loading="lazy" decoding="async" />`;
    },

    text(token) {
      if ('tokens' in token && token.tokens) return this.parser.parseInline(token.tokens);
      const raw = 'escaped' in token && token.escaped ? token.text : escapeHtml(token.text);
      return mentionify(raw);
    },

    // 正文里的原始 HTML 一律按字面文本展示（与旧渲染器「先整体转义」一致），
    // 也避免 marked 把 <div>/<iframe> 原样透传后再指望 sanitize 兜底。
    html({ text }) {
      return escapeHtml(text);
    },
  },
});

function alignStyle(align: string | null | undefined): string {
  return align === 'center' || align === 'right' || align === 'left' ? ` style="text-align:${align}"` : '';
}

/** @提及：只在纯文本节点里替换，代码块 / 链接标签内部不会误伤 */
function mentionify(escapedText: string): string {
  return escapedText.replace(/(^|[\s(（,，])@([\p{L}\p{N}_]{2,20})/gu, '$1<a class="mention" href="/u/$2">@$2</a>');
}

/* -------------------------------------------------------------- sanitize */

/**
 * 白名单只覆盖本渲染器实际产出的结构。
 * 注意：sanitize-html 默认会把不在 allowedTags 里的标签连同内容一起删除，
 * 因此 figure / noscript 这类图表占位必须显式放行。
 */
const SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    'p', 'br', 'strong', 'em', 'del', 'code', 'pre', 'a', 'img',
    'blockquote', 'ul', 'ol', 'li', 'hr',
    'h2', 'h3', 'h4', 'h5', 'h6',
    'table', 'thead', 'tbody', 'tr', 'th', 'td',
    'div', 'span', 'figure', 'figcaption', 'noscript',
  ],
  allowedAttributes: {
    a: ['href', 'title', 'target', 'rel', 'class'],
    img: ['src', 'alt', 'title', 'loading', 'decoding', 'width', 'height'],
    code: ['class'],
    pre: ['class', 'data-lang'],
    table: ['class'],
    div: ['class', 'role', 'aria-label'],
    figure: ['class', 'data-chart'],
    figcaption: ['class'],
    th: ['style'],
    td: ['style'],
    span: ['class'],
  },
  allowedStyles: {
    th: { 'text-align': [/^(left|center|right)$/] },
    td: { 'text-align': [/^(left|center|right)$/] },
  },
  allowedSchemes: ['http', 'https'],
  allowedSchemesAppliedToAttributes: ['href', 'src'],
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  // 正文里出现的原始 HTML 一律当文本丢弃（marked 会把它们作为 html token 透传）
  parser: {
    lowerCaseTags: false,
    lowerCaseAttributeNames: false,
  },
};

/* ------------------------------------------------------------------ 导出 */

export function renderMarkdown(input: string): string {
  if (!input) return '';
  const text = String(input).replace(/\r\n?/g, '\n').replace(/\u0000/g, '').slice(0, MAX_INPUT);
  const html = marked.parse(text) as string;
  return sanitizeHtml(html, SANITIZE_OPTIONS).trim();
}

/**
 * 把 HTML 的标题层级压平到从 h2 起、且不跳级。
 *
 * 两种情况会用到：
 *   1. 老版本手写渲染器产出的 content_html（h4/h5 直接落地）；
 *   2. 新渲染器下作者以 `###` 开头，marked 产出 h4 —— 首个标题会跳级。
 * 只在渲染前做一次归一化，不回填历史数据。
 */
export function normalizeHeadingLevels(html: string): string {
  if (!html || !/<h[2-6][\s>]/.test(html)) return html;
  let prev = 1;
  return html.replace(/<h([2-6])(\s[^>]*)?>([\s\S]*?)<\/h\1>/g, (_m, raw: string, attrs = '', inner: string) => {
    const level = Math.min(Number(raw), prev + 1);
    prev = level;
    return `<h${level}${attrs}>${inner}</h${level}>`;
  });
}

/** 从 Markdown 中提取 @提及 的用户名 */
export function extractMentions(input: string): string[] {
  const set = new Set<string>();
  const re = /(?:^|[\s(（,，])@([\p{L}\p{N}_]{2,20})/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input))) set.add(m[1]);
  return [...set].slice(0, 10);
}
