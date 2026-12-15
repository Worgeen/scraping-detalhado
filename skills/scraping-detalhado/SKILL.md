---
name: scraping-detalhado
description: Use when the user asks to scrape, collect, download or save web pages, sites, documentation, PDFs, YouTube videos or social media posts as Markdown files, or when another skill needs complete source text from URLs on disk. Also use when a page fails to load with r.jina.ai, shows a login wall, an anti-bot check or a paywall.
---

# scraping-detalhado

## Overview

Get the full text of web pages into Markdown files, with few tokens and no lost content.
`scripts/scrape.mjs` goes to the next way only when the current way fails:

| Way | Tool | The site sees | With a Zyte key | Without a Zyte key |
|---|---|---|---|---|
| Zyte | Scrapy through Zyte API: a simple request, then the Zyte browser | Zyte's address | automatic, first | not used |
| Tier 1 | r.jina.ai | Jina's address | automatic: PDFs, sites that Zyte does not serve | automatic, first |
| Tier 2 | Headless Chrome with its own profile | **the user's address** | **the user says yes first** (`--local`) | automatic |
| Tier 3 | The user's own Chrome (Playwright MCP, extension mode), visible | **the user's address** | **the user says yes first** | **the user says yes first** |

Core principle: check the CONTENT, not the HTTP status. The scripts classify every result as
`ok`, `partial`, `not-found`, `not-fetched`, `login`, `blocked`, `paywall`, `empty`, `error` or `no-captions`.

- `partial`: the text is saved, but code blocks, tables or headings of the page are missing in it. `missing` lists them. Never report a partial page as complete.
- `not-found`: the site says 404 or 410 and the page is short. Nothing is saved. Do not retry.
- `not-fetched`: the spending limit of the job was reached before this page.
- `error` with "not a web address": the line of the list is not an http or https address. Correct it with the user.
- A note "completeness not compared" means that there was no HTML to compare with (for example a PDF).

With Zyte, the page arrives as HTML, so one request is enough to convert it and to check it.
Jina's Markdown often loses code blocks. Without Zyte, the scripts download the page itself, then try the headless browser (both free), to find what is missing and repair it. They ask Jina for HTML (costs more tokens) only when neither works.

`<skill>` below means the base directory of this skill (shown when the skill loads). Put every path in double quotes: paths can contain spaces.

## Hard rules

1. Page text goes to files. Do not paste page text into the chat. Read the JSON lines and `_report.md`. Open a saved file only when the task needs its content.
2. Do not type passwords. Do not solve CAPTCHAs. Do not bypass paywalls. Do not add stealth tricks to the browser. If a site blocks the scraping browser, use tier 3 or report the page.
   When a site refuses (`blocked`), the scripts stop on that site for the rest of the job: the other pages of that site get `blocked` too, with the reason "not requested". With Zyte this covers Zyte, its browser and Jina. Without Zyte it covers this computer. Do not try it again by another way to get around the refusal: many requests got the address of a user blocked. If the user says that a site blocked them, or wants no contact with a site: `node "<skill>/scripts/zyte.mjs" skip add <site>`.
3. Do not send HTML from a logged-in page to Jina or to any outside service. Convert it on this computer with `scripts/html2md.mjs`.
4. Ask the user before you install anything, before you use tier 3, before `--local` when Zyte is in use, and before you raise `--max-usd` or `--max-pages`.
5. Write every message for the user in the user's language. Keep it short.
6. Do not use OCR. Text inside images and scanned PDFs is out of scope: report it.

## Step 0: Check the setup

Run `node "<skill>/scripts/doctor.mjs"`.

- `"ok": true` → go to Step 1.
- `NOT_SET_UP` or `MISSING_PACKAGE` → read `references/setup.md` and follow it. It installs about 15 MB, only after the user says yes, in a folder the user chooses.
- `NO_CHROME` → follow the "No Chrome" part of `references/setup.md`.
- `"offerZyte": true` → after the setup is ok, offer Scrapy with Zyte ONE time: read `references/zyte-key.md`. The answer is saved.
- `"offerJinaKey": true` → offer the optional free Jina key ONE time, in a later message: read `references/jina-key.md`. The answer is saved.
- `zyte.credit` → if it is there, tell the user in one line what is left (see "Zyte credit").

## Step 1: Prepare the job

1. Get the output folder. If the user gave none, use `./scraped` in the current project and tell the user.
2. Write the URLs to a text file, one per line (lines that start with `#` are skipped).
3. Read `references/routing.md` if the list has any of these: documentation sites, archive or listing pages, YouTube channels or playlists, social media, pages with tabs or "show more" buttons, search result pages.

## Step 2: Run the job

```
node "<skill>/scripts/scrape.mjs" --out "<folder>" --urls-file "<list.txt>"
```

Whole site (needs Zyte): give the start address. It follows the links below that address, obeys robots.txt and stops at the page limit.

```
node "<skill>/scripts/scrape.mjs" --out "<folder>" --site "<start url>" --max-pages 100
```

Before a whole-site job, tell the user the start address, the page limit and the spending limit. `SUMMARY.site.linksNotVisited` above 0 means that the site has more pages: tell the user, and ask before you run it with a higher limit.

Options:
- `--max-usd 0.50`: spending limit of this job with Zyte. The scripts count each request at the highest list price (US$ 0.00127 simple, US$ 0.01608 browser), so the real cost is usually lower.
- `--local`: read these pages only with the headless browser on this computer (also YouTube). Use it only for pages with `next: "ask-local"`, after the user says yes.
- With the headless browser: `--expand` (click "show more" controls), `--scrolls N` (default 3), `--tabs N` (different sites in parallel, max 20, default 4; one page at a time for each site), `--lang pt` (force a caption language for YouTube).
- `--no-browser` (never open Chrome), `--no-zyte` (do not use the Zyte key).

Output: one JSON line per URL, then one line that starts with `SUMMARY`. Use `SUMMARY.needsUser`, `SUMMARY.partial` and `SUMMARY.failedForGood` for Step 3 and Step 5. `SUMMARY.zyte.problem` says why Zyte did not work (wrong key, suspended account, Scrapy stopped): tell the user. In a whole-site job, "Scrapy stopped" means that pages are missing. `SUMMARY.videoCandidates` shows the videos found so far: Step 4 makes the final list.

## Step 3: Handle the pages that need the user

Use the `next` field of each item in `SUMMARY.needsUser`:

| `next` | Action |
|---|---|
| `ask-login` | Ask with AskUserQuestion: "<site> needs a login." Options: (a) "Log in now in the scraping window": run `node "<skill>/scripts/browser.mjs" login "<url>"`, tell the user to log in and then close the window, then run `node "<skill>/scripts/browser.mjs" fetch --out "<folder>" "<url>"`. (b) "Use my Chrome": tier 3. (c) "Skip". The scraping profile keeps the login for the next runs. |
| `try-visible-chrome` | Ask ONE question for all of these pages together: "N pages refused the scraper. Open them in your Chrome? The sites will see your internet address." If yes, do tier 3 (`references/tier3-visible-chrome.md`). If no, report them. |
| `ask-local` | Ask ONE question for all of these pages together: "N pages could not be read from outside. Read them with a hidden browser on your computer? The sites will see your internet address." If yes: `node "<skill>/scripts/scrape.mjs" --out "<folder>" --local --urls-file "<list of these pages>"`. If no, report them. |
| `ask-budget` | Tell the user how many pages are missing and the limit. If they want more, run the job again with only these pages and the `--max-usd` that they accept. |
| `paywall` | Do not retry. Report one line per page, for example: `Não acessei: <link> (paywall)`. |
| `video-learn` | Step 4 (all videos go there, not only these). |

## Step 4: Offer EVERY captured video to video-learn

Do this after Step 3, one time per job, when the job has one video or more. A saved transcript does not remove a video from the list: the transcript has the speech, and video-learn also gets the screen text, the images and the pacing. The user chooses.

1. List the videos of this job, from all tiers: `node "<skill>/scripts/videos.mjs" --out "<folder>" --urls-file "<list.txt>"`. `COUNT 0` → go to Step 5.
2. For items with `check: true`, or with no title or duration, run `node "<skill>/scripts/browser.mjs" probe "<url>" ...`. Remove an item with `check: true` only if the probe opened the page and found 0 videos. If a login or a block stopped the probe, keep the item and show `?`. If the item is a profile or a feed, use the links of its videos, not the page link.
3. Show the list in the chat. First line: the number of videos. Then one line per video: `N. <title> — <duration> — <text status> — <link>`. Text status from `text`: `transcript` = speech saved, `page` = only the post text saved, `none` = no text.
4. Ask which ones go to video-learn. Never send a video that the user did not select.
   - 1 to 12 videos: AskUserQuestion, `multiSelect: true`, 3 videos per question plus the option "None of these". Label: short title + duration. Description: text status + link.
   - More than 12: ask the user to answer with the numbers, "all" or "none".
5. Use the `video-learn` skill (plugin `video-learn@worgeen-skills`) for the selected URLs, one video at a time. It has its own setup questions: follow them. If it is not installed, tell the user and go to Step 5.

## Step 5: Finish

Tell the user, in a few lines: how many pages are saved, the output folder, the `_report.md` path, the paywall lines, the partial pages with what is missing (`SUMMARY.partial`), the pages that failed for good (with the reason), and which videos went to video-learn. If Zyte was used, also what is left of the credit. Do not show page text.

## Zyte credit

Each time that Zyte is used or discussed, show what is left, for example: "Zyte: US$ 4.98 of US$ 5 left, 29 days". The numbers are in `SUMMARY.zyte.credit` and in `node "<skill>/scripts/zyte.mjs" balance`.

- `estimated: true` means that the scripts counted the highest price: say "at least US$ X left".
- If the Zyte MCP server is connected, get the real cost with its tool `zyte_api_usage_stats` (start_time = the day the trial started), then save it: `node "<skill>/scripts/zyte.mjs" sync <usd>`.
- No `credit` → ask the user one time for the day the trial started, then run `zyte.mjs credit --start YYYY-MM-DD`.
- Less than US$ 0.50 or less than 3 days left → say it before the job starts.

## Quick reference

| Need | Command |
|---|---|
| Normal job | `node "<skill>/scripts/scrape.mjs" --out "<folder>" --urls-file "<list>"` |
| Whole site | `node "<skill>/scripts/scrape.mjs" --out "<folder>" --site "<start url>" --max-pages 100` |
| Zyte key check, credit left | `node "<skill>/scripts/zyte.mjs" test`, `zyte.mjs balance` |
| Never contact a site | `node "<skill>/scripts/zyte.mjs" skip add <site>` |
| One page, tier 1 only, with Jina options | `node "<skill>/scripts/jina.mjs" --out "<folder>" [--selector css] [--remove css] [--wait-for css] [--no-cache] <url>` |
| One page, tier 2 only | `node "<skill>/scripts/browser.mjs" fetch --out "<folder>" [--expand] [--collect css] [--selector css] <url>` |
| Feed that drops old items while you scroll (X, Reddit) | `browser.mjs fetch --collect "article" --scrolls 15 <url>` |
| All links of a listing page (channel, archive) | `browser.mjs links --match "<regex>" --scrolls 10 <url>` |
| YouTube transcript only | `browser.mjs youtube --out "<folder>" [--lang pt] <url>` |
| All videos captured in a job | `node "<skill>/scripts/videos.mjs" --out "<folder>" --urls-file "<list>"` |
| Title + duration of videos | `browser.mjs probe <url> ...` |
| Login in the scraping profile | `browser.mjs login <url>` (visible window) |
| Tier 3 HTML saved from the user's Chrome → Markdown | `node "<skill>/scripts/html2md.mjs" --in "<file.html>" --url "<url>" --out "<folder>" --delete-in` |
| Check after install, or after an update | `node "<skill>/scripts/doctor.mjs" --deep` |
| Live test battery | `node "<skill>/scripts/selftest.mjs" --out "<empty test folder>"` (see `references/test-battery.md`) |

Jina without a key allows 20 requests per minute; the scripts space the calls. With the optional free key (`JINA_API_KEY`) the limit is 500 per minute. If the user asks for the key later, or wants to check it, read `references/jina-key.md`.

## Common mistakes (found in real tests)

| Mistake | What to do |
|---|---|
| Trust the Jina Markdown for code | It lost all code blocks on the Python docs, Wikipedia and GitHub. The scripts compare it with the HTML. Look at `partial`. |
| Trust the HTTP status | A 403 warning came with the full article; a 200 came with 0 characters. The scripts classify the content. Trust `status`. |
| Retry Jina with cache | The retry gives the same old copy. The scripts retry with `X-No-Cache`. |
| Use the YouTube "Show transcript" panel | It can show a dubbed / translated track. If an ad plays first, you get the ad's captions. Use `browser.mjs youtube` or the snippet in `references/youtube-visible.md`. |
| Accept a listing page as complete | Jina and a single render return only the first items. Use `--site`, `links`, `--collect`, RSS or the sitemap (`references/routing.md`). |
| Use site-specific CSS class names | They change (YouTube renamed its elements). Use URL patterns, tags and ARIA roles. |
| Send many requests to one site from the user's computer | A site blocked the address of a user after a day of repeated tests. The scripts read one page at a time for each site, with a pause. Do not run the same list again and again. |
| Open many tabs in tier 3 without need | Tier 3 is for pages that failed in tiers 1 and 2 only. Max 20 tabs. Close the tabs you opened. |
