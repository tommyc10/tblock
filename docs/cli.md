# tblock cli

a small node cli at `bin/tblock.mjs`, with no dependencies. add `--json` to most commands for output a script or agent can read. a flag's value can follow an `=` or a space, so `--since=today` and `--since today` are the same. colour appears only in a terminal: `NO_COLOR` turns it off, and `FORCE_COLOR=1` keeps it on when piping.

## the `tblock` command

`/setup-tblock` offers to put `tblock` in your terminal, or run `tblock command on`. it writes a launcher to `~/.tblock/bin` and adds that folder to your path once, in your shell's startup file (on windows, your user path). each session start points the launcher at the newest tblock install, so updates never break it. `tblock command` shows where it points, and `tblock command off` removes it.

before that, run `node <install folder>/bin/tblock.mjs`. to find the install folder:

- **claude code:** the `installPath` that `claude plugin list --json` shows for `tblock@tblock`.
- **copilot cli:** `find ~/.copilot ~/.copilot-local-plugins -path '*bin/tblock.mjs' 2>/dev/null`. use the path under `installed-plugins` or `.copilot-local-plugins`, not `Library/Caches`, and drop the `/bin/tblock.mjs` end.

## setup

### `tblock doctor`

checks the install in each harness, the roles file per harness, the copilot role agents with their models and efforts, the `tblock` command, the meeting notes folder, and the git clis. it reads each installed copy from disk, so it warns when an install kept its version number but its files differ. exits 1 on any fail.

### `tblock preset [name]`

with no name, lists the presets with the models each one seats in your harness. with a name, switches every role in every harness you have mapped.

- `--effort=+1` or `-1` keeps the models and moves every role's effort a step
- `--dry-run` shows what would change and writes nothing
- `--keep-edits` keeps the roles you changed by hand. without it, the preset lists each one it resets

the old names `extreme`, `high` and `efficient` still work and mean `max`, `balanced` and `lean`.

### `tblock roles`

shows which model and effort each role uses, per harness.

- `tblock roles set "code=sonnet @ high" reviewers=opus,sonnet` sets roles. add `--harness=claude-code` or `--harness=copilot` outside a session, and `--tools=gh,glab` to record your git tools.
- `tblock roles sync` rewrites the copilot role agents, models and efforts from the roles file.

for copilot, every command that changes a role also writes one custom agent per role to `~/.copilot/agents/`, and each one's model and effort to `~/.copilot/settings.json`, touching only `tblock-` agents. copilot sets a subagent's model in its agent file, and settings outrank it.

### `tblock tiers`

presets name tiers (top, strong, fast) per family (claude, gpt, gemini), not models, so they work whatever your models are called. this maps them.

- `tblock tiers` shows the mapping
- `tblock tiers set claude-top=opus gpt-fast=<model>` changes it
- `tblock tiers detect` maps them from the models `tblock models` found

### `tblock models`

lists the copilot models vs code's picker offers your plan, and suggests tiers. needs node 22.5+. with vs code on a remote, pass `--from="<text>"` with the picker list in any shape, or copilot's unknown-model error.

### `tblock guard on`

turns on the guard in the hooks the plugin ships. the harness then asks you before an agent pushes, opens a pr or mr, files a ticket or publishes, so the pause no longer rests on the agent alone. each new session also starts knowing its roles and what the repo has set up. `tblock guard off` undoes it.

works in claude code and in copilot cli. copilot reads tblock's hooks from `com.github.copilot/hooks/hooks.json` and runs them only in folders you trust, which copilot asks about the first time you open a folder. in `copilot -p`, where no one can answer, a guarded push is refused with the guard's reason.

### `tblock always-on on`

makes every new claude code or copilot session in this repo start in tblock-mode, so you never type `/tblock-mode`. it works per repo and covers the repo's worktrees. the list of repos lives in `~/.tblock/always-on.json`, so nothing in the repo changes and your team sees nothing. `tblock always-on off` takes the repo back out, and `tblock always-on` shows where it stands. copilot runs the hook only in folders you trust.

without always-on, typing `/tblock-mode`, or another tblock skill that uses the roles such as `/interrogate` or `/swarm`, still gets the roles into the session through the hooks, so it never has to read `~/.tblock`, which copilot refuses when no one can approve the read. with the guard on, an agent asks before it runs `tblock always-on` or `tblock guard off`.

### `tblock splash`

plays the hyperspace jump: stars stretch into streaks, a tunnel, a flash, and the logo drops out of the jump. it plays by itself once, the first time you run any tblock command in a terminal, and never when the output is piped (as agents run it), under ci, or with `--json`. `TBLOCK_NO_SPLASH=1` turns that first run off, and `NO_COLOR` plays it in monochrome. `~/.tblock/splash-seen` records that it played.

### `tblock grant`

a punch-it run's one yes. with the guard on, running it is itself an ask, and approving it lets the current branch be pushed, its mr or pr opened and commented on, and its ticket created, without asking again. it lasts 4 hours (`--hours=1` to `24`), lives in `~/.tblock/grants.json`, and refuses a default branch. it never covers a merge, a force-push, another branch, or a command that changes folder or names another repo. `tblock grant off` ends it early.

### `tblock notes <folder>`

records where your team's meeting notes live, in `~/.tblock/notes.json`, so ticket-up can draft tickets from a meeting. the folder is any set of markdown files, usually a clone of a private notes repo, with one file per meeting named by its date, such as `2026-11-20-planning.md`. a `README.md` is not a note. each run pulls the folder first when it is a git clone. `tblock notes` shows the folder, how many notes it holds and the newest, and `tblock notes off` forgets it. keep notes out of the repos you work in: they name people and hold decisions that aren't public.

## sessions

### `tblock watch`

a live view of the newest claude code or copilot session (cli, or vs code's agents window), laid out the way claude code shows a conversation.

- **what it shows:**
  - a header box with the folder, branch, main model, a context gauge, the cost and how long it has run;
  - earlier tasks, one line each, and the latest task's steps: `⏺ Tool(target)` with its result under `⎿`, and no timestamps. `⏎` on a step shows its time, full command and output;
  - a `✻ Working…` line while the agent works, or the question it's waiting on when it's your turn;
  - each subagent with its model and effort, and whether the role's model was honoured;
  - the files changed, with lines added and removed. a `git now` line gives git's own count, which catches changes made through the shell.
- **flags:** failed tools say why. it also flags three failures in a row, a session quiet for three minutes, and rate limits.
- **context and cost:** context shows as a gauge against the model's window, and claude models get an estimated cost.
- **tabs:** every session active in the last half hour gets a tab, marked working or your turn.

| key | does |
| --- | --- |
| `tab` `←` `→` | switch session |
| `1`–`9` | jump to a session |
| `o` | every session as a card |
| `↑` `↓` `⏎` | select a step and open it |
| `esc` | step back |
| `s` | the story: what was said, who was spawned, what broke |
| `e` | every task |
| `b` / `n` | bell or desktop notification when a session finishes |
| `?` | every key |
| `q` | quit |

`--replay[=<id prefix>]` plays a recorded session back (space pauses, `←` `→` seek, `[` `]` jump prompts, `+` `-` speed). `--session=<id prefix>` pins one session, and `--once` prints a snapshot: the screen you'd see live in a terminal, and every task's steps when piped to a file or an agent. preview it with `node tests/fixtures/watch-demo.mjs`.

### `tblock log`

what every claude code and copilot session did since yesterday, for a standup or a handoff: the task, the last reply's opening line, pr and mr links, files changed, subagents and cost. live sessions are marked, and a reply that ends in a question shows as waiting on you.

- `--since=monday`, `--since=3d` or a date widens it
- `--here` keeps only the current repo

dollars are api list prices from `pricing.json`; override a model in `~/.tblock/pricing.json`. copilot shows premium requests, which is what it bills.

### `tblock usage`

where your tokens went, across every claude code and copilot session: one row per day for the last 7 days, with tokens, the cache hit, the subagents' share and the list-price cost, and a bar to compare rows. a session that runs past midnight counts each day's tokens on that day.

- `--by=project`, `--by=model` or `--by=session` groups another way. sessions show the 15 costliest
- `--since=30d`, `--since=monday` or a date widens it
- `--here` keeps only the current repo

the total splits tokens into input, output, cache read and cache write. a big total with a high cache hit is mostly cache reads, which cost about a tenth of fresh input. dollars are api list prices, as for `tblock log`.

### `tblock statusline`

one line for claude code's status bar: the model, this session's tokens, its cache hit and cost, and today's cost across every session. `tblock statusline on` sets `statusLine` in `~/.claude/settings.json` to run it through the `tblock` launcher, so it follows updates, and `off` removes it. it never replaces a status line tblock didn't write. to keep your own, call `~/.tblock/bin/tblock statusline` from your script, passing claude code's input through.

### `tblock handoff`

a brief of this folder's newest earlier session, from either harness: the task, every later message you sent, the last reply, the files changed, the transcript's path, and what the repo holds now. paste it into a new session, or let the pickup playbook run it. `--session=<id prefix>` picks a session, and `--out=<file>` writes it to a file.
