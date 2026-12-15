# Test battery

Run it after the first install, after a plugin update, and when many pages start to fail.
It uses real sites, so it runs only on the user's computer.

```
node "<skill>/scripts/selftest.mjs" --out "<empty test folder>"
```

It runs `scrape.mjs` on 15 URLs plus one channel listing, then prints a PASS/FAIL table and writes `<folder>/_selftest.md`. It runs without Zyte, so it costs nothing. `--zyte` sends the cases that do not refuse scrapers through Zyte (at most US$ 0.50, normally a few cents): ask the user first. It takes about 2 to 4 minutes (Jina without a key waits 3.2 s between calls; YouTube waits for ads).

Do not run it many times in one day: repeated requests can make a site block your IP address. Use big sites as cases, not personal blogs.

## Cases and why they are in the battery

| Case | Proves |
|---|---|
| pt.wikipedia.org, github.com | Tier 1 works on normal pages |
| arxiv.org PDF ("Lost in the Middle") | Jina reads PDFs |
| code.claude.com docs page | Noise removal: about 12,000 words or less, not 260,000 characters of framework data |
| Stripe API page with `?lang=python` | URL variants of tabs: the Python code is in the file |
| Python `json` docs | Lost code blocks are repaired on a page full of links |
| cwejman.github.io page that does not exist | `not-found`, not a short `ok` |
| Reddit, Mercado Livre, iFood, Google search | Either real content, or `blocked` (then tier 3 is needed). Without a Jina key, Jina is blocked on all four |
| Instagram, X | `login` without a login in the scraping profile (or `ok` after one) |
| NYT article | `paywall` or `blocked`, never a fake `ok` with empty text |
| YouTube video of Fabio Akita (15 min) | Transcript in Portuguese, more than 1,500 words, not the English dub |
| YouTube channel listing | `links` finds 30 or more videos |

## Results of the manual tests (Dec 2026, before this skill existed)

These came from the user's VISIBLE Chrome, not from headless Chrome:

- Tier 1 (Jina) passed: blogs, Wikipedia, GitHub, Medium (free article), Stack Overflow, arXiv PDF, Stripe URL variant, RSS and sitemaps.
- Tier 1 failed: Reddit (blocked), iFood (Cloudflare), NYT (CAPTCHA, 0 characters), Mercado Livre (cookie text only), Google (blocked), Instagram / Facebook / LinkedIn / X (login walls), YouTube (page frame only), TikTok (no speech).
- The visible Chrome passed: Reddit, Mercado Livre, iFood, Google, Instagram (user logged in), YouTube transcript.

Headless Chrome is easier for anti-bot systems to detect, so some `blocked` results are expected. They are not bugs. The skill must report them and offer tier 3.

## Results (headless, 2026-12-14, Windows 11, Chrome 159, no Jina key)

Final run: 14/15 PASS. The one FAIL is expected (YouTube, see below).

| Site | Tier 1 (Jina) | Tier 2 (headless) | Needs tier 3? |
|---|---|---|---|
| akitaonrails.com, pt.wikipedia.org, github.com, arXiv PDF, code.claude.com, Stripe `?lang=python` | ok | not used | no |
| X profile | ok (212 words) | not used | no |
| Instagram profile (no login) | failed | ok (369 words) | no |
| NYT article | captcha | ok (532 words) with a used profile; with a NEW profile: HTTP 403 + DataDome captcha frame → `blocked` | sometimes |
| Reddit | blocked | `blocked` (JS challenge "Prove your humanity") | yes |
| Mercado Livre | empty (cookie text) | `blocked` (HTTP 403, short error page) | yes |
| iFood | captcha | `blocked` (Cloudflare "Um momento… / Executando verificação de segurança") | yes |
| Google search | 403 (Jina abuse block for anonymous users) | `blocked` (anti-bot page) | yes |
| YouTube video | not used | `blocked`: the timedtext request (also the player's own) returns HTTP 200 with 0 bytes | yes (`youtube-visible.md`) |
| YouTube channel listing (`links`) | not used | ok (117 to 145 links) | no |

Bugs found by the first run and fixed:

1. Reddit and iFood challenge pages were saved as `ok` (41 and 44 words). `validate.mjs` now knows "Prove your humanity", "Executando verificação de segurança" and the title "Um momento…". The battery now asks for 100 words or more when a tier-2 case is `ok`.
2. Mercado Livre and NYT came out `empty`: the HTTP 403 and the captcha iframe were lost (`convert.mjs` removes iframes). `fetchPage` now passes the HTTP status and the src of a known captcha frame to `classify`, which returns `blocked` when the page has fewer than 400 words.
3. YouTube gave `error: caption file was empty`. It is now `blocked` with the reason, so the skill offers tier 3.

Tier 3 check (2026-12-14, visible Chrome, Playwright MCP with `--extension`): `references/youtube-visible.md` PASSED on the same video. Portuguese `asr` track, 2,217 transcript words, from 0:00 to 14:53 of 14:56. An ad played first and its captions did not enter the file. On this computer, YouTube transcripts need tier 3.

## Results (2026-12-15, with a free Jina key, before Scrapy with Zyte)

17/18 PASS. The one FAIL is YouTube in headless, as before. That run still had two pages of a personal blog. They are not in the battery now, because repeated tests probably got the address of the user blocked there.

Lost code blocks that were repaired on real pages: go.dev 153, Docusaurus 59, TypeScript 42, Astro 42, MDN 18, Stripe 13, react.dev 12, Wikipedia 8, Tailwind 6. Known limits: the g1.globo.com home page stays `partial` (1 table and 59 headings), and Docusaurus stays `partial` because of 1 block.

Second run on the same day, after the final review (15 URLs and the channel listing): 15/16 PASS. The one FAIL is YouTube in headless again. This run showed an error that the automatic tests did not have: the privacy panel of the NYT is longer than the article, and it came into the file. It is fixed and has a test now.

Real Scrapy with Zyte (same day, quotes.toscrape.com): whole site with a limit of 4 pages, 3 ok and the login page `login`; a JavaScript page came through the Zyte browser. 8 requests with the key check, the same number that Zyte counted. Real cost US$ 0.0019; the scripts had counted at most US$ 0.025.

## Automatic tests

`node --test "<skill>/scripts/test/"` runs without internet and without cost: local servers answer like Jina and Zyte, and the real Scrapy runs against them. The Zyte tests are skipped when Scrapy is not installed, and the browser tests when Google Chrome is not installed.

## When a case fails

1. Read the `why` column.
2. `status` wrong on a page that has content → check `scripts/lib/validate.mjs` patterns.
3. YouTube fails in headless → test `references/youtube-visible.md` in the visible Chrome. If it works there, YouTube may need tier 3 on this computer: write that in this file.
4. Fix, run the battery again, and increase `"version"` in `.claude-plugin/plugin.json` before you push.
