// Always-on: the repos where every new session starts in tblock-mode without /tblock-mode.
// The list lives in ~/.tblock/always-on.json, never in the repo, so opting a work repo in changes
// nothing its team sees. Node built-ins only.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

export const alwaysOnPath = (home) => join(home, '.tblock', 'always-on.json');

// A hook waits on this, so a hung git (a stalled network mount) must not hold the session.
const GIT_TIMEOUT_MS = 2000;

function revParse(cwd) {
  return execFileSync('git', ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir'], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: GIT_TIMEOUT_MS,
  }).trim().split('\n');
}

// A repo is its working tree's top folder. A linked worktree counts as its main checkout, so its
// git dir differs from the common one and the common one is the main checkout's .git. A submodule,
// a bare repo's worktree, or a folder whose .git file points elsewhere keeps its own top folder.
export function repoKey(cwd) {
  try {
    const [top, gitDir, common] = revParse(cwd);
    const linked = gitDir !== common && basename(common) === '.git';
    return realpathSync(linked ? dirname(common) : top);
  } catch {
    return null;
  }
}

// Why repoKey found no repo here, in git's words, for the CLI to show.
export function noRepoReason(cwd) {
  try {
    revParse(cwd);
    return null;
  } catch (error) {
    return String(error.stderr || error.message).trim().split('\n')[0] || 'git found no repository here';
  }
}

// Throws when the file exists but isn't a list, so nothing overwrites a list it couldn't read.
export function readAlwaysOn(home) {
  const path = alwaysOnPath(home);
  if (!existsSync(path)) return [];
  let repos;
  try {
    repos = JSON.parse(readFileSync(path, 'utf8')).repos;
  } catch {
    repos = null;
  }
  if (!Array.isArray(repos) || !repos.every((r) => typeof r === 'string')) throw new Error(`${path} is not a list of repos; fix or delete it`);
  return repos;
}

// Adds or removes one repo. Returns whether the list changed. Writes a new file and renames it into
// place, so a session starting meanwhile reads the old list or the new one, never half of one.
export function setAlwaysOn(home, key, on) {
  const repos = readAlwaysOn(home);
  const next = on ? [...new Set([...repos, key])] : repos.filter((r) => r !== key);
  if (next.length === repos.length && next.every((r) => repos.includes(r))) return false;
  const path = alwaysOnPath(home);
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify({ repos: next.sort() }, null, 2)}\n`);
  renameSync(temp, path);
  return true;
}

// Runs git only when some repo is opted in, so a session start stays cheap for everyone else.
export function isAlwaysOn(home, cwd, keyOf = repoKey) {
  const repos = readAlwaysOn(home);
  if (!repos.length) return false;
  const key = keyOf(cwd);
  return Boolean(key && repos.includes(key));
}
