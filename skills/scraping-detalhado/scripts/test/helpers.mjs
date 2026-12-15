// Local servers that answer like r.jina.ai and Zyte API, and a runner for the real scripts. No cost, no internet.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadConfig, venvPython } from '../lib/config.mjs';

// Inside the project (_tmp is in .gitignore), not in the system temp folder: the user keeps C: free.
export const TMP = fileURLToPath(new URL('../../../../_tmp/', import.meta.url));
fs.mkdirSync(TMP, { recursive: true });
export const scrapyInstalled = fs.existsSync(venvPython() || '');
export const CODE = '<pre><code>npm run important</code></pre>';

/** A local server that answers like r.jina.ai. It records the requests. */
export async function fakeJina(answer) {
  const calls = [];
  const server = http.createServer((req, res) => {
    // A path that is not "/http..." is a web page that the script downloads directly, without Jina.
    const direct = !/^\/https?:/.test(req.url);
    const format = direct ? 'direct' : req.headers['x-return-format'] || 'markdown';
    const call = { url: req.url.slice(1), format, selector: req.headers['x-target-selector'], noCache: !!req.headers['x-no-cache'] };
    calls.push(call);
    const d = answer(call) || {};
    if (direct) {
      res.writeHead(d.http || 200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(d.html || '');
    }
    res.writeHead(d.http || 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(d.http >= 400 ? { message: 'error' } : { data: { url: call.url, title: d.title || 'T', ...d } }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}`, calls, close: () => new Promise((r) => server.close(r)) };
}
export const words = (n) => 'palavra '.repeat(n);
export const html = (body) => `<html><head><title>T</title></head><body><main><p>${words(80)}</p>${body}</main></body></html>`;

/** A local server that answers like Zyte API (POST /v1/extract). answer({url, browser}) gives {html, status} or {error: [http, type]}. */
export async function fakeZyte(answer) {
  const calls = [];
  const open = new Map(); // host -> requests that wait for an answer now
  calls.mostAtOnce = 0;
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const part of req) raw += part;
    const q = JSON.parse(raw);
    const call = { url: q.url, browser: !!q.browserHtml };
    calls.push(call);
    const { host } = new URL(q.url);
    open.set(host, (open.get(host) || 0) + 1);
    calls.mostAtOnce = Math.max(calls.mostAtOnce, open.get(host));
    await new Promise((r) => setTimeout(r, 20));
    open.set(host, open.get(host) - 1);
    const d = (await answer(call)) || { status: 404, html: '<html><body>nothing here</body></html>' };
    if (d.error) {
      res.writeHead(d.error[0], { 'content-type': 'application/problem+json' });
      return res.end(JSON.stringify({ status: d.error[0], type: d.error[1], title: 'error' }));
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    const body = { url: d.url || q.url, statusCode: d.status || 200 };
    if (q.browserHtml) body.browserHtml = d.html;
    else {
      body.httpResponseBody = Buffer.from(d.html).toString('base64');
      body.httpResponseHeaders = [{ name: 'content-type', value: d.type || 'text/html; charset=utf-8' }];
    }
    res.end(JSON.stringify(body));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}/v1/`, calls, close: () => new Promise((r) => server.close(r)) };
}

/**
 * Run a real script of this skill against the fake servers. LOCAL in args = the address of a web server here.
 * onStart(child) is called when the script runs. The config is the real one, without the user's own choices.
 */
export async function runZyte({ script = 'scrape.mjs', command = [], zyte = () => null, jina = () => ({ content: words(80) }), args, config = {}, key = 'secret-test-key', onStart, after }) {
  const z = await fakeZyte(zyte);
  const j = await fakeJina(jina);
  const out = fs.mkdtempSync(path.join(TMP, 'zyte-test-'));
  const cfg = path.join(out, 'config.json');
  const mine = { zyteCredit: undefined, skipSites: undefined, zyteDelay: 0, localDelayMs: 0, profileDir: path.join(out, 'profile') };
  fs.writeFileSync(cfg, JSON.stringify({ ...loadConfig(), ...mine, ...config }));
  const p = spawn(process.execPath, [fileURLToPath(new URL(`../${script}`, import.meta.url)), ...command, '--out', path.join(out, 'pages'), ...args.map((a) => a.replace('LOCAL', j.base))], {
    env: { ...process.env, JINA_BASE: j.base, JINA_API_KEY: 'k', ZYTE_API_KEY: key, ZYTE_API_URL: z.base, SCRAPING_DETALHADO_CONFIG: cfg, ZYTE_USAGE_FILE: path.join(out, 'usage.json') },
  });
  let stdout = '', stderr = '';
  p.stdout.on('data', (d) => (stdout += d));
  p.stderr.on('data', (d) => (stderr += d));
  onStart?.(p);
  const code = await new Promise((r) => p.on('close', r));
  await after?.();
  await Promise.all([z.close(), j.close()]);
  const lines = stdout.split('\n');
  const rows = lines.filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
  const summary = JSON.parse((lines.find((l) => l.startsWith('SUMMARY ')) || 'SUMMARY null').slice(8));
  const text = Object.fromEntries(rows.filter((r) => r.file).map((r) => [r.url, fs.readFileSync(r.file, 'utf8')]));
  const usage = fs.existsSync(path.join(out, 'usage.json')) ? JSON.parse(fs.readFileSync(path.join(out, 'usage.json'), 'utf8')) : null;
  fs.rmSync(out, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  return { rows, summary, text, usage, stdout, stderr, code, zyte: z.calls, jina: j.calls, base: j.base };
}
