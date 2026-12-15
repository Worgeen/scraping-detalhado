// Compare the source HTML with the final Markdown, so a page that lost content is never "ok".
// It looks at the items that tools drop most: code blocks, tables and headings.

const MENU = 'nav, footer, [role="navigation"], [role="contentinfo"]';
const COOKIE = '[id*="cookie" i], [class*="cookie" i], [id*="consent" i], [class*="consent" i]';
const ARTICLE = 'main, article, [role="main"]';
const length = (el) => norm(el.textContent).length;

/**
 * true for a cookie or consent banner. The name alone is not enough: an article can be about cookies, and the
 * body or a wrapper of the whole page can have a class like "cookies-not-set". When the page has no article
 * outside the element, an element with more than half of the text is the page, not a banner.
 */
function isBanner(el, root, hasArticle) {
  if (!el.matches(COOKIE) || /^(HTML|BODY|H[1-6])$/.test(el.nodeName)) return false;
  if (el.contains(root) || el.querySelector(ARTICLE) || el.closest(ARTICLE)) return false;
  if (root.nodeName !== 'BODY' && root.contains(el)) return false;
  return hasArticle || length(el) < length(root) / 2;
}

/** The menus, footers and cookie banners of a page: not content. root = the element with the content. */
export function chromeOf(doc, root) {
  const hasArticle = Array.from(doc.querySelectorAll(ARTICLE)).some((el) => length(el) > 300);
  return Array.from(doc.querySelectorAll(`${MENU}, ${COOKIE}`)).filter((el) => el.matches(MENU) || isBanner(el, root, hasArticle));
}

// Letters and digits only: Markdown escapes, links and spaces do not matter.
export const norm = (s) => (s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
// A link address can hold one level of parentheses: [Atx](https://x.test/Atx_(language) "Atx (language)").
export const withoutUrls = (md) => md.replace(/\]\((?:[^()\n]|\([^()\n]*\))*\)/g, ']');
export const short = (s) => (s || '').replace(/\s+/g, ' ').trim().slice(0, 60);

export const isLineNumbers = (s) => /^[\d\s]+$/.test(s || '') && /\n/.test((s || '').trim());

/**
 * Items that the Markdown must have. Call it BEFORE the converter removes anything.
 * Code and tables count in the whole page (scoped: only in root). Headings count only in root,
 * because headings outside the main part are usually "Related" or "Comments".
 */
export function expectedItems(doc, root, { scoped = false } = {}) {
  const area = scoped ? root : doc.body || root;
  const chrome = new Set(chromeOf(doc, root));
  const inChrome = (el) => {
    for (let e = el; e; e = e.parentNode) if (chrome.has(e)) return true;
    return false;
  };
  const content = (el) => !inChrome(el) && (root.contains(el) || !el.closest('aside, header'));
  const code = Array.from(area.querySelectorAll('pre'))
    .filter((el) => content(el) && norm(el.textContent) && !isLineNumbers(el.textContent))
    .map((el) => el.textContent);
  const tables = Array.from(area.querySelectorAll('table'))
    .filter((el) => content(el) && norm(el.textContent) && !el.querySelector('table, pre'))
    .map((el) => Array.from(el.querySelectorAll('th, td, caption')).map((c) => c.textContent).find(norm) || el.textContent);
  const headings = Array.from(root.querySelectorAll('h1, h2, h3, h4, h5, h6'))
    .filter((el) => content(el) && !el.closest('aside, table, pre') && norm(el.textContent))
    .map((el) => el.textContent);
  return { code, tables, headings };
}

/** Split Markdown into fenced code blocks, heading texts and the number of tables. */
export function markdownItems(md) {
  const code = [];
  const headings = [];
  let tables = 0;
  let fence = null;
  let prev = '';
  let buf = [];
  for (const line of md.split('\n')) {
    const bare = line.replace(/^[\s>]*(?:(?:[-*+]|\d+\.)\s+)?[\s>]*/, '');
    if (fence) {
      if (bare.startsWith(fence) && !bare.replace(/`/g, '').trim()) {
        code.push(buf.join('\n'));
        fence = null;
      } else buf.push(line);
      continue;
    }
    const before = prev;
    prev = bare;
    const open = bare.match(/^(`{3,})[^`]*$/);
    if (open) {
      fence = open[1];
      buf = [];
    } else if (/^#{1,6}\s/.test(bare)) headings.push(withoutUrls(bare));
    else if (/^(=+|-{2,})\s*$/.test(bare) && before.trim() && !before.startsWith('|')) headings.push(withoutUrls(before));
    else if (/^\|(\s*:?-{3,}:?\s*\|)+\s*$/.test(bare)) tables++;
    tables += (line.match(/<table[\s>]/gi) || []).length;
  }
  // Tables with code stay as HTML.
  for (const [, inner] of md.matchAll(/<pre[^>]*>([\s\S]*?)<\/pre>/gi)) code.push(inner.replace(/<[^>]*>|&#?\w+;/g, ''));
  return { code, headings, tables };
}

/** Returns [{type: 'code'|'table'|'heading', text}] for each expected item that is not in the Markdown. */
export function findMissing(expected, md) {
  const got = markdownItems(md);
  const missing = [];
  const take = (type, wanted, pool) => {
    for (const w of wanted) {
      const i = pool.findIndex((p) => p.includes(norm(w)));
      if (i < 0) missing.push({ type, text: short(w) });
      else pool.splice(i, 1);
    }
  };
  take('code', expected.code, got.code.map(norm));
  const all = norm(withoutUrls(md).replace(/<[^>]*>|&#?\w+;/g, ''));
  const lost = expected.tables.filter((t) => !all.includes(norm(t)));
  for (const t of lost) missing.push({ type: 'table', text: short(t) });
  // The text is there, but fewer tables than expected: the rest became plain text.
  for (const t of expected.tables.filter((x) => !lost.includes(x)).slice(got.tables)) missing.push({ type: 'table', text: short(t) });
  take('heading', expected.headings, got.headings.map(norm));
  return missing;
}

const NAMES = { code: 'code block', table: 'table', heading: 'heading' };
/** For example "1 code block, 2 tables". */
export function describeMissing(missing) {
  return Object.keys(NAMES)
    .map((t) => [missing.filter((m) => m.type === t).length, NAMES[t]])
    .filter(([n]) => n)
    .map(([n, name]) => `${n} ${name}${n > 1 ? 's' : ''}`)
    .join(', ');
}

/** A page that is "ok" but lost items becomes "partial". Other statuses do not change. */
export function applyCompleteness(v, missing = []) {
  if (v.status !== 'ok' || !missing.length) return v;
  return { ...v, status: 'partial', reason: `missing ${describeMissing(missing)}`, missing };
}

/** Both statuses have text on disk. */
export const hasText = (status) => status === 'ok' || status === 'partial';
