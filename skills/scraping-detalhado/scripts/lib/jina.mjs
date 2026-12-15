// Tier 1: r.jina.ai. No browser and no window. Public pages only.
import { jinaKey, loadConfig, sleep } from './config.mjs';
import { classify, countWords, noiseRatio } from './validate.mjs';
import { converterReady, htmlItems, htmlToMarkdown } from './convert.mjs';
import { applyCompleteness, describeMissing, findMissing, markdownItems, norm, short, withoutUrls } from './completeness.mjs';
import { isRefused, politeWait, refuse } from './local.mjs';

const BASE = process.env.JINA_BASE || 'https://r.jina.ai';
let lastCall = 0;

function spacingMs() {
  const cfg = loadConfig() || {};
  return jinaKey() ? cfg.jinaSpacingWithKeyMs ?? 150 : cfg.jinaSpacingMs ?? 3200;
}

async function throttle() {
  const wait = lastCall + spacingMs() - Date.now();
  if (wait > 0) await sleep(wait);
  lastCall = Date.now();
}

/**
 * One raw call. opts: selector, remove, waitFor, noCache, engine, timeout (s), html (true = ask for HTML).
 * Returns {http, title, finalUrl, content, warning, tokens, error}. With html: true, content is HTML.
 */
export async function jinaRaw(url, opts = {}) {
  await throttle();
  const headers = { Accept: 'application/json' };
  if (jinaKey()) headers.Authorization = `Bearer ${jinaKey()}`;
  if (opts.selector) headers['X-Target-Selector'] = opts.selector;
  if (opts.remove) headers['X-Remove-Selector'] = opts.remove;
  if (opts.waitFor) headers['X-Wait-For-Selector'] = opts.waitFor;
  if (opts.html) headers['X-Return-Format'] = 'html';
  if (opts.noCache) headers['X-No-Cache'] = 'true';
  if (opts.engine) headers['X-Engine'] = opts.engine;
  if (opts.timeout) headers['X-Timeout'] = String(opts.timeout);
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ((opts.timeout || 60) + 30) * 1000);
  try {
    const res = await fetch(`${BASE}/${url}`, { headers, signal: ac.signal });
    const text = await res.text();
    let j = null;
    try {
      j = JSON.parse(text);
    } catch {}
    const d = (j && j.data) || {};
    return {
      http: res.status,
      title: d.title || '',
      finalUrl: d.url || url,
      content: (opts.html ? d.html : d.content) || '',
      warning: d.warning || '',
      tokens: Number(res.headers.get('x-usage-tokens')) || undefined,
      error: res.ok ? null : (j && (j.readableMessage || j.message)) || text.slice(0, 200),
    };
  } catch (e) {
    return { http: 0, content: '', error: String(e.message || e) };
  } finally {
    clearTimeout(timer);
  }
}

/** Raw call with the 429 rule: wait 60 s, try once more. */
async function jinaCall(url, opts) {
  const r = await jinaRaw(url, opts);
  if (r.http !== 429) return r;
  await sleep(Number(process.env.JINA_429_WAIT_MS || 60000));
  return jinaRaw(url, opts);
}

export const isPdf = (u) => /\.pdf($|[?#])/i.test(u) || /arxiv\.org\/pdf\//i.test(u);

const GONE = /returned error (404|410)\b/i;
const NOT_COMPARED = 'completeness not compared: no HTML for this page';
// Not content (the converter drops them too). Without them the HTML costs about half of the tokens.
const HTML_REMOVE = 'script, style, noscript, svg, iframe, link, nav, footer';
// Simple selectors only: Jina refuses :is() and splits the list at the commas.
const HEADINGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
const ITEMS = ['pre', 'table', ...HEADINGS.map((h) => `main ${h}`), ...HEADINGS.map((h) => `article ${h}`)].join(', ');

/**
 * Download the page itself, without Jina: no tokens. It stays in memory, nothing goes to disk.
 * Returns null when the site refuses, or when the HTML is only a shell that JavaScript fills.
 * The site sees the IP address of this computer, so the rules of local.mjs apply.
 */
async function directHtml(url, mdWords) {
  if (isRefused(url)) return null;
  await politeWait(url);
  try {
    const res = await fetch(url, {
      headers: { Accept: 'text/html', 'User-Agent': 'Mozilla/5.0 (compatible; scraping-detalhado)' },
      signal: AbortSignal.timeout(20000),
    });
    if ([403, 429, 503].includes(res.status)) refuse(url);
    if (!/html/i.test(res.headers.get('content-type') || '')) return null;
    const page = htmlToMarkdown(await res.text(), { url: res.url || url });
    return countWords(page.pageText) >= mdWords * 0.25 ? page : null;
  } catch {
    refuse(url); // no connection or no answer: do not insist
    return null;
  }
}

/** The page from Jina as HTML, converted here. It costs more tokens than the Markdown. */
async function jinaHtml(url, opts) {
  const r = await jinaCall(url, { ...opts, html: true, remove: [HTML_REMOVE, opts.remove].filter(Boolean).join(', ') });
  return r.error || !r.content ? null : { ...htmlToMarkdown(r.content, { url: r.finalUrl }), tokens: r.tokens };
}

/**
 * Jina's own Markdown, with the retry rules found in testing:
 * - error or wall: try once more WITHOUT cache (a retry with cache returns the same old copy).
 * - noisy output (framework JSON dumps): try once more with a main-content selector.
 */
async function viaMarkdown(url, opts) {
  let r = await jinaCall(url, opts);
  let v = classify({ url, ...r });
  if ((r.error || v.status !== 'ok') && !opts.noCache) {
    const again = await jinaRaw(url, { ...opts, noCache: true });
    if (!again.error && again.content) {
      const v2 = classify({ url, ...again });
      if (r.error || !r.content || v2.status === 'ok') {
        r = again;
        v = v2;
      }
    }
  }
  if (r.error && !r.content) return { ...r, status: 'error', reason: `jina ${r.http}: ${r.error}`.slice(0, 160), words: 0, notes: [] };
  if (v.status === 'ok' && !opts.selector && noiseRatio(r.content) > 0.3) {
    const lean = await jinaRaw(url, { ...opts, selector: 'main, article, [role="main"]', remove: 'script, style, nav, footer' });
    const v3 = lean.content ? classify({ url, ...lean }) : null;
    if (v3 && v3.status === 'ok' && v3.words > 50) {
      r = lean;
      v = { ...v3, notes: [...v3.notes, 'used main-content selector to drop noise'] };
    }
  }
  return { ...v, title: r.title, finalUrl: r.finalUrl, content: r.content, tokens: r.tokens, warning: r.warning };
}

/**
 * false when the direct download has only a part of the page: then it can show that something is
 * missing, but it must not replace the text. Menus count as present: the Markdown can have them.
 */
function coversMarkdown(page, md) {
  const { headings } = markdownItems(md.content);
  const absent = headings.filter((h) => !norm(page.pageText).includes(norm(h))).length;
  return absent <= Math.max(3, headings.length * 0.25);
}

/**
 * true when the page version lost more than a quarter of the text lines of the Markdown.
 * Menus do not count, and lines of less than 4 words do not count.
 */
function losesText(page, md) {
  const text = norm(withoutUrls(page.markdown));
  const menus = norm(page.menuText);
  let all = 0;
  let gone = 0;
  for (const line of md.content.split('\n')) {
    const clean = withoutUrls(line.replace(/!\[[^\]]*\]\([^)]*\)/g, ''));
    const n = countWords(clean);
    const start = norm(clean).slice(0, 60);
    if (n < 4 || noiseRatio(line) > 0 || menus.includes(start)) continue;
    all += n;
    if (!text.includes(start)) gone += n;
  }
  return gone > all * 0.25;
}

/** Code blocks of the Markdown whose text is nowhere in the page. */
function codeOnlyIn(md, page) {
  const text = norm(page.markdown);
  return markdownItems(md.content).code.filter((c) => !text.includes(norm(c))).map((c) => ({ type: 'code', text: short(c) }));
}

/**
 * Find what Jina's Markdown lost, with the cheapest source that works, and repair it:
 * 1. the page itself (free); 2. the headless browser (free: opts.render, given by scrape.mjs);
 * 3. Jina again: first only the code, tables and headings, then the full HTML (costs many tokens).
 */
async function repair(url, md, opts) {
  const plain = !opts.selector && !opts.remove && !opts.waitFor && !opts.engine;
  let tokens = md.tokens || 0;
  const local = plain && opts.local !== false;
  const direct = local ? await directHtml(url, md.words) : null;
  const good = (p) => p && coversMarkdown(p, md) && !losesText(p, md);
  let page = good(direct) ? direct : null;
  if (!page && local && opts.render && !isRefused(url)) page = await opts.render(url);
  if (!page && !direct && plain) {
    const items = await jinaCall(url, { ...opts, html: true, selector: ITEMS });
    tokens += items.tokens || 0;
    if (!items.error && items.content && !findMissing(htmlItems(items.content), md.content).length) return { ...md, tokens };
  }
  if (!page) {
    page = await jinaHtml(url, opts);
    tokens += page?.tokens || 0;
  }
  if (!page) {
    const lost = direct ? findMissing(direct.expected, md.content) : [];
    return { ...applyCompleteness(md, lost), tokens, notes: direct ? md.notes : [...md.notes, NOT_COMPARED] };
  }

  // The site says 404 and the text is mostly menus: the page does not exist.
  if (GONE.test(md.warning || '')) {
    const real = classify({ url, title: md.title, content: page.markdown, warning: md.warning, words: page.mainWords });
    if (real.status === 'not-found') return { ...md, ...real, content: '', tokens };
  }
  const lost = findMissing(page.expected, md.content);
  if (!lost.length) return { ...md, tokens };
  // The Markdown can also have code that the HTML does not have. Do not lose that one.
  const onlyMd = codeOnlyIn(md, page);
  const v = classify({ url, title: md.title, content: page.markdown });
  if (v.status !== 'ok' || losesText(page, md) || page.missing.length + onlyMd.length >= lost.length) return { ...applyCompleteness(md, lost), tokens };
  const notes = [...v.notes, `repaired: the Jina Markdown lost ${describeMissing(lost)}`];
  return { ...md, ...applyCompleteness({ ...v, notes }, [...page.missing, ...onlyMd]), content: page.markdown, tokens };
}

/**
 * opts.render: async (url) => converted page or null. It opens the page in the headless browser.
 * opts.local: false = no request from this computer to the site, only to Jina.
 * Returns {status, reason, words, notes, missing, title, finalUrl, content, tokens}.
 */
export async function jinaFetch(url, opts = {}) {
  const md = await viaMarkdown(url, opts);
  if (md.status !== 'ok') return md;
  if (isPdf(url) || !converterReady()) return { ...md, notes: [...md.notes, NOT_COMPARED] };
  return repair(url, md, opts);
}
