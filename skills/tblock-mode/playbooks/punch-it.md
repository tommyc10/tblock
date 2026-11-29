### Punch it

**You own the run from an idea to a merge-ready MR. Ask up front, then stop only for a real blocker. Never merge.**

This runs when "punch it" follows `/tblock-mode` or stands alone as the request, with an idea, a ticket number, or meeting notes, for any work that ends in a code change. A read-only question has no MR, so it goes to Investigation instead. It grants nothing until the user answers step 2. "MR" means a GitLab merge request or a GitHub pull request.

1. **Draft the contract.** For an idea, draft the ticket per the Intake section of [ticket-up](../../ticket-up/SKILL.md), with threepio in intake mode. For a ticket, read it, and when it has no `AC-n` lines, draft them. For meeting notes, draft per ticket-up's Notes section, with threepio in notes mode, and ask in one question which drafts to create and which to punch now. Several to punch now run as **Several tickets** below. Create the chosen tickets per ticket-up's Create section. If the one to punch belongs to another repo, stop there and give the user the command to run in that repo, `/tblock-mode punch it #<n>`. Create a branch for the work off the default branch.
2. **Ask once.** Show the draft or the criteria, then ask one question naming everything the yes covers: create the ticket if it doesn't exist yet, push this branch, open the MR, and babysit it with fix pushes, thread replies, and one CI rerun. It never covers a merge, auto-merge, a force-push, another branch, or closing anything. With tblock's guard on, ask by running `tblock grant` (or `node <tblock>/bin/tblock.mjs grant`, where `<tblock>` is three folders above this playbook): its prompt is the question, and nothing asks again. Otherwise use the harness's question tool. A request that already states the criteria and says to go without asking is the yes.
3. **Create the ticket** per ticket-up's Create section, unless it exists. With no forge, keep the draft as the contract and say no ticket exists.
4. **Build** per the playbook tblock-mode's Playbooks table picks for the work, such as [Feature](feature.md), [UI-UX](ui-ux.md) for a mostly-UI change, [Bug fix](bug-fix.md), [Refactoring](refactoring.md), or [Perf issue](perf-issue.md). Run its steps in full, including its own proof, such as UI-UX's browser checks.
5. **Check** with the checker agent on the `judgment` role, given the criteria, the branch, and its base. Fix each `missing` criterion, move each `unrelated` change to its own branch, and run checker again on the new head.
6. **Open the MR** per [Opening an MR](opening-an-mr.md), with step 2 of this playbook as its question. Put checker's Acceptance table in the description. With no forge, stop after the push.
7. **Babysit** in `drive` mode per [Babysit](babysit.md), with step 2 as its ask. Run checker on each fix before you push it.
8. **Hand off at merge-ready.** Run `tblock grant off`. The result is one of: ready to merge, waiting only on a human approval, or blocked.

**Stop and ask** with the harness's question tool, so the thread shows it is waiting, only when a criterion can't be met or proved, checker's second round still has gaps, a fix needs something outside the grant (another branch, a rebase, data, production, CI config), or a review thread needs the user's decision. Decide everything else yourself and list each decision in the reply.

**Picking up.** `punch it #<n>` in a new session reads the ticket, the branch, and the MR, and resumes at the first step whose result is missing.

**Closing out.** `punch it #<n> done` runs after the user merges. Check the MR merged, then draft per ticket-up's Draft section, with threepio in finish mode, and run its Create section. If the MR didn't close the ticket, say so and leave it open. When the ticket was built in `.tblock/worktrees/<n>`, remove that worktree with `git worktree remove` once its MR has merged.

**Reply:** the MR link and the forge's verdict, the Acceptance table, what babysit fixed, each decision you made, and that the MR is open and unmerged. After a run from meeting notes, list each created ticket still to punch, with its repo and its command.

### Several tickets

`punch it #12 #14 #15`, or several tickets picked from meeting notes, runs the steps above once for the whole set. Each ticket keeps its own branch, checker round, and MR, and you stay the one owner of all of them.

1. **Draft every contract**, as step 1, with one threepio per ticket in parallel. Tickets in another repo go to the reply with their command.
2. **Sort the set.** Read the code each ticket will touch. A ticket runs now when it shares no file with another one running now and needs no other ticket's change first. Hold back the rest, and any mainly-UI ticket after the first, since UI work runs in your own session. Run at most 3 at once and queue the others. State the split and why.
3. **Ask once** with the harness's question tool, naming every ticket, its branch, and its MR, plus the tickets held back. The yes covers the named tickets only. Skip `tblock grant`, which covers one branch and no worktree.
4. **Create the tickets** that don't exist, as step 3.
5. **Give each ticket a worktree** inside the repo, so harnesses that limit file access to the repo still let a subagent write there. Add `/.tblock/worktrees/` to `.git/info/exclude` once, then `git worktree add .tblock/worktrees/<n> -b <branch> origin/<default branch>`.
6. **Build in parallel.** Spawn one background delegate per running ticket on the `code` role: `run_in_background: true` on the `Agent` tool in Claude Code, `mode: "background"` on the `task` tool in Copilot. Each brief carries the ticket's criteria, its worktree's absolute path, the playbook tblock-mode's table picks for it with that playbook's own proof, and an order to commit on the ticket's branch. Wait for every delegate before going on, and review each diff yourself.
7. **Check each branch**, as step 5. Checkers can run in parallel. A fix round goes to a fresh delegate in the same worktree.
8. **Open each MR**, as step 6. Worktrees share the repo's branches, so push each one from the main checkout with `git push -u origin <branch>`. Never push with `git -C` or after a `cd`: the guard can't see the first, and Claude Code asks before the second. With the guard on, it asks before each push and MR, which is expected.
9. **Babysit them together**, as step 7, with each MR as its own frontier. When one is merge-ready, start the next queued ticket at step 5.
10. **Hand off**, as step 8. Never merge.

**Reply:** a table of each ticket, its branch, its MR link, and its verdict, then the Acceptance table for each MR, each decision, and each held-back ticket with why and its command.
