// jinaFetch against a local fake Jina server, with a stand-in for the headless browser (opts.render).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { fakeJina, html, words } from './helpers.mjs';

const CODE = '<pre><code>npm run important</code></pre>';
const SHELL = '<html><body><div id="root"></div></body></html>';
let jina, answer, jinaFetch, htmlToMarkdown, refusedHosts;
before(async () => {
  jina = await fakeJina((c) => answer(c));
  process.env.JINA_BASE = jina.base;
  process.env.JINA_API_KEY = 'test-key';
  process.env.LOCAL_DELAY_MS = '0';
  ({ refusedHosts } = await import('../lib/local.mjs'));
  ({ jinaFetch } = await import('../lib/jina.mjs'));
  ({ htmlToMarkdown } = await import('../lib/convert.mjs'));
});
after(() => jina.close());
const run = async (fn, opts = {}) => {
  answer = fn;
  if (!opts.sameJob) refusedHosts.clear();
  jina.calls.length = 0;
  const r = await jinaFetch(`${jina.base}/page`, opts);
  return { ...r, formats: jina.calls.map((c) => c.format).sort() };
};

test('JavaScript page: the local browser repairs it, without HTML requests to Jina', async () => {
  const render = async (url) => htmlToMarkdown(html(CODE), { url });
  const r = await run(({ format }) => (format === 'direct' ? { html: SHELL } : { content: words(80) }), { render });
  assert.equal(r.status, 'ok');
  assert.match(r.content, /npm run important/);
  assert.deepEqual(r.formats, ['direct', 'markdown']);
});
test('when the local browser cannot open the page, Jina gives the HTML', async () => {
  const r = await run(({ format }) => (format === 'direct' ? { html: SHELL } : format === 'html' ? { html: html(CODE) } : { content: words(80) }), { render: async () => null });
  assert.match(r.content, /npm run important/);
});
test('menu headings that the direct page also has do not cause more requests', async () => {
  const menu = Array.from({ length: 30 }, (_, i) => `Menu item ${i}`);
  const doc = html('').replace('<main>', `<nav>${menu.map((m) => `<h4>${m}</h4>`).join('')}</nav><main>`);
  const r = await run(({ format }) => (format === 'direct' ? { html: doc } : { content: words(80) + menu.map((m) => `\n\n#### ${m}`).join('') }));
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.formats, ['direct', 'markdown']);
});
const warning = 'Target URL returned error 404: Not Found';
test('404 page with a long menu and a short main part is not-found', async () => {
  const doc = `<html><body><nav>${words(500)}</nav><main><h1>Page not found</h1><p>${words(55)}</p></main></body></html>`;
  const r = await run(({ format }) => (format === 'direct' ? { http: 404, html: doc } : { content: words(560), warning }));
  assert.equal(r.status, 'not-found');
});
test('404 warning with a long article stays ok', async () => {
  const r = await run(({ format }) => (format === 'direct' ? { http: 404, html: html(`<p>${words(700)}</p>`) } : { content: words(780), warning }));
  assert.equal(r.status, 'ok');
});
test('a page version that lost a lot of text never replaces the Markdown', async () => {
  const posts = Array.from({ length: 40 }, (_, i) => `Post numero ${i} com um titulo bem comprido`);
  const md = `${words(80)}\n\n${posts.map((p, i) => `[${p}](https://a.test/${i})`).join('\n\n')}`;
  const r = await run(({ format }) => (format === 'markdown' ? { content: md } : { html: html(`<h2>Novo</h2>${CODE}`) }), { render: async (url) => htmlToMarkdown(html(`<h2>Novo</h2>${CODE}`), { url }) });
  assert.match(r.content, /Post numero 39/);
  assert.equal(r.status, 'partial');
});
test('the request for the items uses only selectors that Jina accepts', async () => {
  const r = await run(({ format }) => (format === 'direct' ? { http: 403 } : format === 'html' ? { html: CODE } : { content: `${words(80)}\n\n\`\`\`\nnpm run important\n\`\`\`\n` }));
  assert.equal(r.status, 'ok');
  const { selector } = jina.calls.find((c) => c.selector);
  assert.doesNotMatch(selector, /[:()\[\]]/);
});
test('a 404 that the local browser confirms costs no HTML request', async () => {
  const render = async (url) => htmlToMarkdown(`<html><body><nav>${words(500)}</nav><main><h1>Not found</h1><p>${words(55)}</p></main></body></html>`, { url });
  const r = await run(({ format }) => (format === 'direct' ? { html: SHELL } : { content: words(560), warning }), { render });
  assert.equal(r.status, 'not-found');
  assert.deepEqual(r.formats, ['direct', 'markdown']);
});
test('link addresses, also with parentheses, do not count as lost text', async () => {
  const names = Array.from({ length: 30 }, (_, i) => `Termo${i}`);
  const body = names.map((n) => `<p>O <a href="/wiki/${n}_(lingua)" title="${n} (lingua)">${n}</a> explica uma ideia muito comprida sobre o assunto</p>`).join('') + CODE;
  const md = words(80) + names.map((n) => `\n\nO [${n}](https://a.test/wiki/${n}_(lingua) "${n} (lingua)") explica uma ideia muito comprida sobre o assunto`).join('');
  const r = await run(({ format }) => (format === 'direct' ? { html: html(body) } : { content: md }));
  assert.equal(r.status, 'ok');
  assert.match(r.content, /npm run important/);
  assert.deepEqual(r.formats, ['direct', 'markdown']);
});
test('a site that refuses the direct download is not opened again from this computer', async () => {
  let opened = 0;
  const r = await run(({ format }) => (format === 'direct' ? { http: 403 } : format === 'html' ? { html: html(CODE) } : { content: words(80) }), { render: async () => (opened++, null) });
  assert.equal(opened, 0);
  assert.match(r.content, /npm run important/);
  const again = await run(({ format }) => (format === 'html' ? { html: html(CODE) } : { content: words(80) }), { sameJob: true });
  assert.ok(!again.formats.includes('direct'));
});
test('local: false never downloads the page from this computer', async () => {
  const r = await run(({ format }) => (format === 'html' ? { html: html(CODE) } : { content: words(80) }), { local: false, render: async () => assert.fail('opened') });
  assert.ok(!r.formats.includes('direct'));
});
