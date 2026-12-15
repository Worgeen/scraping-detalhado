// Tier 1: r.jina.ai. No browser and no window. Public pages only.
import { loadConfig, sleep } from './config.mjs';
import { classify, noiseRatio } from './validate.mjs';

const BASE = process.env.JINA_BASE || 'https://r.jina.ai';
let lastCall = 0;

function spacingMs() {
  const cfg = loadConfig() || {};
  return process.env.JINA_API_KEY ? cfg.jinaSpacingWithKeyMs ?? 150 : cfg.jinaSpacingMs ?? 3200;
}

async function throttle() {
  const wait = lastCall + spacingMs() - Date.now();
  if (wait > 0) await sleep(wait);
  lastCall = Date.now();
}

/**
 * One raw call. opts: selector, remove, waitFor, noCache, engine, timeout (s).
 * Returns {http, title, finalUrl, content, warning, tokens, error}.
 */
export async function jinaRaw(url, opts = {}) {
  await throttle();
  const headers = { Accept: 'application/json' };
  if (process.env.JINA_API_KEY) headers.Authorization = `Bearer ${process.env.JINA_API_KEY}`;
  if (opts.selector) headers['X-Target-Selector'] = opts.selector;
  if (opts.remove) headers['X-Remove-Selector'] = opts.remove;
  if (opts.waitFor) headers['X-Wait-For-Selector'] = opts.waitFor;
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
      content: d.content || '',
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

/**
 * Jina with the retry rules found in testing:
 * - 429: wait 60 s, try once more.
 * - error or wall: try once more WITHOUT cache (a retry with cache returns the same old copy).
 * - noisy output (framework JSON dumps): try once more with a main-content selector.
 * Returns {status, reason, words, notes, title, finalUrl, content, tokens}.
 */
export async function jinaFetch(url, opts = {}) {
  let r = await jinaRaw(url, opts);
  if (r.http === 429) {
    await sleep(Number(process.env.JINA_429_WAIT_MS || 60000));
    r = await jinaRaw(url, opts);
  }
  if (r.error || !r.content) {
    const again = await jinaRaw(url, { ...opts, noCache: true });
    if (!again.error && again.content) r = again;
  }
  if (r.error && !r.content) {
    return { status: 'error', reason: `jina ${r.http}: ${r.error}`.slice(0, 160), words: 0, notes: [], ...r };
  }
  let v = classify({ url, ...r });
  if (v.status !== 'ok' && !opts.noCache) {
    const again = await jinaRaw(url, { ...opts, noCache: true });
    if (!again.error && again.content) {
      const v2 = classify({ url, ...again });
      if (v2.status === 'ok') {
        r = again;
        v = v2;
      }
    }
  }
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
