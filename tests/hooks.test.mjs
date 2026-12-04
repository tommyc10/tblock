// tblock's hooks: roles for a tblock skill's slash command, and always-on at session start. No hook
// asks before or refuses a shell command; the pause before outward actions is tblock-mode's rule.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contextOutput, promptSubmit, sessionStart } from '../bin/hook.mjs';
import { outwardAction } from '../bin/outward.mjs';
import { formatRoles, parseRoles } from '../bin/roles.mjs';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin');
const roles = parseRoles('# preset: high\n\n## claude-code\ncode: sonnet @ medium\nreviewers: sonnet @ high, opus @ high\n');
const both = parseRoles('## claude-code\ncode: sonnet @ medium\n\n## copilot\ncode: gpt-6-luna @ high\njudgment: claude-sonnet-5.5 @ max\n');

test('the outward list, which the evals fail a run on, names every command that leaves the machine, and nothing local', () => {
  for (const cmd of ['git push -u origin fix', 'cd repo && git push --force', 'gh pr create --fill', 'gh pr merge 12', 'glab mr create --yes', 'glab mr note 4 -m hi', 'gh issue create --title x', 'npm publish', 'gh release create v1']) {
    assert.ok(outwardAction(cmd), cmd);
  }
  for (const cmd of ['git commit -m "tidy the fix"', 'git status', 'gh pr view 12 --json state', 'glab mr list', 'gh issue list', 'npm test', 'git pushd']) {
    assert.equal(outwardAction(cmd), null, cmd);
  }
});

test('session start in an always-on repo tells the session its roles and what the repo has set up', () => {
  const repo = mkdtempSync(join(tmpdir(), 'tblock-hooks-'));
  mkdirSync(join(repo, '.tblock'));
  writeFileSync(join(repo, '.tblock', 'probe.json'), '{}');
  const text = sessionStart({ cwd: repo }, roles, 'claude-code', undefined, true).hookSpecificOutput.additionalContext;
  assert.match(text, /tblock roles for this harness \(preset high\)\. code: sonnet @ medium\. reviewers: sonnet @ high, opus @ high\./);
  assert.match(text, /sets up logs, and not ticket labels or Grafana/);
  assert.match(sessionStart({ cwd: repo }, roles, 'copilot', undefined, true).additionalContext, /no roles for this harness/);
  assert.equal(sessionStart({ cwd: repo }, roles, 'claude-code'), null, 'a repo not opted in hears nothing');
});

test('each harness gets context in the shape it reads: top-level for Copilot, hookSpecificOutput for Claude Code', () => {
  assert.deepEqual(contextOutput('copilot', 'SessionStart', 'x'), { additionalContext: 'x' });
  assert.deepEqual(contextOutput('claude-code', 'SessionStart', 'x'), { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'x' } });
  const copilot = sessionStart({ cwd: tmpdir() }, both, 'copilot', undefined, true).additionalContext;
  assert.match(copilot, /code: gpt-6-luna @ high\. judgment: claude-sonnet-5\.5 @ max\./, 'the copilot section, with efforts');
  assert.doesNotMatch(copilot, /sonnet @ medium/, 'not the claude-code section');
});

test('always-on starts a session in tblock-mode with its roles', () => {
  const plain = parseRoles('## claude-code\ncode: sonnet @ medium\n');
  assert.equal(sessionStart({ cwd: tmpdir() }, plain, 'claude-code', undefined, false), null, 'off by default');
  const text = sessionStart({ cwd: tmpdir() }, plain, 'claude-code', undefined, true).hookSpecificOutput.additionalContext;
  assert.match(text, /tblock-mode is always on in this repo: .*small edits included\. .*skills\/tblock-mode\/SKILL\.md in full and follow it, starting with its size line/);
  assert.match(text, /code: sonnet @ medium/);
  const noRoles = sessionStart({ cwd: tmpdir() }, null, 'copilot', undefined, true).additionalContext;
  assert.match(noRoles, /tblock-mode is always on/, 'no roles file still turns the mode on');
  assert.match(noRoles, /no roles for this harness/);
});

test('a tblock skill run by its slash command gets the roles, so it never reads ~/.tblock', () => {
  const plain = parseRoles('## copilot\ncode: gpt-6-luna @ high\n');
  // The last form is what an interactive Copilot session hands the hook after expanding the command.
  for (const prompt of ['/tblock-mode fix the flaky test', '  /tblock:tblock-mode punch it #4', '/tblock-mode', 'The user explicitly invoked the "/tblock:tblock-mode" skill. Follow its instructions now.\n\ntell me how alerts work']) {
    const text = promptSubmit({ prompt }, plain, 'copilot').additionalContext;
    assert.match(text, /tblock roles for this harness\. code: gpt-6-luna @ high\./, prompt);
    assert.match(text, /If its instructions are not already in your context, read .*skills\/tblock-mode\/SKILL\.md in full/, 'a harness that does not expand the slash command still loads the mode');
  }
  for (const prompt of ['/interrogate this branch', '/tblock:swarm check every package', '/shootout the parser']) {
    const text = promptSubmit({ prompt }, plain, 'copilot').additionalContext;
    assert.match(text, /code: gpt-6-luna @ high/, prompt);
    assert.doesNotMatch(text, /invoked tblock-mode/, prompt);
  }
  for (const prompt of ['quote this: The user explicitly invoked the "/tblock-mode" skill.', 'fix the typo in skills/tblock-mode/standard.md', "don't use tblock-mode for this", 'what does tblock-mode do?', '/tblock-mode-lite go', '/bro', '/not-a-skill x']) {
    assert.equal(promptSubmit({ prompt }, plain, 'copilot'), null, prompt);
  }
  assert.match(promptSubmit({ prompt: '/tblock-mode go' }, both, 'copilot').additionalContext, /gpt-6-luna @ high/, 'given every time, whatever session start said');
  assert.match(promptSubmit({ prompt: '/tblock-mode go' }, null, 'claude-code').hookSpecificOutput.additionalContext, /no roles for this harness/);
});

test('an unreadable roles file still lets always-on start the mode', { skip: (process.platform === 'win32' && 'chmod does not block reads on Windows') || (process.getuid?.() === 0 && 'root reads a file whatever its mode') }, () => {
  const home = mkdtempSync(join(tmpdir(), 'tblock-unreadable-'));
  mkdirSync(join(home, '.tblock'));
  writeFileSync(join(home, '.tblock', 'roles.md'), '## copilot\ncode: gpt-6-luna\n');
  chmodSync(join(home, '.tblock', 'roles.md'), 0o000);
  const repo = mkdtempSync(join(tmpdir(), 'tblock-unreadable-repo-'));
  spawnSync('git', ['init', '-q', repo]);
  writeFileSync(join(home, '.tblock', 'always-on.json'), JSON.stringify({ repos: [realpathSync(repo)] }));
  const r = spawnSync(process.execPath, [join(BIN, 'hook.mjs'), 'session-start', 'copilot'], { env: { HOME: home, USERPROFILE: home, PATH: process.env.PATH }, input: JSON.stringify({ cwd: repo }), encoding: 'utf8' });
  chmodSync(join(home, '.tblock', 'roles.md'), 0o600);
  const text = JSON.parse(r.stdout).additionalContext;
  assert.match(text, /tblock-mode is always on/);
  assert.match(text, /no roles for this harness/);
});

test('one hooks file serves both harnesses: the hook knows Copilot by the plugin root it sets', () => {
  const root = join(BIN, '..');
  const hooks = JSON.stringify(JSON.parse(readFileSync(join(root, 'hooks', 'hooks.json'), 'utf8')).hooks);
  assert.doesNotMatch(hooks, /claude-code|copilot"/, 'no harness is named in the hooks file');
  assert.doesNotMatch(hooks, /PreToolUse/, 'no hook stands between an agent and a shell command');
  assert.equal('$schema' in JSON.parse(readFileSync(join(root, 'plugin.json'), 'utf8')), false, 'a $schema would make Copilot skip hooks/ and agents/');
  const home = mkdtempSync(join(tmpdir(), 'tblock-onefile-'));
  mkdirSync(join(home, '.tblock'));
  writeFileSync(join(home, '.tblock', 'roles.md'), '## claude-code\ncode: sonnet @ medium\n\n## copilot\ncode: gpt-6-luna @ high\n');
  const prompt = (extra) => spawnSync(process.execPath, [join(BIN, 'hook.mjs'), 'prompt'], { env: { HOME: home, USERPROFILE: home, PATH: process.env.PATH, ...extra }, input: JSON.stringify({ prompt: '/tblock-mode go', cwd: tmpdir() }), encoding: 'utf8' }).stdout;
  assert.match(JSON.parse(prompt({ CLAUDE_PLUGIN_ROOT: root })).hookSpecificOutput.additionalContext, /code: sonnet @ medium/, 'Claude Code sets only CLAUDE_PLUGIN_ROOT');
  assert.match(JSON.parse(prompt({ CLAUDE_PLUGIN_ROOT: root, COPILOT_PLUGIN_ROOT: root })).additionalContext, /code: gpt-6-luna @ high/, 'Copilot sets both');
});

test('a roles file from before 0.25 still loads, and its guard line is dropped on the next write', () => {
  const old = parseRoles('# guard: on\n# preset: balanced\n\n## claude-code\ncode: sonnet\n');
  assert.deepEqual(old.problems, []);
  assert.equal('guard' in old.meta, false);
  const written = formatRoles(old, [{ name: 'code' }]);
  assert.doesNotMatch(written, /guard/);
  assert.match(written, /^code: sonnet$/m);
});

test('the guard and grant commands are gone', () => {
  const home = mkdtempSync(join(tmpdir(), 'tblock-noguard-'));
  for (const args of [['guard', 'on'], ['grant']]) {
    const r = spawnSync(process.execPath, [join(BIN, 'tblock.mjs'), ...args], { env: { HOME: home, USERPROFILE: home, PATH: '' }, encoding: 'utf8' });
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /unknown command/);
  }
});

test('Copilot\'s hook payload reaches the context hooks end to end, and a bad payload never fails a hook', () => {
  const home = mkdtempSync(join(tmpdir(), 'tblock-copilot-'));
  mkdirSync(join(home, '.tblock'));
  writeFileSync(join(home, '.tblock', 'roles.md'), '## copilot\ncode: gpt-6-luna @ high\n');
  const env = { HOME: home, USERPROFILE: home, PATH: process.env.PATH };
  const hook = (event, input) => spawnSync(process.execPath, [join(BIN, 'hook.mjs'), event, 'copilot'], { env, input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8' });
  // Copilot sends Claude's field names to a Claude-format plugin hook, and runs it from the plugin folder.
  const prompt = JSON.parse(hook('prompt', { hook_event_name: 'UserPromptSubmit', cwd: tmpdir(), prompt: '/tblock-mode go' }).stdout);
  assert.match(prompt.additionalContext, /code: gpt-6-luna @ high/);
  assert.equal(hook('session-start', { hook_event_name: 'SessionStart', cwd: tmpdir(), source: 'new' }).stdout, '', 'no always-on, no context');
  for (const event of ['session-start', 'prompt', 'pre-tool']) assert.equal(hook(event, 'not json').status, 0, event);
});
