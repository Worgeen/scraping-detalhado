#!/usr/bin/env node
// List every video captured in a job, from all tiers, so the user can choose which ones go to video-learn.
// Run it after tier 3, when the report is complete.
//
//   node videos.mjs --out <folder> [--urls-file list.txt] [<url> ...]
//
// Give the URLs of the job: the report of a folder can also have older jobs. Prints one JSON line per
// video, then "COUNT n".
import { parseArgs, readUrlList } from './lib/config.mjs';
import { readRows, videoCandidates } from './lib/videos.mjs';

const args = parseArgs(process.argv.slice(2));
if (!args.out) {
  console.error('Usage: node videos.mjs --out <folder> [--urls-file list.txt] [<url> ...]');
  process.exit(1);
}
const only = new Set(readUrlList(args));
const list = videoCandidates(readRows(args.out).filter((r) => !only.size || only.has(r.url)));
for (const v of list) console.log(JSON.stringify(v));
console.log(`COUNT ${list.length}`);
