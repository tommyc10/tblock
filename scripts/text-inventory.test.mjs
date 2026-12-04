import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inventory, sharedParagraphs } from './text-inventory.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const rows = inventory(root);

test('every text file in skills/ and agents/ is reachable from some skill or agent', () => {
  assert.deepEqual(rows.filter((r) => r.load === 'orphan').map((r) => r.path), [], 'nothing names these files, so no agent opens them: link them or delete them');
});

// Invocable skill and agent descriptions ride in every session's context, tblock-mode or not.
test('the text in every session stays under its budget', () => {
  const always = rows.reduce((n, r) => n + r.alwaysBytes, 0);
  assert.ok(always <= 2000, `${always} bytes of descriptions load in every session; the budget is 2000. Hide a skill with disable-model-invocation: true, or shorten a description`);
});

// One file restating another is how a compiled copy, such as a 108 KB AGENTS.md beside its rules/, slips back in.
test('no two files share three or more whole paragraphs', () => {
  const bulk = [...sharedParagraphs(root)].filter(([, n]) => n >= 3);
  assert.deepEqual(bulk, [], 'these files restate each other: keep one and point to it');
});
