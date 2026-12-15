# scraping-detalhado

Claude Code skill that saves the full text of web pages as Markdown files, with few tokens and no lost content.

| Tier | Tool | Window | When |
|---|---|---|---|
| 1 | [r.jina.ai](https://jina.ai/reader) | none | always first |
| 2 | Headless Chrome (own profile) | none | Jina failed: anti-bot, empty page, login wall, YouTube |
| 3 | Your own Chrome (Playwright MCP, `--extension`) | visible | only after you say yes |

It also:

- gets YouTube transcripts in the original spoken language (not the dubbed track, not the ad captions);
- pauses and asks you when a site needs a login (it never types passwords);
- lists paywalled pages in one short line each (it never bypasses paywalls);
- lists every captured video (title, duration, link), also when its transcript is already saved, so you can pick which ones go to the `video-learn` skill;
- converts logged-in pages to Markdown on your computer only.

## Install

```
/plugin marketplace add Worgeen/worgeen-skills
/plugin install scraping-detalhado@worgeen-skills
```

Or add it to your Claude account, so it syncs to your computers: in the Claude app open **Customize → Plugins → Add → Add marketplace**, enter `Worgeen/worgeen-skills`, then add the **scraping-detalhado** plugin. Use one way or the other, not both.

On first use the skill asks where to install its tools (about 15 MB: `playwright-core`, `turndown`, `turndown-plugin-gfm`, `@mixmark-io/domino`). It uses the Google Chrome that is already installed; it does not download a browser.

Requirements: Node.js 18+, Google Chrome (or Microsoft Edge), Playwright MCP with the "Playwright Extension" from the Chrome Web Store (old name: Playwright MCP Bridge) for tier 3.

## Optional: faster with a free Jina key

Without a key, tier 1 reads 20 pages per minute. With a free key from [jina.ai/reader](https://jina.ai/reader) it reads up to 500. The skill offers this once and guides you; you can say no. The key stays in your user environment variable `JINA_API_KEY`, never in the chat or in a project file.

## Test

```
node skills/scraping-detalhado/scripts/selftest.mjs --out <empty folder>
```

See `skills/scraping-detalhado/references/test-battery.md`.

## Release

Increase `"version"` in `.claude-plugin/plugin.json`, commit, push.
