# Routing: which tool for which page

`scrape.mjs` already chooses the way for each page (SKILL.md, Overview) and sends YouTube video URLs to the transcript method (with a Zyte key: only with `--local`).
Use the rules below BEFORE you build the URL list, to save tokens and to avoid partial results.

## Documentation sites

Many docs sites publish a clean Markdown version for AI tools.

1. If the page or the Jina output mentions `llms.txt`, fetch `<origin>/llms.txt` first. It is an index of all pages, often with `.md` links.
2. Try `<page url>.md` (for example `https://code.claude.com/docs/en/memory.md`). In tests this gave clean text; the normal page gave 72,000 tokens of framework data.
3. If there is no `.md` version, `scrape.mjs` retries Jina with a main-content selector when the output is noisy (note `used main-content selector`).

## Pages with tabs, language switchers, accordions

- Many tab controls change the URL (Stripe: `?lang=python`). Find the URL variant (tier 3 snapshot, or read the links), then fetch each variant with `scrape.mjs`. Jina reads them well.
- If the URL does not change: `browser.mjs fetch --expand <url>` opens `<details>` and clicks "show more / ver mais / mostrar mais" controls (max 15 clicks). For other controls, use tier 3 with `browser_snapshot` + `browser_click` on refs.

## Listing pages, archives, channels, feeds

A single render returns only the first items. To save all pages below an address, use `--site` (needs Zyte). To get only a list, use one of these, in this order:

1. RSS or Atom: `<site>/feed`, `<site>/rss`, `<site>/feed.xml`, `<site>/atom.xml`. Substack: `/feed`. YouTube channel (latest 15 videos only): `https://www.youtube.com/feeds/videos.xml?channel_id=<id>`.
2. Sitemap: `<site>/sitemap.xml` (it can point to more sitemaps). It lists every page.
3. `browser.mjs links --match "<regex>" --scrolls 10 <url>` to list the item links. YouTube channel: `--match "/watch\\?v="` on `https://www.youtube.com/@<name>/videos`. Then fetch the items.
4. Feeds that remove old items from the page while you scroll (X, Reddit, some forums): `browser.mjs fetch --collect "article" --scrolls 15 <url>`. In tests a page kept 12 items in the DOM; `--collect` kept all 60.

## YouTube

- Video (`watch?v=`, `youtu.be/`, `/shorts/`, `/live/`): `scrape.mjs` routes it to the transcript method. It takes the original spoken language (auto captions follow the speech). Use `--lang <code>` only when the user wants another language.
- With or without captions, every video goes to the choice list of SKILL.md Step 4 (video-learn).
- Channel or playlist: see "Listing pages". Ask the user which videos to fetch before you fetch many.

## Social media

| Site | Without login | Note |
|---|---|---|
| Instagram | login wall | Post captions and comments are readable after login. Reel speech needs video-learn. |
| X / Twitter | about 5 posts, or one post | Full timeline needs login. Use `--collect "article"`. |
| LinkedIn | auth wall (sometimes a public summary) | Needs login. |
| Facebook | page header only | Needs login. |
| TikTok | profile frame, no captions | Video speech needs video-learn. |
| Reddit | Jina is blocked without a key; with a Jina key it worked | The browser tier usually works without login. |

Login flow: SKILL.md Step 3 (`ask-login`). The user logs in. You never type a password.

## Search result pages

Do not scrape Google or Bing result pages. Jina is blocked there without a key. Use the agent's web search tool to find URLs, then scrape the result pages.

## PDFs and Office files

- PDF URLs go directly to Jina, which parses them. Office URLs: if Zyte is in use, it passes them to Jina. Tier 2 cannot read PDFs. A failure is final: report it.
- Scanned PDFs (images only) and text inside images: out of scope (no OCR). Report them.

## Paywalls

Report one short line per page (`Não acessei: <link> (paywall)`). If the user has a subscription and is logged in to that site in their Chrome, they can choose tier 3. Never try to get around a paywall.

## Jina options (for `jina.mjs`)

| Flag | Header | Use |
|---|---|---|
| `--selector "<css>"` | `X-Target-Selector` | Keep only this part of the page |
| `--remove "<css>"` | `X-Remove-Selector` | Drop parts (nav, footer, ads) |
| `--wait-for "<css>"` | `X-Wait-For-Selector` | Wait for late content |
| `--no-cache` | `X-No-Cache` | Skip Jina's cached copy (1 hour) |
| `--engine browser` | `X-Engine` | Force Jina's own headless browser |
| `--timeout <s>` | `X-Timeout` | Max wait, up to 180 s |

Jina limits: no interactive login, no anti-bot bypass, very large pages can time out (a 25,000-word page took more than 125 s without cache) or come back as plain text. For those, use tier 2.
