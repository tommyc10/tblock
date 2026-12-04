#!/usr/bin/env node
// Lists every agent-facing text file with its size and how an agent can reach it:
//   always    in every session's context: an invocable skill's description, an agent's description
//   entry     a SKILL.md or agent body, loaded when that skill or agent runs
//   linked    a file some reachable file names, by link or by file name
//   orphan    nothing reachable names it, so no agent ever opens it on purpose
//   human     written for people (README, docs, eval notes), not loaded by any skill
// Usage: node scripts/text-inventory.mjs [--json] [--orphans]
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFrontmatter } from './validate-skills.mjs';

const TEXT = /\.(md|mdc|txt|ya?ml|tsv)$/;
const walk = (dir) => (existsSync(dir) ? readdirSync(dir).sort().flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : [p];
}) : []);

// Text a file uses to point at another: a markdown link target, or a bare file name in backticks or prose.
function mentions(text, from, root) {
  const out = new Set();
  for (const [, raw] of text.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) continue;
    out.add(resolve(dirname(from), decodeURIComponent(raw)));
  }
  // A bare name such as `RECIPES.md` or references/patterns.md, resolved against the file's own skill folder.
  const skillDir = from.includes(`${join(root, 'skills')}/`) ? join(root, 'skills', relative(join(root, 'skills'), from).split(/[\\/]/)[0]) : dirname(from);
  for (const [name] of text.matchAll(/[A-Za-z0-9_./-]+\.(?:md|tsv|ya?ml)\b/g)) {
    for (const base of [dirname(from), skillDir]) out.add(resolve(base, name));
  }
  // A rule index names its files by slug, as vercel-react-best-practices does with `async-parallel`.
  const bySlug = new Map(walk(skillDir).map((f) => [basename(f).replace(/\.[^.]+$/, ''), f]));
  for (const [, slug] of text.matchAll(/`([a-z0-9]+(?:-[a-z0-9]+)+)`/g)) if (bySlug.has(slug)) out.add(bySlug.get(slug));
  return out;
}

export function inventory(root) {
  const rel = (p) => relative(root, p).replaceAll('\\', '/');
  // A vendored skill's agents/openai.yaml is upstream's UI metadata, read by neither Claude Code nor Copilot.
  const files = [...walk(join(root, 'skills')), ...walk(join(root, 'agents'))].filter((f) => TEXT.test(f) && !/LICENSE|[\\/]agents[\\/]openai\.yaml$/.test(f));
  const human = ['README.md', 'docs/cli.md', 'evals/README.md'].map((f) => join(root, f)).filter(existsSync);
  const rows = new Map();
  const entries = [];
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    const isEntry = basename(f) === 'SKILL.md' || dirname(f) === join(root, 'agents');
    rows.set(f, { path: rel(f), bytes: Buffer.byteLength(text), load: 'orphan', alwaysBytes: 0 });
    if (!isEntry) continue;
    entries.push(f);
    const fm = parseFrontmatter(text);
    const invocable = dirname(f) === join(root, 'agents') || fm?.data['disable-model-invocation'] !== true;
    rows.get(f).load = 'entry';
    if (invocable && fm?.data.description) rows.get(f).alwaysBytes = Buffer.byteLength(fm.data.description);
  }
  // Breadth-first from every entry: what an agent that ran some skill could be sent to read.
  const seen = new Set(entries);
  const queue = [...entries];
  while (queue.length) {
    const f = queue.shift();
    for (const target of mentions(readFileSync(f, 'utf8'), f, root)) {
      if (!rows.has(target) || seen.has(target)) continue;
      seen.add(target);
      rows.get(target).load = 'linked';
      queue.push(target);
    }
  }
  for (const f of human) rows.set(f, { path: rel(f), bytes: statSync(f).size, load: 'human', alwaysBytes: 0 });
  return [...rows.values()].sort((a, b) => a.path.localeCompare(b.path));
}

// Paragraphs of 160 or more characters that two files share word for word, per pair of files.
// agents/delegate.md is built from skills/tblock-mode/delegate.md, so that pair is expected.
export function sharedParagraphs(root) {
  const files = [...walk(join(root, 'skills')), ...walk(join(root, 'agents'))].filter((f) => f.endsWith('.md'));
  const owners = new Map();
  for (const f of files) {
    for (const raw of readFileSync(f, 'utf8').split(/\n\s*\n/)) {
      const p = raw.replace(/\s+/g, ' ').trim();
      if (p.length < 160 || /^(```|\|)/.test(p)) continue;
      if (!owners.has(p)) owners.set(p, new Set());
      owners.get(p).add(relative(root, f).replaceAll('\\', '/'));
    }
  }
  const pairs = new Map();
  for (const set of owners.values()) {
    const list = [...set].sort();
    for (let i = 0; i < list.length; i += 1) for (let j = i + 1; j < list.length; j += 1) {
      const key = `${list[i]} and ${list[j]}`;
      pairs.set(key, (pairs.get(key) || 0) + 1);
    }
  }
  pairs.delete('agents/delegate.md and skills/tblock-mode/delegate.md');
  return pairs;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const rows = inventory(root);
  if (process.argv.includes('--json')) { console.log(JSON.stringify(rows, null, 2)); process.exit(0); }
  const show = process.argv.includes('--orphans') ? rows.filter((r) => r.load === 'orphan') : rows;
  const sum = (load) => rows.filter((r) => r.load === load).reduce((n, r) => n + r.bytes, 0);
  for (const r of show) console.log(`${String(r.bytes).padStart(7)}  ${r.load.padEnd(6)}  ${r.path}`);
  const always = rows.reduce((n, r) => n + r.alwaysBytes, 0);
  console.log(`\nalways in context: ${always} bytes. entry: ${sum('entry')}. linked: ${sum('linked')}. orphan: ${sum('orphan')}. human: ${sum('human')}.`);
}
