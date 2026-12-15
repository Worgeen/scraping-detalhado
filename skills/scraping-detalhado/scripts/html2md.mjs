#!/usr/bin/env node
// Tier 3 helper. The agent saves the HTML of a page from the user's visible Chrome
// (Playwright MCP browser_evaluate with an absolute `filename`), then runs:
//
//   node html2md.mjs --in <file.html> --url <page url> --out <folder> [--selector css] [--keep-chrome] [--delete-in]
//   node html2md.mjs --markdown --in <file.md> --url <url> --out <folder> [--method youtube-captions-visible]
//                    (input is already Markdown, for example a YouTube transcript from the visible Chrome)
//
// Conversion runs on this computer only. Prints one short JSON line.
import fs from 'node:fs';
import { parseArgs, SetupError } from './lib/config.mjs';
import { htmlToMarkdown } from './lib/convert.mjs';
import { classify } from './lib/validate.mjs';
import { saveMarkdown, report, writeReportMd } from './lib/out.mjs';

const args = parseArgs(process.argv.slice(2), ['keep-chrome', 'delete-in', 'markdown']);
if (!args.in || !args.url || !args.out) {
  console.error('Usage: node html2md.mjs --in <file.html> --url <url> --out <folder>');
  process.exit(1);
}
try {
  let html = fs.readFileSync(args.in, 'utf8');
  // browser_evaluate may save a JSON string (with quotes and \n escapes). Undo that.
  if (html.startsWith('"') && html.trimEnd().endsWith('"')) {
    try {
      html = JSON.parse(html);
    } catch {}
  }
  let markdown, title;
  if (args.markdown) {
    markdown = html.trim();
    title = args.title || (markdown.match(/^# (.+)$/m) || [])[1] || '';
  } else ({ markdown, title } = htmlToMarkdown(html, { url: args.url, selector: args.selector, keepChrome: !!args['keep-chrome'] }));
  const v = classify({ url: args.url, title, content: markdown });
  const method = args.method || 'browser-visible';
  if (v.status === 'ok') {
    const file = saveMarkdown(args.out, { source_url: args.url, title, fetched_at: new Date().toISOString(), method, words: v.words, notes: v.notes }, markdown);
    report(args.out, { url: args.url, status: 'ok', method, words: v.words, title, file, notes: v.notes.length ? v.notes : undefined });
  } else report(args.out, { url: args.url, status: v.status, method, reason: v.reason });
  writeReportMd(args.out);
  if (args['delete-in']) fs.rmSync(args.in, { force: true });
} catch (e) {
  if (e instanceof SetupError) {
    console.log(JSON.stringify({ status: 'setup-error', reason: e.message }));
    process.exit(2);
  }
  throw e;
}
