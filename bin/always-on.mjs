// Always-on: the repos where every new session starts in tblock-mode without /tblock-mode.
// The list lives in ~/.tblock/always-on.json, never in the repo, so opting a work repo in changes
// nothing its team sees. A repo is keyed by its main checkout, so its worktrees count too.
// Node built-ins only.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export const alwaysOnPath = (home) => join(home, '.tblock', 'always-on.json');

// The main checkout's folder for any folder inside a repo or one of its worktrees, or null outside git.
export function repoKey(cwd) {
  try {
    const common = execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return realpathSync(dirname(resolve(cwd, common)));
  } catch {
    return null;
  }
}

export function readAlwaysOn(home) {
  try {
    const repos = JSON.parse(readFileSync(alwaysOnPath(home), 'utf8')).repos;
    return Array.isArray(repos) ? repos.filter((r) => typeof r === 'string') : [];
  } catch {
    return [];
  }
}

// Adds or removes one repo. Returns whether the list changed.
export function setAlwaysOn(home, key, on) {
  const repos = readAlwaysOn(home);
  const next = on ? [...new Set([...repos, key])] : repos.filter((r) => r !== key);
  if (next.length === repos.length && next.every((r, i) => r === repos[i])) return false;
  mkdirSync(dirname(alwaysOnPath(home)), { recursive: true });
  writeFileSync(alwaysOnPath(home), `${JSON.stringify({ repos: next.sort() }, null, 2)}\n`);
  return true;
}

// Runs git only when some repo is opted in, so a session start stays cheap for everyone else.
export function isAlwaysOn(home, cwd, keyOf = repoKey) {
  if (!existsSync(alwaysOnPath(home))) return false;
  const repos = readAlwaysOn(home);
  if (!repos.length) return false;
  const key = keyOf(cwd);
  return Boolean(key && repos.includes(key));
}
