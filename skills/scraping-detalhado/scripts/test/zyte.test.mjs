// Runs the real scrape.mjs with the real Scrapy against a local fake Zyte API and a fake Jina. No cost, no internet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CODE, html, runZyte as run, scrapyInstalled, words } from './helpers.mjs';

const it = (name, fn) => test(name, { skip: !scrapyInstalled && 'Scrapy is not installed' }, fn);

it('a good page needs one simple Zyte request and no Jina', async () => {
  const r = await run({ zyte: () => ({ html: html(CODE) }), args: ['https://a.test/post'] });
  assert.equal(r.rows[0]?.status, 'ok', r.stderr);
  assert.equal(r.rows[0].method, 'scrapy-zyte');
  assert.match(r.text['https://a.test/post'], /npm run important/);
  assert.deepEqual([...r.zyte], [{ url: 'https://a.test/post', browser: false }]);
  assert.equal(r.jina.length, 0);
});
it('an empty page (JavaScript) is read again with the Zyte browser', async () => {
  const r = await run({ zyte: ({ browser }) => ({ html: browser ? html(CODE) : '<html><body><div id="root"></div></body></html>' }), args: ['https://a.test/app'] });
  assert.equal(r.rows[0]?.status, 'ok', r.stderr);
  assert.equal(r.rows[0].method, 'scrapy-zyte-browser');
  assert.deepEqual(r.zyte.map((c) => c.browser), [false, true]);
});
it('a page that does not exist is not-found, without a second request', async () => {
  const r = await run({ zyte: () => ({ status: 404, html: '<html><body><h1>Not found</h1></body></html>' }), args: ['https://a.test/nope'] });
  assert.equal(r.rows[0]?.status, 'not-found', r.stderr);
  assert.equal(r.zyte.length, 1);
});
it('a site that Zyte does not serve goes to Jina, and never to this computer', async () => {
  const r = await run({ zyte: () => ({ error: [451, '/download/domain-forbidden'] }), args: ['LOCAL/post'] });
  assert.equal(r.rows[0]?.status, 'ok', r.stderr);
  assert.equal(r.rows[0].method, 'jina');
  assert.ok(r.jina.every((c) => c.format !== 'direct'));
});
it('PDF goes to Jina without a Zyte request', async () => {
  const r = await run({ zyte: () => ({ html: html('') }), args: ['https://a.test/doc.pdf'] });
  assert.equal(r.rows[0]?.method, 'jina', r.stderr);
  assert.equal(r.zyte.length, 0);
});
it('when a site refuses, the other pages of that site are not requested, also not by Jina', async () => {
  const r = await run({ zyte: ({ url }) => (url.includes('b.test') ? { html: html('') } : { status: 403, html: '<html><body>Forbidden</body></html>' }), args: ['https://a.test/1', 'https://a.test/2', 'https://a.test/3', 'https://b.test/1'] });
  assert.equal(r.zyte.filter((c) => c.url.includes('a.test')).length, 1, r.stderr);
  assert.deepEqual(r.rows.filter((x) => x.url.includes('a.test')).map((x) => x.status), ['blocked', 'blocked', 'blocked']);
  assert.equal(r.rows.find((x) => x.url.includes('b.test')).status, 'ok');
  assert.equal(r.jina.length, 0);
});
it('a site on the skip list is never contacted', async () => {
  const r = await run({ zyte: () => ({ html: html('') }), config: { skipSites: ['a.test'] }, args: ['https://www.a.test/1', 'https://b.test/1'] });
  assert.equal(r.rows.find((x) => x.url.includes('a.test')).reason, 'this site is on your skip list', r.stderr);
  assert.deepEqual(r.zyte.map((c) => c.url), ['https://b.test/1']);
});
it('the spending limit stops the job and tells which pages are missing', async () => {
  const r = await run({ zyte: () => ({ html: html('') }), args: ['--max-usd', '0.003', ...[1, 2, 3, 4, 5].map((n) => `https://a${n}.test/`)] });
  assert.equal(r.zyte.length, 2, r.stderr);
  assert.equal(r.summary.counts.ok, 2);
  assert.equal(r.summary.counts['not-fetched'], 3);
  assert.equal(r.summary.needsUser[0].next, 'ask-budget');
  assert.equal(r.jina.length, 0);
});
it('SUMMARY shows what is left of the free credit, and the usage is kept', async () => {
  const start = new Date(Date.now() - 10 * 86400e3).toISOString().slice(0, 10);
  const r = await run({ zyte: () => ({ html: html('') }), config: { zyteCredit: { usd: 5, days: 30, start } }, args: ['https://a.test/1'] });
  assert.equal(r.summary.zyte.requests, 1, r.stderr);
  assert.equal(r.summary.zyte.credit.daysLeft, 20);
  assert.ok(r.summary.zyte.credit.leftUsd > 4.99 && r.summary.zyte.credit.leftUsd < 5);
  assert.equal(r.usage.requests, 1);
});
it('a suspended account: the reason is shown and Jina does the job', async () => {
  const r = await run({ zyte: () => ({ error: [403, '/auth/account-suspended'] }), args: ['https://a.test/1'] });
  assert.equal(r.rows[0]?.method, 'jina', r.stderr);
  assert.match(r.summary.zyte.problem, /suspended/);
});
it('the key is never printed', async () => {
  const r = await run({ zyte: () => ({ error: [401, '/auth/key-not-found'] }), args: ['https://a.test/1'] });
  assert.match(r.summary.zyte.problem, /key/);
  assert.doesNotMatch(r.stdout + r.stderr, /secret-test-key/);
});
it('YouTube is not opened on this computer without --local', async () => {
  const r = await run({ zyte: () => ({ html: html('') }), args: ['https://www.youtube.com/watch?v=CZSGIeRmYn8'] });
  assert.equal(r.rows[0]?.next, 'ask-local', r.stderr);
  assert.equal(r.zyte.length + r.jina.length, 0);
});

const link = (...hrefs) => html(hrefs.map((h) => `<p><a href="${h}">${h}</a></p>`).join(''));
const SITE = {
  'https://s.test/docs/': link('/docs/a', 'b#part', 'b', '/blog/x', 'https://other.test/y', '/docs/private/z', '/docs/file.zip'),
  'https://s.test/docs/a': link('/docs/c'),
  'https://s.test/docs/b': link('/docs/'),
  'https://s.test/docs/c': html(CODE),
};
const site = ({ url }) => {
  if (url === 'https://s.test/robots.txt') return { html: 'User-agent: *\nDisallow: /docs/private/', type: 'text/plain' };
  return SITE[url] && { html: SITE[url] };
};
it('whole site: follows the links below the start address, one time each, and obeys robots.txt', async () => {
  const r = await run({ zyte: site, args: ['--site', 'https://s.test/docs/'] });
  assert.deepEqual(r.rows.filter((x) => x.status === 'ok').map((x) => x.url).sort(), Object.keys(SITE).sort(), r.stderr);
  assert.equal(r.zyte.length, 5);
  assert.ok(!r.zyte.some((c) => /blog|other|private|zip/.test(c.url)));
});
it('whole site: --max-pages is the limit, and SUMMARY says that there is more', async () => {
  const r = await run({ zyte: site, args: ['--site', 'https://s.test/docs/', '--max-pages', '2'] });
  assert.equal(r.rows.filter((x) => x.status === 'ok').length, 2, r.stderr);
  assert.ok(r.summary.site.linksNotVisited >= 1);
});
it('whole site needs the Zyte key', async () => {
  const r = await run({ zyte: site, key: '', args: ['--site', 'https://s.test/docs/'] });
  assert.match(r.stderr, /ZYTE_NOT_READY/);
  assert.equal(r.zyte.length + r.jina.length, 0);
});
it('the site itself gets no request from this computer', async () => {
  // LOCAL is a web server on this computer: a direct request to it is recorded as "direct".
  const r = await run({ zyte: ({ browser }) => ({ html: browser ? html(CODE) : '<html><body></body></html>' }), args: ['LOCAL/a', 'LOCAL/b'] });
  assert.equal(r.summary.counts.ok, 2, r.stderr);
  assert.equal(r.zyte.length, 4);
  assert.deepEqual(r.jina, []);
});
it('one request at a time for each site, also when there are many pages', async () => {
  const r = await run({ zyte: () => ({ html: html('') }), args: [1, 2, 3, 4, 5, 6].map((n) => `https://a.test/${n}`) });
  assert.equal(r.summary.counts.ok, 6, r.stderr);
  assert.equal(r.zyte.mostAtOnce, 1);
});
it('a browser version with less text never replaces the simple one', async () => {
  const lost = html(`<p>${words(300)}</p>`).replace('</body>', '<div><pre><code>npm run lost</code></pre></div></body>');
  const r = await run({ zyte: ({ browser }) => ({ html: browser ? html('') : lost }), args: ['https://a.test/post'] });
  assert.equal(r.rows[0]?.status, 'partial', r.stderr);
  assert.equal(r.rows[0].method, 'scrapy-zyte');
  assert.ok(r.rows[0].words > 300);
});
it('whole site made with JavaScript: the links come from the browser version', async () => {
  const shell = '<html><body><div id="root"></div></body></html>';
  const r = await run({ zyte: (c) => (c.browser || /robots/.test(c.url) ? site(c) : { html: shell }), args: ['--site', 'https://s.test/docs/'] });
  assert.deepEqual(r.rows.filter((x) => x.status === 'ok').map((x) => x.url).sort(), Object.keys(SITE).sort(), r.stderr);
  assert.ok(r.rows.every((x) => x.method === 'scrapy-zyte-browser'));
});
it('whole site: when robots.txt forbids the start page, nothing is read', async () => {
  const r = await run({ zyte: ({ url }) => (/robots/.test(url) ? { html: 'User-agent: *\nDisallow: /', type: 'text/plain' } : { html: html('') }), args: ['--site', 'https://s.test/docs/'] });
  assert.equal(r.zyte.length, 1, r.stderr);
  assert.match(r.rows[0].reason, /robots\.txt/);
  assert.deepEqual(r.summary.failedForGood, ['https://s.test/docs/']);
});
it('whole site: the crawl stops when the site refuses', async () => {
  const r = await run({ zyte: (c) => (c.url.endsWith('/docs/a') ? { status: 429, html: '<html><body>Too many requests</body></html>' } : site(c)), args: ['--site', 'https://s.test/docs/'] });
  assert.deepEqual(r.zyte.map((c) => c.url), ['https://s.test/robots.txt', 'https://s.test/docs/', 'https://s.test/docs/a'], r.stderr);
  assert.equal(r.summary.counts.blocked, 3); // the page that was refused, and two that were not requested
  assert.equal(r.jina.length, 0);
});
it('whole site: a start address without a final slash covers only that folder', async () => {
  const pages = { 'https://s.test/learn': link('/learn/a', '/learning', '/about'), 'https://s.test/learn/a': html('') };
  const r = await run({ zyte: ({ url }) => pages[url] && { html: pages[url] }, args: ['--site', 'https://s.test/learn'] });
  assert.deepEqual(r.rows.map((x) => x.url).sort(), ['https://s.test/learn', 'https://s.test/learn/a'], r.stderr);
});
