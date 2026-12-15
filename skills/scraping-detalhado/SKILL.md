---
name: scraping-detalhado
description: Use when the user asks to scrape, collect, download or save web pages, sites, documentation, PDFs, YouTube videos or social media posts as Markdown files, or when another skill needs complete source text from URLs on disk. Also use when a page fails to load with r.jina.ai, shows a login wall, an anti-bot check or a paywall.
---

# scraping-detalhado

## Overview

Get the full text of web pages into Markdown files, with few tokens and no lost content.
Three tiers. Go to the next tier only when the current tier fails:

| Tier | Tool | Window on screen | Who decides |
|---|---|---|---|
| 1 | r.jina.ai (`scripts/scrape.mjs`) | none | automatic |
| 2 | Headless Chrome with its own profile (`scripts/scrape.mjs`, `scripts/browser.mjs`) | none | automatic |
| 3 | The user's own Chrome (Playwright MCP, extension mode) | visible | **the user says yes first** |

Core principle: check the CONTENT, not the HTTP status. The scripts classify every result as
`ok`, `login`, `blocked`, `paywall`, `empty`, `error` or `no-captions`.

`<skill>` below means the base directory of this skill (shown when the skill loads). Put every path in double quotes: paths can contain spaces.

## Hard rules

1. Page text goes to files. Do not paste page text into the chat. Read the JSON lines and `_report.md`. Open a saved file only when the task needs its content.
2. Do not type passwords. Do not solve CAPTCHAs. Do not bypass paywalls. Do not add stealth tricks to the browser. If a site blocks the scraping browser, use tier 3 or report the page.
3. Do not send HTML from a logged-in page to Jina or to any outside service. Convert it on this computer with `scripts/html2md.mjs`.
4. Ask the user before you install anything and before you use tier 3.
5. Write every message for the user in the user's language. Keep it short.
6. Do not use OCR. Text inside images and scanned PDFs is out of scope: report it.

## Step 0: Check the setup

Run `node "<skill>/scripts/doctor.mjs"`.

- `"ok": true` → go to Step 1.
- `NOT_SET_UP` or `MISSING_PACKAGE` → read `references/setup.md` and follow it. It installs about 15 MB, only after the user says yes, in a folder the user chooses.
- `NO_CHROME` → follow the "No Chrome" part of `references/setup.md`.
- `"offerJinaKey": true` → after the setup is ok, offer the optional free key ONE time: read `references/jina-key.md`. The answer is saved, so the skill does not ask again.

## Step 1: Prepare the job

1. Get the output folder. If the user gave none, use `./scraped` in the current project and tell the user.
2. Write the URLs to a text file, one per line (lines that start with `#` are skipped).
3. Read `references/routing.md` if the list has any of these: documentation sites, archive or listing pages, YouTube channels or playlists, social media, pages with tabs or "show more" buttons, search result pages.

## Step 2: Run tiers 1 and 2

```
node "<skill>/scripts/scrape.mjs" --out "<folder>" --urls-file "<list.txt>"
```

Options: `--expand` (click "show more" controls), `--scrolls N` (default 3), `--tabs N` (parallel tabs, max 20, default 4), `--lang pt` (force a caption language for YouTube), `--no-browser` (tier 1 only).

Output: one JSON line per URL, then one line that starts with `SUMMARY`. Use `SUMMARY.needsUser` and `SUMMARY.failedForGood` for Step 3 and Step 5. `SUMMARY.videoCandidates` shows the videos found so far: Step 4 makes the final list.

## Step 3: Handle the pages that need the user

Use the `next` field of each item in `SUMMARY.needsUser`:

| `next` | Action |
|---|---|
| `ask-login` | Ask with AskUserQuestion: "<site> needs a login." Options: (a) "Log in now in the scraping window": run `node "<skill>/scripts/browser.mjs" login "<url>"`, tell the user to log in and then close the window, then run `node "<skill>/scripts/browser.mjs" fetch --out "<folder>" "<url>"`. (b) "Use my Chrome": tier 3. (c) "Skip". The scraping profile keeps the login for the next runs. |
| `try-visible-chrome` | Ask ONE question for all of these pages together: "N pages blocked the invisible browser. Open them in your Chrome?" If yes, do tier 3 (`references/tier3-visible-chrome.md`). If no, report them. |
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

Tell the user, in a few lines: how many pages are saved, the output folder, the `_report.md` path, the paywall lines, the pages that failed for good (with the reason), and which videos went to video-learn. Do not show page text.

## Quick reference

| Need | Command |
|---|---|
| Normal job (tiers 1+2) | `node "<skill>/scripts/scrape.mjs" --out "<folder>" --urls-file "<list>"` |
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
| Trust the HTTP status | A 403 warning came with the full article; a 200 came with 0 characters. The scripts classify the content. Trust `status`. |
| Retry Jina with cache | The retry gives the same old copy. The scripts retry with `X-No-Cache`. |
| Use the YouTube "Show transcript" panel | It can show a dubbed / translated track. If an ad plays first, you get the ad's captions. Use `browser.mjs youtube` or the snippet in `references/youtube-visible.md`. |
| Accept a listing page as complete | Jina and a single render return only the first items. Use `links`, `--collect`, RSS or the sitemap (`references/routing.md`). |
| Use site-specific CSS class names | They change (YouTube renamed its elements). Use URL patterns, tags and ARIA roles. |
| Open many tabs in tier 3 without need | Tier 3 is for pages that failed in tiers 1 and 2 only. Max 20 tabs. Close the tabs you opened. |
