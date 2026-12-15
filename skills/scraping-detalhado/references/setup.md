# Setup (first run, or when doctor.mjs reports a problem)

The scripts need 4 npm packages (about 15 MB in total):

| Package | Why |
|---|---|
| `playwright-core` | Controls the headless browser (tier 2). It uses the Google Chrome that is already installed. It does NOT download a browser. |
| `turndown` + `turndown-plugin-gfm` | HTML → Markdown on this computer. Jina uses the same library. |
| `@mixmark-io/domino` | Reads HTML without a browser (used by the converter). |

The packages go to a folder that the user chooses, not to the plugin folder.
The headless browser profile (cookies and logins of the scraping browser) goes to `<that folder>\chrome-profile`. This profile grows with time, so keep it on a disk with free space.

## Procedure

1. Tell the user in 2 lines what you will install and why (use the table above, in the user's language).
2. Ask with AskUserQuestion:
   - Question: "Install the scraping-detalhado tools (about 15 MB)? Where?"
   - Options: the suggested folder (see below), "Other folder" (the user types it), "Do not install".
   - Suggested folder:
     - Windows with a `D:` drive: `D:\Dev\tools\scraping-detalhado`
     - Other Windows: `%USERPROFILE%\.scraping-detalhado-deps`
     - macOS / Linux: `~/.scraping-detalhado-deps`
   - Check the user's saved preferences first. If they name a disk or folder for programs, suggest a folder there.
3. If the user says no: tier 1 still works. Run `scrape.mjs` with `--no-browser`. Tell the user that tier 2, local conversion and YouTube need the install.
4. If the user says yes, run:
   ```
   node "<skill>/scripts/setup.mjs" --deps-dir "<chosen folder>"
   ```
   It copies `package.json`, runs `npm install`, and writes the config file `~/.scraping-detalhado.json` (a few bytes).
5. Run `node "<skill>/scripts/doctor.mjs" --deep`. It opens headless Chrome once. Expect `"ok": true`.
6. Tell the user it is ready, in one line.

## If npm install fails

- `npm` not found: Node.js is not installed. Ask the user to install Node.js LTS from nodejs.org, then run the procedure again.
- Network error: ask the user to check the internet connection, then retry once.
- Other error: show the last 5 lines of `stderr` from the JSON output and stop.

## No Chrome

`doctor.mjs` reports `NO_CHROME` when Google Chrome is not in the usual folders.

- Windows always has Microsoft Edge. Run setup again with `--channel msedge` (the user does not need to install anything).
- Or ask the user to install Google Chrome, then run `doctor.mjs --deep` again.

## Move or remove

- Move: run `setup.mjs --deps-dir "<new folder>"`, then delete the old folder (ask the user first).
- Remove: delete the chosen folder and `~/.scraping-detalhado.json` (ask the user first).

## Optional: Jina API key

Without a key: 20 requests per minute. With a free key from jina.ai: 500 per minute and 10M free tokens.
The user sets it as the environment variable `JINA_API_KEY`. Do not write the key in any file and do not type it for the user.
