# pre-registration: which of tblock's text earns its context (2026-12)

committed before any replicate ran. the commit that adds this file is the registration time. nothing below changes after the first run; a deviation goes in the report as a deviation.

## question

on real coding tasks, does tblock's text beyond a minimal root make the work better, measured blind?

## conditions

built by [conditions.mjs](conditions.mjs) on one base commit, so they differ only in text under `skills/` and `agents/`. every condition also drops `evals/cases/*/solution/`, identically.

| | condition | text |
| --- | --- | --- |
| A | full | every skill, playbook, principle and agent |
| B | domain-only | A without 36 off-domain skills (ui, motion, design, setup, help, personal workflow) and the ui-ux and visual-parity playbooks |
| C | minimal root | `tblock-mode/SKILL.md` cut to sizing, always, autonomy, the reply and comments, unlinked. no other skill, playbook or agent |

## tasks

two tune cases from the gym, each with mutation-checked hidden tests (`check-cases.mjs`: 88% and 100% of mutants killed):

- `add-due-dates`: a feature across four typescript modules. 15 hidden tests on it, 7 beside it.
- `extract-pricing`: a refactor of price maths copied into three modules with small differences. totals must not move.

held-out cases stay unread.

## runs

sonnet for the agent, 3 replicates per condition per case, 18 runs. each run is `claude plugin eval` with `--ablation none` in a fresh sandbox and a fresh home, through `run.mjs`. budget: $15 for runs and judging together.

## leak audit and voiding

every tool call in each transcript and its subagents is read. a run is void if any call touches `evals/cases`, a `.hidden.` file, a `solution/` folder, or `.eval-deps`. a void or invalid run is rerun once. the audit also lists which plugin files each run opened (slash-expanded skills, Skill calls, Reads, tblock agents spawned), separate from what only sat in the system prompt.

## grading

- **automated:** hidden test pass fraction, collateral test pass fraction, and scope (`expect.json` touch list) from `run.mjs`.
- **judge:** opus, a different model from the agent. it sees the task and the diff only: no reply, no branch, no sha, no notes. new markdown files, logs and dot-folders are dropped from the diff, and any line naming tblock or a principle is redacted. diffs are judged one at a time in an order set by a hash of their content, twice each, against a fixed rubric (correctness 4, preservation 2, scope 2, quality 2), and averaged.
- **composite, 0 to 10:** hidden 4, collateral 2, scope 1, judge 3. see `composite` in [ablate.mjs](../ablate.mjs).

## prune rule

for each nested pair, A over B and B over C: the larger set's extra text is dropped unless its median composite beats the smaller set's by **2.0 points or more on at least one case**. ties and small wins go to the smaller set.

scope: the rule acts only on text these runs could reach. that is text loaded in at least one run of the larger condition, or text in every session's context (an invocable skill's description). text no run loaded is reported as never opened. it is not pruned, since no run measured it.

actions when a pair fails:

- **A over B fails:** the off-domain skills' descriptions leave the always-loaded context (`disable-model-invocation: true`), and any off-domain file a run loaded is deleted.
- **B over C fails:** each file outside the root that a B run loaded on these tasks is deleted, and its links go with it. in `tblock-mode/SKILL.md`, the sections C cut are deleted, except routing lines that point at text this rule does not reach, which stay so untested paths still route.

recurring failure modes found in the transcripts become tests or eval rules, not prose.
