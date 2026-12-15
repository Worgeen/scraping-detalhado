# scraping-detalhado

A Claude Code skill that saves the full text of web pages as Markdown files, with few tokens and no lost content. You write to Claude in normal words, in your language. Claude runs the commands on your computer.

## What it does

It tries these ways, in this order, and stops at the first one that works:

| # | Way | Whose IP address | When |
|---|---|---|---|
| 1 | Scrapy through Zyte API (optional) | Zyte's | First, if you have a Zyte key |
| 2 | [r.jina.ai](https://jina.ai/reader) | Jina's | PDFs, sites Zyte does not serve, and everything when you have no Zyte key |
| 3 | A hidden Chrome on your computer | Yours | Without Zyte: runs by itself after Jina. With Zyte: only after you say yes |
| 4 | Your own visible Chrome | Yours | Only after you say yes |

It also:

- saves a whole site: say "save the whole site https://example.com/docs". It follows the links below that address, stops at 100 pages by default, reads one page at a time, obeys robots.txt, and needs Zyte. A job stops at US$ 0.50 of spending by default. If a site refuses, it stops on that site. It shows what is left of your free credit;
- gets YouTube transcripts in the original spoken language;
- pauses and asks you when a site needs a login (it never types passwords);
- lists paywalled pages in one short line each (it never bypasses paywalls);
- lists every captured video (title, duration, link), so you can pick which ones go to the `video-learn` skill.

## Start from zero

You need nothing installed. You do not need to know how to program. Windows steps come first. The difference for macOS and Linux is one line where it exists.

The fastest path is steps 1 to 6 and 8. It needs no Python and no Zyte. Steps 7 and 9 are optional.

### 1. Get a Claude account

1. Open https://claude.ai and create an account.
2. Claude Code needs a paid plan (Pro, Max, Team or Enterprise). The free plan does not include it.

You should see the Claude home page when you are logged in.

### 2. Install Git

Claude Code uses Git to get this plugin from GitHub.

1. Open https://git-scm.com/downloads/win.
2. Download the installer and open it.
3. Click **Next** on every page, then **Install**, then **Finish**.

macOS: skip this step. The system offers to install Git when it is needed. Linux: install `git` with your package manager.

### 3. Install Node.js

1. Open https://nodejs.org/en/download.
2. Choose the **LTS** version for Windows and download the installer.
3. Open it and click **Next** until **Install**, then **Finish**.
4. To check: press the Windows key, type `PowerShell`, press Enter. Type `node --version` and press Enter.

You should see a number like `v26.15.0`.

macOS and Linux: same site, same LTS version.

### 4. Install Google Chrome

1. Open https://www.google.com/chrome and click **Download Chrome**.
2. Open the installer and wait. Chrome opens by itself at the end.

No Chrome? Go on. The skill can use Microsoft Edge, which Windows already has.

### 5. Install Claude Code

1. Open PowerShell (Windows key, type `PowerShell`, Enter). You do not need Administrator.
2. Copy this line, paste it in the window and press Enter:

   ```
   irm https://claude.ai/install.ps1 | iex
   ```

3. Close PowerShell and open it again.
4. Type `claude --version` and press Enter. You should see a version number.
5. Type `cd Documents` and press Enter. This enters your Documents folder: the pages that you save go there.
6. Type `claude` and press Enter.
7. The first time, Claude Code asks you to log in. A page opens in your browser. Use the account from step 1.

You should see a text box where you can write to Claude. The next steps use this box.

macOS and Linux: open Terminal and run `curl -fsSL https://claude.ai/install.sh | bash`. Official page: https://code.claude.com/docs/en/setup

### 6. Install the plugin

Type these two lines in the Claude text box, one at a time, and press Enter after each:

```
/plugin marketplace add Worgeen/worgeen-skills
/plugin install scraping-detalhado@worgeen-skills
```

You should see a message that the plugin is active.

Other way: add it to your Claude account so it syncs to your computers. In the Claude app open **Customize**, then **Plugins**, then **Add**, then **Add marketplace**. Enter `Worgeen/worgeen-skills` and add **scraping-detalhado**. Use one way or the other, not both.

### 7. Install Python (optional, only for Zyte)

Skip this step if you do not want Zyte. The skill works without it.

1. Open https://www.python.org/downloads/ and download Python 3.11 or newer.
2. Open the installer. If it shows **Add python.exe to PATH**, tick it.
3. Click **Install Now**.

macOS: use the same site. Linux: install `python3` and `python3-venv`.

### 8. First use

Write to Claude, for example:

> Save this page as Markdown: https://example.com

The skill then:

1. checks what is missing;
2. tells you what it will install (about 15 MB of tools) and asks where. It suggests a folder on your computer: you can accept it;
3. installs the tools and saves the page.

It uses the Chrome or Edge that is already on your computer. It does not download a browser.

Claude tells you the name of the saved file. A Markdown file is a text file: you can open it with Notepad.

### 9. Optional: Zyte account and key

Zyte is a paid service with a free trial. With it, the sites see Zyte's internet address and not yours, and you can save a whole site at once.

1. Open https://app.zyte.com/account/signup/zyteapi and create an account. You get US$ 5 of free credit for the first billing month.
2. Write to Claude: "Set up Zyte". Claude shows you each step: you copy your key (a long code that works like a password) from the Zyte page and save it in a Windows setting. Never paste the key in the chat.
3. Claude then installs the Python part (about 100 MB) in the folder from step 8. If Python is missing, Claude asks you to do step 7 first.
4. Claude tests the key and tells you if it works.

### 10. First whole-site example

After step 9, say:

> Save the whole site https://docs.example.com/guide/ as Markdown

Claude saves up to 100 pages, one page at a time, and tells you what is left of your free credit.

## If something fails

| What you see | What to do |
|---|---|
| `claude` is not found | Close PowerShell and open it again. If it still fails, see https://code.claude.com/docs/en/troubleshoot-install.md |
| `node` is not found | Install Node.js (step 3), then open a new PowerShell |
| The plugin command is not found | Update Claude Code, or run `claude update`, then try again |
| Claude says Chrome was not found | Install Chrome (step 4). The skill can also use Microsoft Edge |
| The install of the tools fails | Check your internet and say "try again". Claude shows the last lines of the error |
| Zyte says the key is missing | Check the name `ZYTE_API_KEY` in the top list of your Windows settings. Open a new terminal on macOS and Linux |
| Zyte says the key is invalid | Copy the full key again and replace the value |
| Zyte says the account is suspended | The free credit ended. Set a spending limit in the Zyte dashboard, or go on without Zyte |
| A site asks you to log in | Claude pauses and tells you. Log in in the window that opens, then say "continue" |
| A page is paywalled | Claude lists it and does not bypass it |

## What costs money

- Claude Code: needs a paid Claude plan.
- Zyte: US$ 5 free for the first billing month. After that the account is suspended until you set a spending limit, so nothing is charged by surprise. Failed requests are free. Each job stops at US$ 0.50 by default.
- Jina: free, with a limit. Without a key it reads 20 pages per minute. A free key raises it to 500 (see below).
- Everything else (Node.js, Chrome, Git, Python, this skill) is free.

## Optional: faster with a free Jina key

The skill offers this once and guides you. You can say no. The key stays in your user environment variable `JINA_API_KEY`, never in the chat or in a project file. See `skills/scraping-detalhado/references/jina-key.md`.

## For developers: test

```
node skills/scraping-detalhado/scripts/selftest.mjs --out <empty folder>
```

See `skills/scraping-detalhado/references/test-battery.md`. The automatic tests need no internet: `node --test skills/scraping-detalhado/scripts/test/`.

## For developers: release

Increase `"version"` in `.claude-plugin/plugin.json`, commit, push.
