// Always-on: a per-repo switch kept in ~/.tblock, never in the repo, that worktrees share.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alwaysOnPath, isAlwaysOn, repoKey, setAlwaysOn } from '../bin/always-on.mjs';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'ignore' });

function repoWithWorktree() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'tblock-aon-')));
  const repo = join(root, 'repo');
  execFileSync('git', ['init', '-q', repo]);
  git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init');
  git(repo, 'worktree', 'add', '-q', join(root, 'wt'), '-b', 'wt');
  return { repo, worktree: join(root, 'wt'), outside: root };
}

test('a repo and its worktrees share one key; a folder outside git has none', () => {
  const { repo, worktree, outside } = repoWithWorktree();
  assert.equal(repoKey(repo), repo);
  assert.equal(repoKey(worktree), repo);
  assert.equal(repoKey(join(outside)), null);
});

test('opting a repo in covers only that repo, and off undoes it', () => {
  const home = mkdtempSync(join(tmpdir(), 'tblock-aon-home-'));
  const keyOf = (cwd) => (cwd.startsWith('/a') ? '/a' : '/b');
  assert.equal(isAlwaysOn(home, '/a/src', keyOf), false, 'off on a fresh install');
  assert.equal(setAlwaysOn(home, '/a', true), true);
  assert.equal(setAlwaysOn(home, '/a', true), false, 'idempotent');
  assert.equal(isAlwaysOn(home, '/a/src', keyOf), true);
  assert.equal(isAlwaysOn(home, '/b', keyOf), false);
  assert.equal(setAlwaysOn(home, '/a', false), true);
  assert.equal(isAlwaysOn(home, '/a/src', keyOf), false);
});

test('tblock always-on and the session-start hook work end to end in both harnesses', () => {
  const { repo, worktree, outside } = repoWithWorktree();
  const home = mkdtempSync(join(tmpdir(), 'tblock-aon-home-'));
  const env = { HOME: home, USERPROFILE: home, PATH: process.env.PATH, NO_COLOR: '1' };
  const cli = (cwd, ...args) => spawnSync(process.execPath, [join(BIN, 'tblock.mjs'), ...args], { cwd, env, encoding: 'utf8' });
  const start = (cwd, harness) => spawnSync(process.execPath, [join(BIN, 'hook.mjs'), 'session-start', harness], { env, input: JSON.stringify({ cwd }), encoding: 'utf8' }).stdout;

  assert.equal(start(repo, 'copilot'), '', 'silent before opting in');
  assert.equal(JSON.parse(cli(repo, 'always-on', 'on', '--json').stdout).alwaysOn, true);
  assert.match(readFileSync(alwaysOnPath(home), 'utf8'), new RegExp(repo.replace(/[/\\.]/g, '\\$&')));
  assert.match(JSON.parse(start(repo, 'copilot')).additionalContext, /tblock-mode is always on/);
  assert.match(JSON.parse(start(worktree, 'claude-code')).hookSpecificOutput.additionalContext, /tblock-mode is always on/);
  assert.equal(start(outside, 'copilot'), '', 'another folder is unchanged');
  cli(repo, 'always-on', 'off');
  assert.equal(start(repo, 'copilot'), '');
  assert.equal(cli(outside, 'always-on', 'on').status, 2, 'outside a repo there is nothing to opt in');
});
