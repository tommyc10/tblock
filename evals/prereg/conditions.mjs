#!/usr/bin/env node
// Builds the three conditions of the 2026-12 text ablation in a checkout of the plugin, by deleting and cutting text only.
// Usage: node evals/prereg/conditions.mjs <checkout> <A|B|C>
//   every condition: drops evals/cases/*/solution, so a run that finds the plugin folder still finds no answers
//   A  full: everything else as committed
//   B  domain-only: A without the skills and playbooks for UI, motion, design, setup, help, and personal workflow
//   C  minimal root: tblock-mode/SKILL.md cut to what holds at every size, unlinked, and no other skill, playbook, or agent
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const OFF_DOMAIN = [
  'animate', 'animation-performance', 'animation-vocabulary', 'automate-me', 'better-accessibility', 'better-colors', 'better-interface',
  'better-layout', 'better-motion', 'better-typography', 'better-ui', 'better-writing', 'break-ui', 'bro', 'choreograph', 'correct',
  'emil-design-eng', 'find-animation-opportunities', 'gestures', 'grafana-dashboard', 'improve-animations', 'in-your-own-words',
  'interface-review', 'learn-taste', 'pick-ui-library', 'prototype', 'reflect', 'remove-animations', 'review-animations', 'setup-project',
  'setup-tblock', 'sharpen', 'state-machine', 'tblock-help', 'teach', 'ui-council',
];
export const OFF_DOMAIN_PLAYBOOKS = ['ui-ux.md', 'visual-parity.md'];

function cut(text, start, end) {
  const i = text.indexOf(start);
  const j = text.indexOf(end, i);
  if (i < 0 || j < 0) throw new Error(`cannot cut from "${start}" to "${end}"`);
  return text.slice(0, i) + text.slice(j);
}
function swap(text, from, to) {
  if (!text.includes(from)) throw new Error(`cannot find "${from.slice(0, 60)}"`);
  return text.replace(from, to);
}

// tblock-mode/SKILL.md without anything that routes to another file, with every link turned into its text.
export function minimalRoot(text) {
  let s = swap(text, "**Always**, and the matching playbook's steps, followed without a todo list. Nothing else in this file applies: no roles file, no subagents, no principle citations, no throughput checkpoint. |", '**Always**, without a todo list or subagents. |');
  s = swap(s, '**Always**, every **When** trigger that fires, the playbook with its todo list, and the subagents its steps call for. |', '**Always**, with a todo list. |');
  s = s.replace(/(\| \*\*Deep\*\* \|[^|]*\|) Standard, and before shipping:[^\n]*\|\n/, '$1 Standard, and before shipping, a written design sketch and an adversarial review of the result. |\n');
  s = cut(s, 'At standard and deep size, read [standard.md]', 'Size up as soon');
  s = swap(s, ', and the subagents a tblock skill or playbook calls for', '');
  s = swap(s, "Every section the playbook's reply names stays: details, tradeoffs, choices, open decisions.", 'Keep the details, tradeoffs, choices, and open decisions.');
  s = cut(s, 'Every playbook ends with a reply written this way.', '## Comments');
  s = swap(s, "This applies to every file you produce, including a subagent's diff.", 'This applies to every file you produce.');
  s = `${s.slice(0, s.indexOf('## Playbooks')).trimEnd()}\n`;
  return s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
}

export function build(checkout, condition) {
  const skills = join(checkout, 'skills');
  for (const c of readdirSync(join(checkout, 'evals', 'cases'))) rmSync(join(checkout, 'evals', 'cases', c, 'solution'), { recursive: true, force: true });
  if (condition === 'A') return;
  if (condition === 'B') {
    for (const s of OFF_DOMAIN) { if (!existsSync(join(skills, s))) throw new Error(`no skill ${s}`); rmSync(join(skills, s), { recursive: true }); }
    for (const p of OFF_DOMAIN_PLAYBOOKS) rmSync(join(skills, 'tblock-mode', 'playbooks', p));
    return;
  }
  if (condition === 'C') {
    const root = minimalRoot(readFileSync(join(skills, 'tblock-mode', 'SKILL.md'), 'utf8'));
    for (const s of readdirSync(skills)) if (s !== 'tblock-mode') rmSync(join(skills, s), { recursive: true });
    for (const f of readdirSync(join(skills, 'tblock-mode'))) rmSync(join(skills, 'tblock-mode', f), { recursive: true });
    writeFileSync(join(skills, 'tblock-mode', 'SKILL.md'), root);
    rmSync(join(checkout, 'agents'), { recursive: true });
    return;
  }
  throw new Error(`unknown condition ${condition}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [checkout, condition] = process.argv.slice(2);
  build(resolve(checkout), condition);
  console.log(`built condition ${condition} in ${checkout}`);
}
