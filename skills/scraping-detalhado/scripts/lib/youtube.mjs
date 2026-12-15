// YouTube transcripts. Jina returns only the page frame for YouTube, so YouTube always uses the browser.
// Two traps found in testing:
//  1. The "Show transcript" panel can show a TRANSLATED / dubbed track, not the original speech.
//  2. If an ad plays first, the captured captions belong to the ad.
// Method: wait for ads to end, ask the player for the original-language track, capture the
// player's own /api/timedtext request for THIS video id, then read it as json3.

export function videoId(url) {
  try {
    const u = new URL(url);
    if (u.hostname === 'youtu.be') return u.pathname.slice(1).split('/')[0];
    if (u.searchParams.get('v')) return u.searchParams.get('v');
    const m = u.pathname.match(/\/(shorts|live|embed)\/([\w-]{6,})/);
    return m ? m[2] : null;
  } catch {
    return null;
  }
}

export const isYouTubeVideo = (url) => /(^|\.)youtube\.com$|^youtu\.be$/.test(safeHost(url)) && !!videoId(url);
function safeHost(url) {
  try {
    return new URL(url).hostname.replace(/^www\.|^m\./, '');
  } catch {
    return '';
  }
}

const fmt = (ms) => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};
export const fmtDuration = (sec) => (sec || sec === 0 ? fmt(Number(sec) * 1000) : '?');

async function playerInfo(page) {
  await page.waitForFunction(() => document.querySelector('#movie_player')?.getPlayerResponse?.(), null, { timeout: 25000 });
  return page.evaluate(() => {
    const pr = document.querySelector('#movie_player').getPlayerResponse() || window.ytInitialPlayerResponse || {};
    const d = pr.videoDetails || {};
    const tracks = (pr.captions?.playerCaptionsTracklistRenderer?.captionTracks || []).map((t) => ({
      languageCode: t.languageCode,
      kind: t.kind || 'manual',
      name: t.name?.simpleText || t.name?.runs?.[0]?.text || '',
    }));
    return {
      title: d.title || document.title,
      author: d.author || '',
      lengthSeconds: Number(d.lengthSeconds) || null,
      description: d.shortDescription || '',
      tracks,
      playable: pr.playabilityStatus?.status || '',
    };
  });
}

/** Metadata only: title, duration, caption tracks. Does not play the video. */
export async function probeYouTube(ctx, url) {
  const id = videoId(url);
  const page = await ctx.newPage();
  try {
    await page.goto(`https://www.youtube.com/watch?v=${id}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    const info = await playerInfo(page);
    return { url, id, title: info.title, durationSec: info.lengthSeconds, hasCaptions: info.tracks.length > 0, tracks: info.tracks };
  } catch (e) {
    return { url, id, error: String(e.message || e).split('\n')[0] };
  } finally {
    await page.close().catch(() => {});
  }
}

function pickTrack(tracks, lang) {
  if (lang) {
    const want = tracks.filter((t) => t.languageCode.toLowerCase().startsWith(lang.toLowerCase()));
    return want.find((t) => t.kind === 'manual') || want[0] || null;
  }
  // Auto-generated (asr) captions follow the spoken language, so they are the original speech.
  return tracks.find((t) => t.kind === 'asr') || tracks[0] || null;
}

function json3ToParagraphs(j) {
  const out = [];
  let para = [];
  let paraStart = null;
  for (const e of j.events || []) {
    if (!e.segs) continue;
    const text = e.segs.map((s) => s.utf8 || '').join('').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    if (paraStart === null) paraStart = e.tStartMs || 0;
    para.push(text);
    if ((e.tStartMs || 0) - paraStart >= 60000) {
      out.push(`[${fmt(paraStart)}] ${para.join(' ')}`);
      para = [];
      paraStart = null;
    }
  }
  if (para.length) out.push(`[${fmt(paraStart || 0)}] ${para.join(' ')}`);
  return out;
}

/**
 * Full transcript in the original language (or opts.lang).
 * Returns {status, reason, title, author, durationSec, language, content, words, notes}.
 * status "no-captions" means: send this video to the video-learn skill.
 */
export async function youtubeTranscript(ctx, url, opts = {}) {
  const id = videoId(url);
  const page = await ctx.newPage();
  const captured = [];
  page.on('request', (req) => {
    const u = req.url();
    if (u.includes('/api/timedtext') && u.includes(`v=${id}`)) captured.push(u);
  });
  try {
    await page.goto(`https://www.youtube.com/watch?v=${id}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    if (/consent\.youtube|accounts\.google/.test(page.url()))
      return { status: 'blocked', reason: 'YouTube consent or login page', words: 0, notes: [] };
    const info = await playerInfo(page);
    const base = { title: info.title, author: info.author, durationSec: info.lengthSeconds, description: info.description };
    if (!info.tracks.length) return { ...base, status: 'no-captions', reason: 'video has no captions', words: 0, notes: [] };
    const track = pickTrack(info.tracks, opts.lang);
    if (!track) return { ...base, status: 'no-captions', reason: `no caption track for "${opts.lang}"`, words: 0, notes: [] };

    // Play muted, wait for ads to end (click "skip" when it shows).
    await page.evaluate(() => {
      const v = document.querySelector('video');
      if (v) {
        v.muted = true;
        v.play().catch(() => {});
      }
    });
    for (let i = 0; i < 120; i++) {
      const ad = await page.evaluate(() => document.querySelector('#movie_player')?.classList.contains('ad-showing'));
      if (!ad) break;
      await page.click('.ytp-skip-ad-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button', { timeout: 500 }).catch(() => {});
      await page.waitForTimeout(1000);
    }
    captured.length = 0;
    await page.evaluate((t) => {
      const mp = document.querySelector('#movie_player');
      try { mp.unloadModule('captions'); } catch {}
      try { mp.loadModule('captions'); } catch {}
      const opt = { languageCode: t.languageCode };
      if (t.kind === 'asr') opt.kind = 'asr';
      try { mp.setOption('captions', 'track', opt); } catch {}
    }, track);
    for (let i = 0; i < 40 && !captured.some((u) => u.includes(`lang=${track.languageCode}`)); i++) await page.waitForTimeout(500);
    const hit = captured.filter((u) => u.includes(`lang=${track.languageCode}`)).pop();
    await page.evaluate(() => {
      const mp = document.querySelector('#movie_player');
      document.querySelector('video')?.pause();
      try { mp.setOption('captions', 'track', {}); mp.unloadModule('captions'); } catch {}
    });
    if (!hit) return { ...base, status: 'error', reason: 'player did not request the caption file', words: 0, notes: [] };

    const u = new URL(hit);
    u.searchParams.set('fmt', 'json3');
    const body = await page.evaluate(async (href) => (await fetch(href)).text().catch(() => ''), u.toString());
    // Seen Dec 2026: YouTube answers the headless browser with HTTP 200 and 0 bytes, even for the
    // player's own request. That is a block (tier 3 works), not a bug in this script.
    if (!body.trim())
      return { ...base, status: 'blocked', reason: 'YouTube sent an empty caption file to this browser', words: 0, notes: [] };
    let j = null;
    try {
      j = JSON.parse(body);
    } catch {
      return { ...base, status: 'error', reason: 'caption file is not JSON', words: 0, notes: [] };
    }
    const paras = json3ToParagraphs(j);
    const transcript = paras.join('\n\n');
    const words = transcript.split(/\s+/).filter(Boolean).length;
    const content = [
      `- Channel: ${info.author}`,
      `- Duration: ${fmtDuration(info.lengthSeconds)}`,
      `- Captions: ${track.name || track.languageCode} (${track.kind})`,
      '',
      '## Description',
      '',
      info.description || '(none)',
      '',
      '## Transcript',
      '',
      transcript,
    ].join('\n');
    const notes = [];
    if (info.tracks.length > 1) notes.push(`other tracks: ${info.tracks.filter((t) => t !== track).map((t) => t.languageCode + ':' + t.kind).join(', ')}`);
    return { ...base, status: words > 20 ? 'ok' : 'empty', reason: words > 20 ? '' : 'transcript too short', language: track.languageCode, content, words, notes };
  } catch (e) {
    return { status: 'error', reason: String(e.message || e).split('\n')[0].slice(0, 160), words: 0, notes: [] };
  } finally {
    await page.close().catch(() => {});
  }
}
