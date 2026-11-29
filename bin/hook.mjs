#!/usr/bin/env node
// tblock's hooks, one hooks/hooks.json for both harnesses. Copilot reads a plugin's root hooks file
// because plugin.json declares no Agent Plugins $schema, and it sets COPILOT_PLUGIN_ROOT, which is how
// the hook knows it runs there. A second argument names the harness instead, as the tests do.
//   hook.mjs session-start <harness>   tells a new session its roles, what the repo has set up, and
//                                      that tblock-mode is on, when the guard is on or the repo is always-on
//   hook.mjs prompt <harness>          gives the roles to a prompt that runs a tblock skill by its slash
//                                      command, so the skill never reads ~/.tblock
//   hook.mjs pre-tool <harness>        has the harness ask the user before a command that leaves the machine
// Session start also always points the `tblock` launcher in ~/.tblock/bin at this install.
// A hook must never break a session, so every failure exits 0 and says nothing. Node built-ins only.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAlwaysOn } from './always-on.mjs';
import { GRANT_COMMAND, gitWhere, grantCovers, grantExists, liveGrant, readGrants } from './grant.mjs';
import { refreshLauncher } from './launcher.mjs';
import { outwardAction } from './outward.mjs';
import { formatEntry, readRoles } from './roles.mjs';

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT = [['probe.json', 'logs'], ['tickets.json', 'ticket labels'], ['grafana.json', 'Grafana']];

function readInput() {
  try { return JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch { return {}; }
}

// The shell command a tool call would run, whatever the harness calls the tool and its argument.
export function commandOf(input = {}) {
  const args = input.tool_input || input.toolInput || input.arguments || {};
  return [args.command, args.cmd, args.script].find((v) => typeof v === 'string') || '';
}

const ask = (reason) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: reason } });

// An agent switching the guard off, or always-on either way, would change what the user agreed to.
const SWITCH_COMMAND = /\btblock(?:\.mjs)?["']?\s+(guard\s+off|always-on\s+(?:on|off))\b/;

// `where` finds the repo and branch the command runs in; a test passes its own.
export function preTool(input, file, home = homedir(), where = gitWhere) {
  if (!file?.meta.guard) return null;
  const command = commandOf(input);
  if (GRANT_COMMAND.test(command)) {
    return ask('tblock guard: "tblock grant" lets this run push its own branch, open and babysit its MR, and create its ticket without asking again, for a few hours. It never covers a merge, a force-push, or another branch. Approving it is your yes for the run.');
  }
  const change = command.match(SWITCH_COMMAND);
  if (change) return ask(`tblock guard: "tblock ${change[1].replace(/\s+/g, ' ')}" changes how tblock works for the user, so the user runs it or approves it.`);
  const action = outwardAction(command);
  if (!action) return null;
  if (grantExists(home)) {
    try {
      const here = where(input.cwd || process.cwd());
      if (liveGrant(readGrants(home), here) && grantCovers(command, here.branch)) return null;
    } catch { /* no repo or no git: ask as usual */ }
  }
  return ask(`tblock guard: "${action}" leaves this machine. tblock always pauses for that, so this one is yours to approve.`);
}

// Copilot reads a context hook's text only from a top-level additionalContext; Claude Code reads it
// from hookSpecificOutput. Both read a pre-tool ask from hookSpecificOutput.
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
  const guard = Boolean(file?.meta.guard);
  if (!guard && !alwaysOn) return null;
  const lines = [installedLine(root), rolesLine(file, harness)];
  const cwd = input.cwd || process.cwd();
  const have = PROJECT.filter(([f]) => existsSync(join(cwd, '.tblock', f))).map(([, label]) => label);
  const missing = PROJECT.map(([, label]) => label).filter((label) => !have.includes(label));
  if (have.length) lines.push(`This repo's .tblock folder sets up ${have.join(', ')}${missing.length ? `, and not ${missing.join(' or ')}` : ''}.`);
  if (alwaysOn) lines.push(`tblock-mode is always on in this repo: treat every task in this session as if the user had typed /tblock-mode before it, small edits included. Before your first reply on a task, read ${join(root, 'skills', 'tblock-mode', 'SKILL.md')} in full and follow it, starting with its size line. Only small talk skips it. The user turns this off with \`tblock always-on off\`.`);
  if (guard) lines.push('tblock guard is on: the harness asks the user before a push, a PR or MR, a ticket, or a publish. That prompt is the user\'s yes for that one command. Still name the action and why before you run it.');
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
// the guard or always-on may have been switched on after the session began.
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
    const out = event === 'pre-tool' ? preTool(input, file)
      : event === 'session-start' ? sessionStart(input, file, harness, PLUGIN, alwaysOn)
        : event === 'prompt' ? promptSubmit(input, file, harness, PLUGIN)
          : null;
    if (out) process.stdout.write(JSON.stringify(out));
  } catch { /* stay silent */ }
}
