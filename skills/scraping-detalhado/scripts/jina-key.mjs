#!/usr/bin/env node
// Optional Jina API key: check it, and remember the user's answer so the skill asks only once.
// The key is never printed and never written to a file.
//
//   node jina-key.mjs test              one real request with the key
//   node jina-key.mjs answer yes|no     remember that the user was asked
import { jinaKey, loadConfig, saveConfig } from './lib/config.mjs';

const [cmd, value] = process.argv.slice(2);
const print = (o) => console.log(JSON.stringify(o));

if (cmd === 'answer' && ['yes', 'no'].includes(value)) {
  saveConfig({ ...(loadConfig() || {}), jinaKeyAnswer: value });
  print({ status: 'saved', jinaKeyAnswer: value });
} else if (cmd === 'test') {
  const key = jinaKey();
  if (!key) {
    print({ status: 'missing', reason: 'JINA_API_KEY is not set for this user' });
    process.exitCode = 2;
  } else {
    try {
      const res = await fetch(`${process.env.JINA_BASE || 'https://r.jina.ai'}/https://example.com/`, {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(40000),
      });
      await res.arrayBuffer();
      const status = res.ok ? 'ok' : res.status === 401 ? 'invalid' : res.status === 402 ? 'no-balance' : 'error';
      print({ status, http: res.status });
      if (!res.ok) process.exitCode = 2;
    } catch (e) {
      print({ status: 'error', reason: e.name === 'TimeoutError' ? 'timeout' : 'network error' });
      process.exitCode = 2;
    }
  }
} else {
  console.error('Usage: node jina-key.mjs test | answer yes|no');
  process.exitCode = 1;
}
