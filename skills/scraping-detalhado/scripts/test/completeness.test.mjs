import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markdownItems } from '../lib/completeness.mjs';

test('reads underlined headings, which the Jina Markdown uses', () => {
  const r = markdownItems('Title\n=====\n\ntext\n\nPart two\n--------\n\n### Three\n\n| a |\n| --- |\n| 1 |\n\n---\n');
  assert.deepEqual(r.headings.map((h) => h.replace(/^#+ /, '')), ['Title', 'Part two', 'Three']);
  assert.equal(r.tables, 1);
});
test('reads a fenced block inside a list item, and ignores headings inside code', () => {
  const r = markdownItems('- ```js\n  # not a heading\n  ```\n');
  assert.equal(r.code.length, 1);
  assert.deepEqual(r.headings, []);
});
