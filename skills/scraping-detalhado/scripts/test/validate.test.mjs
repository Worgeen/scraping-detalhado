import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify } from '../lib/validate.mjs';

const words = (n) => 'palavra '.repeat(n);
const warn = (c) => `Target URL returned error ${c}: Not Found`;

for (const code of [404, 410]) {
  test(`short page with a ${code} warning is not-found`, () => {
    const v = classify({ url: 'https://a.test/x', title: 'Page not found', content: words(60), warning: warn(code) });
    assert.equal(v.status, 'not-found');
    assert.match(v.reason, new RegExp(code));
  });
}
test('short 404 page with very few words is not-found, not empty', () => {
  assert.equal(classify({ url: 'https://a.test/x', content: words(5), warning: warn(404) }).status, 'not-found');
});
test('short 404 page with login links is not-found, not login', () => {
  const v = classify({ url: 'https://a.test/x', content: `Sign in Sign up ${words(60)}`, warning: warn(404) });
  assert.equal(v.status, 'not-found');
});
test('long page with a 404 warning stays ok, with a note', () => {
  const v = classify({ url: 'https://a.test/x', content: words(900), warning: warn(404) });
  assert.equal(v.status, 'ok');
  assert.match(v.notes.join(), /404/);
});
test('short page with a 403 warning is not not-found', () => {
  assert.notEqual(classify({ url: 'https://a.test/x', content: words(60), warning: 'Target URL returned error 403: Forbidden' }).status, 'not-found');
});
test('browser HTTP 404 with a short page is not-found', () => {
  assert.equal(classify({ url: 'https://a.test/x', content: words(60), httpStatus: 404 }).status, 'not-found');
});
test('an anti-bot page that answers 404 is still blocked', () => {
  assert.equal(classify({ url: 'https://a.test/x', content: `Verify you are human ${words(50)}`, httpStatus: 404 }).status, 'blocked');
});
