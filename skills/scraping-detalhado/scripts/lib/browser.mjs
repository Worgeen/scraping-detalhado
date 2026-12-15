// Tier 2: Playwright with its own Chrome profile. Headless (no window) by default.
// Uses the Google Chrome that is already installed (channel "chrome"): no browser download.
// No stealth tricks: if a site blocks this browser, the skill escalates to the user's visible Chrome.
import { depsRequire, loadConfig, profileDir, SetupError } from './config.mjs';
import { htmlToMarkdown } from './convert.mjs';
import { classify } from './validate.mjs';

export async function openContext({ headed = false } = {}) {
  const { chromium } = depsRequire()('playwright-core');
  const cfg = loadConfig();
  try {
    return await chromium.launchPersistentContext(profileDir(), {
      channel: cfg.browserChannel || 'chrome',
      headless: !headed,
      viewport: headed ? null : { width: 1366, height: 900 },
      args: headed ? ['--start-maximized'] : [],
    });
  } catch (e) {
    const m = String(e.message || e);
    if (/ProcessSingleton|lock|already in use|user data directory is already/i.test(m))
      throw new SetupError('PROFILE_IN_USE: the scraping browser window is still open. Close it and run again.');
    if (/executable doesn't exist|chrome.*not found|Chromium distribution 'chrome' is not found/i.test(m))
      throw new SetupError('NO_CHROME: Google Chrome is not installed. Install Chrome or set "browserChannel" in the config.');
    throw e;
  }
}

/** Run fn over items with at most `limit` tabs open at the same time. */
export async function pool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

export function tabLimit(requested) {
  const cfg = loadConfig() || {};
  const max = cfg.maxTabs || 20;
  return Math.max(1, Math.min(Number(requested) || cfg.concurrency || 4, max));
}

const EXPAND_TEXT = /^(show more|see more|read more|load more|more|ver mais|mostrar mais|leia mais|carregar mais|expandir|expand)$/i;
const CHALLENGE_TITLE = /just a moment|attention required|checking your browser|um momento/i;
// Hosts of captcha / challenge iframes. Used only to classify the page, never to solve it.
const CHALLENGE_FRAME = /captcha-delivery\.com|hcaptcha\.com|challenges\.cloudflare\.com|arkoselabs\.com|funcaptcha\.com|px-captcha|perimeterx|recaptcha\/api2\/bframe/i;

async function settle(page) {
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  // Some challenge pages clear by themselves after a few seconds. We only wait. We never solve them.
  for (let i = 0; i < 6; i++) {
    if (!CHALLENGE_TITLE.test(await page.title().catch(() => ''))) break;
    await page.waitForTimeout(2500);
  }
}

async function scrollStep(page) {
  await page.evaluate(() => {
    const el = document.scrollingElement || document.documentElement;
    el.scrollBy(0, Math.max(window.innerHeight * 2, 1500));
  });
  await page.mouse.wheel(0, 1500).catch(() => {});
  await page.waitForTimeout(1300);
}

async function expandAll(page) {
  await page.evaluate(() => document.querySelectorAll('details:not([open])').forEach((d) => (d.open = true)));
  const handles = await page.$$('button, [role="button"], a[href="#"], summary');
  let clicks = 0;
  for (const h of handles) {
    if (clicks >= 15) break;
    const ok = await h
      .evaluate((el, src) => {
        const re = new RegExp(src, 'i');
        const t = (el.innerText || el.getAttribute('aria-label') || '').trim();
        return re.test(t) && el.getAttribute('aria-expanded') !== 'true' && el.offsetParent !== null;
      }, EXPAND_TEXT.source)
      .catch(() => false);
    if (!ok) continue;
    await h.click({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(500);
    clicks++;
  }
  return clicks;
}

/**
 * Render a page, convert it to Markdown on this computer, and classify it.
 * opts: selector, scrolls (default 3), expand (bool), collect (CSS selector for items in
 * virtualized lists: their HTML is kept across scroll steps), timeoutMs.
 */
export async function fetchPage(ctx, url, opts = {}) {
  const page = await ctx.newPage();
  try {
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: opts.timeoutMs || 45000 });
    const httpStatus = resp ? resp.status() : undefined;
    await settle(page);
    const kept = new Map();
    const collect = async () => {
      if (!opts.collect) return;
      const items = await page
        .$$eval(opts.collect, (els) => els.map((e) => [e.innerText.slice(0, 300), e.outerHTML]))
        .catch(() => []);
      for (const [k, h] of items) if (k.trim() && !kept.has(k)) kept.set(k, h);
    };
    await collect();
    const scrolls = opts.scrolls === undefined ? 3 : Number(opts.scrolls);
    for (let i = 0; i < scrolls; i++) {
      await scrollStep(page);
      await collect();
    }
    let expanded = 0;
    if (opts.expand) expanded = await expandAll(page);
    const title = await page.title().catch(() => '');
    const finalUrl = page.url();
    const videos = await page
      .$$eval('video', (vs) => vs.map((v) => ({ duration: Number.isFinite(v.duration) ? Math.round(v.duration) : null })))
      .catch(() => []);
    let html;
    if (kept.size) html = `<html><head><title>${title}</title></head><body><main>${[...kept.values()].join('\n')}</main></body></html>`;
    else if (opts.selector) {
      const frag = await page.$eval(opts.selector, (el) => el.outerHTML).catch(() => null);
      html = frag ? `<html><head><title>${title}</title></head><body>${frag}</body></html>` : await page.content();
    } else html = await page.content();
    const { markdown } = htmlToMarkdown(html, { url: finalUrl, selector: kept.size ? 'main' : opts.selector });
    const frames = await page.$$eval('iframe[src]', (fs) => fs.map((f) => f.src)).catch(() => []);
    const challengeFrame = (frames.find((s) => CHALLENGE_FRAME.test(s)) || '').split('?')[0] || undefined;
    const v = classify({ url, title, content: markdown, finalUrl, httpStatus, challengeFrame });
    const notes = [...v.notes];
    if (expanded) notes.push(`clicked ${expanded} "show more" controls`);
    if (kept.size) notes.push(`collected ${kept.size} list items while scrolling`);
    return { ...v, notes, title, finalUrl, content: markdown, videos };
  } catch (e) {
    return { status: 'error', reason: String(e.message || e).split('\n')[0].slice(0, 160), words: 0, notes: [], content: '' };
  } finally {
    await page.close().catch(() => {});
  }
}

/** List links on a page (for example all videos of a channel). Collects across scroll steps. */
export async function listLinks(ctx, url, { match = '.', scrolls = 10 } = {}) {
  const page = await ctx.newPage();
  const found = new Map();
  const grab = async () => {
    const items = await page.$$eval(
      'a[href]',
      (as, src) => {
        const re = new RegExp(src);
        const time = /^\d{1,2}:\d{2}(:\d{2})?$/;
        return as
          .filter((a) => re.test(a.href))
          .map((a) => {
            const box = a.closest('[class*="lockup" i], [class*="item" i], li, article') || a.parentElement;
            let duration = null;
            if (box) {
              const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
              while (w.nextNode()) {
                const t = w.currentNode.textContent.trim();
                if (time.test(t)) {
                  duration = t;
                  break;
                }
              }
            }
            const title = (a.getAttribute('title') || a.getAttribute('aria-label') || a.innerText || '').trim();
            return { url: a.href.split('&')[0], title: title.replace(/\s+/g, ' ').slice(0, 140), duration };
          });
      },
      match,
    );
    for (const it of items) {
      const prev = found.get(it.url);
      if (!prev || (!prev.title && it.title) || (!prev.duration && it.duration))
        found.set(it.url, { ...prev, ...Object.fromEntries(Object.entries(it).filter(([, v]) => v)) });
    }
  };
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await settle(page);
    await grab();
    for (let i = 0; i < scrolls; i++) {
      await scrollStep(page);
      await grab();
    }
    return [...found.values()];
  } finally {
    await page.close().catch(() => {});
  }
}

/** Open a VISIBLE window with the scraping profile so the user can log in. Resolves when the user closes it. */
export async function loginWindow(url) {
  const ctx = await openContext({ headed: true });
  const page = ctx.pages()[0] || (await ctx.newPage());
  await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => {});
  await new Promise((resolve) => {
    ctx.on('close', resolve);
    const b = ctx.browser();
    if (b) b.on('disconnected', resolve);
  });
}

/** Title and duration of the videos on a page, without playing them. */
export async function probeVideoPage(ctx, url) {
  const page = await ctx.newPage();
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await settle(page);
    const info = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const vs = [...document.querySelectorAll('video')];
          const done = () =>
            resolve({
              title: document.querySelector('meta[property="og:title"]')?.content || document.title,
              durations: vs.map((v) => (Number.isFinite(v.duration) ? Math.round(v.duration) : null)),
            });
          if (!vs.length || vs.every((v) => v.readyState >= 1)) return done();
          vs.forEach((v) => v.addEventListener('loadedmetadata', () => vs.every((x) => x.readyState >= 1) && done()));
          setTimeout(done, 8000);
        }),
    );
    return { url, title: info.title, durationSec: info.durations.find((d) => d) ?? null, videos: info.durations.length };
  } catch (e) {
    return { url, error: String(e.message || e).split('\n')[0] };
  } finally {
    await page.close().catch(() => {});
  }
}
