#!/usr/bin/env node
/**
 * Markdown 渲染结果「预热」（可选）。
 *
 * 自从 content_html / body_html 改成读时自愈缓存（见 src/lib/render-cache.ts），
 * 渲染器升级不再需要回填脚本：bump RENDERER_VERSION 后，每条记录在第一次被读到时会
 * 自动重渲染并回写。这个脚本只是一个**可选的预热**——提前把存量行刷成当前版本，
 * 让首访不必多付一次渲染。
 *
 * 命中条件：renderer_version != RENDERER_VERSION（或渲染结果与库里的不一致）。
 *
 * 用法：
 *   node scripts/markdown-backfill.mjs --local --dry-run   # 只看将更新哪些行
 *   node scripts/markdown-backfill.mjs --local
 *   node scripts/markdown-backfill.mjs --remote
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// npx 在 Windows 上是 .cmd，必须走 shell；macOS/Linux 直接 exec 即可（避免 Node 的 shell 参数弃用告警）
const SHELL = process.platform === 'win32';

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

async function main() {
  const { renderMarkdown, RENDERER_VERSION } = await loadRenderer();
  const statements = [];

  for (const t of TARGETS) {
    // renderer_version 是 0007 迁移加的列；旧库没有该列时整体查询会失败，
    // 这里退化成「只比对渲染结果」的旧行为。
    let rows;
    let hasVersion = true;
    try {
      rows = d1(
        `SELECT ${t.label} AS id, ${t.text} AS text, ${t.html} AS html, renderer_version AS ver FROM ${t.table} WHERE is_deleted = 0`,
      );
    } catch {
      hasVersion = false;
      rows = d1(`SELECT ${t.label} AS id, ${t.text} AS text, ${t.html} AS html FROM ${t.table} WHERE is_deleted = 0`);
    }

    let hit = 0;
    let changed = 0;
    for (const row of rows) {
      const stale = hasVersion ? String(row.ver || '') !== RENDERER_VERSION : true;
      if (!stale) continue;
      hit++;
      const next = renderMarkdown(String(row.text || ''));
      // 版本过期但渲染结果一致时，只补版本号，内容不动
      if (next === row.html && hasVersion) {
        statements.push(`UPDATE ${t.table} SET renderer_version = ${sqlString(RENDERER_VERSION)} WHERE ${t.label} = ${Number(row.id)};`);
        continue;
      }
      changed++;
      if (dryRun) {
        console.log(`  ${t.table} #${row.id}: ${String(row.html || '').length} → ${next.length} 字节`);
        continue;
      }
      statements.push(
        `UPDATE ${t.table} SET ${t.html} = ${sqlString(next)}, renderer_version = ${sqlString(RENDERER_VERSION)} WHERE ${t.label} = ${Number(row.id)};`,
      );
    }
    console.log(`${t.table}: 扫描 ${rows.length} 行，版本过期 ${hit} 行，渲染变化 ${changed} 行`);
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
