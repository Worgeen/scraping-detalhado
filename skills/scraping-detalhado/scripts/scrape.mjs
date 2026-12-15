#!/usr/bin/env node
// Main pipeline.
// With a Zyte key:    Scrapy through Zyte API -> Jina. This computer sends no request to the sites.
// Without a Zyte key: Jina -> headless Chrome on this computer.
// The user's visible Chrome is used by the agent with the Playwright MCP, never by this script.
//
// Usage:
//   node scrape.mjs --out <folder> [--urls-file list.txt] [--max-usd 0.50] <url> [<url> ...]
//   node scrape.mjs --out <folder> --site <start url> [--max-pages 100] [--max-usd 0.50]
//   node scrape.mjs --out <folder> --local [--tabs N] [--scrolls N] [--expand] [--lang pt] <url> ...
//   Also: --no-browser (never open Chrome), --no-zyte (do not use the Zyte key).
//
// Prints one short JSON line per URL, then one SUMMARY line. Page text goes to files only.
import { parseArgs, readUrlList, SetupError } from './lib/config.mjs';
import { jinaFetch, isPdf } from './lib/jina.mjs';
import { openContext, fetchPage, tabLimit } from './lib/browser.mjs';
import { isYouTubeVideo, youtubeTranscript, fmtDuration } from './lib/youtube.mjs';
import { videoCandidates as listVideos } from './lib/videos.mjs';
import { hasText } from './lib/completeness.mjs';
import { hostOf, isRefused, noRequest, perSite, politeWait, refuse, STOPPED } from './lib/local.mjs';
import { zytePhase, zyteReady } from './lib/scrapy.mjs';
import { creditInfo } from './lib/credit.mjs';
import { savePage, report, writeReportMd } from './lib/out.mjs';

const args = parseArgs(process.argv.slice(2), ['expand', 'no-browser', 'no-zyte', 'local']);
const outDir = args.out;
const urls = [...new Set(args.site ? [args.site] : readUrlList(args))];
const number = (name, fallback) => (args[name] === undefined ? fallback : Number(args[name]));
const maxPages = number('max-pages', 100);
const maxUsd = number('max-usd', 0.5);
if (!outDir || !urls.length || !(maxPages > 0) || !(maxUsd >= 0)) {
  console.error('Usage: node scrape.mjs --out <folder> [--site] <url> [<url> ...]');
  process.exit(1);
}
const local = !!args.local; // the user allowed this computer for these pages
if (local && args['no-browser']) {
  console.error('--local reads the pages with the headless browser: do not use it with --no-browser.');
  process.exit(1);
}
const useZyte = !local && !args['no-zyte'] && zyteReady();
if (args.site && !useZyte) {
  console.error('ZYTE_NOT_READY: --site needs Scrapy and a Zyte key. See references/zyte-key.md.');
  process.exit(2);
}

const VIDEO_HOSTS = /(^|\.)(instagram\.com|tiktok\.com|x\.com|twitter\.com|facebook\.com|vimeo\.com|kwai\.com)$/;
const NEXT = { login: 'ask-login', blocked: 'try-visible-chrome', empty: 'try-visible-chrome', error: 'try-visible-chrome', paywall: 'paywall', 'not-found': 'none' };

const results = [];
function done(row) {
  results.push(row);
  report(outDir, row);
}

// The headless browser opens only when a page needs it, and one time for the whole job.
let ctxPromise = null;
const browser = () => (ctxPromise ??= openContext({ headed: false }));
/** Free repair for pages that Jina read with losses and that a plain download cannot show. */
async function render(url) {
  try {
    await politeWait(url);
    const r = await fetchPage(await browser(), url, { scrolls: args.scrolls });
    if (r.status === 'blocked') refuse(url);
    return hasText(r.status) || r.status === 'not-found' ? r.converted : null;
  } catch {
    return null;
  }
}

const forJina = []; // {url, why}
const forBrowser = []; // {url, before}
const youtube = [];
const forZyte = [];
for (const url of urls) {
  const never = noRequest(url);
  if (never) done({ url, ...never });
  else if (isYouTubeVideo(url)) youtube.push(url);
  else if (isPdf(url)) forJina.push({ url });
  else if (local) forBrowser.push({ url });
  else (useZyte ? forZyte : forJina).push(useZyte ? url : { url });
}

// Phase 1: Scrapy through Zyte API.
let zyte;
let site;
if (forZyte.length) {
  const finish = (url, r, method) => {
    if (hasText(r.status)) done(savePage(outDir, url, r, method));
    else done({ url, status: r.status, method, reason: r.reason, next: r.next || NEXT[r.status] });
  };
  const z = await zytePhase({ urls: forZyte, site: !!args.site, maxPages, maxUsd, finish });
  forJina.push(...z.rest);
  site = z.site;
  zyte = { requests: z.requests, maxCostUsd: Number(z.maxCostUsd.toFixed(4)), problem: z.problem, credit: creditInfo() };
}

// Phase 2: Jina, one call at a time (rate limit). With Zyte, a site that refused gets no request by another way.
for (const { url, why } of forJina) {
  if (useZyte && isRefused(url)) {
    done({ url, ...STOPPED });
    continue;
  }
  const r = await jinaFetch(url, useZyte ? { local: false } : { render: args['no-browser'] ? undefined : render });
  if (useZyte && r.status === 'blocked') refuse(url);
  const before = `${why ? `zyte: ${why}; ` : ''}jina: ${r.status}: ${r.reason}`;
  if (hasText(r.status)) done(savePage(outDir, url, r, 'jina'));
  else if (isPdf(url)) done({ url, status: r.status, method: 'jina', reason: r.reason, next: 'none' });
  else if (r.status === 'not-found' || args['no-browser']) done({ url, status: r.status, method: 'jina', reason: r.reason, next: NEXT[r.status] });
  else if (useZyte) done({ url, status: r.status, method: 'jina', reason: before, next: ['login', 'paywall', 'blocked'].includes(r.status) ? NEXT[r.status] : 'ask-local' });
  else forBrowser.push({ url, before });
}

// Phase 3: headless Chrome on this computer. With a Zyte key it needs --local: the user's own IP address is visible.
if (useZyte || args['no-browser']) {
  for (const url of youtube) done({ url, status: 'blocked', method: 'youtube', reason: 'YouTube needs a browser on this computer', next: 'ask-local' });
} else if (forBrowser.length || youtube.length) {
  let ctx;
  try {
    ctx = await browser();
  } catch (e) {
    const msg = e instanceof SetupError ? e.message : String(e.message || e).split('\n')[0];
    for (const it of forBrowser) done({ url: it.url, status: 'error', method: 'browser-headless', reason: msg, next: 'try-visible-chrome' });
    for (const url of youtube) done({ url, status: 'error', method: 'youtube', reason: msg, next: 'try-visible-chrome' });
    ctx = null;
  }
  if (ctx) {
    const why = (it) => (it.before ? ` (${it.before})` : '');
    const stopped = (it) => done({ url: it.url, ...STOPPED, reason: `${STOPPED.reason}${why(it)}` });
    const readPage = async (it) => {
      const r = await fetchPage(ctx, it.url, { scrolls: args.scrolls, expand: !!args.expand });
      const videos = (r.videos || []).filter((v) => v.duration);
      const videoNote = videos.length && VIDEO_HOSTS.test(hostOf(it.url)) ? videos.map((v) => fmtDuration(v.duration)) : undefined;
      if (hasText(r.status)) done({ ...savePage(outDir, it.url, r, 'browser-headless'), videos: videoNote });
      else done({ url: it.url, status: r.status, method: 'browser-headless', reason: `${r.reason}${why(it)}`, next: NEXT[r.status] });
      return r.status;
    };
    // One video at a time: each one plays muted while its captions load.
    const readVideo = async ({ url }) => {
      const r = await youtubeTranscript(ctx, url, { lang: args.lang });
      if (r.status === 'ok') {
        const duration = fmtDuration(r.durationSec);
        done({ ...savePage(outDir, url, r, 'youtube-captions', { duration, language: r.language }), duration });
      } else if (r.status === 'no-captions')
        done({ url, status: 'no-captions', method: 'youtube', title: r.title, duration: fmtDuration(r.durationSec), next: 'video-learn' });
      else done({ url, status: r.status, method: 'youtube', title: r.title, duration: r.durationSec ? fmtDuration(r.durationSec) : undefined, reason: r.reason, next: 'try-visible-chrome' });
      return r.status;
    };
    await perSite(forBrowser, tabLimit(args.tabs), readPage, stopped);
    await perSite(youtube.map((url) => ({ url })), 1, readVideo, stopped);
  }
}
if (ctxPromise) await ctxPromise.then((ctx) => ctx.close()).catch(() => {});

const md = writeReportMd(outDir);
const counts = {};
for (const r of results) counts[r.status] = (counts[r.status] || 0) + 1;
const partial = results.filter((r) => r.status === 'partial').map((r) => ({ url: r.url, reason: r.reason, missing: r.missing, file: r.file }));
const needsUser = results.filter((r) => r.next && r.next !== 'none').map((r) => ({ url: r.url, status: r.status, next: r.next }));
const videoCandidates = listVideos(results);
const failedForGood = results.filter((r) => r.next === 'none').map((r) => r.url);
console.log('SUMMARY ' + JSON.stringify({ counts, zyte, site, partial, needsUser, videoCandidates, report: md && md.file, failedForGood }));
