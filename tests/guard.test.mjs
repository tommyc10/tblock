// The guard hooks: silent until switched on, then an ask before anything outward and a roles line at session start.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commandOf, contextOutput, preTool, promptSubmit, sessionStart } from '../bin/hook.mjs';
import { outwardAction } from '../bin/outward.mjs';
import { parseRoles } from '../bin/roles.mjs';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin');
const on = parseRoles('# guard: on\n# preset: high\n\n## claude-code\ncode: sonnet @ medium\nreviewers: sonnet @ high, opus @ high\n');
const off = parseRoles('## claude-code\ncode: sonnet @ medium\n');
const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } });

test('the guard names every command that leaves the machine, and nothing local', () => {
  for (const cmd of ['git push -u origin fix', 'cd repo && git push --force', 'gh pr create --fill', 'gh pr merge 12', 'glab mr create --yes', 'glab mr note 4 -m hi', 'gh issue create --title x', 'npm publish', 'gh release create v1']) {
    assert.ok(outwardAction(cmd), cmd);
  }
  for (const cmd of ['git commit -m "tidy the fix"', 'git status', 'gh pr view 12 --json state', 'glab mr list', 'gh issue list', 'npm test', 'git pushd']) {
    assert.equal(outwardAction(cmd), null, cmd);
  }
});

test('with the guard on, a push becomes an ask; with it off or for a local command, the hook says nothing', () => {
  const asked = preTool(bash('git add -A && git push origin main'), on);
  assert.equal(asked.hookSpecificOutput.permissionDecision, 'ask');
  assert.match(asked.hookSpecificOutput.permissionDecisionReason, /"git push" leaves this machine/);
  assert.equal(preTool(bash('git push'), off), null);
  assert.equal(preTool(bash('npm test'), on), null);
  assert.equal(preTool(bash('git push'), null), null, 'no roles file means no guard');
  assert.equal(commandOf({ toolInput: { command: 'git push' } }), 'git push', 'a harness that spells its fields differently still matches');
});

test('session start tells the session its roles for this harness and what the repo has set up', () => {
  const repo = mkdtempSync(join(tmpdir(), 'tblock-guard-'));
  mkdirSync(join(repo, '.tblock'));
  writeFileSync(join(repo, '.tblock', 'probe.json'), '{}');
  const text = sessionStart({ cwd: repo }, on, 'claude-code').hookSpecificOutput.additionalContext;
  assert.match(text, /tblock roles for this harness \(preset high\)\. code: sonnet @ medium\. reviewers: sonnet @ high, opus @ high\./);
  assert.match(text, /sets up logs, and not ticket labels or Grafana/);
  assert.match(sessionStart({ cwd: repo }, on, 'copilot').additionalContext, /no roles for this harness/);
  assert.equal(sessionStart({ cwd: repo }, off, 'claude-code'), null);
});

test('the hook script and the guard switch work end to end', () => {
  const home = mkdtempSync(join(tmpdir(), 'tblock-guard-'));
  const env = { HOME: home, USERPROFILE: home, PATH: '' };
  const hook = (event) => spawnSync(process.execPath, [join(BIN, 'hook.mjs'), event, 'claude-code'], { env, input: JSON.stringify(bash('git push')), encoding: 'utf8' });
  const cli = (...args) => spawnSync(process.execPath, [join(BIN, 'tblock.mjs'), ...args], { env, encoding: 'utf8' });

  assert.equal(hook('pre-tool').stdout, '', 'silent before the guard is on');
  assert.equal(cli('guard', 'on').status, 0);
  assert.match(readFileSync(join(home, '.tblock', 'roles.md'), 'utf8'), /^# guard: on$/m);
  assert.equal(JSON.parse(hook('pre-tool').stdout).hookSpecificOutput.permissionDecision, 'ask');
  assert.match(JSON.parse(hook('session-start').stdout).hookSpecificOutput.additionalContext, /tblock guard is on/);
  cli('guard', 'off');
  assert.equal(hook('pre-tool').stdout, '');
  assert.equal(hook('pre-tool').status, 0);
});

test('a grant covers the task branch\'s push, its MR, its replies, and its ticket, and nothing else', async () => {
  const { grantCovers } = await import('../bin/grant.mjs');
  for (const cmd of ['git push', 'git push -u origin feat/x', 'git push origin HEAD', 'git add -A && git commit -m x && git push',
    'gh pr create --fill', 'glab mr create --source-branch feat/x --target-branch main --yes', 'gh pr comment 12 --body-file r.md', 'glab mr note 4 -m done', 'gh issue create --title t --body-file b.md']) {
    assert.equal(grantCovers(cmd, 'feat/x'), true, cmd);
  }
  for (const cmd of ['git push origin main', 'git push origin HEAD:main', 'git push --force', 'git push --force-with-lease origin feat/x', 'git push -f origin feat/x', 'git push origin +feat/x', 'git push --delete origin feat/x',
    'git push --all', 'gh pr merge 12', 'git push && gh pr merge 12 --squash', 'glab mr approve 4', 'gh pr create --head other', 'gh issue close 3',
    'cd ../other && git push', 'git -C ../other push', 'gh pr create -R someone/else --fill', 'npm publish', 'git status']) {
    assert.equal(grantCovers(cmd, 'feat/x'), false, cmd);
  }
});

test('with a live grant for this repo and branch, the guard lets covered commands through and asks for the rest', async () => {
  const { addGrant } = await import('../bin/grant.mjs');
  const home = mkdtempSync(join(tmpdir(), 'tblock-grant-'));
  const here = { repo: '/r', branch: 'feat/x', base: 'main' };
  const where = () => here;
  assert.equal(preTool(bash('git push'), on, home, where).hookSpecificOutput.permissionDecision, 'ask', 'no grant yet');
  assert.match(preTool(bash('node bin/tblock.mjs grant'), on, home, where).hookSpecificOutput.permissionDecisionReason, /your yes for the run/);
  assert.equal(preTool(bash('tblock grant off'), on, home, where), null, 'ending a grant needs no yes');
  addGrant(home, here, 4);
  assert.equal(preTool(bash('git push -u origin feat/x'), on, home, where), null);
  assert.equal(preTool(bash('gh pr merge 12'), on, home, where).hookSpecificOutput.permissionDecision, 'ask');
  assert.equal(preTool(bash('git push'), on, home, () => ({ ...here, branch: 'feat/y' })).hookSpecificOutput.permissionDecision, 'ask', 'another branch');
  addGrant(home, { ...here, branch: 'feat/old' }, 1, Date.now() - 2 * 3600_000);
  assert.equal(preTool(bash('git push'), on, home, () => ({ ...here, branch: 'feat/old' })).hookSpecificOutput.permissionDecision, 'ask', 'expired');
  assert.throws(() => addGrant(home, { ...here, branch: 'main' }), /default branch/);
  assert.throws(() => addGrant(home, { ...here, branch: 'release', base: 'release' }), /default branch/);
});

const both = parseRoles('# guard: on\n\n## claude-code\ncode: sonnet @ medium\n\n## copilot\ncode: gpt-6-luna @ high\njudgment: claude-sonnet-5.5 @ max\n');

test('each harness gets context in the shape it reads: top-level for Copilot, hookSpecificOutput for Claude Code', () => {
  assert.deepEqual(contextOutput('copilot', 'SessionStart', 'x'), { additionalContext: 'x' });
  assert.deepEqual(contextOutput('claude-code', 'SessionStart', 'x'), { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'x' } });
  const copilot = sessionStart({ cwd: tmpdir() }, both, 'copilot').additionalContext;
  assert.match(copilot, /code: gpt-6-luna @ high\. judgment: claude-sonnet-5\.5 @ max\./, 'the copilot section, with efforts');
  assert.doesNotMatch(copilot, /sonnet @ medium/, 'not the claude-code section');
});

test('always-on starts a session in tblock-mode with its roles, with or without the guard', () => {
  const plain = parseRoles('## claude-code\ncode: sonnet @ medium\n');
  assert.equal(sessionStart({ cwd: tmpdir() }, plain, 'claude-code', undefined, false), null, 'off by default');
  const text = sessionStart({ cwd: tmpdir() }, plain, 'claude-code', undefined, true).hookSpecificOutput.additionalContext;
  assert.match(text, /tblock-mode is always on in this repo: .*small edits included\. .*skills\/tblock-mode\/SKILL\.md in full and follow it, starting with its size line/);
  assert.match(text, /code: sonnet @ medium/);
  assert.doesNotMatch(text, /guard is on/);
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
  assert.match(promptSubmit({ prompt: '/tblock-mode go' }, both, 'copilot').additionalContext, /gpt-6-luna @ high/, 'still given when the guard came on mid-session');
  assert.match(promptSubmit({ prompt: '/tblock-mode go' }, null, 'claude-code').hookSpecificOutput.additionalContext, /no roles for this harness/);
});

test('with the guard on, an agent asks before switching the guard off or always-on either way', () => {
  for (const cmd of ['tblock guard off', 'node "/x/bin/tblock.mjs" guard off', 'tblock always-on on', 'cd r && tblock always-on off']) {
    assert.equal(preTool(bash(cmd), on)?.hookSpecificOutput.permissionDecision, 'ask', cmd);
  }
  for (const cmd of ['tblock guard on', 'tblock always-on', 'tblock doctor']) assert.equal(preTool(bash(cmd), on), null, cmd);
});

test('an unreadable roles file still lets always-on start the mode', { skip: process.platform === 'win32' && 'chmod does not block reads on Windows' }, () => {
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
  assert.equal('$schema' in JSON.parse(readFileSync(join(root, 'plugin.json'), 'utf8')), false, 'a $schema would make Copilot skip hooks/ and agents/');
  const home = mkdtempSync(join(tmpdir(), 'tblock-onefile-'));
  mkdirSync(join(home, '.tblock'));
  writeFileSync(join(home, '.tblock', 'roles.md'), '## claude-code\ncode: sonnet @ medium\n\n## copilot\ncode: gpt-6-luna @ high\n');
  const prompt = (extra) => spawnSync(process.execPath, [join(BIN, 'hook.mjs'), 'prompt'], { env: { HOME: home, USERPROFILE: home, PATH: process.env.PATH, ...extra }, input: JSON.stringify({ prompt: '/tblock-mode go', cwd: tmpdir() }), encoding: 'utf8' }).stdout;
  assert.match(JSON.parse(prompt({ CLAUDE_PLUGIN_ROOT: root })).hookSpecificOutput.additionalContext, /code: sonnet @ medium/, 'Claude Code sets only CLAUDE_PLUGIN_ROOT');
  assert.match(JSON.parse(prompt({ CLAUDE_PLUGIN_ROOT: root, COPILOT_PLUGIN_ROOT: root })).additionalContext, /code: gpt-6-luna @ high/, 'Copilot sets both');
});

test('Copilot\'s hook payload reaches the guard and the context hooks end to end', () => {
  const home = mkdtempSync(join(tmpdir(), 'tblock-copilot-'));
  mkdirSync(join(home, '.tblock'));
  writeFileSync(join(home, '.tblock', 'roles.md'), '# guard: on\n\n## copilot\ncode: gpt-6-luna @ high\n');
  const env = { HOME: home, USERPROFILE: home, PATH: process.env.PATH };
  const hook = (event, input) => spawnSync(process.execPath, [join(BIN, 'hook.mjs'), event, 'copilot'], { env, input: JSON.stringify(input), encoding: 'utf8' });
  // Copilot sends Claude's field and tool names to a Claude-format plugin hook, and runs it from the plugin folder.
  const push = hook('pre-tool', { hook_event_name: 'PreToolUse', cwd: tmpdir(), tool_name: 'Bash', tool_input: { command: 'git push origin feat' } });
  assert.equal(JSON.parse(push.stdout).hookSpecificOutput.permissionDecision, 'ask');
  assert.equal(hook('pre-tool', { hook_event_name: 'PreToolUse', cwd: tmpdir(), tool_name: 'Bash', tool_input: { command: 'git status' } }).stdout, '');
  const start = JSON.parse(hook('session-start', { hook_event_name: 'SessionStart', cwd: tmpdir(), source: 'new' }).stdout);
  assert.match(start.additionalContext, /code: gpt-6-luna @ high/);
  assert.equal(hook('pre-tool', 'not json').status, 0, 'a bad payload never fails the hook, which Copilot would treat as a denial');
});

test('in a several-ticket punch it, each worktree push and MR still asks with the guard on, grant or not', async () => {
  const { addGrant } = await import('../bin/grant.mjs');
  const home = mkdtempSync(join(tmpdir(), 'tblock-several-'));
  const here = { repo: '/r', branch: 'main', base: 'main' };
  addGrant(home, { repo: '/r/.tblock/worktrees/12', branch: 'feat/12', base: 'main' }, 4);
  for (const cmd of ['cd .tblock/worktrees/12 && git push -u origin feat/12', 'gh pr create --head feat/12 --base main --title t --body-file b.md']) {
    assert.equal(preTool(bash(cmd), on, home, () => here)?.hookSpecificOutput.permissionDecision, 'ask', cmd);
  }
});
