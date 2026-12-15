# Optional: free Jina API key (20 → 500 pages per minute)

Offer this when `doctor.mjs` reports `"offerJinaKey": true`, or when the user asks for it. The skill works without a key.

## Rules

- Never ask the user to paste the key in the chat. If they do, tell them to create a new key and delete that one.
- Do not print the key, write it in a file, or type it for the user.
- If the site asks for a card or a payment, tell the user to stop. The key is optional.

## 1. Ask once

Ask with AskUserQuestion, in the user's language:

- Question: "Do you want to raise the limit from 20 to 500 pages per minute with a free Jina key? It is optional."
- Options:
  - "Yes, guide me": worth it for dozens of pages or more, or for several projects at the same time.
  - "No, continue without it": enough for about 20 pages per job.

Tell the user in one line: the saved text is the same, only the speed changes. With a key, Jina links the requests to the user's account. A free key has a token balance (10 million when this was written) that goes down with use.

Then save the answer: `node "<skill>/scripts/jina-key.mjs" answer yes` (or `no`).
If the answer is no, continue the job and do not ask again.

## 2. Get the key

Send these steps as a numbered list. Say what the user should see after each step.

1. Open https://jina.ai/reader. If a product menu shows, choose **Reader**.
2. Find **API Key** on the page (Ctrl+F, "API key"). Create an account or log in if the site asks.
3. Click the copy icon next to the key. The key starts with `jina_`.

The site can change. If the user does not find the key, ask for a screenshot with the key covered.

## 3. Save the key

Windows:

1. Press the Windows key, type "environment variables", open **Edit environment variables for your account** (pt-BR: "Editar as variáveis de ambiente para sua conta").
2. In the TOP list (user variables), click **New** ("Novo").
3. Name: `JINA_API_KEY`. Type the name, so the copied key stays in the clipboard. Value: Ctrl+V, no quotes, no spaces.
4. Click **OK** two times.

No restart is needed: the scripts read the saved user variable.

macOS / Linux: the user adds `export JINA_API_KEY="..."` to `~/.zshrc` or `~/.bashrc` in their own editor, opens a NEW terminal and starts Claude Code again.

## 4. Test it

Ask the user to say when it is saved, then run `node "<skill>/scripts/jina-key.mjs" test`.

| `status` | Tell the user |
|---|---|
| `ok` | The key works. Continue the job. |
| `missing` | Check the exact name `JINA_API_KEY` and the top list. macOS / Linux: open a new terminal. |
| `invalid` | Copy the key again, complete, and replace the value. A wrong key makes tier 1 fail, so fix it or delete the variable. |
| `no-balance` | The tokens are finished. Delete the variable to go back to the free limit. |
| `error` | Network problem or Jina is down. Try one more time later. |

Do not hold the job for the key: if the user wants to do it later, continue at 20 pages per minute.
