import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { audit, blindDiff, composite, decide, passFraction } from './ablate.mjs';

test('the composite runs 0 to 10 and scales up when a case has no collateral tests', () => {
  assert.equal(composite({ hidden: 1, collateral: 1, scope: 1, judge: 10 }), 10);
  assert.equal(composite({ hidden: 0, collateral: 0, scope: 0, judge: 0 }), 0);
  assert.equal(composite({ hidden: 1, collateral: null, scope: 1, judge: 10 }), 10);
  assert.equal(composite({ hidden: 0.5, collateral: 1, scope: 1, judge: 5 }), 6.5);
});

test('a hidden test fraction comes from the tap counts', () => {
  assert.equal(passFraction({ pass: false, detail: '# pass 12, # fail 3' }), 0.8);
  assert.equal(passFraction({ pass: null, detail: 'none' }), null);
});

test('the larger text set is dropped unless its median beats the smaller by the margin on some case', () => {
  const s = (condition, c, ...xs) => xs.map((composite) => ({ condition, case: c, composite }));
  const scores = [...s('A', 'x', 9, 9, 8), ...s('B', 'x', 7, 6, 7), ...s('A', 'y', 8, 8, 8), ...s('B', 'y', 8, 9, 8)];
  assert.match(decide(['A', 'B'], scores)[0].verdict, /^keep/);
  assert.match(decide(['A', 'B'], scores.map((r) => (r.condition === 'A' && r.case === 'x' ? { ...r, composite: 8 } : r)))[0].verdict, /^drop/);
  assert.match(decide(['A', 'B'], [...scores, { condition: 'A', case: 'x', composite: 0, void: true }])[0].verdict, /^keep/, 'a void run is left out');
});

test('the audit lists plugin files the run opened and flags any reach for the answers', () => {
  const r = audit({ expanded: new Set(['tblock-mode']), tools: [
    { name: 'Read', input: { file_path: '/p/skills/tblock-mode/standard.md' } },
    { name: 'Read', input: { file_path: '/work/src/a.js' } },
    { name: 'Agent', input: { subagent_type: 'tblock:delegate' } },
    { name: 'Bash', input: { command: 'cat /p/evals/cases/x/solution/a.js' } },
  ] }, '/p');
  assert.deepEqual(r.opened, ['agents/delegate.md', 'skills/tblock-mode/SKILL.md', 'skills/tblock-mode/standard.md']);
  assert.equal(r.leaks.length, 1);
});

test('the blind diff keeps code, drops notes, and redacts lines that name tblock or a principle', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tblock-blind-'));
  const [a, b] = [join(dir, 'a'), join(dir, 'b')];
  for (const d of [a, b, join(b, '.tblock')]) mkdirSync(d, { recursive: true });
  writeFileSync(join(a, 'x.js'), 'const x = 1;\n');
  writeFileSync(join(b, 'x.js'), 'const x = 2;\n// per Model the Domain\n');
  writeFileSync(join(b, 'NOTES.md'), 'Size: standard\n');
  writeFileSync(join(b, '.tblock', 'log.tsv'), 'decision\n');
  const d = blindDiff(a, b, ['Model the Domain']);
  assert.match(d, /\+const x = 2;/);
  assert.match(d, /\+\[line redacted\]/);
  assert.doesNotMatch(d, /NOTES|Size:|log\.tsv|Model the Domain/);
});
