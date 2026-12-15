# Optional: Zyte API key (Scrapy through Zyte, whole-site mode)

Offer this when `doctor.mjs` reports `"offerZyte": true`, or when the user asks for it or asks for `--site`. The skill works without it.

## Rules

- Never ask the user to paste the key in the chat. If they do, tell them to create a new key in the Zyte dashboard and delete that one.
- Do not print the key, write it in a file, or type it for the user.
- Failed requests are free. The free credit is US$ 5 for the first billing month. When it ends the account is suspended until the user sets a spending limit, so there is no automatic charge.
- If any page asks for a payment before the user wants it, tell the user to stop and show you the page (without card data).
- Tell the user: Zyte requests leave from Zyte's IP addresses, and Zyte sees which pages are read.

## 1. Ask once

Ask with AskUserQuestion, in the user's language:

- Question: "Do you want to use Zyte? It is optional. The sites see Zyte's address and not yours, and you can save a whole site at once."
- Options:
  - "Yes, guide me": needs a free Zyte account. Python 3.11 or newer is needed for the Scrapy part.
  - "No, continue without it": the skill uses Jina and Chrome as before.

Then save the answer: `node "<skill>/scripts/zyte.mjs" answer yes` (or `no`). If no, continue the job and do not ask again.

## 2. Get the key

Send these steps as a numbered list. Say what the user should see after each step.

1. Open https://app.zyte.com/account/signup/zyteapi and create an account. Say the free credit is US$ 5 for the first billing month. Ask the user for the day they created the account: the free month starts on that day.
2. Log in and open https://app.zyte.com/o/zyte-api/api-access. If the page does not open, look for **Zyte API** and then **API Access** in the menu.
3. Copy the Zyte API key with the copy button. Do NOT use a Scrapy Cloud key.

The site can change. If the user does not find the key, ask for a screenshot with the key covered.

## 3. Save the key

Windows:

1. Press the Windows key, type "environment variables", open **Edit environment variables for your account**.
2. In the TOP list (user variables), click **New**.
3. Name: `ZYTE_API_KEY`. Type the name, so the copied key stays in the clipboard. Value: Ctrl+V, no quotes, no spaces.
4. Click **OK** two times.

No restart is needed: the scripts read the saved user variable.

macOS / Linux: the user adds `export ZYTE_API_KEY="..."` to `~/.zshrc` or `~/.bashrc` in their own editor, opens a NEW terminal and starts Claude Code again.

## 4. Python for the Scrapy part

Run `node "<skill>/scripts/doctor.mjs"` and read `zyte.scrapy`.

1. If it is not ready, the tools folder must exist first (see `references/setup.md`).
2. Run `node "<skill>/scripts/setup.mjs" --scrapy`. It builds a Python environment in the same folder (about 100 MB) and needs Python 3.11 or newer.
3. If Python is missing or older, ask the user to install it from https://www.python.org/downloads/. On Windows, tick **Add python.exe to PATH** if the installer shows it. Then run the command again. If Python is installed in an unusual place, add `--python "<path>"`.

## 5. Test it

Ask the user to say when the key is saved, then run `node "<skill>/scripts/zyte.mjs" test`. It makes one real request (at most US$ 0.0013).

| `status` | Tell the user |
|---|---|
| `ok` | The key works. Continue the job. |
| `missing` | Check the exact name `ZYTE_API_KEY` and the top list. macOS / Linux: open a new terminal. |
| `invalid` | Copy the key again, complete, and replace the value. Check that it is the Zyte API key. |
| `suspended` | The free credit ended. The user can set a spending limit in the Zyte dashboard, or go on without Zyte. |
| `error` | Network problem or Zyte is down. Try one more time later. |

Then save the trial start day so the skill can show the credit that is left:
`node "<skill>/scripts/zyte.mjs" credit --start YYYY-MM-DD`. To see the balance: `node "<skill>/scripts/zyte.mjs" balance`.

Do not hold the job for Zyte: if the user wants to do it later, continue with Jina and Chrome.
