// Local HTML -> Markdown conversion. Runs only on the user's computer, so content from
// logged-in pages never goes to an outside server. Jina uses the same library (Turndown).
import { depsRequire } from './config.mjs';
import { countWords } from './validate.mjs';
import { chromeOf, expectedItems, findMissing, isLineNumbers } from './completeness.mjs';

let cached = null;
function libs() {
  if (cached) return cached;
  const req = depsRequire();
  const TurndownService = req('turndown');
  const gfm = req('turndown-plugin-gfm');
  const domino = req('@mixmark-io/domino');
  cached = { TurndownService, gfm, domino };
  return cached;
}

const MAIN_SELECTORS = ['main', 'article', '[role="main"]', '#content', '#main', '.content', '.post', '.article'];
const ALWAYS_REMOVE = 'script, style, noscript, template, svg, canvas, iframe, link, meta, object, embed';

/** true when the converter packages are installed. */
export function converterReady() {
  try {
    libs();
    return true;
  } catch {
    return false;
  }
}

/** Text of a <pre>, with the line breaks that the browser shows (<br>, one block per line). */
function codeText(pre) {
  let out = '';
  const walk = (node) => {
    for (const n of Array.from(node.childNodes)) {
      if (n.nodeType === 3) out += n.data;
      else if (n.nodeType !== 1) continue;
      else if (n.nodeName === 'BR') out += '\n';
      else {
        const block = /^(DIV|P|LI|TR)$/.test(n.nodeName);
        if (block && out && !out.endsWith('\n')) out += '\n';
        walk(n);
        if (block && n.nextSibling && !out.endsWith('\n')) out += '\n';
      }
    }
  };
  walk(pre);
  const lines = pre.querySelectorAll('span.line, [data-line]');
  if (lines.length > 1 && !out.trim().includes('\n')) out = Array.from(lines).map((l) => l.textContent).join('\n');
  return out.replace(/^\n+|\s+$/g, '');
}

function codeLanguage(pre) {
  for (const el of [pre.querySelector('code'), pre, pre.parentNode]) {
    const m = (el?.getAttribute?.('class') || '').match(/(?:^|\s)(?:language|lang|highlight-source)-([\w+#-]+)/);
    if (m) return m[1];
  }
  return '';
}

// A Markdown table cannot hold a code block with more lines: keep such a table as HTML.
const codeTableRule = {
  filter: (node) => node.nodeName === 'TABLE' && !!node.querySelector('pre'),
  replacement: (_, node) => `\n\n${node.outerHTML}\n\n`,
};

// Blocks inside a heading must not break it into more lines.
const headingRule = {
  filter: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
  replacement: (content, node) => {
    const text = content.replace(/\s+/g, ' ').trim();
    return text ? `\n\n${'#'.repeat(Number(node.nodeName[1]))} ${text}\n\n` : '';
  },
};

// Every <pre> becomes a fenced block. Turndown alone does that only for <pre><code>.
const preRule = {
  filter: 'pre',
  replacement: (_, node) => {
    const code = codeText(node);
    if (!code) return '';
    const longest = Math.max(2, ...(code.match(/`{3,}/g) || []).map((s) => s.length));
    const fence = '`'.repeat(longest + 1);
    return `\n\n${fence}${codeLanguage(node)}\n${code}\n${fence}\n\n`;
  },
};

const size = (el) => countWords(el.textContent);

/** Text of the menus, sidebars, header, footer and cookie banners. */
function menuTextOf(doc, root) {
  const all = new Set([...chromeOf(doc, root), ...Array.from(doc.querySelectorAll('aside, header'))]);
  const inside = (el) => {
    for (let e = el.parentNode; e; e = e.parentNode) if (all.has(e)) return true;
    return false;
  };
  return [...all].filter((el) => !inside(el)).map((el) => el.textContent).join('\n');
}

/**
 * The element with the content. A list page has many <article>: keep all of them.
 * On a home page or a feed, "main" can be a small part: then take the whole body.
 * mainWords: words of the main part, also when the body is used.
 */
function pickRoot(doc) {
  const body = doc.body || doc.documentElement;
  for (const s of MAIN_SELECTORS) {
    const all = Array.from(doc.querySelectorAll(s)).filter((el) => !el.parentNode.closest?.(s));
    const mainWords = all.reduce((n, el) => n + size(el), 0);
    if (mainWords <= 50) continue;
    if (mainWords < (size(body) - countWords(menuTextOf(doc, body))) * 0.4) return { root: body, usedSelector: 'body', mainWords };
    if (all.length === 1) return { root: all[0], usedSelector: s, mainWords };
    const box = doc.createElement('div');
    all[0].parentNode.insertBefore(box, all[0]);
    for (const el of all) box.appendChild(el);
    return { root: box, usedSelector: s, mainWords };
  }
  return { root: body, usedSelector: 'body', mainWords: size(body) };
}

/** "Copy" buttons inside a code block are not code. */
function dropCodeButtons(doc) {
  for (const b of Array.from(doc.querySelectorAll('pre button'))) b.remove();
}

// Web components (MDN) keep their content in <template shadowrootmode>. Put it in the page.
function openShadowRoots(doc) {
  for (const t of Array.from(doc.querySelectorAll('template[shadowrootmode]'))) {
    const div = doc.createElement('div');
    div.innerHTML = t.innerHTML;
    t.parentNode.replaceChild(div, t);
  }
}

// Some highlighters put the code in a layout table: line numbers on the left, code on the right.
function unwrapCodeTables(doc) {
  for (const table of Array.from(doc.querySelectorAll('table'))) {
    const pres = Array.from(table.querySelectorAll('pre')).filter((p) => !isLineNumbers(p.textContent));
    if (pres.length !== 1 || table.querySelector('th')) continue;
    if (table.querySelectorAll('pre').length < 2 && table.querySelectorAll('tr').length > 1) continue;
    const others = Array.from(table.querySelectorAll('td, caption')).filter((c) => !c.contains(pres[0]));
    const beside = pres[0].closest('td')?.textContent.replace(pres[0].textContent, '') || '';
    if (/[^\d\s]/.test(others.map((c) => c.textContent).join('') + beside)) continue; // text next to the code
    table.parentNode.replaceChild(pres[0], table);
  }
}

// A table without a header row stays as HTML in the Markdown. Keep only the attributes that carry content.
const TABLE_ATTRS = new Set(['href', 'src', 'alt', 'colspan', 'rowspan']);
function cleanTables(root) {
  for (const el of Array.from(root.querySelectorAll('table, table *'))) {
    if (el.closest('pre')) continue;
    for (const { name } of Array.from(el.attributes)) if (!TABLE_ATTRS.has(name)) el.removeAttribute(name);
  }
}

function absolutize(doc, baseUrl) {
  if (!baseUrl) return;
  for (const [sel, attr] of [['a[href]', 'href'], ['img[src]', 'src']]) {
    for (const el of Array.from(doc.querySelectorAll(sel))) {
      const v = el.getAttribute(attr);
      if (!v || v.startsWith('data:') || v.startsWith('#') || v.startsWith('javascript:')) continue;
      try {
        el.setAttribute(attr, new URL(v, baseUrl).href);
      } catch {}
    }
  }
}

/**
 * @param {string} html full page HTML or a fragment
 * @param {{url?:string, selector?:string, keepChrome?:boolean}} opts
 * @returns {{markdown:string, title:string, usedSelector:string, missing:{type:string,text:string}[],
 *            counts:{code:number, tables:number, headings:number}, expected:object, pageText:string, menuText:string, mainWords:number}}
 *   missing: items of the page that the Markdown lost. expected: all items. pageText: text of the whole page, with the menus.
 */
export function htmlToMarkdown(html, opts = {}) {
  const { TurndownService, gfm, domino } = libs();
  const doc = domino.createDocument(html);
  openShadowRoots(doc);
  const title = (doc.querySelector('title')?.textContent || '').trim();

  let root = null;
  let usedSelector = opts.selector || '';
  let mainWords;
  for (const el of Array.from(doc.querySelectorAll(ALWAYS_REMOVE))) el.remove();
  if (opts.selector) root = doc.querySelector(opts.selector);
  const scoped = !!root;
  dropCodeButtons(doc);
  if (!scoped) unwrapCodeTables(doc);
  if (!root) ({ root, usedSelector, mainWords } = pickRoot(doc));
  const expected = expectedItems(doc, root, { scoped });
  const menuText = menuTextOf(doc, root);

  const pageText = (doc.body || root).textContent;
  // An <aside> with code or a table is a note box of the article, not a sidebar.
  const asides = Array.from(root.querySelectorAll('aside')).filter((el) => !el.querySelector('pre, table'));
  if (!opts.keepChrome) for (const el of [...chromeOf(doc, root), ...asides]) if (root.contains(el) && el !== root) el.remove();
  // Images in data: URIs are huge base64 blobs. Keep only their alt text.
  for (const img of Array.from(root.querySelectorAll('img[src^="data:"]'))) {
    const alt = img.getAttribute('alt');
    if (alt) img.replaceWith(doc.createTextNode(alt));
    else img.remove();
  }
  absolutize(root, opts.url);
  cleanTables(root);

  const td = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' });
  td.use([gfm.tables, gfm.strikethrough, gfm.taskListItems]);
  td.addRule('pre', preRule);
  td.addRule('heading', headingRule);
  td.addRule('codeTable', codeTableRule);
  td.remove(['input', 'select', 'textarea']);
  let md = td.turndown(root.outerHTML || root.innerHTML || '');
  md = md.replace(/\n{3,}/g, '\n\n').trim();
  const counts = { code: expected.code.length, tables: expected.tables.length, headings: expected.headings.length };
  return { markdown: md, title, usedSelector, missing: findMissing(expected, md), counts, expected, pageText, menuText, mainWords };
}

/** The items of an HTML fragment that has only code, tables and headings. */
export function htmlItems(html) {
  const doc = libs().domino.createDocument(html);
  dropCodeButtons(doc);
  return expectedItems(doc, doc.body, { scoped: true });
}
