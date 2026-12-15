import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlItems, htmlToMarkdown } from '../lib/convert.mjs';

const text = `<p>${'palavra '.repeat(80)}</p>`;
const page = (body) => `<html><head><title>T</title></head><body>${body}</body></html>`;
const conv = (body, opts) => htmlToMarkdown(page(body), opts);

test('keeps pre > code as a fenced block', () => {
  const r = conv(`<main>${text}<pre><code class="language-js">let a = 1;\nlet b = 2;</code></pre></main>`);
  assert.match(r.markdown, /```js\nlet a = 1;\nlet b = 2;\n```/);
  assert.deepEqual(r.missing, []);
});
test('keeps a pre without code as a fenced block, without escapes', () => {
  const r = conv(`<main>${text}<pre>Files: under_500_lines\n  * item</pre></main>`);
  assert.match(r.markdown, /```\nFiles: under_500_lines\n  \* item\n```/);
  assert.deepEqual(r.missing, []);
});
test('keeps line breaks written as <br> or as one div per line', () => {
  assert.match(conv(`<main>${text}<pre><code>a<br>b</code></pre></main>`).markdown, /```\na\nb\n```/);
  assert.match(conv(`<main>${text}<pre><code><div>a</div><div>b</div></code></pre></main>`).markdown, /```\na\nb\n```/);
});
test('code that has a fence inside gets a longer fence', () => {
  const r = conv(`<main>${text}<pre><code>\`\`\`\nx\n\`\`\`</code></pre></main>`);
  assert.match(r.markdown, /````\n```\nx\n```\n````/);
  assert.deepEqual(r.missing, []);
});
test('keeps all articles of a list page, not only the first one', () => {
  const r = conv(`<article><h2>Um</h2>${text}</article><article><h2>Dois</h2>${text}</article>`);
  assert.match(r.markdown, /## Um/);
  assert.match(r.markdown, /## Dois/);
  assert.deepEqual(r.missing, []);
});
test('complete page: headings, table and code are counted and nothing is missing', () => {
  const r = conv(`<main><h1>A <a href="/x">link</a> b</h1>${text}<h2>C_d *e*</h2><table><tr><th>k</th><th>v</th></tr><tr><td>1</td><td>2</td></tr></table><pre><code>z</code></pre></main>`);
  assert.deepEqual(r.missing, []);
  assert.deepEqual(r.counts, { code: 1, tables: 1, headings: 2 });
});
test('a table without a header row is not reported as missing', () => {
  assert.deepEqual(conv(`<main>${text}<table><tr><td>1</td><td>2</td></tr></table></main>`).missing, []);
});
test('reports a code block and a table that are outside the converted part', () => {
  const r = conv(`<main>${text}</main><div><pre><code>npm run lost</code></pre><table><tr><th>k</th></tr><tr><td>lost cell</td></tr></table></div>`);
  assert.deepEqual(r.missing.map((m) => m.type).sort(), ['code', 'table']);
  assert.match(r.missing.find((m) => m.type === 'code').text, /npm run lost/);
});
test('menus, footers, empty items and headings outside the main part are not content', () => {
  const r = conv(`<nav><h3>Menu</h3><pre>x</pre></nav><main>${text}<h2> </h2><pre></pre></main><footer><h4>Links</h4><table><tr><td>a</td></tr></table></footer><div><h3>Related</h3></div>`);
  assert.deepEqual(r.missing, []);
});
test('with a selector, only that part is compared', () => {
  assert.deepEqual(conv(`<div id="a">${text}</div><pre><code>outside</code></pre>`, { selector: '#a' }).missing, []);
});
test('code in a layout table with line numbers is kept once, without the numbers', () => {
  const r = conv(`<main>${text}<table><tr><td><pre>1\n2\n</pre></td><td><pre><code>alpha\nbeta</code></pre></td></tr></table></main>`);
  assert.match(r.markdown, /```\nalpha\nbeta\n```/);
  assert.doesNotMatch(r.markdown, /<table/);
  assert.deepEqual(r.missing, []);
});
test('a note box (aside) with code inside the article is kept', () => {
  const r = conv(`<main>${text}<aside><p>Tip</p><pre><code>npm run tip</code></pre></aside></main>`);
  assert.match(r.markdown, /npm run tip/);
  assert.deepEqual(r.missing, []);
});
test('a heading with blocks inside stays on one line', () => {
  const r = conv(`<main>${text}<h3><div>amount</div><div>integer</div></h3></main>`);
  assert.match(r.markdown, /^### amount integer$/m);
  assert.deepEqual(r.missing, []);
});
test('a table cell with a link is found in the Markdown', () => {
  assert.deepEqual(conv(`<main>${text}<table><tr><th>see <a href="https://a.test/p">this</a> page</th></tr><tr><td>1</td></tr></table><table><tr><td>go <a href="/q">there</a> now</td></tr></table></main>`).missing, []);
});
test('code in a declarative shadow root is kept', () => {
  const r = conv(`<main>${text}<my-code><template shadowrootmode="open"><pre><code>shadow()</code></pre></template></my-code></main>`);
  assert.match(r.markdown, /```\nshadow\(\)\n```/);
});
test('a table kept as HTML has no page attributes, and its text is found', () => {
  const r = conv(`<main>${text}<table class="box" data-x='{"a":"<b>"}'><tr><td data-y="<i" style="color:red">see <a href="https://a.test/" title="x < y">this page</a></td></tr></table></main>`);
  assert.doesNotMatch(r.markdown, /data-|style=|class=/);
  assert.match(r.markdown, /href="https:\/\/a\.test\/"/);
  assert.deepEqual(r.missing, []);
});
test('special spaces and symbols in a kept table are not a false alarm', () => {
  assert.deepEqual(conv(`<main>${text}<table><tr><td>Find&nbsp;sources &amp; more</td></tr></table></main>`).missing, []);
});
test('a home page with a small main part and a lot of content outside it keeps everything', () => {
  const r = conv(`<nav>${text}</nav><main>${text}</main><div class="feed"><p>Noticia de fora ${'texto '.repeat(400)}</p></div>`);
  assert.match(r.markdown, /Noticia de fora/);
});
test('an article with a big menu still uses only the main part', () => {
  const r = conv(`<nav>Menu ${'item '.repeat(600)}</nav><main>${text}</main><footer>${text}</footer>`);
  assert.equal(r.usedSelector, 'main');
});
test('code inside a table with a header is kept and is not reported as missing', () => {
  const r = conv(`<main>${text}<table><tr><th>Interface</th><th>Type</th></tr><tr><td><pre>interface A &lt;T&gt; {\n  a: 1\n}</pre></td><td><pre>type B = 2\nok</pre></td></tr></table></main>`);
  assert.match(r.markdown, /type B = 2/);
  assert.deepEqual(r.missing, []);
});
test('copy buttons inside code are not part of the code', () => {
  assert.deepEqual(htmlItems('<pre><button>Copy</button><code>let a = 1</code></pre>').code, ['let a = 1']);
});
test('headings and parts of the article that are about cookies or consent are content', () => {
  const r = conv(`<main>${text}<h2 id="cookie-consent-api">Cookie API</h2><section class="consent-example"><p>How to ask</p><pre><code>setCookie()</code></pre></section></main>`);
  assert.match(r.markdown, /## Cookie API/);
  assert.match(r.markdown, /setCookie\(\)/);
  assert.deepEqual(r.counts, { code: 1, tables: 0, headings: 1 });
});
test('a cookie banner outside the article is still removed', () => {
  const r = conv(`<div class="cookie-banner"><h2>We use cookies</h2><p>Accept all</p></div><h1>Title</h1>${text}<p>${'fim '.repeat(60)}</p>`);
  assert.doesNotMatch(r.markdown, /Accept all/);
  assert.match(r.markdown, /# Title/);
  assert.deepEqual(r.missing, []);
});
test('a page whose body or wrapper has a cookie class is still read and compared', () => {
  const inner = `<main>${text}</main><div><pre><code>npm run lost</code></pre></div>`;
  for (const r of [htmlToMarkdown(`<html><head><title>T</title></head><body class="cookies-not-set">${inner}</body></html>`), conv(`<div class="has-cookie-bar">${inner}</div>`)])
    assert.match(JSON.stringify(r.missing), /npm run lost/);
  assert.match(conv(`<div class="no-cookie-yet"><h1>Title</h1>${text}</div>`).markdown, /# Title/);
});
test('a layout table with text next to the code keeps the text', () => {
  const r = conv(`<main>${text}<table><tr><td>Run it as root</td><td><pre><code>make install</code></pre></td></tr></table></main>`);
  assert.match(r.markdown, /Run it as root/);
  assert.match(r.markdown, /make install/);
  assert.deepEqual(r.missing, []);
});
test('a privacy panel that is longer than the article is removed', () => {
  const panel = `<div id="consent-panel"><h2>We and our partners</h2><p>${'parceiro '.repeat(900)}</p></div>`;
  const r = conv(`${panel}<main><h1>News</h1>${text}<pre><code>npm run kept</code></pre></main>`);
  assert.doesNotMatch(r.markdown, /parceiro/);
  assert.match(r.markdown, /npm run kept/);
  assert.deepEqual(r.missing, []);
});
