#!/usr/bin/env node
// Tier 2 tools (own Chrome profile). Headless unless a command says otherwise.
//
//   node browser.mjs fetch   --out <folder> [--selector css] [--scrolls N] [--expand] [--collect css] [--tabs N] [--headed] <url...>
//   node browser.mjs youtube --out <folder> [--lang pt] <url...>
//   node browser.mjs probe   <url...>                    title, duration, captions (no play)
//   node browser.mjs links   --match <regex> [--scrolls N] <url>   list links, e.g. all videos of a channel
//   node browser.mjs login   <url>                       VISIBLE window; the user logs in and closes it
import { parseArgs, readUrlList, SetupError } from './lib/config.mjs';
import { openContext, fetchPage, tabLimit, listLinks, loginWindow, probeVideoPage } from './lib/browser.mjs';
import { isYouTubeVideo, youtubeTranscript, probeYouTube, fmtDuration } from './lib/youtube.mjs';
import { hasText } from './lib/completeness.mjs';
import { noRequest, perSite, STOPPED } from './lib/local.mjs';
import { saveMarkdown, savePage, report, writeReportMd } from './lib/out.mjs';

const [cmd, ...rest] = process.argv.slice(2);
const args = parseArgs(rest, ['expand', 'headed']);
const asked = readUrlList(args);
const urls = [];
for (const url of asked) {
  const never = noRequest(url);
  if (!never) urls.push(url);
  else if (args.out) report(args.out, { url, ...never });
  else console.log(JSON.stringify({ url, ...never }));
}
const pages = urls.map((url) => ({ url }));
if (asked.length && !urls.length) {
  if (args.out) writeReportMd(args.out);
  process.exit(0); // nothing that can be opened
}

function need(cond, msg) {
  if (!cond) {
    console.error(msg);
    process.exit(1);
  }
}

try {
  if (cmd === 'login') {
    need(urls[0], 'Usage: node browser.mjs login <url>');
    console.log(JSON.stringify({ status: 'waiting', message: 'Window is open. Log in, then close the window.' }));
    await loginWindow(urls[0]);
    console.log(JSON.stringify({ status: 'closed', message: 'Login window closed. The session is saved in the scraping profile.' }));
  } else if (cmd === 'fetch') {
    need(args.out && urls.length, 'Usage: node browser.mjs fetch --out <folder> <url...>');
    const method = args.headed ? 'browser-headed' : 'browser-headless';
    const ctx = await openContext({ headed: !!args.headed });
    const read = async ({ url }) => {
      const r = await fetchPage(ctx, url, { selector: args.selector, scrolls: args.scrolls, expand: !!args.expand, collect: args.collect });
      if (hasText(r.status)) report(args.out, savePage(args.out, url, r, method));
      else report(args.out, { url, status: r.status, method, reason: r.reason });
      return r.status;
    };
    await perSite(pages, tabLimit(args.tabs), read, ({ url }) => report(args.out, { url, ...STOPPED }));
    await ctx.close();
    writeReportMd(args.out);
  } else if (cmd === 'youtube') {
    need(args.out && urls.length, 'Usage: node browser.mjs youtube --out <folder> <url...>');
    const ctx = await openContext({ headed: !!args.headed });
    const read = async ({ url }) => {
      const r = await youtubeTranscript(ctx, url, { lang: args.lang });
      if (r.status === 'ok') {
        const file = saveMarkdown(
          args.out,
          { source_url: url, title: r.title, fetched_at: new Date().toISOString(), method: 'youtube-captions', duration: fmtDuration(r.durationSec), language: r.language, words: r.words, notes: r.notes },
          r.content,
        );
        report(args.out, { url, status: 'ok', method: 'youtube-captions', words: r.words, title: r.title, file });
      } else report(args.out, { url, status: r.status, method: 'youtube', title: r.title, duration: fmtDuration(r.durationSec), reason: r.reason });
      return r.status;
    };
    await perSite(pages, 1, read, ({ url }) => report(args.out, { url, ...STOPPED }));
    await ctx.close();
    writeReportMd(args.out);
  } else if (cmd === 'probe') {
    need(urls.length, 'Usage: node browser.mjs probe <url...>');
    const ctx = await openContext({ headed: false });
    const read = async ({ url }) => {
      const r = isYouTubeVideo(url) ? await probeYouTube(ctx, url) : await probeVideoPage(ctx, url);
      console.log(JSON.stringify({ ...r, duration: fmtDuration(r.durationSec), tracks: undefined }));
      return r.status;
    };
    await perSite(pages, tabLimit(args.tabs), read, ({ url }) => console.log(JSON.stringify({ url, ...STOPPED })));
    await ctx.close();
  } else if (cmd === 'links') {
    need(urls[0] && args.match, 'Usage: node browser.mjs links --match <regex> [--scrolls N] <url>');
    const ctx = await openContext({ headed: false });
    const list = await listLinks(ctx, urls[0], { match: args.match, scrolls: Number(args.scrolls ?? 10) });
    await ctx.close();
    for (const it of list) console.log(JSON.stringify(it));
    console.log('COUNT ' + list.length);
  } else {
    console.error('Commands: fetch | youtube | probe | links | login. See the header of this file.');
    process.exit(1);
  }
} catch (e) {
  if (e instanceof SetupError) {
    console.log(JSON.stringify({ status: 'setup-error', reason: e.message }));
    process.exit(2);
  }
  throw e;
}
