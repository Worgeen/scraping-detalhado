// Tier 1 when the user has a Zyte key: Scrapy fetches the pages through Zyte API, this computer converts them.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadConfig, venvPython, zyteKey } from './config.mjs';
import { converterReady, htmlToMarkdown } from './convert.mjs';
import { classify } from './validate.mjs';
import { applyCompleteness, hasText } from './completeness.mjs';
import { addUsage } from './credit.mjs';
import { isRefused, refuse, STOPPED } from './local.mjs';

const SCRIPT = fileURLToPath(new URL('../scrapy_fetch.py', import.meta.url));
// The highest price in the Zyte price list, per request. The real price depends on the site and is usually lower.
export const MAX_USD = { http: 0.00127, browser: 0.01608 };
const PROBLEMS = [
  [/suspended/, 'the Zyte account is suspended: the free credit ended or the spending limit was reached'],
  [/./, 'Zyte did not accept the key: check it with zyte.mjs test'],
];

export const zyteReady = () => !!zyteKey() && fs.existsSync(venvPython() || '') && converterReady();

/**
 * Run one Scrapy job. onPage gets each page, onPaid is called for each request that costs money: at once, so
 * that the count is right also when Scrapy or this script stops. Returns {notVisited, links, crash}.
 */
async function runScrapy(job, onPage, onPaid) {
  const key = zyteKey();
  const child = spawn(venvPython(), ['-I', SCRIPT], {
    env: { ...process.env, ZYTE_API_KEY: key, TLDEXTRACT_CACHE: path.join(loadConfig().depsDir, 'tldextract') },
    windowsHide: true,
  });
  let stderr = '';
  child.stderr.on('data', (d) => (stderr = (stderr + d).slice(-4000)));
  child.stdin.on('error', () => {});
  child.stdin.end(JSON.stringify(job));
  const closed = new Promise((resolve) => {
    child.on('error', (e) => resolve(String(e.message)));
    child.on('close', (code) => resolve(code ? `exit code ${code}` : ''));
  });
  let end = null;
  for await (const line of readline.createInterface({ input: child.stdout })) {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue; // half a line: Scrapy crashed while it was writing
    }
    if (row.end) end = row.end;
    else if (row.paid) onPaid();
    else onPage(row);
  }
  const failed = await closed;
  if (end) return end;
  const last = stderr.split('\n').filter((l) => l.trim()).pop() || failed;
  return { notVisited: 0, links: 0, crash: `Scrapy stopped: ${last.replaceAll(key, '[key]').slice(0, 200)}` };
}

/** The same checks as the other tiers: is it real content, and did the conversion lose something? */
function convert(url, row) {
  const page = htmlToMarkdown(row.html, { url: row.finalUrl });
  const r = { url, title: page.title, content: page.markdown, finalUrl: row.finalUrl, httpStatus: row.httpStatus, words: page.mainWords };
  return { ...applyCompleteness(classify(r), page.missing), title: page.title, finalUrl: row.finalUrl, content: page.markdown };
}

const WANTS_JS = /(enable|requires?|turn on|ative|habilite|necess[aá]rio)\b.{0,20}\bjavascript/i;
const needsBrowser = (r) => ['empty', 'partial'].includes(r.status) || (r.status === 'ok' && r.words < 400 && WANTS_JS.test(r.content));

/** The browser version wins only when it is more complete and did not lose text. */
function better(simple, browser) {
  if (!hasText(simple.status)) return browser;
  if (!hasText(browser.status)) return simple;
  const lost = (r) => r.missing?.length || 0;
  return browser.words >= simple.words * 0.75 && (lost(browser) < lost(simple) || WANTS_JS.test(simple.content)) ? browser : simple;
}

/**
 * Read pages with Scrapy + Zyte: simple requests first, then the Zyte browser for pages that came empty or partial.
 * urls: the pages, or the start address when site is true. finish(url, r, method): called one time for each page
 * that is decided. r has a status, and "next" when there is no text.
 * Returns {rest: [{url, why}] (pages for Jina), requests, maxCostUsd, problem, site}.
 */
export async function zytePhase({ urls, site = false, maxPages = 100, maxUsd = 0.5, finish }) {
  const delay = loadConfig().zyteDelay ?? 1;
  const out = { rest: [], requests: 0, maxCostUsd: 0, problem: undefined, site: undefined };
  const decided = new Set();
  const decide = (url, r, method = 'scrapy-zyte') => {
    decided.add(url);
    finish(url, r, method);
  };
  const toJina = (url, why) => {
    decided.add(url);
    out.rest.push({ url, why });
  };
  const run = async (list, browser, asSite, onPage) => {
    const price = browser ? MAX_USD.browser : MAX_USD.http;
    const maxRequests = Math.floor((maxUsd - out.maxCostUsd) / price + 1e-9);
    if (maxRequests < (asSite ? 2 : 1)) return null;
    const onPaid = () => {
      out.requests++;
      out.maxCostUsd += price;
      addUsage({ requests: 1, usd: price });
    };
    const end = await runScrapy({ urls: list, site: asSite, browser, maxRequests, maxPages, delay }, onPage, onPaid);
    if (end.crash) out.problem ??= end.crash;
    return end;
  };
  const limit = { status: 'not-fetched', reason: `the spending limit of US$ ${maxUsd} was reached`, next: 'ask-budget' };
  const retry = new Map(); // url -> result of the simple request
  let noRobots = 0;

  /** Rows without HTML. Returns true when the row was handled here. */
  const noPage = (row, keep) => {
    if (!row.kind) return false;
    if (row.kind === 'refused') refuse(row.url);
    if (keep) decide(row.url, keep);
    else if (row.kind === 'budget') decide(row.url, limit);
    else if (row.kind === 'refused') decide(row.url, { status: 'blocked', reason: row.detail, next: 'try-visible-chrome' });
    else if (row.kind === 'robots' && site && !urls.includes(row.url)) noRobots++, decided.add(row.url);
    else if (row.kind === 'robots') decide(row.url, { status: 'blocked', reason: row.detail, next: 'none' });
    else toJina(row.url, row.detail);
    if (row.kind === 'account') out.problem = PROBLEMS.find(([re]) => re.test(row.detail))[1];
    return true;
  };
  const read = (row) => {
    const r = convert(row.url, row);
    if (r.status === 'blocked') refuse(row.url);
    return r;
  };
  const simple = (row) => {
    if (noPage(row)) return;
    const r = read(row);
    if (needsBrowser(r)) retry.set(row.url, r);
    else decide(row.url, r);
  };
  const withBrowser = (row) => {
    const before = retry.get(row.url);
    const keep = before && hasText(before.status) ? before : undefined;
    if (noPage(row, keep)) return;
    const now = read(row);
    const r = before ? better(before, now) : now;
    if (r.status === 'empty') toJina(row.url, 'empty also in the Zyte browser');
    else decide(row.url, r, r === now ? 'scrapy-zyte-browser' : 'scrapy-zyte');
  };

  let end = await run(urls, false, site, simple);
  // A start page that JavaScript fills has no links: crawl again with the browser.
  if (site && end && !end.links && retry.has(urls[0]) && !isRefused(urls[0])) end = (await run(urls, true, true, withBrowser)) || end;
  const left = [...retry.keys()].filter((u) => !decided.has(u) && !isRefused(u));
  if (left.length && !out.problem) await run(left, true, false, withBrowser);

  for (const url of retry.keys()) {
    if (decided.has(url)) continue;
    const r = retry.get(url);
    if (hasText(r.status)) decide(url, r);
    else if (isRefused(url)) decide(url, STOPPED);
    else if (out.problem) toJina(url, out.problem);
    else decide(url, limit);
  }
  for (const url of urls) {
    if (decided.has(url)) continue;
    if (end || out.problem) toJina(url, out.problem || 'no answer from Scrapy');
    else decide(url, limit);
  }
  if (site) out.site = { start: urls[0], linksNotVisited: end?.notVisited || 0, notAllowedByRobots: noRobots };
  return out;
}
