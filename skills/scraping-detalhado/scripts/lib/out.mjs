// Write one Markdown file per source and keep a machine-readable report.
// Scripts print only short JSON lines. Page text stays on disk, not in the chat.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function slugFor(url) {
  const u = new URL(url);
  const host = u.hostname.replace(/^www\./, '');
  let tail = (u.pathname + (u.search ? '-' + u.search.slice(1) : ''))
    .replace(/\.(html?|php|aspx?)$/i, '')
    .replace(/[^a-zA-Z0-9À-ɏ]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 80);
  if (!tail) tail = 'index';
  const hash = crypto.createHash('sha1').update(url).digest('hex').slice(0, 6);
  return { host, name: `${tail}-${hash}` };
}

function yamlValue(v) {
  if (v === undefined || v === null) return '""';
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return `[${v.map(yamlValue).join(', ')}]`;
  return JSON.stringify(String(v));
}

/** Save content as <out>/<host>/<slug>.md with YAML frontmatter. Returns the file path. */
export function saveMarkdown(outDir, meta, body) {
  const { host, name } = slugFor(meta.source_url);
  const dir = path.join(outDir, host);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.md`);
  const fm = Object.entries(meta)
    .filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && !v.length))
    .map(([k, v]) => `${k}: ${yamlValue(v)}`)
    .join('\n');
  const heading = meta.title ? `# ${meta.title}\n\n` : '';
  const startsWithTitle = meta.title && body.trimStart().startsWith(`# ${meta.title}`);
  fs.writeFileSync(file, `---\n${fm}\n---\n\n${startsWithTitle ? '' : heading}${body}\n`, 'utf8');
  return file;
}

/**
 * Save a page that has text ("ok" or "partial") and return its report row. "partial" also tells what is missing.
 * r: result of a tier (status, reason, missing, title, words, notes, content). meta: more frontmatter fields.
 */
export function savePage(outDir, url, r, method, meta = {}) {
  const partial = r.status === 'partial';
  const missing = partial ? r.missing.slice(0, 20) : undefined;
  const file = saveMarkdown(
    outDir,
    {
      source_url: url,
      final_url: r.finalUrl && r.finalUrl !== url ? r.finalUrl : undefined,
      title: r.title || '',
      fetched_at: new Date().toISOString(),
      method,
      status: partial ? 'partial' : undefined,
      missing: missing?.map((m) => `${m.type}: ${m.text}`),
      words: r.words,
      notes: r.notes,
      ...meta,
    },
    r.content,
  );
  return {
    url,
    status: r.status,
    method,
    words: r.words,
    title: r.title,
    file,
    reason: partial ? r.reason : undefined,
    missing,
    notes: r.notes?.length ? r.notes : undefined,
  };
}

/** Append one result row to <out>/_report.jsonl and print it as one short JSON line. */
export function report(outDir, row) {
  fs.mkdirSync(outDir, { recursive: true });
  const clean = { ...row, at: new Date().toISOString() };
  fs.appendFileSync(path.join(outDir, '_report.jsonl'), JSON.stringify(clean) + '\n', 'utf8');
  console.log(JSON.stringify(row));
}

/** Rebuild <out>/_report.md from _report.jsonl (last row per URL wins). */
export function writeReportMd(outDir) {
  const p = path.join(outDir, '_report.jsonl');
  if (!fs.existsSync(p)) return null;
  const last = new Map();
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      last.set(r.url, r);
    } catch {}
  }
  const rows = [...last.values()];
  const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const lines = [
    '# Scraping report',
    '',
    '| status | method | words | title | file or reason |',
    '|---|---|---|---|---|',
    ...rows.map((r) =>
      `| ${esc(r.status)} | ${esc(r.method)} | ${r.words ?? ''} | ${esc((r.title || '').slice(0, 70))} | ${esc(
        r.file ? `${path.relative(outDir, r.file)}${r.reason ? ` (${r.reason})` : ''}` : `${r.url} ${r.reason || ''}`,
      )} |`,
    ),
    '',
  ];
  const md = path.join(outDir, '_report.md');
  fs.writeFileSync(md, lines.join('\n'), 'utf8');
  return { file: md, rows };
}
