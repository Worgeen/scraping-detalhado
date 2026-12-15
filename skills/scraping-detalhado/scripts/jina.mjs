#!/usr/bin/env node
// Tier 1 only (debug and special cases). No browser, no window.
//
//   node jina.mjs --out <folder> [--selector css] [--remove css] [--wait-for css] [--no-cache]
//                 [--engine browser|curl] [--timeout s] <url...>
//
// Set JINA_API_KEY in the environment for 500 requests/minute instead of 20.
import { parseArgs, readUrlList } from './lib/config.mjs';
import { jinaFetch } from './lib/jina.mjs';
import { hasText } from './lib/completeness.mjs';
import { noRequest } from './lib/local.mjs';
import { zyteReady } from './lib/scrapy.mjs';
import { savePage, report, writeReportMd } from './lib/out.mjs';

const args = parseArgs(process.argv.slice(2), ['no-cache']);
const urls = readUrlList(args);
if (!args.out || !urls.length) {
  console.error('Usage: node jina.mjs --out <folder> <url...>');
  process.exit(1);
}
const local = !zyteReady(); // with Zyte in use, this computer sends no request to the sites
for (const url of urls) {
  const never = noRequest(url);
  if (never) {
    report(args.out, { url, ...never });
    continue;
  }
  const r = await jinaFetch(url, {
    local,
    selector: args.selector,
    remove: args.remove,
    waitFor: args['wait-for'],
    noCache: !!args['no-cache'],
    engine: args.engine,
    timeout: args.timeout ? Number(args.timeout) : undefined,
  });
  if (hasText(r.status)) report(args.out, { ...savePage(args.out, url, r, 'jina'), tokens: r.tokens });
  else report(args.out, { url, status: r.status, method: 'jina', reason: r.reason });
}
writeReportMd(args.out);
