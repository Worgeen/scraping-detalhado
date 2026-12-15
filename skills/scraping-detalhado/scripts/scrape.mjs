#!/usr/bin/env node
// Main pipeline: tier 1 (Jina, no window) -> tier 2 (headless Chrome, no window).
// Tier 3 (the user's visible Chrome) is done by the agent with the Playwright MCP, never by this script.
//
// Usage:
//   node scrape.mjs --out <folder> [--urls-file list.txt] [--tabs N] [--scrolls N] [--expand]
//                   [--lang pt] [--no-browser] <url> [<url> ...]
//
// Prints one short JSON line per URL, then one SUMMARY line. Page text goes to files only.
import { parseArgs, readUrlList, SetupError } from './lib/config.mjs';
import { jinaFetch } from './lib/jina.mjs';
import { openContext, fetchPage, pool, tabLimit } from './lib/browser.mjs';
import { isYouTubeVideo, youtubeTranscript, fmtDuration } from './lib/youtube.mjs';
import { videoCandidates as listVideos } from './lib/videos.mjs';
import { saveMarkdown, report, writeReportMd } from './lib/out.mjs';

const args = parseArgs(process.argv.slice(2), ['expand', 'no-browser']);
const outDir = args.out;
const urls = [...new Set(readUrlList(args))];
if (!outDir || !urls.length) {
  console.error('Usage: node scrape.mjs --out <folder> <url> [<url> ...]');
  process.exit(1);
}

const isPdf = (u) => /\.pdf($|[?#])/i.test(u) || /arxiv\.org\/pdf\//i.test(u);
const VIDEO_HOSTS = /(^|\.)(instagram\.com|tiktok\.com|x\.com|twitter\.com|facebook\.com|vimeo\.com|kwai\.com)$/;
const NEXT = { login: 'ask-login', blocked: 'try-visible-chrome', empty: 'try-visible-chrome', error: 'try-visible-chrome', paywall: 'paywall' };

function save(url, r, method, extra = {}) {
  const meta = {
    source_url: url,
    final_url: r.finalUrl && r.finalUrl !== url ? r.finalUrl : undefined,
    title: r.title || '',
    fetched_at: new Date().toISOString(),
    method,
    words: r.words,
    notes: r.notes,
    ...extra,
  };
  return saveMarkdown(outDir, meta, r.content);
}

const results = [];
function done(row) {
  results.push(row);
  report(outDir, row);
}

// Phase 1: Jina, one call at a time (rate limit).
const forBrowser = [];
const youtube = [];
for (const url of urls) {
  if (isYouTubeVideo(url)) {
    youtube.push(url);
    continue;
  }
  const r = await jinaFetch(url);
  if (r.status === 'ok') {
    const file = save(url, r, 'jina');
    done({ url, status: 'ok', method: 'jina', words: r.words, title: r.title, file, notes: r.notes.length ? r.notes : undefined });
  } else if (isPdf(url) || args['no-browser']) {
    done({ url, status: r.status, method: 'jina', reason: r.reason, next: isPdf(url) ? 'none' : NEXT[r.status] });
  } else forBrowser.push({ url, jina: `${r.status}: ${r.reason}` });
}

// Phase 2: headless Chrome for what Jina could not read, plus YouTube.
if (!args['no-browser'] && (forBrowser.length || youtube.length)) {
  let ctx;
  try {
    ctx = await openContext({ headed: false });
  } catch (e) {
    const msg = e instanceof SetupError ? e.message : String(e.message || e).split('\n')[0];
    for (const it of forBrowser) done({ url: it.url, status: 'error', method: 'browser-headless', reason: msg, next: 'try-visible-chrome' });
    for (const url of youtube) done({ url, status: 'error', method: 'youtube', reason: msg, next: 'try-visible-chrome' });
    ctx = null;
  }
  if (ctx) {
    const limit = tabLimit(args.tabs);
    await pool(forBrowser, limit, async (it) => {
      const r = await fetchPage(ctx, it.url, { scrolls: args.scrolls, expand: !!args.expand });
      const host = new URL(it.url).hostname.replace(/^www\./, '');
      const videos = (r.videos || []).filter((v) => v.duration);
      const videoNote = videos.length && VIDEO_HOSTS.test(host) ? videos.map((v) => fmtDuration(v.duration)) : undefined;
      if (r.status === 'ok') {
        const file = save(it.url, r, 'browser-headless');
        done({ url: it.url, status: 'ok', method: 'browser-headless', words: r.words, title: r.title, file, videos: videoNote, notes: r.notes.length ? r.notes : undefined });
      } else done({ url: it.url, status: r.status, method: 'browser-headless', reason: `${r.reason} (jina: ${it.jina})`, next: NEXT[r.status] });
    });
    // YouTube: one video at a time (each one plays muted while its captions load).
    for (const url of youtube) {
      const r = await youtubeTranscript(ctx, url, { lang: args.lang });
      if (r.status === 'ok') {
        const file = save(url, r, 'youtube-captions', { duration: fmtDuration(r.durationSec), language: r.language });
        done({ url, status: 'ok', method: 'youtube-captions', words: r.words, title: r.title, duration: fmtDuration(r.durationSec), file });
      } else if (r.status === 'no-captions')
        done({ url, status: 'no-captions', method: 'youtube', title: r.title, duration: fmtDuration(r.durationSec), next: 'video-learn' });
      else done({ url, status: r.status, method: 'youtube', title: r.title, duration: r.durationSec ? fmtDuration(r.durationSec) : undefined, reason: r.reason, next: 'try-visible-chrome' });
    }
    await ctx.close().catch(() => {});
  }
}

const md = writeReportMd(outDir);
const counts = {};
for (const r of results) counts[r.status] = (counts[r.status] || 0) + 1;
const needsUser = results.filter((r) => r.next && r.next !== 'none').map((r) => ({ url: r.url, status: r.status, next: r.next }));
const videoCandidates = listVideos(results);
console.log(
  'SUMMARY ' +
    JSON.stringify({ counts, needsUser, videoCandidates, report: md && md.file, failedForGood: results.filter((r) => r.next === 'none').map((r) => r.url) }),
);
