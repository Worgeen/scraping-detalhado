#!/usr/bin/env node
// Tier 1 only (debug and special cases). No browser, no window.
//
//   node jina.mjs --out <folder> [--selector css] [--remove css] [--wait-for css] [--no-cache]
//                 [--engine browser|curl] [--timeout s] <url...>
//
// Set JINA_API_KEY in the environment for 500 requests/minute instead of 20.
import { parseArgs, readUrlList } from './lib/config.mjs';
import { jinaFetch } from './lib/jina.mjs';
import { saveMarkdown, report, writeReportMd } from './lib/out.mjs';

const args = parseArgs(process.argv.slice(2), ['no-cache']);
const urls = readUrlList(args);
if (!args.out || !urls.length) {
  console.error('Usage: node jina.mjs --out <folder> <url...>');
  process.exit(1);
}
for (const url of urls) {
  const r = await jinaFetch(url, {
    selector: args.selector,
    remove: args.remove,
    waitFor: args['wait-for'],
    noCache: !!args['no-cache'],
    engine: args.engine,
    timeout: args.timeout ? Number(args.timeout) : undefined,
  });
  if (r.status === 'ok') {
    const file = saveMarkdown(args.out, { source_url: url, final_url: r.finalUrl !== url ? r.finalUrl : undefined, title: r.title, fetched_at: new Date().toISOString(), method: 'jina', words: r.words, notes: r.notes }, r.content);
    report(args.out, { url, status: 'ok', method: 'jina', words: r.words, title: r.title, tokens: r.tokens, file, notes: r.notes.length ? r.notes : undefined });
  } else report(args.out, { url, status: r.status, method: 'jina', reason: r.reason });
}
writeReportMd(args.out);
