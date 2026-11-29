---
name: tblock-help
description: "Answer questions about tblock: setup, presets, the CLI, and which skill to use. Use when the user asks how to use tblock, or a tblock run went wrong."
---

# tblock help

Answer the user's question about tblock, hand them a prompt they can send, and link the file the answer came from. For a help question, don't start the work. The user asked how, and a tblock run spends real credits, so let them send the prompt.

A message that asks for work, such as "use tblock to fix this bug", is not a help question. Read [tblock-mode](../tblock-mode/SKILL.md) and do the work under it.

This file maps questions to the skills that hold the answers. Those files own the details: read the file you route to before you quote it, and trust it when it disagrees with this map. Link the public copy, `https://github.com/tommyc10/tblock/blob/main/` followed by the file's path, because the user may not be able to open the installed plugin.

Slash commands differ by harness. In Claude Code, plugin skills take the `tblock:` prefix, as in `/tblock:tblock-mode`. In GitHub Copilot they don't, as in `/tblock-mode`. Write commands for the harness you are running in.

## Find out what they need

Infer the need from the message and the conversation. A named situation, such as "which skill reviews a change?", goes straight to its section. If the need is still unclear, ask one multiple-choice question with these options, then answer only the section they pick:

- Get set up
- Start a task with tblock-mode
- Pick a skill or playbook
- Fix a run that went wrong
- Make tblock my own

Check the state that changes the answer, and mention it only when it does. Run `node <tblock>/bin/tblock.mjs doctor`, where `<tblock>` is two folders above this skill's folder:

- No roles file means `/setup-tblock` hasn't run, so every subagent runs on the session model.
- A FAIL on Copilot agents, models, or efforts means the files drifted from the roles file; `tblock roles sync` repairs them.
- A WARN that an installed copy's files differ means that harness runs an older tblock under the same version number. Reinstall the plugin there.
- A roles file with no section for this harness means its subagents run on the session model. `/setup-tblock` here adds the section.
- No project verification skill means agents have no scripted way to drive the app. Mention `/create-verification-skill` when the question is about proving a change works.

## Get set up

1. Install. Copilot CLI: `copilot plugin install tommyc10/tblock`. Claude Code: `claude plugin marketplace add tommyc10/tblock` then `claude plugin install tblock@tblock`. After an update, reinstall in Copilot, because it caches plugins by version.
2. Let setup-tblock add the `tblock` command, or run `node <install folder>/bin/tblock.mjs command on`. It puts a launcher in `~/.tblock/bin` on PATH, and each session start points it at the newest install, so it survives updates. [docs/cli.md](../../docs/cli.md) shows how to find the install folder.
3. Run [setup-tblock](../setup-tblock/SKILL.md). It asks for a preset (max, balanced, or lean), applies it, shows the roles, lets the user change any of them, and writes `~/.tblock/roles.md`. In Copilot it also writes one agent per role and each agent's effort level. The file has a section per harness, so a user of both runs it once in each, and one `tblock preset` then switches both.
4. In each repo, run [setup-project](../setup-project/SKILL.md). It sets up log reading, ticket labels, the Grafana target, and a verification skill in the repo's `.tblock/` folder, for the team to commit. setup-tblock offers it at the end.
5. Optionally run `tblock guard on`. The harness then asks before an agent pushes, opens or merges a PR or MR, files a ticket, or publishes, and each session starts knowing its roles. It works in Claude Code and Copilot CLI. Copilot runs tblock's hooks only in folders the user trusts. To skip typing `/tblock-mode`, run `tblock always-on on` in a repo, and every new session there starts in tblock-mode in both harnesses.
6. Run `tblock doctor`, then start a real task with tblock-mode, a goal, and a check that can pass or fail.

Presets set every role's model and effort at once: `max` for hard or risky changes, `balanced` for features and reviews, `lean` for everyday bugs. `tblock preset` shows each with the user's models. `--effort=+1` or `-1` keeps the models and moves every effort a step. The old names `extreme`, `high`, and `efficient` still work. `tblock preset <name>` switches, and new sessions pick it up. It lists any role the user changed by hand that it resets; `--keep-edits` keeps those. `tblock roles set "code=sonnet @ high"` changes one role.

If cost is the worry, run `tblock usage --since=30d` first, then `--by=model` or `--by=session`. It totals tokens and list-price cost, the cache hit, and the subagents' share, so the user sees where the spend went. `tblock log --since=monday` shows each session's task beside its cost, and Copilot's premium requests. `tblock statusline on` keeps the current session's cost in Claude Code's status bar. It usually goes to subagents and review panels. Switch to `tblock preset lean` or add `--effort=-1`, put `code` on `session`, or save tblock-mode for work that needs rigor. In Claude Code, only Claude models run, so a panel seats different tiers and each reviewer gets its own lens.

## Start a task with tblock-mode

tblock-mode sizes the task first and says "Size: small", "standard", or "deep". Small is a question or a one-file fix: the goal, the playbook's steps, and the proof, with no subagents or todo list. Standard is the full playbook. Deep adds a design sketch, an adversarial review, and a decision trail. "Go deep" or "keep it small" sets the size. Then it matches the task to a playbook, runs the skills its steps need, and names the principles that shaped each decision. A good prompt states the goal and how to tell it's done, in a few plain sentences. It doesn't list skills, because a hand-written sequence drops steps the playbook keeps. Read [references/prompting.md](references/prompting.md) before you help word one.

For a vague or large task, start with `/in-your-own-words <task>` in the same session, so a misreading shows up before any code exists, then send the task to tblock-mode.

## Pick a skill

The default answer is tblock-mode, which runs most of the others when its steps need them. Name a skill directly when the user wants more or less of something than the playbook gives. Read the skill before you recommend it, and give one example prompt.

| The user wants to | Skill |
|---|---|
| Do any non-trivial task with rigor | [tblock-mode](../tblock-mode/SKILL.md) |
| Check the agent understood the goal before it starts | [in-your-own-words](../in-your-own-words/SKILL.md) |
| Make a task deeper, not bigger, and get the rewritten prompt back | [sharpen](../sharpen/SKILL.md) |
| Know how code works now, or where new code should live | [how](../how/SKILL.md) |
| Know why code is shaped this way, or where a number came from | [why](../why/SKILL.md) |
| Understand a change or subsystem, explained plainly | [teach](../teach/SKILL.md) |
| Read the app's logs, or set up log reading for a project | [probe](../probe/SKILL.md) |
| Build a Grafana dashboard from the metrics a project's code emits | [grafana-dashboard](../grafana-dashboard/SKILL.md) |
| Create GitLab or GitHub tickets from meeting notes, for planned work, or for finished work and its follow-ups | [ticket-up](../ticket-up/SKILL.md), drafted by the threepio agent |
| Know what a change could break outside its diff | [blast-radius](../blast-radius/SKILL.md) |
| Settle types and module shape before code that crosses a function boundary | [architect](../architect/SKILL.md) |
| Get several attempts at one brief, merged into the best | [shootout](../shootout/SKILL.md) |
| Run parallel checks over slices, or race workers | [swarm](../swarm/SKILL.md) |
| Have different models review a change and try to break it | [interrogate](../interrogate/SKILL.md) |
| Fix a bug test-first when a cheap local test exists | [tdd](../tdd/SKILL.md) |
| Vet a performance number before reporting it | [benchmark-checklist](../benchmark-checklist/SKILL.md) |
| Apply TypeScript rules to `.ts` or `.tsx` work | [typescript-best-practices](../typescript-best-practices/SKILL.md) |
| Speed up React components, hooks, or data fetching | [vercel-react-best-practices](../vercel-react-best-practices/SKILL.md) |
| Build or change UI, proving every state in the browser | the [UI-UX](../tblock-mode/playbooks/ui-ux.md) playbook |
| Restructure a page: grouping, alignment, reading order, responsive layout | [better-layout](../better-layout/SKILL.md) |
| Polish how a component looks and feels | [emil-design-eng](../emil-design-eng/SKILL.md), [better-ui](../better-ui/SKILL.md) |
| Write or review interface copy | [better-writing](../better-writing/SKILL.md) |
| Set or review type, or build and check colours | [better-typography](../better-typography/SKILL.md), [better-colors](../better-colors/SKILL.md) |
| Check keyboard, focus, ARIA, and screen readers against WCAG 2.2 | [better-accessibility](../better-accessibility/SKILL.md) |
| Review a whole screen or flow across all of those at once | [better-interface](../better-interface/SKILL.md) |
| Review a branch or diff for the UI problems it introduced | [interface-review](../interface-review/SKILL.md) |
| Have reviewers on different models judge the running UI | [ui-council](../ui-council/SKILL.md) |
| Work on every state of one component, on a throwaway page | [state-machine](../state-machine/SKILL.md) |
| Prove a restyle or migration looks exactly the same | the [Visual parity](../tblock-mode/playbooks/visual-parity.md) playbook |
| Build an animation | [animate](../animate/SKILL.md), or [better-motion](../better-motion/SKILL.md) for exact durations, easings, and recipes |
| Time several things that move together: order, stagger, overlap | [choreograph](../choreograph/SKILL.md) |
| Build a drag, swipe, or flick that feels physical | [gestures](../gestures/SKILL.md) |
| Name a motion you can see but cannot describe | [animation-vocabulary](../animation-vocabulary/SKILL.md) |
| Review motion code | [review-animations](../review-animations/SKILL.md) |
| Strip motion that makes an app feel slow or over-animated | [remove-animations](../remove-animations/SKILL.md) |
| Fix motion that drops frames | [animation-performance](../animation-performance/SKILL.md) |
| Find where motion belongs, or audit all of it | [find-animation-opportunities](../find-animation-opportunities/SKILL.md), [improve-animations](../improve-animations/SKILL.md) |
| Stress a UI with worst-case data | [break-ui](../break-ui/SKILL.md) |
| Compare several versions of a UI behind a picker | [prototype](../prototype/SKILL.md) |
| Pick a library for a toast, drawer, menu, or other component | [pick-ui-library](../pick-ui-library/SKILL.md) |
| Turn a session's design corrections into written rules | [learn-taste](../learn-taste/SKILL.md) |
| Clean AI tells out of prose | [unslop](../unslop/SKILL.md) |
| Write docs, a README, an RFC, an MR description, or a commit message to a standard | [technical-writing](../technical-writing/SKILL.md) |
| Hear the last reply again in plain words | [bro](../bro/SKILL.md) |
| Give agents a scripted way to drive the app | [create-verification-skill](../create-verification-skill/SKILL.md) |
| Bring a verification skill back in line with the app | [maintain-verification-skill](../maintain-verification-skill/SKILL.md) |
| Prove a key property holds in every case, such as a race or retry invariant | [create-formal-verification-skill](../create-formal-verification-skill/SKILL.md) |
| Bring formal verification back in line after the code changed | [maintain-formal-verification-skill](../maintain-formal-verification-skill/SKILL.md) |
| Run a large or cross-cutting change, or one to review after stepping away | [figure-it-out](../figure-it-out/SKILL.md) |
| Keep a decision log during a long run | [show-me-your-work](../show-me-your-work/SKILL.md) |
| Pick models, efforts, or a preset | [setup-tblock](../setup-tblock/SKILL.md) |
| Set up a repo's logs, ticket labels, Grafana target, and verification | [setup-project](../setup-project/SKILL.md) |
| Turn their own habits into a personal mode skill | [automate-me](../automate-me/SKILL.md) |
| Turn what a session taught into skill edits | [reflect](../reflect/SKILL.md) |
| Stop agents repeating a mistake in this repo | [correct](../correct/SKILL.md) |
| Find their way around tblock | tblock-help |

If a skill folder next to this one is missing from the table, read its frontmatter and route by its description. The `principle-*` folders are covered under playbooks and principles below.

Close calls:

- how explains what the code does. why explains the reasons. teach runs one or both and explains the result plainly.
- shootout gives every attempt the same brief and merges the best parts. swarm splits work into slices or a race and returns one report.
- interrogate reviews the diff. blast-radius looks for breakage outside the diff and proves the one fact that makes the change safe.
- sharpen names what an expert would do, then hands back a rewritten prompt and stops. Send that prompt, usually to tblock-mode, to do the work.
- interface-review is one agent reviewing the diff against the `better-*` rules. ui-council is several models each opening the running UI through one lens, and it runs interface-review as part of its design system lens.
- better-layout is for structure: grouping, order, responsive. emil-design-eng and better-ui are for polish: how a component looks and feels. better-motion is for how it moves.
- state-machine is a workbench for every state of one component. break-ui stacks worst-case data to find what breaks.
- prototype builds UI variants behind a picker. The Prototype playbook settles any design or behavior question with a throwaway sketch, and uses prototype for UI.

## Playbooks and principles

Playbooks are step lists inside tblock-mode, not skills, so they have no slash command. Describing the task picks one, and these phrases name one directly:

- "how does X work", "why is Y like this", "are we sure" run Investigation.
- A symptom with a repro runs Bug fix. "without changing behavior" runs Refactoring. A number that's too slow runs Perf issue; "keep improving <metric>" runs Hillclimb.
- "open an MR" or "open a PR" runs Opening an MR. It asks before pushing and before opening.
- "punch it" with an idea or a ticket runs Punch it. It drafts the ticket, asks once, then builds, checks the branch against the ticket, opens the MR, and babysits it to merge-ready. It never merges. "punch it from the 20 Nov notes" first drafts tickets from the meeting and asks which to create and which to punch. "punch it #12 #14 #15" runs several tickets at once: it sorts out which can run side by side, asks once for all of them, builds each in its own worktree under `.tblock/worktrees/`, and opens one MR per ticket. "punch it #42 done" after the merge drafts the closing comment and follow-ups, and removes the ticket's worktree.
- "babysit this", "get it green", "address the review comments", or "check on PR X" runs Babysit. It asks once before pushing fixes or replying to threads, and stops at merge-ready; merging stays yours.
- "review !482", "review this PR", or a teammate's MR link runs Reviewing a teammate's MR. It runs the change in its own worktree, drafts comments locally, and posts nothing until you say yes.
- "why is this leaking", "it spins the CPU", or "it hangs" on a running app runs Runtime forensics. A profile, trace, or heap snapshot you hand over runs Trace forensics. Both diagnose, they don't fix.
- "prototype a few options" runs Prototype. UI work runs UI-UX. "restyle it, it must look the same" or "migrate the styling" runs Visual parity.
- "write a skill for <workflow>" runs Authoring a skill. "run the eval playbook" runs Eval.
- "pause", "stop here", or "hand this off" runs Pause, which commits the work as `wip:` and writes a resume note. "pick up where we left off", "resume", or "continue what Copilot started" runs Pickup, which reads that note or `tblock handoff`'s brief of the earlier session, from either harness.

The Playbooks section of [tblock-mode](../tblock-mode/SKILL.md) lists every playbook and when it applies.

Principles are one-rule skills that tblock-mode reads and cites in its replies. The user rarely invokes one; they steer with the names, as in "apply prove it works, show me the real output". tblock-mode lists all of them with when each applies.

## Fix a run that went wrong

| Symptom | Fix |
|---|---|
| It wrote its own plan instead of the playbook's steps | Say "follow the playbook steps". |
| It didn't use subagents | Some harnesses only spawn subagents the user asks for. Say "use the tblock delegate" or name the skill. |
| A subagent changed files outside its job, pushed, or came back with only "done" | It ran as a generic agent instead of the tblock delegate. In Copilot, run `tblock roles sync` so each role agent carries the delegate instructions; in Claude Code, say "use the tblock delegate". |
| A new role, preset, or effort had no effect | Start a new session. In Copilot, exit and restart so it reloads the agents, and check `tblock doctor`. |
| `tblock doctor` shows FAIL on Copilot agents, models, or efforts | Run `tblock roles sync`. |
| In Copilot, subagents ran on the session model instead of their role's model | Run `tblock roles sync` so each role's model is in `~/.copilot/settings.json`, check the model names match ones `/model` lists, then start a new session. Copilot can also move subagents to the session model when the session runs on a cheaper model, so try the session on a premium model. |
| Runs cost more than expected | `tblock preset lean`, `--effort=-1`, or `session` for `code`. See Get set up. |
| A small task got the full ceremony, or a risky one got too little | Say "keep it small" or "go deep". tblock-mode states its size in its first message. |
| It pushed or opened an MR without asking | Run `tblock guard on`, so the harness asks before those commands whatever the agent does. |
| The session ran out of context, or you want to carry on in the other harness | Start a new session with `/tblock-mode pick up where the last session left off`. `tblock handoff` prints the brief it reads. |
| Claude Code and Copilot use different presets | Run `tblock preset <name>`. It fills both sections of the roles file. |
| A fix took two or more rounds of corrections | Run `/reflect` in that session, and `/correct` if it was a repo convention it missed. |
| A question got treated as the next step of the last task | Say "new task". |
| The reply claims success from a green build | Ask for the real command, flow, stored value, or screenshot. That's Prove It Works. |
| It misread the task | Next time, start with `/in-your-own-words <task>`. |
| Copilot still runs an old tblock | Run `copilot plugin update tblock`, then check `copilot plugin list`. |

[references/prompting.md](references/prompting.md) has one-line steers for a run that drifts.

## Make tblock my own

- [automate-me](../automate-me/SKILL.md) drafts a personal mode skill from the user's own history.
- [reflect](../reflect/SKILL.md) after a session turns its lessons into skill edits the user approves.
- "write a skill for <workflow>" in tblock-mode runs the Authoring a skill playbook. Keep work-only conventions in the work repo or a private plugin, never in public tblock.
- The Eval playbook tests whether a change helps.

## Reply

Lead with the answer. Give at most one example prompt in a code block, adapted from [references/recipes.md](references/recipes.md) when one fits, then the link to that file. Keep it short unless the user asked for the whole map.
