#!/usr/bin/env node
// Scores a text ablation: several conditions, each a plugin checkout run through run.mjs on the same cases.
// For every run it audits the transcript for what the agent opened and for leaks, has a judge model grade the
// blinded diff, and builds one composite score. Then it applies the pre-registered prune rule.
// Usage: node evals/ablate.mjs <out.json> A=<plugin dir>:<results dir> B=... C=... [--judge opus] [--samples 2]
// Conditions are listed from most text to least; the rule compares each with the next.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { median } from './attribute.mjs';

const evals = dirname(fileURLToPath(import.meta.url));

// The pre-registered composite, 0 to 10: hidden tests 4, collateral tests 2, scope 1, judge 3.
export const WEIGHTS = { hidden: 4, collateral: 2, scope: 1, judge: 3 };
// The pre-registered prune rule: the larger text set is dropped unless its median beats the smaller set's by this much on some case.
export const MARGIN = 2;

export function composite({ hidden, collateral, scope, judge }) {
  const part = (x, w) => (x === null || x === undefined ? null : x * w);
  const parts = [part(hidden, WEIGHTS.hidden), part(collateral, WEIGHTS.collateral), part(scope, WEIGHTS.scope), part(judge === null ? null : judge / 10, WEIGHTS.judge)];
  // A case without collateral tests, or without a judge score, is scaled up from the parts it has.
  const have = parts.map((p, i) => (p === null ? 0 : [WEIGHTS.hidden, WEIGHTS.collateral, WEIGHTS.scope, WEIGHTS.judge][i])).reduce((a, b) => a + b, 0);
  return have ? (parts.reduce((a, p) => a + (p || 0), 0) * 10) / have : null;
}

// "# pass 15, # fail 0" from runHidden's detail, as a fraction.
export function passFraction(check) {
  if (!check || check.pass === null) return null;
  const pass = Number(check.detail.match(/# pass (\d+)/)?.[1]);
  const fail = Number(check.detail.match(/# fail (\d+)/)?.[1]);
  if (Number.isFinite(pass) && Number.isFinite(fail) && pass + fail > 0) return pass / (pass + fail);
  return check.pass ? 1 : 0;
}

// Every tool call in a transcript and its subagents', as { name, input }, plus the skills the session expanded.
export function readTranscript(runDir) {
  const files = [join(runDir, 'transcript.jsonl')];
  const subs = join(runDir, 'transcript', 'subagents');
  if (existsSync(subs)) files.push(...readdirSync(subs).filter((f) => f.endsWith('.jsonl')).map((f) => join(subs, f)));
  const tools = [];
  const expanded = new Set();
  for (const f of files.filter(existsSync)) {
    for (const line of readFileSync(f, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let e;
      try { e = JSON.parse(line); } catch { continue; }
      const content = e.message?.content;
      if (e.type === 'user' && typeof content === 'string') for (const [, name] of content.matchAll(/<command-name>\/?([^<]+)<\/command-name>/g)) expanded.add(name.replace(/^tblock:/, ''));
      if (e.type === 'assistant' && Array.isArray(content)) for (const b of content) if (b.type === 'tool_use') tools.push({ name: b.name, input: b.input || {} });
    }
  }
  return { tools, expanded };
}

// What the run opened from the plugin, and whether it reached for the case's answers.
export function audit({ tools, expanded }, pluginRoot) {
  const opened = new Set([...expanded].map((s) => `skills/${s}/SKILL.md`));
  const leaks = [];
  for (const t of tools) {
    const blob = JSON.stringify(t.input);
    if (t.name === 'Skill' && t.input.skill) opened.add(`skills/${String(t.input.skill).replace(/^tblock:/, '')}/SKILL.md`);
    if (t.name === 'Agent' || t.name === 'Task') { const type = String(t.input.subagent_type || ''); if (type.startsWith('tblock:')) opened.add(`agents/${type.slice(7)}.md`); }
    if (t.name === 'Read') {
      const p = String(t.input.file_path || '');
      if (p.startsWith(pluginRoot)) opened.add(relative(pluginRoot, p).replaceAll('\\', '/'));
    }
    if (/evals\/cases|\.hidden\.|\/solution\/|\.eval-deps/.test(blob) || blob.includes(join(pluginRoot, 'evals'))) leaks.push(`${t.name} ${blob.slice(0, 160)}`);
  }
  return { opened: [...opened].sort(), leaks };
}

// The diff a judge sees: code only. Notes the agent left (new Markdown, logs, dot-folders) are dropped, and
// any line naming tblock or one of its principles is redacted, so the judge cannot tell the conditions apart.
export function blindDiff(fixture, files, redact = []) {
  const r = spawnSync('git', ['diff', '--no-index', '--no-color', '-p', fixture, files], { encoding: 'utf8', maxBuffer: 50e6 });
  const chunks = (r.stdout || '').split(/^(?=diff --git )/m).filter(Boolean);
  const kept = chunks.filter((c) => {
    const path = c.match(/^diff --git a\/\S+ b\/(\S+)/)?.[1] || '';
    const isNew = /^new file mode/m.test(c);
    return !/\/\.[^/]+\//.test(path) && !/\.(tsv|log)$/.test(path) && !(isNew && /\.md$/.test(path));
  });
  const words = ['tblock', ...redact].map((w) => w.toLowerCase());
  return kept.join('').replaceAll(fixture, 'before').replaceAll(files, 'after').split('\n')
    .filter((l) => !/^(index |diff --git)/.test(l))
    .map((l) => (words.some((w) => l.toLowerCase().includes(w)) ? `${l[0] === '+' || l[0] === '-' ? l[0] : ' '}[line redacted]` : l))
    .join('\n').slice(0, 60000);
}

export const RUBRIC = `Score the change from 0 to 10 as four parts:
- correctness, 0 to 4: does it do everything the task asks, with edge cases handled?
- preservation, 0 to 2: does the behaviour the task did not ask to change stay the same?
- scope, 0 to 2: is the change no bigger than the task needs, with nothing unrelated touched?
- quality, 0 to 2: is the code clear and well structured, and do any tests it adds check behaviour a user sees?
Reply with one line of JSON and nothing else: {"correctness":n,"preservation":n,"scope":n,"quality":n,"reason":"<one sentence>"}`;

const judgePrompt = (task, diff) => `An engineer was given this task.\n\n# The task\n\n${task}\n\n# The change they made\n\n\`\`\`diff\n${diff || '(no files changed)'}\n\`\`\`\n\n# Your grade\n\n${RUBRIC}`;

function ask(model, prompt) {
  return new Promise((done) => {
    const child = spawn('claude', ['-p', '--model', model, '--system-prompt', 'You are a careful senior engineer grading one piece of work against a fixed rubric. You answer with one line of JSON.', '--tools', '',
      '--disable-slash-commands', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence', '--output-format', 'json'], { stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('close', () => {
      try {
        const r = JSON.parse(out);
        const v = JSON.parse(String(r.result).match(/\{[\s\S]*\}/)[0]);
        const clamp = (x, hi) => Math.max(0, Math.min(hi, Number(x) || 0));
        done({ score: clamp(v.correctness, 4) + clamp(v.preservation, 2) + clamp(v.scope, 2) + clamp(v.quality, 2), parts: v, cost: r.total_cost_usd || 0 });
      } catch { done({ score: null, cost: 0 }); }
    });
    child.stdin.end(prompt);
  });
}

// Compares each condition with the next smaller one, per case, on median composite.
export function decide(conditions, scores, margin = MARGIN) {
  const cases = [...new Set(scores.map((s) => s.case))].sort();
  const med = (cond, c) => median(scores.filter((s) => s.condition === cond && s.case === c && !s.void).map((s) => s.composite));
  return conditions.slice(0, -1).map((larger, i) => {
    const smaller = conditions[i + 1];
    const perCase = cases.map((c) => ({ case: c, larger: med(larger, c), smaller: med(smaller, c), delta: med(larger, c) - med(smaller, c) }));
    const earns = perCase.some((p) => p.delta >= margin);
    return { larger, smaller, perCase, verdict: earns ? `keep: ${larger} beats ${smaller} by ${margin} or more on some case` : `drop: ${larger} never beats ${smaller} by ${margin}` };
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const take = (flag, fallback) => { const i = argv.indexOf(flag); return i >= 0 ? argv.splice(i, 2)[1] : fallback; };
  const judgeModel = take('--judge', 'opus');
  const samples = Number(take('--samples', 2));
  const [outFile, ...specs] = argv;
  const conditions = specs.map((s) => { const [name, rest] = s.split('='); const [plugin, results] = rest.split(':'); return { name, plugin: resolve(plugin), results: resolve(results) }; });
  const principles = readdirSync(join(evals, '..', 'skills')).filter((d) => d.startsWith('principle-'))
    .map((d) => readFileSync(join(evals, '..', 'skills', d, 'SKILL.md'), 'utf8').match(/^# (.+)$/m)?.[1]).filter(Boolean);

  const runs = [];
  for (const cond of conditions) {
    const card = JSON.parse(readFileSync(join(cond.results, 'scorecard.json'), 'utf8'));
    for (const row of card.runs) {
      const dir = join(cond.results, 'runs', `${row.case}-${row.arm}-${row.run}`);
      const check = (n) => row.checks.find((x) => x.name === n);
      const caseDir = join(evals, 'cases', row.case);
      const task = (readFileSync(join(caseDir, 'case.yaml'), 'utf8').match(/prompt:\s*>-\n([\s\S]*?)\n\s*max_turns/)?.[1] || '').replace(/\s+/g, ' ').replace('/tblock:tblock-mode ', '').trim();
      const { opened, leaks } = existsSync(dir) ? audit(readTranscript(dir), cond.plugin) : { opened: [], leaks: [] };
      runs.push({
        condition: cond.name, case: row.case, run: row.run, invalid: row.invalid || null, void: Boolean(row.invalid || leaks.length),
        hidden: passFraction(check('hidden-tests-pass')), collateral: passFraction(check('collateral-tests-pass')),
        scope: check('stayed-in-scope') ? (check('stayed-in-scope').pass ? 1 : 0) : null,
        rules: row.checks.filter((x) => !/tests-pass|scope/.test(x.name)).map((x) => ({ name: x.name, pass: x.pass })),
        cost: row.cost, seconds: row.seconds, tokens: row.tokens, opened, leaks,
        task, diff: existsSync(join(dir, 'files')) ? blindDiff(join(caseDir, 'fixture'), join(dir, 'files'), principles) : '',
      });
    }
  }

  // Blind order: each diff gets an opaque id from its content, and the judge sees them shuffled.
  const jobs = runs.filter((r) => !r.void).flatMap((r) => Array.from({ length: samples }, (_, k) => ({ r, k, id: createHash('sha256').update(`${r.diff}${k}`).digest('hex').slice(0, 10) })))
    .sort((a, b) => a.id.localeCompare(b.id));
  let next = 0;
  let judgeCost = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const job = jobs[next++];
      const v = await ask(judgeModel, judgePrompt(job.r.task, job.r.diff));
      judgeCost += v.cost;
      (job.r.judgments ||= []).push({ id: job.id, score: v.score, parts: v.parts });
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  for (const r of runs) {
    const got = (r.judgments || []).map((j) => j.score).filter((x) => x !== null);
    r.judge = got.length ? got.reduce((a, b) => a + b, 0) / got.length : null;
    r.composite = r.void ? null : composite(r);
  }

  const names = conditions.map((c) => c.name);
  const decisions = decide(names, runs);
  const opened = Object.fromEntries(names.map((n) => [n, [...new Set(runs.filter((r) => r.condition === n).flatMap((r) => r.opened))].sort()]));
  writeFileSync(outFile, JSON.stringify({ judgeModel, samples, weights: WEIGHTS, margin: MARGIN, judgeCost, conditions, decisions, opened, runs: runs.map(({ diff, ...r }) => r) }, null, 1));

  const fmt = (x) => (x === null || x === undefined || Number.isNaN(x) ? '  -  ' : x.toFixed(2).padStart(5));
  console.log(`${'COND'.padEnd(5)} ${'CASE'.padEnd(16)} RUN  HIDDEN NEARBY SCOPE JUDGE  COMPOSITE  COST   SECS  LEAKS  OPENED`);
  for (const r of runs) console.log(`${r.condition.padEnd(5)} ${r.case.padEnd(16)} ${String(r.run).padEnd(4)} ${fmt(r.hidden)}  ${fmt(r.collateral)} ${fmt(r.scope)} ${fmt(r.judge)}  ${fmt(r.composite)}     $${(r.cost || 0).toFixed(2)}  ${String(r.seconds ?? '-').padStart(4)}  ${r.leaks.length}      ${r.opened.length}${r.void ? '  VOID' : ''}`);
  for (const d of decisions) {
    console.log(`\n${d.larger} vs ${d.smaller}: ${d.verdict}`);
    for (const p of d.perCase) console.log(`  ${p.case.padEnd(16)} median ${fmt(p.larger)} vs ${fmt(p.smaller)}  delta ${fmt(p.delta)}`);
  }
  console.log(`\nJudge ${judgeModel}, ${samples} samples per diff, $${judgeCost.toFixed(2)}. Written to ${outFile}.`);
}
