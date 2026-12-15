// Money and politeness: what is counted, when a job stops on a site, and which addresses are never requested.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { venvPython } from '../lib/config.mjs';
import { CODE, fakeZyte, html, runZyte as run, scrapyInstalled, words } from './helpers.mjs';

const it = (name, fn) => test(name, { skip: !scrapyInstalled && 'Scrapy is not installed' }, fn);
const SHELL = '<html><body><div id="root"></div></body></html>';
const FORBIDDEN = { status: 403, html: '<html><body>Forbidden</body></html>' };
const link = (...hrefs) => html(hrefs.map((h) => `<p><a href="${h}">${h}</a></p>`).join(''));
const status = (r) => Object.fromEntries(r.rows.map((x) => [new URL(x.url).pathname, x.status]));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Kill the Python that the script started, like a crash. */
function killPython(pid) {
  if (process.platform !== 'win32') return spawnSync('pkill', ['-KILL', '-P', String(pid)]);
  const find = `Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid} AND Name='python.exe'" | ForEach-Object { taskkill /T /F /PID $_.ProcessId }`;
  return spawnSync('powershell', ['-NoProfile', '-Command', find], { windowsHide: true });
}

it('addresses with accents are requested one time each, with the right letters', async () => {
  const urls = ['https://a.test/ação', 'https://a.test/Ágata'];
  const r = await run({ zyte: () => ({ html: html('') }), args: urls });
  assert.deepEqual(r.rows.map((x) => [x.url, x.status]), urls.map((u) => [u, 'ok']), r.stderr);
  assert.deepEqual(r.zyte.map((c) => decodeURI(c.url)), urls);
});

it('when Scrapy crashes, the requests before the crash are counted and the reason is shown', async () => {
  let child;
  const r = await run({
    zyte: ({ url }) => {
      if (url.endsWith('/3')) killPython(child.pid);
      return { html: html('') };
    },
    onStart: (p) => (child = p),
    args: [1, 2, 3].map((n) => `https://a.test/${n}`),
  });
  assert.match(r.summary?.zyte.problem || '', /Scrapy stopped/, r.stderr);
  assert.equal(r.summary.zyte.requests, 2);
  assert.equal(r.usage.requests, 2);
});

it('when the job is closed, Scrapy stops spending', async () => {
  let child, calls = 0;
  const r = await run({
    zyte: () => {
      if (++calls === 20) child.kill('SIGKILL'); // Scrapy sends up to 8 at once: some answers are here by now
      return { html: html('') };
    },
    onStart: (p) => (child = p),
    after: () => wait(2500),
    args: Array.from({ length: 60 }, (_, n) => `https://a${n}.test/`),
  });
  assert.ok(r.zyte.length < 45, `${r.zyte.length} of 60 pages were requested after the job was closed`);
  assert.ok(r.usage?.requests >= 1, 'the pages that arrived before are counted');
});

it('when nobody reads the pages any more, Scrapy stops by itself', async () => {
  // Windows closes Scrapy together with node. Other systems do not: here only the reading side is closed.
  const z = await fakeZyte(() => ({ html: html('') }));
  const p = spawn(venvPython(), ['-I', fileURLToPath(new URL('../scrapy_fetch.py', import.meta.url))], { env: { ...process.env, ZYTE_API_KEY: 'k', ZYTE_API_URL: z.base } });
  p.stderr.resume();
  p.stdout.once('data', () => p.stdout.destroy());
  p.stdin.end(JSON.stringify({ urls: Array.from({ length: 60 }, (_, n) => `https://a${n}.test/`), maxRequests: 100, maxPages: 100, delay: 0 }));
  await new Promise((r) => p.on('exit', r));
  await z.close();
  assert.ok(z.calls.length < 45, `${z.calls.length} of 60 pages were requested`);
});

it('robots.txt is counted too', async () => {
  const r = await run({ zyte: ({ url }) => (/robots/.test(url) ? { html: 'User-agent: *\nAllow: /', type: 'text/plain' } : { html: html('') }), args: ['--site', 'https://s.test/docs/'] });
  assert.equal(r.zyte.length, 2, r.stderr);
  assert.equal(r.usage.requests, 2);
});

it('a refusal in the simple requests also stops the Zyte browser for that site', async () => {
  const r = await run({ zyte: ({ url }) => (url.endsWith('/2') ? FORBIDDEN : { html: SHELL }), args: ['https://a.test/1', 'https://a.test/2'] });
  assert.equal(r.zyte.length, 2, r.stderr);
  assert.deepEqual(status(r), { '/1': 'blocked', '/2': 'blocked' });
  assert.match(r.rows.find((x) => x.url.endsWith('/1')).reason, /refused another page/);
  assert.equal(r.jina.length, 0);
});

it('a refusal later in the job keeps the partial text that is already here', async () => {
  const part = html('').replace('</body>', '<div><pre><code>npm run lost</code></pre></div></body>');
  const r = await run({ zyte: ({ url }) => (url.endsWith('/2') ? FORBIDDEN : { html: part }), args: ['https://a.test/1', 'https://a.test/2'] });
  assert.equal(r.zyte.length, 2, r.stderr);
  assert.deepEqual(status(r), { '/1': 'partial', '/2': 'blocked' });
});

it('a refusal in Zyte also stops Jina for that site, PDF too', async () => {
  const r = await run({ zyte: () => FORBIDDEN, args: ['https://a.test/1', 'https://a.test/doc.pdf'] });
  assert.equal(r.jina.length, 0, r.stderr);
  assert.deepEqual(status(r), { '/1': 'blocked', '/doc.pdf': 'blocked' });
});

it('a refusal in Jina stops the other pages of that site', async () => {
  const r = await run({
    zyte: () => ({ error: [451, '/download/domain-forbidden'] }),
    jina: () => ({ content: 'Forbidden', title: 'Access denied', warning: 'Target URL returned error 403: Forbidden' }),
    args: ['https://a.test/1', 'https://a.test/2'],
  });
  assert.ok(r.jina.length && r.jina.every((c) => c.url.endsWith('/1')), JSON.stringify(r.jina));
  assert.deepEqual(status(r), { '/1': 'blocked', '/2': 'blocked' });
  assert.ok(r.rows.every((x) => x.next === 'try-visible-chrome'));
});

it('an empty page that the site refuses to the Zyte browser is blocked, and Jina does not try', async () => {
  const r = await run({ zyte: ({ browser }) => (browser ? FORBIDDEN : { html: SHELL }), args: ['https://a.test/1'] });
  assert.equal(r.rows[0]?.status, 'blocked', r.stderr);
  assert.equal(r.jina.length, 0);
});

it('a refusal that is not HTML is a refusal', async () => {
  const r = await run({ zyte: () => ({ status: 429, html: '{"error":"slow down"}', type: 'application/json' }), args: ['https://a.test/1', 'https://a.test/2'] });
  assert.equal(r.zyte.length, 1, r.stderr);
  assert.deepEqual(status(r), { '/1': 'blocked', '/2': 'blocked' });
  assert.equal(r.jina.length, 0);
});

it('when the site does not let Zyte in, Zyte is not asked again', async () => {
  const r = await run({ zyte: () => ({ error: [520, '/download/temporary-error'] }), args: ['https://a.test/1', 'https://a.test/2'] });
  assert.equal(r.zyte.length, 1, r.stderr);
  assert.deepEqual(status(r), { '/1': 'blocked', '/2': 'blocked' });
  assert.equal(r.usage, null);
});

it('whole site: links with and without www are one site, with one robots.txt', async () => {
  const pages = { '/docs/': link('https://www.s.test/docs/a', 'http://s.test/docs/b'), '/docs/a': html(''), '/docs/b': html('') };
  const r = await run({
    zyte: ({ url }) => {
      const { pathname } = new URL(url);
      return pathname === '/robots.txt' ? { html: 'User-agent: *\nAllow: /', type: 'text/plain' } : { html: pages[pathname] };
    },
    args: ['--site', 'https://s.test/docs/'],
  });
  assert.deepEqual(r.zyte.map((c) => c.url).sort(), ['https://s.test/docs/', 'https://s.test/docs/a', 'https://s.test/docs/b', 'https://s.test/robots.txt'], r.stderr);
  assert.equal(r.usage.requests, 4);
});

it('whole site: a link that is not http is not followed', async () => {
  const r = await run({ zyte: ({ url }) => (/robots/.test(url) ? { html: '', type: 'text/plain' } : { html: link('ftp://s.test/docs/file', 'mailto:a@s.test') }), args: ['--site', 'https://s.test/docs/'] });
  assert.deepEqual(r.rows.map((x) => x.url), ['https://s.test/docs/'], r.stderr);
});

it('a wrong address does not stop the job', async () => {
  const bad = ['not an address', 'ftp://a.test/file', 'a.test/page'];
  const r = await run({ zyte: () => ({ html: html(CODE) }), args: [...bad, 'https://a.test/1'] });
  assert.deepEqual(r.rows.filter((x) => x.status === 'error').map((x) => x.url), bad, r.stderr);
  assert.ok(r.rows.filter((x) => x.status === 'error').every((x) => /not a web address/.test(x.reason) && x.next === 'none'));
  assert.equal(r.rows.find((x) => x.url === 'https://a.test/1')?.status, 'ok');
  assert.equal(r.zyte.length, 1);
});

test('YouTube with --no-browser has a row in the report', async () => {
  const r = await run({ key: '', args: ['--no-browser', 'https://www.youtube.com/watch?v=CZSGIeRmYn8'] });
  assert.equal(r.rows[0]?.next, 'ask-local', r.stderr);
});

test('--local with --no-browser is a usage error, not an empty job', async () => {
  const r = await run({ args: ['--local', '--no-browser', 'https://a.test/1'] });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /--local/);
});
