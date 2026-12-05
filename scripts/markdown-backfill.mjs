#!/usr/bin/env node
/**
 * 回填 Markdown 表格：把 content 里已有 GFM 表格、但 content_html 还是旧版
 * 渲染结果的 posts / messages 重新渲染并写回。
 *
 * 背景：content_html 在写入时固化，所以渲染器升级（表格支持）不会影响历史记录。
 * 只处理「含表格语法」且「content_html 里没有 <table」的行，其他记录一律不动，
 * 避免顺手改掉老帖子的手工排版。
 *
 * 用法：
 *   node scripts/markdown-backfill.mjs --local --dry-run   # 只看将更新哪些行
 *   node scripts/markdown-backfill.mjs --local
 *   node scripts/markdown-backfill.mjs --remote
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';

// npx 在 Windows 上是 .cmd，必须走 shell；macOS/Linux 直接 exec 即可（避免 Node 的 shell 参数弃用告警）
const SHELL = process.platform === 'win32';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const remote = argv.includes('--remote');
const dryRun = argv.includes('--dry-run');
const dbFlag = remote ? '--remote' : '--local';

const ROOT = new URL('..', import.meta.url).pathname;
const TARGETS = [
  { table: 'posts', html: 'content_html', text: 'content', label: 'id' },
  { table: 'messages', html: 'body_html', text: 'body', label: 'id' },
];

/** 用项目自带的 esbuild 把渲染器打成临时 ESM，避免在脚本里重写一遍解析逻辑 */
async function loadRenderer() {
  const dir = mkdtempSync(join(tmpdir(), 'md-backfill-'));
  const outfile = join(dir, 'markdown.mjs');
  execFileSync(
    'npx',
    ['esbuild', join(ROOT, 'src/lib/markdown.ts'), '--bundle', '--format=esm', `--outfile=${outfile}`, '--log-level=error'],
    { stdio: 'inherit', shell: SHELL },
  );
  return import(outfile);
}

function d1(sql) {
  // 必须用 --command：wrangler 对 --file 的 SELECT 只回执行摘要，拿不到结果行。
  // shell 关掉（非 Windows），参数里的空格才不会被再切分一次。
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'cf-bbs', dbFlag, '--json', '--command', sql], {
    encoding: 'utf8',
    shell: SHELL,
    maxBuffer: 64 * 1024 * 1024,
  });
  const start = out.indexOf('[');
  if (start < 0) throw new Error(`无法解析 wrangler 输出：${out.slice(0, 400)}`);
  const parsed = JSON.parse(out.slice(start));
  return parsed[0]?.results ?? [];
}

function d1File(file) {
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'cf-bbs', dbFlag, '--yes', `--file=${file}`], {
    stdio: 'inherit',
    shell: SHELL,
  });
}

const sqlString = (s) => `'${String(s).replace(/'/g, "''")}'`;

/**
 * 含需要回填的块语法（表格 / ```chart 图表）。
 * 最终仍以渲染结果是否变化为准；这里只负责粗筛，避免全表重渲染。
 */
function hasTableSyntax(text) {
  if (!text) return false;
  const lines = String(text).split(/\r?\n/).map((l) => l.replace(/\s+$/, ''));
  const sepLine = (l) => /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/.test(l) && l.includes('-');
  for (let i = 0; i < lines.length - 1; i++) {
    if (!lines[i].includes('|')) continue;
    if (sepLine(lines[i + 1])) return true;
  }
  return false;
}

/** 含 ```chart 代码块（历史 content_html 里没有 md-chart 占位） */
function hasChartSyntax(text) {
  return !!text && /```[ \t]*chart[ \t]*\r?\n/.test(String(text));
}

async function main() {
  const { renderMarkdown } = await loadRenderer();
  const statements = [];

  for (const t of TARGETS) {
    const rows = d1(`SELECT ${t.label} AS id, ${t.text} AS text, ${t.html} AS html FROM ${t.table} WHERE is_deleted = 0`);
    let hit = 0;
    let changed = 0;
    for (const row of rows) {
      const html = String(row.html);
      const wantsTable = hasTableSyntax(row.text) && !html.includes('<table');
      const wantsChart = hasChartSyntax(row.text) && !html.includes('md-chart');
      if (!wantsTable && !wantsChart) continue;
      hit++;
      const next = renderMarkdown(row.text);
      if (next === row.html) continue;
      changed++;
      if (dryRun) {
        console.log(`  ${t.table} #${row.id}: ${String(row.html).length} → ${next.length} 字节`);
        continue;
      }
      statements.push(`UPDATE ${t.table} SET ${t.html} = ${sqlString(next)} WHERE ${t.label} = ${Number(row.id)};`);
    }
    console.log(`${t.table}: 扫描 ${rows.length} 行，命中 ${hit} 行（表格/图表），需更新 ${changed} 行`);
  }

  if (dryRun) {
    console.log('（dry-run：未写入）');
    return;
  }
  if (!statements.length) {
    console.log('没有需要更新的行。');
    return;
  }

  const dir = mkdtempSync(join(tmpdir(), 'md-backfill-sql-'));
  const file = join(dir, 'backfill.sql');
  writeFileSync(file, statements.join('\n') + '\n');
  console.log(`执行 ${statements.length} 条更新（SQL 文件 ${file}）…`);
  d1File(file);
  console.log('完成。');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
