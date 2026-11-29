#!/usr/bin/env node
// tblock's hooks, one hooks/hooks.json for both harnesses. Copilot reads a plugin's root hooks file
// because plugin.json declares no Agent Plugins $schema, and it sets COPILOT_PLUGIN_ROOT, which is how
// the hook knows it runs there. A second argument names the harness instead, as the tests do.
//   hook.mjs session-start <harness>   tells a new session in an always-on repo that tblock-mode is on,
//                                      with its roles and what the repo has set up
//   hook.mjs prompt <harness>          gives the roles to a prompt that runs a tblock skill by its slash
//                                      command, so the skill never reads ~/.tblock
// Session start also always points the `tblock` launcher in ~/.tblock/bin at this install.
// A hook must never break a session, so every failure exits 0 and says nothing. Node built-ins only.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAlwaysOn } from './always-on.mjs';
import { refreshLauncher } from './launcher.mjs';
import { formatEntry, readRoles } from './roles.mjs';

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT = [['probe.json', 'logs'], ['tickets.json', 'ticket labels'], ['grafana.json', 'Grafana']];

function readInput() {
  try { return JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch { return {}; }
}

// Copilot reads a context hook's text only from a top-level additionalContext; Claude Code reads it
// from hookSpecificOutput.
export function contextOutput(harness, event, text) {
  return harness === 'copilot' ? { additionalContext: text } : { hookSpecificOutput: { hookEventName: event, additionalContext: text } };
}

function rolesLine(file, harness) {
  const roles = file?.harnesses[harness]?.roles || {};
  const set = Object.entries(roles).map(([name, entries]) => `${name}: ${entries.map(formatEntry).join(', ')}`);
  return set.length
    ? `tblock roles for this harness${file.meta.preset ? ` (preset ${file.meta.preset})` : ''}. ${set.join('. ')}. A role not listed runs on the session model. This is the roles file's content, so tblock-mode need not read it again.`
    : 'tblock has no roles for this harness, so every subagent runs on the session model.';
}

const installedLine = (root) => `tblock ${JSON.parse(readFileSync(join(root, 'plugin.json'), 'utf8')).version} is installed at ${root}. Its mode is ${join(root, 'skills', 'tblock-mode', 'SKILL.md')}.`;

// `alwaysOn` says whether the user opted this repo in with `tblock always-on on`.
export function sessionStart(input, file, harness, root = PLUGIN, alwaysOn = false) {
  if (!alwaysOn) return null;
  const lines = [installedLine(root), rolesLine(file, harness)];
  const cwd = input.cwd || process.cwd();
  const have = PROJECT.filter(([f]) => existsSync(join(cwd, '.tblock', f))).map(([, label]) => label);
  const missing = PROJECT.map(([, label]) => label).filter((label) => !have.includes(label));
  if (have.length) lines.push(`This repo's .tblock folder sets up ${have.join(', ')}${missing.length ? `, and not ${missing.join(' or ')}` : ''}.`);
  lines.push(`tblock-mode is always on in this repo: treat every task in this session as if the user had typed /tblock-mode before it, small edits included. Before your first reply on a task, read ${join(root, 'skills', 'tblock-mode', 'SKILL.md')} in full and follow it, starting with its size line. Only small talk skips it. The user turns this off with \`tblock always-on off\`.`);
  return contextOutput(harness, 'SessionStart', lines.join('\n'));
}

// A prompt that starts with a tblock skill's slash command, as /interrogate or /tblock:interrogate,
// or the line an interactive Copilot session puts in its place once it has expanded the command.
const SLASH = /^\s*\/(?:tblock:)?([a-z0-9-]+)(?=\s|$)/i;
const EXPANDED = /^\s*The user explicitly invoked the "\/(?:tblock:)?([a-z0-9-]+)" skill\./i;

// How a skill says it spawns subagents on tblock's model roles, as interrogate's "the `reviewers` role".
const USES_ROLES = /\broles file\b|`[a-z ]+` role\b/i;

// The skill a prompt invokes, when it's one of tblock's.
function invokedSkill(prompt, root) {
  const name = ((prompt || '').match(SLASH) || (prompt || '').match(EXPANDED))?.[1]?.toLowerCase();
  return name && existsSync(join(root, 'skills', name, 'SKILL.md')) ? name : null;
}

// A tblock skill run by its slash command gets the roles here, so it never reads ~/.tblock, which
// Copilot refuses when no one can approve the read. This runs whatever session start said, since
// always-on may have been switched on after the session began.
export function promptSubmit(input, file, harness, root = PLUGIN) {
  const skill = invokedSkill(input.prompt, root);
  if (!skill) return null;
  const lines = [installedLine(root)];
  if (skill === 'tblock-mode') lines.push(`The user invoked tblock-mode. If its instructions are not already in your context, read ${join(root, 'skills', 'tblock-mode', 'SKILL.md')} in full and follow it for this task.`);
  else if (!USES_ROLES.test(readFileSync(join(root, 'skills', skill, 'SKILL.md'), 'utf8'))) return null;
  lines.push(rolesLine(file, harness));
  return contextOutput(harness, 'UserPromptSubmit', lines.join('\n'));
}

// Matched by name, since a harness may spell this script's path with other slashes or drive-letter case.
if (basename(process.argv[1] || '') === 'hook.mjs') {
  try {
    const [event, named] = process.argv.slice(2);
    const harness = named || (process.env.COPILOT_PLUGIN_ROOT ? 'copilot' : 'claude-code');
    if (event === 'session-start') try { refreshLauncher(homedir(), PLUGIN); } catch { /* the roles line still matters */ }
    let file = null;
    try { file = readRoles(homedir()); } catch { /* unreadable roles: always-on and the roles-less line still work */ }
    const input = readInput();
    let alwaysOn = false;
    if (event === 'session-start') try { alwaysOn = isAlwaysOn(homedir(), input.cwd || process.cwd()); } catch { /* an unreadable list means off */ }
    const out = event === 'session-start' ? sessionStart(input, file, harness, PLUGIN, alwaysOn)
      : event === 'prompt' ? promptSubmit(input, file, harness, PLUGIN)
        : null;
    if (out) process.stdout.write(JSON.stringify(out));
  } catch { /* stay silent */ }
}
