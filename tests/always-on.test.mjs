// Always-on: a per-repo switch kept in ~/.tblock, never in the repo, that worktrees share.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alwaysOnPath, isAlwaysOn, readAlwaysOn, repoKey, setAlwaysOn } from '../bin/always-on.mjs';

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
  const refused = cli(outside, 'always-on', 'on');
  assert.equal(refused.status, 2, 'outside a repo there is nothing to opt in');
  assert.match(refused.stderr, /git found none here: fatal: not a git repository/, "git's own reason");
});

test('submodules, separate git dirs, and a planted .git file each keep their own key', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'tblock-aon-keys-')));
  const commit = (cwd) => git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x');
  for (const name of ['sa', 'sb']) { execFileSync('git', ['init', '-q', join(root, name)]); commit(join(root, name)); }
  const sup = join(root, 'super');
  execFileSync('git', ['init', '-q', sup]);
  for (const name of ['sa', 'sb']) git(sup, '-c', 'protocol.file.allow=always', 'submodule', '-q', 'add', join(root, name), name);
  assert.equal(repoKey(join(sup, 'sa')), join(sup, 'sa'));
  assert.equal(repoKey(join(sup, 'sb')), join(sup, 'sb'));
  assert.equal(repoKey(sup), sup);

  mkdirSync(join(root, 'store'));
  for (const name of ['one', 'two']) execFileSync('git', ['init', '-q', '--separate-git-dir', join(root, 'store', name), join(root, name)]);
  assert.equal(repoKey(join(root, 'one')), join(root, 'one'));
  assert.equal(repoKey(join(root, 'two')), join(root, 'two'));

  mkdirSync(join(root, 'planted'));
  writeFileSync(join(root, 'planted', '.git'), `gitdir: ${join(root, 'sa', '.git')}\n`);
  assert.equal(repoKey(join(root, 'planted')), join(root, 'planted'), 'a .git file pointing at an opted-in repo is not that repo');
});

test('a hung git leaves always-on off instead of holding the session', { skip: process.platform === 'win32' && 'the stub git is a POSIX shell script' }, () => {
  const bin = mkdtempSync(join(tmpdir(), 'tblock-aon-git-'));
  writeFileSync(join(bin, 'git'), '#!/bin/sh\nsleep 15\n');
  chmodSync(join(bin, 'git'), 0o755);
  const path = process.env.PATH;
  process.env.PATH = bin;
  const started = Date.now();
  try {
    assert.equal(repoKey(tmpdir()), null);
  } finally {
    process.env.PATH = path;
  }
  assert.ok(Date.now() - started < 5000, `took ${Date.now() - started}ms`);
});

test('an unreadable list is reported, never overwritten', () => {
  const home = mkdtempSync(join(tmpdir(), 'tblock-aon-bad-'));
  mkdirSync(join(home, '.tblock'));
  const broken = '{"repos": ["/work/a", "/work/b",]}';
  writeFileSync(alwaysOnPath(home), broken);
  assert.throws(() => readAlwaysOn(home), /is not a list of repos; fix or delete it/);
  assert.throws(() => setAlwaysOn(home, '/work/c', true), /fix or delete it/);
  assert.equal(readFileSync(alwaysOnPath(home), 'utf8'), broken);
});
