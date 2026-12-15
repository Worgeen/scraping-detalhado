// Which addresses get a request, and how fast. A site sees the IP address of this computer in a direct download
// and in the headless Chrome. Many requests in a short time got the address of a user blocked: one page at a time
// for each site, with a pause, and no more requests in this job after the site refuses or does not answer.
import { loadConfig, sleep } from './config.mjs';

export const refusedHosts = new Set();
const last = new Map();

export const hostOf = (url) => new URL(url).host.toLowerCase().replace(/^www\./, '');
export const refuse = (url) => refusedHosts.add(hostOf(url));
export const isRefused = (url) => refusedHosts.has(hostOf(url));
/** The result for a page that was not requested, because the site refused another one. */
export const STOPPED = { status: 'blocked', reason: 'not requested: the site refused another page of this job', next: 'try-visible-chrome' };

/** Wait until the last request to this site is at least localDelayMs old (default 1 second). */
export async function politeWait(url) {
  const gap = Number(process.env.LOCAL_DELAY_MS ?? loadConfig()?.localDelayMs ?? 1000);
  const host = hostOf(url);
  const wait = (last.get(host) ?? -Infinity) + gap - Date.now();
  if (wait > 0) await sleep(wait);
  last.set(host, Date.now());
}

/** Why an address gets no request at all, as a result {status, reason, next}. null = it is a normal address. */
export function noRequest(url) {
  let u;
  try {
    u = new URL(url);
  } catch {}
  if (!/^https?:$/.test(u?.protocol)) return { status: 'error', reason: 'not a web address (http or https)', next: 'none' };
  const host = u.hostname.replace(/^www\./, '');
  // config: skipSites = the sites that the user never wants to contact
  const skip = (loadConfig()?.skipSites || []).some((s) => host === s || host.endsWith(`.${s}`));
  return skip ? { status: 'blocked', reason: 'this site is on your skip list', next: 'none' } : null;
}

/**
 * Visit pages from this computer: up to `limit` sites in parallel, but one page at a time for each site.
 * visit(item) returns the status. After "blocked", the other pages of that site go to stopped(item).
 */
export async function perSite(items, limit, visit, stopped) {
  const sites = new Map();
  for (const it of items) sites.set(hostOf(it.url), [...(sites.get(hostOf(it.url)) || []), it]);
  const waiting = [...sites.values()];
  const worker = async () => {
    for (let list = waiting.shift(); list; list = waiting.shift())
      for (const it of list) {
        if (isRefused(it.url)) {
          stopped(it);
          continue;
        }
        await politeWait(it.url);
        if ((await visit(it)) === 'blocked') refuse(it.url);
      }
  };
  await Promise.all(Array.from({ length: Math.min(limit, waiting.length) }, worker));
}
