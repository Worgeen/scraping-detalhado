// Requests that a site sees with the address of this computer, and the small commands jina.mjs and browser.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CODE, html, runZyte as run, scrapyInstalled, words } from './helpers.mjs';

const chrome = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].some((d) => d && fs.existsSync(`${d}/Google/Chrome/Application/chrome.exe`));
const withChrome = { skip: !chrome && 'Google Chrome is not installed' };
const FORBIDDEN = { http: 403, html: '<html><body>Forbidden</body></html>' };
const noFavicon = (calls) => calls.filter((c) => c.url !== 'favicon.ico').map((c) => c.url);

test('perSite: different sites in parallel, one page at a time for each site, and no more after a refusal', async () => {
  process.env.LOCAL_DELAY_MS = '0';
  const { perSite } = await import('../lib/local.mjs');
  const open = {};
  const seen = [];
  const refused = [];
  let most = 0, mostSites = 0;
  const visit = async (it) => {
    const { host } = new URL(it.url);
    open[host] = (open[host] || 0) + 1;
    most = Math.max(most, open[host]);
    mostSites = Math.max(mostSites, Object.values(open).filter(Boolean).length);
    await new Promise((r) => setTimeout(r, 20));
    open[host]--;
    seen.push(it.url);
    return it.url.endsWith('c.test/1') ? 'blocked' : 'ok';
  };
  const items = ['b.test/1', 'b.test/2', 'c.test/1', 'c.test/2', 'www.b.test/3'].map((u) => ({ url: `https://${u}` }));
  await perSite(items, 4, visit, (it) => refused.push(it.url));
  assert.equal(most, 1);
  assert.equal(mostSites, 2);
  assert.deepEqual(seen.filter((u) => u.includes('b.test')), ['https://b.test/1', 'https://b.test/2', 'https://www.b.test/3']);
  assert.deepEqual(refused, ['https://c.test/2']);
});

test('the skip list covers a site on any port', async () => {
  const r = await run({ key: '', config: { skipSites: ['127.0.0.1'] }, args: ['--no-browser', 'LOCAL/post'] });
  assert.match(r.rows[0]?.reason || '', /skip list/, r.stderr);
  assert.equal(r.jina.length, 0);
});

test('jina.mjs: skip list and wrong addresses', async () => {
  const r = await run({ script: 'jina.mjs', key: '', config: { skipSites: ['a.test'] }, args: ['https://www.a.test/1', 'no address'] });
  assert.deepEqual(r.rows.map((x) => x.status), ['blocked', 'error'], r.stderr);
  assert.equal(r.jina.length, 0);
});

test('jina.mjs: with Zyte in use, this computer does not download the page itself', { skip: !scrapyInstalled && 'Scrapy is not installed' }, async () => {
  const r = await run({ script: 'jina.mjs', jina: ({ format }) => (format === 'markdown' ? { content: words(80) } : { html: html(CODE) }), args: ['LOCAL/post'] });
  assert.equal(r.rows[0]?.status, 'ok', r.stderr);
  assert.ok(r.jina.every((c) => c.format !== 'direct'), JSON.stringify(r.jina));
});

for (const command of ['fetch', 'youtube', 'probe', 'links', 'login'])
  test(`browser.mjs ${command}: a site on the skip list is not opened`, async () => {
    const args = [...(command === 'links' ? ['--match', '.'] : []), 'https://a.test/1'];
    const r = await run({ script: 'browser.mjs', command: [command], config: { skipSites: ['a.test'], browserChannel: 'no-such-browser' }, args });
    assert.match(r.rows[0]?.reason || '', /skip list/, r.stdout + r.stderr);
  });

test('browser.mjs fetch: no more pages of a site after a refusal', withChrome, async () => {
  const r = await run({ script: 'browser.mjs', command: ['fetch'], jina: () => FORBIDDEN, args: ['LOCAL/1', 'LOCAL/2', 'LOCAL/3'] });
  assert.deepEqual(noFavicon(r.jina), ['1'], r.stderr);
  assert.deepEqual(r.rows.map((x) => x.status), ['blocked', 'blocked', 'blocked']);
});

test('scrape.mjs --local: no more pages of a site after a refusal', withChrome, async () => {
  const r = await run({ args: ['--local', 'LOCAL/1', 'LOCAL/2'], jina: () => FORBIDDEN });
  assert.deepEqual(noFavicon(r.jina), ['1'], r.stderr);
  assert.deepEqual(r.rows.map((x) => x.status), ['blocked', 'blocked']);
});
