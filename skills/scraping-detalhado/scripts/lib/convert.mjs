// Local HTML -> Markdown conversion. Runs only on the user's computer, so content from
// logged-in pages never goes to an outside server. Jina uses the same library (Turndown).
import { depsRequire } from './config.mjs';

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
const CHROME_REMOVE = [
  'nav',
  'footer',
  'aside',
  '[role="navigation"]',
  '[role="contentinfo"]',
  '[id*="cookie" i]',
  '[class*="cookie" i]',
  '[id*="consent" i]',
  '[class*="consent" i]',
].join(', ');

function absolutize(doc, baseUrl) {
  if (!baseUrl) return;
  for (const [sel, attr] of [['a[href]', 'href'], ['img[src]', 'src']]) {
    for (const el of doc.querySelectorAll(sel)) {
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
 * @returns {{markdown:string, title:string, usedSelector:string}}
 */
export function htmlToMarkdown(html, opts = {}) {
  const { TurndownService, gfm, domino } = libs();
  const doc = domino.createDocument(html);
  const title = (doc.querySelector('title')?.textContent || '').trim();

  let root = null;
  let usedSelector = opts.selector || '';
  if (opts.selector) root = doc.querySelector(opts.selector);
  if (!root) {
    for (const s of MAIN_SELECTORS) {
      const el = doc.querySelector(s);
      if (el && (el.textContent || '').trim().split(/\s+/).length > 50) {
        root = el;
        usedSelector = s;
        break;
      }
    }
  }
  if (!root) {
    root = doc.body || doc.documentElement;
    usedSelector = 'body';
  }

  for (const el of root.querySelectorAll(ALWAYS_REMOVE)) el.remove();
  if (!opts.keepChrome) for (const el of root.querySelectorAll(CHROME_REMOVE)) el.remove();
  // Images in data: URIs are huge base64 blobs. Keep only their alt text.
  for (const img of root.querySelectorAll('img[src^="data:"]')) {
    const alt = img.getAttribute('alt');
    if (alt) img.replaceWith(doc.createTextNode(alt));
    else img.remove();
  }
  absolutize(root, opts.url);

  const td = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' });
  td.use(gfm.gfm);
  td.remove(['input', 'select', 'textarea']);
  let md = td.turndown(root.outerHTML || root.innerHTML || '');
  md = md.replace(/\n{3,}/g, '\n\n').trim();
  return { markdown: md, title, usedSelector };
}
