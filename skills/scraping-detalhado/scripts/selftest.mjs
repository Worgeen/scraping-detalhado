#!/usr/bin/env node
// Live test battery. It uses real sites, so run it on the user's computer only.
// It repeats the sites from the first manual tests (Dec 2026) and checks tiers 1 and 2.
//
//   node selftest.mjs --out <empty test folder>
//
// Prints a table and writes <out>/_selftest.md. Tier 3 (visible Chrome) is not tested here.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './lib/config.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = parseArgs(process.argv.slice(2), ['zyte']);
if (!args.out) {
  console.error('Usage: node selftest.mjs --out <empty test folder>');
  process.exit(1);
}
const out = path.resolve(args.out);
fs.mkdirSync(out, { recursive: true });

// expect: list of acceptable final statuses. method: expected tier when ok (not checked with --zyte).
// must: text that must be in the file. refuses: the site refuses scrapers, so it is not sent through Zyte.
const ALL = [
  { url: 'https://pt.wikipedia.org/wiki/Zettelkasten', expect: ['ok'], method: 'jina' },
  { url: 'https://github.com/jina-ai/reader', expect: ['ok'], method: 'jina' },
  { url: 'https://arxiv.org/pdf/2307.03172', expect: ['ok'], method: 'jina', must: /Lost in the Middle/i },
  { url: 'https://code.claude.com/docs/en/memory', expect: ['ok'], method: 'jina', maxWords: 12000 },
  { url: 'https://docs.stripe.com/api/charges/create?lang=python', expect: ['ok'], must: /import stripe|StripeClient|client\.v1\.charges/ },
  { url: 'https://docs.python.org/3/library/json.html', expect: ['ok'], method: 'jina', must: /```[\s\S]*import json/ },
  { url: 'https://cwejman.github.io/OpenLight/research/icm-clief-notes.html', expect: ['not-found'] },
  { url: 'https://www.reddit.com/r/ClaudeAI/', expect: ['ok', 'blocked'], minWords: 1000, refuses: true },
  { url: 'https://lista.mercadolivre.com.br/ssd', expect: ['ok', 'blocked'], method: 'browser-headless', minWords: 100, refuses: true },
  { url: 'https://www.ifood.com.br/', expect: ['ok', 'blocked'], method: 'browser-headless', minWords: 100, refuses: true },
  { url: 'https://www.google.com/search?q=fabio+akita', expect: ['ok', 'blocked'], minWords: 100, refuses: true },
  { url: 'https://www.instagram.com/anthropicai/', expect: ['login', 'ok'], refuses: true },
  { url: 'https://x.com/AnthropicAI', expect: ['login', 'ok'], refuses: true },
  { url: 'https://www.nytimes.com/2023/12/27/business/media/new-york-times-open-ai-microsoft-lawsuit.html', expect: ['paywall', 'blocked', 'ok'], refuses: true },
  { url: 'https://www.youtube.com/watch?v=CZSGIeRmYn8', expect: ['ok'], method: 'youtube-captions', must: /Akita/i, minWords: 1500, refuses: true },
];
const CASES = args.zyte ? ALL.filter((c) => !c.refuses) : ALL;

// Without --zyte the battery is free: it never uses the Zyte key.
const run = spawnSync(process.execPath, [path.join(here, 'scrape.mjs'), ...(args.zyte ? [] : ['--no-zyte']), '--out', out, ...CASES.map((c) => c.url)], {
  encoding: 'utf8',
  maxBuffer: 20 * 1024 * 1024,
});
const rows = new Map();
for (const line of (run.stdout || '').split('\n')) {
  if (!line.startsWith('{')) continue;
  try {
    const r = JSON.parse(line);
    rows.set(r.url, r);
  } catch {}
}

const links = spawnSync(process.execPath, [path.join(here, 'browser.mjs'), 'links', '--match', '/watch\\?v=', '--scrolls', '4', 'https://www.youtube.com/@Akitando/videos'], {
  encoding: 'utf8',
});
const linkCount = Number((links.stdout.match(/COUNT (\d+)/) || [])[1] || 0);

const table = ['| result | status | method | words | url | why |', '|---|---|---|---|---|---|'];
let pass = 0;
for (const c of CASES) {
  const r = rows.get(c.url) || { status: 'missing' };
  const why = [];
  if (!c.expect.includes(r.status)) why.push(`status ${r.status}, expected ${c.expect.join('/')}`);
  if (!args.zyte && r.status === 'ok' && c.method && r.method !== c.method) why.push(`tier ${r.method}, expected ${c.method}`);
  if (r.status === 'ok' && c.must) {
    const text = r.file && fs.existsSync(r.file) ? fs.readFileSync(r.file, 'utf8') : '';
    if (!c.must.test(text)) why.push(`missing text ${c.must}`);
  }
  if (r.status === 'ok' && c.minWords && r.words < c.minWords) why.push(`only ${r.words} words`);
  if (r.status === 'ok' && c.maxWords && r.words > c.maxWords) why.push(`${r.words} words: noise not removed`);
  const okCase = !why.length;
  if (okCase) pass++;
  table.push(`| ${okCase ? 'PASS' : 'FAIL'} | ${r.status} | ${r.method || ''} | ${r.words ?? ''} | ${c.url} | ${why.join('; ') || r.reason || ''} |`);
}
const linksOk = linkCount >= 30;
if (linksOk) pass++;
table.push(`| ${linksOk ? 'PASS' : 'FAIL'} | links | browser-headless | ${linkCount} | YouTube channel video list | expected 30 or more links |`);

const total = CASES.length + 1;
const md = [`# Self-test ${new Date().toISOString()}`, '', `${pass}/${total} passed.`, '', ...table, ''].join('\n');
fs.writeFileSync(path.join(out, '_selftest.md'), md, 'utf8');
console.log(md);
if (run.stderr && run.stderr.trim()) console.log('\nscrape.mjs stderr (last lines):\n' + run.stderr.trim().split('\n').slice(-8).join('\n'));
