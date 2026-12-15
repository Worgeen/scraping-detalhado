// Decide if scraped content is real content or a wall (login, anti-bot, paywall, empty page).
// Never trust the HTTP status alone: in tests a 403 warning came with the full article,
// and a 200 response came with 0 characters.

const BLOCK = [
  /you['’]ve been blocked by network security/i,
  /just a moment\.\.\./i,
  /performing security verification/i,
  /verify you are (a )?human/i,
  /unusual traffic/i,
  /tr[aá]fego incomum/i,
  /attention required/i,
  /access denied/i,
  /request blocked/i,
  /checking your browser/i,
  /are you a robot/i,
  /\bcaptcha\b/i,
  /prove your humanity/i,
  /executando verifica[cç][aã]o de seguran[cç]a/i,
  /^um momento(…|\.\.\.)/im,
];

// HTTP codes that anti-bot systems send with a short challenge or error page.
const BLOCK_HTTP = new Set([401, 403, 429, 503]);

const LOGIN = [
  /\blog ?in\b/i,
  /\bsign ?in\b/i,
  /\bsign up\b/i,
  /\bentrar\b/i,
  /\bcadastr(e|ar)-se\b/i,
  /fa[cç]a login/i,
  /agree & join/i,
  /authwall/i,
];

const PAYWALL = [
  /subscribe to (continue|read|keep reading)/i,
  /already a subscriber/i,
  /subscriber[- ]only/i,
  /for subscribers only/i,
  /member-only story/i,
  /assine para (continuar|ler)/i,
  /exclusivo para assinantes/i,
  /j[aá] [eé] assinante/i,
];

export function countWords(text) {
  return (text || '').split(/\s+/).filter(Boolean).length;
}

// Share of characters that sit in lines that look like JSON or JS (framework data dumps).
export function noiseRatio(text) {
  if (!text) return 0;
  let noisy = 0;
  for (const line of text.split('\n')) {
    const quotes = (line.match(/":/g) || []).length;
    if (line.length > 200 && quotes > 5) noisy += line.length;
  }
  return noisy / text.length;
}

/**
 * @param {{url:string, title?:string, content:string, warning?:string, finalUrl?:string,
 *          httpStatus?:number, challengeFrame?:string, words?:number}} r
 *   words: words of the main part, when the caller knows it (menus do not count for "not-found").
 *   httpStatus: status of the main page response (browser only). challengeFrame: src of a captcha iframe.
 * @returns {{status:'ok'|'blocked'|'not-found'|'login'|'paywall'|'empty', reason:string, words:number, notes:string[]}}
 */
export function classify(r) {
  const content = r.content || '';
  const words = countWords(content);
  const head = `${r.title || ''}\n${content.slice(0, 1500)}`;
  const warn = r.warning || '';
  const where = `${r.finalUrl || ''} ${r.url || ''}`;
  const notes = [];

  if (/captcha/i.test(warn) && words < 400) return { status: 'blocked', reason: 'captcha warning', words, notes };
  if (words < 400 && BLOCK.some((re) => re.test(head))) return { status: 'blocked', reason: 'anti-bot page', words, notes };
  // Captcha drawn inside an iframe (DataDome, hCaptcha...): the converted text is empty, but the page is a wall.
  if (words < 400 && r.challengeFrame) return { status: 'blocked', reason: `captcha frame (${r.challengeFrame})`, words, notes };
  if (words < 400 && BLOCK_HTTP.has(r.httpStatus)) return { status: 'blocked', reason: `HTTP ${r.httpStatus} with a short page`, words, notes };
  // Some sites answer 404 with the full article, so only a SHORT page is "not-found".
  const gone = (warn.match(/returned error (404|410)\b/i) || [])[1] || ([404, 410].includes(r.httpStatus) && r.httpStatus);
  if (gone && (r.words ?? words) < 400) return { status: 'not-found', reason: `the site says HTTP ${gone}: the page does not exist`, words, notes };
  if (/\/(login|signin|authwall|accounts\/login)/i.test(where) && words < 600)
    return { status: 'login', reason: 'redirected to login', words, notes };
  const title = r.title || '';
  const loginTitle = /log ?in|sign ?in|entrar|cadastr|\bjoin\b|login/i.test(title);
  const loginPair =
    /(log ?in|sign ?in|entrar)/i.test(content.slice(0, 400)) &&
    /(sign ?up|cadastr|create account|criar conta|\bjoin\b)/i.test(content.slice(0, 800));
  if (words < 600 && (loginTitle || loginPair)) return { status: 'login', reason: 'login wall', words, notes };
  if (words < 1500 && PAYWALL.some((re) => re.test(content))) return { status: 'paywall', reason: 'paywall text', words, notes };
  if (words < 40) return { status: 'empty', reason: `only ${words} words`, words, notes };

  if (loginPair) notes.push('login prompt near top: content may be partial');
  if (/Target URL returned error/i.test(warn)) notes.push(`jina warning: ${warn.slice(0, 80)}`);
  if (noiseRatio(content) > 0.3) notes.push('noisy: much JSON/JS data in output');
  return { status: 'ok', reason: '', words, notes };
}
