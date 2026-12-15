# Tier 3: the user's visible Chrome (Playwright MCP, extension mode)

Use tier 3 only for pages that failed in tiers 1 and 2, and only after the user says yes.
It uses the user's real Chrome profile: their logins, their cookies. Windows open on the screen.

## Rules

- Use the Playwright MCP tools of the server that runs with `--extension` (Chrome Web Store: "Playwright Extension", old name "Playwright MCP Bridge").
- Interact with `browser_snapshot` and element refs. Take screenshots only to debug a visual problem, or if the user asks.
- Open new tabs for your work. Do not use or close the user's own tabs.
- Max 20 tabs at the same time. Close every tab you opened when you finish.
- Read only. Do not post, like, follow, buy, send forms or change settings.
- Do not type passwords. If a login page shows, ask the user to log in in that tab, and wait.
- Do not solve CAPTCHAs. If a challenge shows, ask the user to complete it, or skip the page.
- Do not return page HTML or text into the chat. Save it to a file with the `filename` parameter.

## Procedure for one page

1. `browser_tabs` action `new` with the URL.
2. If the page needs clicks (tabs, "show more", cookie banner with a "reject" option), take `browser_snapshot`, then `browser_click` on the refs. For a cookie banner, choose the option that rejects non-essential cookies.
3. Save the main HTML to a file. Use an ABSOLUTE path inside the output folder:
   ```
   browser_evaluate
     format: "string"
     filename: "<output folder>\_tmp\<short-name>.html"
     function: () => '<html><head><title>' + document.title.replace(/</g, '') + '</title></head><body>' +
                     (document.querySelector('main, article, [role="main"]') || document.body).outerHTML + '</body></html>'
   ```
   If the tool reports that it saved the file in another place, use that path.
4. Convert on this computer:
   ```
   node "<skill>/scripts/html2md.mjs" --in "<that file>" --url "<page url>" --out "<output folder>" --delete-in
   ```
   Check the JSON line. If `status` is not `ok`, read `reason`.
5. `browser_tabs` action `close` for the tab.

## Feeds that drop old items (X, Reddit)

Replace the function in step 3 with this one. It scrolls and keeps each item once. Change `sel` and the number of rounds if needed.

```js
async () => {
  const sel = 'article';
  const kept = new Map();
  for (let i = 0; i < 15; i++) {
    document.querySelectorAll(sel).forEach((e) => {
      const k = e.innerText.slice(0, 300);
      if (k.trim() && !kept.has(k)) kept.set(k, e.outerHTML);
    });
    window.scrollBy(0, innerHeight * 2);
    await new Promise((r) => setTimeout(r, 1500));
  }
  return '<html><head><title>' + document.title.replace(/</g, '') + '</title></head><body><main>' +
    [...kept.values()].join('\n') + '</main></body></html>';
}
```

## YouTube in the visible Chrome

Use the snippet in `references/youtube-visible.md`. Then convert with `html2md.mjs --markdown`.

## Many pages

Open up to 20 tabs, then do steps 3 to 5 for each one. Do not keep tabs open while you wait for the user.
