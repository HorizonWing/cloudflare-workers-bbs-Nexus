import { escapeHtml } from './utils';

/**
 * 轻量 Markdown 渲染器（安全优先）
 * 支持：标题 / 加粗 / 斜体 / 删除线 / 行内代码 / 代码块 / 链接 / 图片 / 引用 / 有序无序列表 /
 *       分割线 / 表格 / @提及 / 自动链接
 * 策略：先整体 HTML 转义，再生成标签，杜绝 XSS；仅允许 http(s) 与站内链接。
 */

/* ------------------------------------------------------------------ 表格 */

/** 单元格内被转义的竖线（`\|`）先换成私用区字符，避免被当成列分隔符 */
const CELL_PIPE = '\uE000';

const SEPARATOR_CELL = /^:?-+:?$/;

/** 按未转义的 `|` 切分一行；首尾紧贴的 `|` 只是装饰，去掉 */
function splitRow(line: string): string[] {
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '\\' && line[i + 1] === '|') {
      cur += CELL_PIPE;
      i++;
    } else if (ch === '|') {
      cells.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  if (cells.length && cells[0].trim() === '') cells.shift();
  if (cells.length && cells[cells.length - 1].trim() === '') cells.pop();
  return cells.map((c) => c.trim());
}

function alignOf(cell: string): '' | 'left' | 'center' | 'right' {
  const left = cell.startsWith(':');
  const right = cell.endsWith(':');
  if (left && right) return 'center';
  if (right) return 'right';
  if (left) return 'left';
  return '';
}

/**
 * 判断 `header` + `sep` 是否构成表格开头，返回每列对齐方式。
 * 约束（依次收紧，避免误判）：
 *   1. 表头必须是普通文本行 —— 列表项 / 引用 / 标题 / 分割线都可能是「含 | 的一行」；
 *   2. 表头必须含 `|`，否则 `标题` + `---` 会被当成表格；
 *   3. 列数与表头一致（GFM 同样要求），这样 `- a | b` 后跟 `---` 不会被误判。
 */
function tableAligns(header: string, sep: string): string[] | null {
  if (!header.includes('|')) return null;
  if (
    /^(#{1,4})\s+/.test(header) ||
    /^(?:---+|\*\*\*+|___+)$/.test(header.trim()) ||
    /^&gt;/.test(header) ||
    /^[-*+]\s+/.test(header) ||
    /^\d+[.)]\s+/.test(header)
  ) {
    return null;
  }
  const head = splitRow(header);
  const sepCells = splitRow(sep);
  if (!head.length || sepCells.length !== head.length) return null;
  if (!sepCells.every((c) => SEPARATOR_CELL.test(c))) return null;
  return head.map((_h, i) => alignOf(sepCells[i]));
}

function alignAttr(align: string): string {
  return align ? ` style="text-align:${align}"` : '';
}

function safeUrl(raw: string): string {
  const url = raw.replace(/&amp;/g, '&').replace(/[\s"'<>`]/g, '');
  if (/^https?:\/\//i.test(url) || url.startsWith('/')) return url;
  return '#';
}

function inline(text: string): string {
  let s = text;

  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');

  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt: string, url: string) => {
    return `<img src="${safeUrl(url)}" alt="${alt}" loading="lazy" decoding="async" />`;
  });

  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, url: string) => {
    const href = safeUrl(url);
    const external = /^https?:\/\//i.test(href);
    return `<a href="${href}"${external ? ' target="_blank" rel="nofollow noopener noreferrer"' : ''}>${label}</a>`;
  });

  // 自动链接（避免匹配已有 href 内的地址）
  s = s.replace(/(?<!["'=])(https?:\/\/[^\s<>"'）)]+)/g, '<a href="$1" target="_blank" rel="nofollow noopener noreferrer">$1</a>');

  // @提及
  s = s.replace(/(^|[\s(（,，])@([\p{L}\p{N}_]{2,20})/gu, '$1<a class="mention" href="/u/$2">@$2</a>');

  s = s.replace(/\n/g, '<br />');
  // 单元格里 `\|` 的占位还原成字面竖线（此时已是文本，不再是分隔符）
  return s.replaceAll(CELL_PIPE, '|');
}

/* ----------------------------------------------------------------- 图表 */

/**
 * ```chart 代码块：内容是声明式 JSON，服务端只做校验 + 生成占位，
 * SVG 由 public/app.js 在浏览器里绘制（零依赖，CSP script-src 'self' 下可用）。
 *
 * 为什么不在服务端画：content_html 写入即固化，图表样式/算法会迭代，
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
    `<noscript><pre class="code-block" data-lang="chart"><code>${escapeHtml(json)}</code></pre></noscript>` +
    `</figure>`
  );
}

export function renderMarkdown(input: string): string {
  if (!input) return '';
  let text = input.replace(/\r\n?/g, '\n').replace(/\u0000/g, '').slice(0, 60000);

  const codeBlocks: string[] = [];
  text = text.replace(/```([^\n`]*)\n([\s\S]*?)```/g, (_m, lang: string, code: string) => {
    const idx =
      codeBlocks.push(
        renderChartBlock(lang.trim().toLowerCase(), code) ??
          `<pre class="code-block" data-lang="${escapeHtml(lang.trim())}"><code>${escapeHtml(code.replace(/\n$/, ''))}</code></pre>`,
      ) - 1;
    return `\n@@CB${idx}@@\n`;
  });

  const inlineCodes: string[] = [];
  text = text.replace(/`([^`\n]+)`/g, (_m, code: string) => {
    const idx = inlineCodes.push(`<code class="inline-code">${escapeHtml(code)}</code>`) - 1;
    return `@@IC${idx}@@`;
  });

  const escaped = escapeHtml(text);
  const lines = escaped.split('\n');
  const out: string[] = [];

  let paragraph: string[] = [];
  let quote: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  // 正在收集的表：表头、每列对齐、表体行
  let table: { aligns: string[]; header: string[]; rows: string[][] } | null = null;
  // 正文标题的相对层级：帖子本身已有 h1，正文从 h2 起
  let lastHeading = 1;

  const flushParagraph = () => {
    if (paragraph.length) {
      out.push(`<p>${inline(paragraph.join('\n'))}</p>`);
      paragraph = [];
    }
  };
  const flushQuote = () => {
    if (quote.length) {
      out.push(`<blockquote>${inline(quote.join('\n'))}</blockquote>`);
      quote = [];
    }
  };
  const flushList = () => {
    if (list) {
      const tag = list.ordered ? 'ol' : 'ul';
      out.push(`<${tag}>${list.items.map((it) => `<li>${inline(it)}</li>`).join('')}</${tag}>`);
      list = null;
    }
  };
  const flushTable = () => {
    if (!table) return;
    const { aligns, header, rows } = table;
    table = null;
    // 单元格数量按表头对齐：多出的列丢弃，缺的列留空，避免表格错位
    const cells = (row: string[], tag: string) =>
      aligns.map((align, i) => `<${tag}${alignAttr(align)}>${inline(row[i] ?? '')}</${tag}>`).join('');
    const head = `<thead><tr>${cells(header, 'th')}</tr></thead>`;
    const body = rows.length ? `<tbody>${rows.map((r) => `<tr>${cells(r, 'td')}</tr>`).join('')}</tbody>` : '';
    // 窄屏靠 .table-wrap 横向滚动，避免表格撑破正文栏
    out.push(`<div class="table-wrap"><table class="md-table">${head}${body}</table></div>`);
  };
  const flushAll = () => {
    flushParagraph();
    flushQuote();
    flushList();
    flushTable();
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\s+$/, '');

    // 表格：当前行 + 下一行构成「表头 + 分隔行」时开表；开表后连续的表格行走表体
    if (!table) {
      const next = i + 1 < lines.length ? lines[i + 1].replace(/\s+$/, '') : '';
      const aligns = next ? tableAligns(line, next) : null;
      if (aligns) {
        flushAll();
        table = { aligns, header: splitRow(line), rows: [] };
        i++; // 跳过分隔行
        continue;
      }
    } else {
      // 表体行不能是别的块的开头（列表项里也可能出现 `|`，不能被表格吞掉）
      const isBlockStart =
        /^@@CB\d+@@$/.test(line) ||
        /^(#{1,4})\s+/.test(line) ||
        /^(?:---+|\*\*\*+|___+)$/.test(line.trim()) ||
        /^&gt;/.test(line) ||
        /^[-*+]\s+/.test(line) ||
        /^\d+[.)]\s+/.test(line);
      const row = !isBlockStart && line.includes('|') ? splitRow(line) : [];
      if (row.length) {
        table.rows.push(row);
        continue;
      }
      flushTable();
    }

    const cb = line.match(/^@@CB(\d+)@@$/);
    if (cb) {
      flushAll();
      out.push(codeBlocks[Number(cb[1])] ?? '');
      continue;
    }

    if (!line.trim()) {
      flushAll();
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      flushAll();
      // 正文位于页面自己的 h1 之下，从 h2 起算；同时不允许跳级
      // （作者写 ### 开头时，直接渲染 h4 会破坏标题层级，影响无障碍导航）
      const level = Math.min(heading[1].length + 1, lastHeading + 1);
      lastHeading = level;
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      continue;
    }

    if (/^(?:---+|\*\*\*+|___+)$/.test(line.trim())) {
      flushAll();
      out.push('<hr />');
      continue;
    }

    const quoted = line.match(/^&gt;\s?(.*)$/);
    if (quoted) {
      flushParagraph();
      flushList();
      quote.push(quoted[1]);
      continue;
    }

    const ul = line.match(/^[-*+]\s+(.*)$/);
    if (ul) {
      flushParagraph();
      flushQuote();
      if (!list || list.ordered) {
        flushList();
        list = { ordered: false, items: [] };
      }
      list.items.push(ul[1]);
      continue;
    }

    const ol = line.match(/^\d+[.)]\s+(.*)$/);
    if (ol) {
      flushParagraph();
      flushQuote();
      if (!list || !list.ordered) {
        flushList();
        list = { ordered: true, items: [] };
      }
      list.items.push(ol[1]);
      continue;
    }

    flushQuote();
    flushList();
    paragraph.push(line);
  }
  flushAll();

  let html = out.join('\n');
  html = html.replace(/@@IC(\d+)@@/g, (_m, i: string) => inlineCodes[Number(i)] ?? '');
  return html;
}

/**
 * 把已存储的正文 HTML 的标题层级压平到从 h2 起、且不跳级。
 *
 * 老帖子写入时 `content_html` 已固化，正文里若出现 h4/h5，会与页面自身的
 * h1 → h2 结构冲突（无障碍检查 heading-order）。这里只在渲染前做一次
 * 归一化，不必回填历史数据。
 */
export function normalizeHeadingLevels(html: string): string {
  if (!html || !/<h[2-5][\s>]/.test(html)) return html;
  let prev = 1;
  return html.replace(/<h([2-5])(\s[^>]*)?>([\s\S]*?)<\/h\1>/g, (_m, raw: string, attrs = '', inner: string) => {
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
