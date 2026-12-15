// Every captured video is a candidate for the video-learn skill, also when its text is already saved.
// The user chooses. This file only builds the list, from the report rows of all tiers.
import fs from 'node:fs';
import path from 'node:path';
import { isYouTubeVideo } from './youtube.mjs';
import { hasText } from './completeness.mjs';

// [host, path or query that means "this URL is one video"]
const SURE = [
  [/(^|\.)vimeo\.com$/, /^\/(video\/)?\d+/],
  [/(^|\.)tiktok\.com$/, /\/video\/\d+/],
  [/^(vm|vt)\.tiktok\.com$/, /^\/\w+/],
  [/(^|\.)instagram\.com$/, /\/(reel|reels|tv)\/[\w-]{5,}/],
  [/(^|\.)facebook\.com$/, /\/(reel|videos)\/.*\d+|^\/watch\/?\?.*v=\d+/],
  [/^fb\.watch$/, /^\/\w+/],
  [/(^|\.)dailymotion\.com$/, /^\/video\/\w+/],
  [/(^|\.)twitch\.tv$/, /^\/videos\/\d+|\/clip\/\w+/],
  [/^clips\.twitch\.tv$/, /^\/\w+/],
];
// Posts that can hold a video, a photo or only text.
const MAYBE = [
  [/(^|\.)(x|twitter)\.com$/, /\/status\/\d+/],
  [/(^|\.)instagram\.com$/, /\/p\/[\w-]{5,}/],
];

/** 'video' = the URL is a video. 'maybe' = a post that can have one. null = neither. */
export function videoKind(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (isYouTubeVideo(url)) return 'video';
  const host = u.hostname.replace(/^www\./, '');
  const hit = (list) => list.some(([h, p]) => h.test(host) && p.test(u.pathname + u.search));
  return hit(SURE) ? 'video' : hit(MAYBE) ? 'maybe' : null;
}

/**
 * rows: report rows in time order (one URL can have more than one row: tier 2, then tier 3).
 * text: 'transcript' (the speech is saved), 'page' (only the page text is saved), 'none'.
 * check: true = run "browser.mjs probe" first: the page may have no video, or more than one.
 */
export function videoCandidates(rows) {
  const byUrl = new Map();
  for (const r of rows) {
    const prev = byUrl.get(r.url) || {};
    const known = Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined && v !== '' && v !== '?'));
    byUrl.set(r.url, { ...prev, ...known });
  }
  const out = [];
  for (const r of byUrl.values()) {
    const kind = videoKind(r.url);
    if (!kind && !r.videos?.length && r.next !== 'video-learn') continue;
    const text = !hasText(r.status) ? 'none' : /^youtube-captions/.test(r.method || '') ? 'transcript' : 'page';
    out.push({
      n: out.length + 1,
      url: r.url,
      title: r.title || undefined,
      duration: r.duration || r.videos?.join(', ') || undefined,
      text,
      check: kind === 'video' ? undefined : true,
    });
  }
  return out;
}

export function readRows(outDir) {
  const p = path.join(outDir, '_report.jsonl');
  if (!fs.existsSync(p)) return [];
  return fs
    .readFileSync(p, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .flatMap((l) => {
      try {
        return [JSON.parse(l)];
      } catch {
        return [];
      }
    });
}
