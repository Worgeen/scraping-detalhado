// Runs the real scrape.mjs against a local fake Jina server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fakeJina, html, words } from './helpers.mjs';

// Inside the project (_tmp is in .gitignore), not in the system temp folder: the user keeps C: free.
const TMP = fileURLToPath(new URL('../../../../_tmp/', import.meta.url));
fs.mkdirSync(TMP, { recursive: true });
const script = fileURLToPath(new URL('../scrape.mjs', import.meta.url));

async function scrape(answer, urls, env = {}) {
  const jina = await fakeJina(answer);
  const out = fs.mkdtempSync(path.join(TMP, 'scrape-test-'));
  const p = spawn(process.execPath, [script, '--no-browser', '--out', out, ...urls.map((u) => u.replace('LOCAL', jina.base))], {
    env: { ...process.env, JINA_BASE: jina.base, JINA_API_KEY: 'test-key', ZYTE_API_KEY: '', LOCAL_DELAY_MS: '0', ...env },
  });
  let stdout = '', stderr = '';
  p.stdout.on('data', (d) => (stdout += d));
  p.stderr.on('data', (d) => (stderr += d));
  await new Promise((r) => p.on('close', r));
  await jina.close();
  const lines = stdout.split('\n');
  const rows = lines.filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
  const summary = JSON.parse((lines.find((l) => l.startsWith('SUMMARY ')) || 'SUMMARY null').slice(8));
  const reportFile = path.join(out, '_report.md');
  const report = fs.existsSync(reportFile) ? fs.readFileSync(reportFile, 'utf8') : '';
  const files = rows.map((r) => (r.file ? fs.readFileSync(r.file, 'utf8') : ''));
  fs.rmSync(out, { recursive: true, force: true });
  return { rows, summary, report, files, calls: jina.calls, stderr };
}

test('a code block that the Jina Markdown drops is in the saved file', async () => {
  const r = await scrape(
    ({ format }) => (format === 'html' ? { html: html('<pre><code>Files: under 500 lines</code></pre>') } : { content: words(80) }),
    ['https://a.test/post'],
  );
  assert.equal(r.rows[0].status, 'ok', r.stderr);
  assert.match(r.files[0], /Files: under 500 lines/);
});
test('a page with lost items is saved as partial and shown in SUMMARY and _report.md', async () => {
  const doc = html('').replace('</body>', '<div><pre><code>npm run lost</code></pre></div></body>');
  const r = await scrape(({ format }) => (format === 'html' ? { html: doc } : { content: words(80) }), ['https://a.test/post']);
  assert.equal(r.rows[0].status, 'partial', r.stderr);
  assert.match(r.rows[0].reason, /1 code block/);
  assert.match(r.files[0], /status: "partial"/);
  assert.equal(r.summary.counts.partial, 1);
  assert.equal(r.summary.partial[0].url, 'https://a.test/post');
  assert.match(JSON.stringify(r.summary.partial[0].missing), /npm run lost/);
  assert.match(r.report, /\| partial \|.*1 code block/);
});
test('a page that does not exist is not-found, is not saved, and failed for good', async () => {
  const warning = 'Target URL returned error 404: Not Found';
  const r = await scrape(
    ({ format }) => (format === 'html' ? { html: '<html><body><h1>404</h1><p>File not found</p></body></html>', warning } : { content: 'File not found', warning }),
    ['https://a.test/nope'],
  );
  assert.equal(r.rows[0].status, 'not-found', r.stderr);
  assert.equal(r.rows[0].file, undefined);
  assert.deepEqual(r.summary.failedForGood, ['https://a.test/nope']);
  assert.deepEqual(r.summary.needsUser, []);
});
test('a PDF uses the Jina Markdown and says that it was not compared', async () => {
  const r = await scrape(({ format }) => (format === 'html' ? { html: '' } : { content: words(80) }), ['https://a.test/doc.pdf']);
  assert.equal(r.rows[0].status, 'ok', r.stderr);
  assert.ok(r.calls.every((c) => c.format === 'markdown'));
  assert.match(r.rows[0].notes.join(), /not compared/);
});
test('when Jina has no HTML, the Markdown is used with the same note', async () => {
  const r = await scrape(({ format }) => (format === 'html' ? { html: '' } : { content: words(80) }), ['https://a.test/post']);
  assert.equal(r.rows[0].status, 'ok', r.stderr);
  assert.match(r.rows[0].notes.join(), /not compared/);
});
test('tier 1 still works when the packages are not installed', async () => {
  const r = await scrape(({ format }) => (format === 'html' ? { html: html('') } : { content: words(80) }), ['https://a.test/post'], {
    SCRAPING_DETALHADO_CONFIG: path.join(TMP, 'no-such-config.json'),
  });
  assert.equal(r.rows[0].status, 'ok', r.stderr);
  assert.match(r.rows[0].notes.join(), /not compared/);
});

const formats = (r) => r.calls.map((c) => (c.selector ? `${c.format}:items` : c.format));
const CODE = '<pre><code>npm run important</code></pre>';
const MD_CODE = '\n\n```\nnpm run important\n```\n';

test('static page, nothing lost: one Jina request and a free direct download', async () => {
  const r = await scrape(({ format }) => (format === 'direct' ? { html: html(CODE) } : { content: words(80) + MD_CODE }), ['LOCAL/post']);
  assert.equal(r.rows[0].status, 'ok', r.stderr);
  assert.deepEqual(formats(r).sort(), ['direct', 'markdown']);
  assert.equal(r.rows[0].notes, undefined);
});
test('static page, Jina lost the code: the direct download repairs it without more Jina requests', async () => {
  const r = await scrape(({ format }) => (format === 'direct' ? { html: html(CODE) } : { content: words(80) }), ['LOCAL/post']);
  assert.equal(r.rows[0].status, 'ok', r.stderr);
  assert.match(r.files[0], /npm run important/);
  assert.deepEqual(formats(r).sort(), ['direct', 'markdown']);
});
test('JavaScript page, nothing lost: Jina is asked only for the items, not for the full HTML', async () => {
  const r = await scrape(
    ({ format, selector }) =>
      format === 'direct' ? { html: '<html><body><div id="root"></div></body></html>' } : format === 'html' ? { html: selector ? CODE : html(CODE) } : { content: words(80) + MD_CODE },
    ['LOCAL/app'],
  );
  assert.equal(r.rows[0].status, 'ok', r.stderr);
  assert.deepEqual(formats(r).sort(), ['direct', 'html:items', 'markdown']);
});
test('JavaScript page, Jina lost the code: the full HTML repairs it', async () => {
  const r = await scrape(
    ({ format, selector }) =>
      format === 'direct' ? { html: '<html><body><div id="root"></div></body></html>' } : format === 'html' ? { html: selector ? CODE : html(CODE) } : { content: words(80) },
    ['LOCAL/app'],
  );
  assert.equal(r.rows[0].status, 'ok', r.stderr);
  assert.match(r.files[0], /npm run important/);
});
test('code that only the Jina Markdown has is not thrown away', async () => {
  const r = await scrape(({ format }) => (format === 'direct' ? { html: html('<h2>Novo</h2>') } : { content: words(80) + MD_CODE }), ['LOCAL/post']);
  assert.match(r.files[0], /npm run important/);
});
test('a direct download that has only a part of the page does not replace the text', async () => {
  const parts = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `\n\n## Parte ${n}\n\n${words(20)}`).join('');
  const full = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<h2>Parte ${n}</h2><p>${words(20)}</p>`).join('');
  const r = await scrape(
    ({ format }) => (format === 'direct' ? { html: html(`<h2>Parte 1</h2><p>${words(80)}</p>${CODE}`) } : format === 'html' ? { html: html(full + CODE) } : { content: words(80) + parts }),
    ['LOCAL/post'],
  );
  assert.equal(r.rows[0].status, 'ok', r.stderr);
  assert.match(r.files[0], /Parte 8/);
  assert.match(r.files[0], /npm run important/);
});
test('code that Jina cut in the wrong place is not a false alarm', async () => {
  const r = await scrape(
    ({ format }) => (format === 'direct' ? { html: html('<pre><code>````\n```\nLook here\n```\n````</code></pre>' + CODE) } : { content: `${words(80)}\n\n\`\`\`\n\`\`\`\`\n\`\`\`\nLook here\n\`\`\`\n\`\`\`\`\n\`\`\`\n` }),
    ['LOCAL/post'],
  );
  assert.equal(r.rows[0].status, 'ok', JSON.stringify(r.rows[0]));
});
