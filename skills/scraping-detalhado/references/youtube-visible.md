# YouTube transcript in the user's visible Chrome (tier 3)

Use this only when `browser.mjs youtube` failed (for example the headless browser was blocked).
The method was tested in the user's Chrome in Dec 2026 on a 15-minute video: full transcript in the original language.

Why not the "Show transcript" panel: it can show a dubbed / translated track instead of the original speech.
Why wait for ads: if an ad plays first, the captions you capture belong to the ad.

## Steps

1. `browser_tabs` action `new` with `https://www.youtube.com/watch?v=<id>`.
2. `browser_wait_for` time 3.
3. Skip the ad. Run `browser_evaluate` with this function (it also mutes the video):

```js
async () => {
  const mp = document.querySelector('#movie_player'), v = document.querySelector('video');
  v.muted = true; v.play().catch(() => {});
  for (let i = 0; i < 40; i++) {
    if (!mp.classList.contains('ad-showing')) return 'NO_AD';
    if (document.querySelector('.ytp-skip-ad-button')?.offsetParent) return 'SKIP';
    await new Promise((r) => setTimeout(r, 500));
  }
  return 'AD_WITHOUT_SKIP';
}
```

   - `SKIP` → `browser_click` with `target: ".ytp-skip-ad-button"`, then run this step again (a second ad can follow; max 3 times).
   - `NO_AD` or `AD_WITHOUT_SKIP` → go to step 4. The next function waits up to 2 minutes for the ad to end.
   - Do not click the button from JavaScript: YouTube ignored `element.click()` in a test (Dec 2026, about 55 clicks on one ad). The real click of `browser_click` is the replacement, but it is NOT confirmed yet: no skippable ad came up again during the test. If it fails, the wait in step 4 still protects the transcript.
4. `browser_evaluate` with `format: "string"`, `filename: "<output folder>\_tmp\<id>.md"` and this function.
   To force a language, change `LANG = null` to a code such as `'pt'`.

```js
async () => {
  const LANG = null;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const id = new URL(location.href).searchParams.get('v');
  const mp = document.querySelector('#movie_player');
  const v = document.querySelector('video');
  const pr = (mp && mp.getPlayerResponse && mp.getPlayerResponse()) || window.ytInitialPlayerResponse || {};
  const d = pr.videoDetails || {};
  const tracks = pr.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
  const dur = (s) => { s = Number(s) || 0; const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
  if (!tracks.length) return `NO_CAPTIONS\t${d.title}\t${dur(d.lengthSeconds)}`;
  const t = LANG ? tracks.find((x) => x.languageCode.startsWith(LANG)) : tracks.find((x) => x.kind === 'asr') || tracks[0];
  if (!t) return `NO_TRACK_FOR_${LANG}`;
  v.muted = true; v.play().catch(() => {});
  for (let i = 0; i < 120 && mp.classList.contains('ad-showing'); i++) {
    await sleep(1000);
  }
  performance.clearResourceTimings();
  try { mp.unloadModule('captions'); } catch {}
  await sleep(500);
  try { mp.loadModule('captions'); } catch {}
  await sleep(800);
  const opt = { languageCode: t.languageCode };
  if (t.kind === 'asr') opt.kind = 'asr';
  mp.setOption('captions', 'track', opt);
  let url = null;
  for (let i = 0; i < 40 && !url; i++) {
    await sleep(500);
    url = performance.getEntriesByType('resource').map((e) => e.name)
      .filter((n) => n.includes('/api/timedtext') && n.includes('v=' + id) && n.includes('lang=' + t.languageCode)).pop() || null;
  }
  v.pause();
  try { mp.setOption('captions', 'track', {}); mp.unloadModule('captions'); } catch {}
  if (!url) return 'NO_CAPTION_REQUEST';
  const u = new URL(url); u.searchParams.set('fmt', 'json3');
  const j = await (await fetch(u)).json();
  const paras = []; let buf = [], start = null;
  for (const e of j.events || []) {
    if (!e.segs) continue;
    const s = e.segs.map((x) => x.utf8 || '').join('').replace(/\s+/g, ' ').trim();
    if (!s) continue;
    if (start === null) start = e.tStartMs || 0;
    buf.push(s);
    if ((e.tStartMs || 0) - start >= 60000) { paras.push(`[${dur(Math.floor(start / 1000))}] ${buf.join(' ')}`); buf = []; start = null; }
  }
  if (buf.length) paras.push(`[${dur(Math.floor((start || 0) / 1000))}] ${buf.join(' ')}`);
  return [`# ${d.title}`, '', `- Channel: ${d.author}`, `- Duration: ${dur(d.lengthSeconds)}`,
    `- Captions: ${t.languageCode} (${t.kind || 'manual'})`, '', '## Description', '', d.shortDescription || '(none)',
    '', '## Transcript', '', paras.join('\n\n')].join('\n');
}
```

5. If the saved file starts with `NO_CAPTIONS`, the video goes to video-learn (SKILL.md Step 4). The line also has the title and the duration.
6. If it says `NO_CAPTION_REQUEST`, run step 4 one more time (the player was slow). If it fails again, report the video.
7. Otherwise convert:
   ```
   node "<skill>/scripts/html2md.mjs" --markdown --in "<that file>" --url "<video url>" --out "<output folder>" --method youtube-captions-visible --delete-in
   ```
8. Close the tab.

The function plays the video MUTED and pauses it at the end. It also turns the captions off again, so the user's YouTube settings stay the same.
