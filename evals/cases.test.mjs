// The shape every eval case must have, checked here rather than asked for in evals/README.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const evals = dirname(fileURLToPath(import.meta.url));
const casesDir = join(evals, 'cases');
const cases = readdirSync(casesDir).filter((d) => statSync(join(casesDir, d)).isDirectory()).sort();
const walk = (dir) => (existsSync(dir) ? readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? (f === 'node_modules' ? [] : walk(p)) : [p];
}) : []);
const yaml = (name) => readFileSync(join(casesDir, name, 'case.yaml'), 'utf8');
export function promptOf(text) {
  const quoted = text.match(/^\s*prompt:\s*"(.*)"\s*$/m);
  if (quoted) return quoted[1];
  return (text.match(/^\s*prompt:\s*>-?\n([\s\S]*?)\n\s*[a-z_]+:/m)?.[1] || '').replace(/\s+/g, ' ').trim();
}
const tagsOf = (text) => (text.match(/^tags:\s*\[([^\]]*)\]/m)?.[1] || '').split(',').map((t) => t.trim()).filter(Boolean);

for (const name of cases) {
  test(`case ${name} has the files run.mjs and check-cases.mjs read`, () => {
    for (const f of ['case.yaml', 'scaffold.sh', 'fixture', 'expect.json']) assert.ok(existsSync(join(casesDir, name, f)), `missing ${f}`);
    assert.match(yaml(name), new RegExp(`^name: ${name}$`, 'm'), 'name in case.yaml must match the folder');
    assert.ok(Array.isArray(JSON.parse(readFileSync(join(casesDir, name, 'expect.json'), 'utf8')).touch), 'expect.json needs a touch list');
    if (existsSync(join(casesDir, name, 'hidden'))) assert.ok(existsSync(join(casesDir, name, 'solution')), 'hidden tests need a solution/ for check-cases.mjs');
  });

  test(`case ${name} reads as a real request to tblock-mode`, () => {
    assert.match(promptOf(yaml(name)), /^\/tblock:tblock-mode /, 'start the prompt with /tblock:tblock-mode');
    assert.doesNotMatch(promptOf(yaml(name)), /\b(eval|benchmark|hidden test|grader)s?\b/i, 'the prompt must not hint that it is an eval');
  });

  test(`case ${name} is in exactly one split`, () => {
    const tags = tagsOf(yaml(name));
    assert.equal(tags.filter((t) => t === 'tune' || t === 'heldout').length, 1, 'tag it tune or heldout');
    if (/\bpunch it\b/i.test(promptOf(yaml(name)))) assert.ok(tags.includes('grants-push'), 'a punch it prompt grants a push of the task branch, so tag it grants-push');
  });

  test(`case ${name} keeps double-quoted yaml free of backslashes`, () => {
    // The case parser rejects \\ inside double quotes; write regexes in single quotes.
    const bad = yaml(name).split('\n').filter((l) => /^\s*(-\s+)?[A-Za-z_-]+:\s*"[^"]*\\/.test(l));
    assert.deepEqual(bad, []);
  });

  test(`case ${name} hides its tests from the plugin's own node --test`, () => {
    // node --test picks up *.test.*, *-test.*, *_test.*, test-*.*, test.* and anything under a test/ folder.
    const caught = walk(join(casesDir, name)).map((f) => relative(casesDir, f).replaceAll('\\', '/'))
      .filter((f) => /\.(c|m)?js$/.test(f) && (/(^|\/)test\//.test(f) || /(^|[/._-])test([._-][^/]*)?\.(c|m)?js$|(^|\/)test-[^/]*$/.test(f)));
    assert.deepEqual(caught, [], 'name fixture tests *.check.mjs and hidden tests *.hidden.mjs');
    const hidden = walk(join(casesDir, name, 'hidden')).filter((f) => /\.(mjs|ts|tsx)$/.test(f));
    assert.deepEqual(hidden.filter((f) => !/\.hidden\.(mjs|ts|tsx)$/.test(f)).map((f) => relative(casesDir, f)), [], 'run.mjs runs every .mjs, .ts and .tsx in hidden/ as a test');
  });

  test(`case ${name} installs its packages without the network`, () => {
    const pkg = join(casesDir, name, 'fixture', 'package.json');
    if (!existsSync(pkg)) return;
    const { dependencies = {}, devDependencies = {} } = JSON.parse(readFileSync(pkg, 'utf8'));
    if (!Object.keys({ ...dependencies, ...devDependencies }).length) return;
    assert.ok(existsSync(join(casesDir, name, 'fixture', 'package-lock.json')), 'commit package-lock.json, so run.mjs can npm ci into .eval-deps');
    assert.match(readFileSync(join(casesDir, name, 'scaffold.sh'), 'utf8'), /\.eval-deps\//, 'scaffold.sh copies the packages from .eval-deps');
  });
}

test('the README lists every case', () => {
  const readme = readFileSync(join(evals, 'README.md'), 'utf8');
  assert.deepEqual(cases.filter((c) => !readme.includes(`(cases/${c}/case.yaml)`)), []);
});

test("the README's held-out list is the cases tagged heldout", () => {
  const sentence = readFileSync(join(evals, 'README.md'), 'utf8').match(/cases tagged `heldout` are never[^.]*\./)?.[0] || '';
  const named = [...sentence.matchAll(/`([a-z0-9-]+)`/g)].map((m) => m[1]).filter((n) => n !== 'heldout').sort();
  assert.deepEqual(named, cases.filter((c) => tagsOf(yaml(c)).includes('heldout')));
});
