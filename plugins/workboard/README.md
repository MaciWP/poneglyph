# Workboard

Native Claude Code mod for the work plan. The model publishes its tasks through one tool, the
plan is drawn in the chat, and the hud mod's bar shows where the plan and the quality checks
stand. It opens no pane and registers no `/workboard` command. Agentic OS is an optional local
bridge; the mod works with local Git while that bridge is offline.

## Load

Exercised on Claude Code **2.1.331**; it needs Node, Git, and optionally an authenticated `gh`
for PR and CI data. The mod API is early access.

Start an interactive terminal session with:

```sh
claude --plugin-dir /absolute/path/to/poneglyph/plugins/workboard
```

This is an activation command for the user, not a verification probe to run automatically.
For every session, Poneglyph's root `.claude-plugin/marketplace.json` lists the mod; enable
`workboard@poneglyph` in the machine overlay and run `sync-poneglyph`. Claude runs a cached copy
(`~/.claude/plugins/cache/poneglyph/workboard/<version>`), so a change needs a version bump and
`claude plugin update workboard@poneglyph`.

It draws in an interactive terminal and in the desktop Code tab. The desktop app starts its
session as `-p` does (no surface, not interactive) and joins it afterwards (`session.attach`);
the mod comes up on that join. `-p` and the SDK get no tool.

Git, GitHub and coverage are read again every 15 s while a turn or an agent runs, at the end of
each turn, and every 5 minutes in an idle session, since each snapshot costs seconds of CPU. A
failed snapshot is retried on the next 15 s tick. Each snapshot is also written atomically to
`$TMPDIR/workboard-<hash>.json`, keyed by the working directory, the ticket and the Agentic OS
origin; a session's tick reuses a copy another session wrote under 15 s ago instead of running
its own. The end of a turn always runs its own.

## The plan

The `mcp__workboard__progress` tool publishes explicit tasks (`id`, `title`, `state`, optional
`dependsOn` and `parent`). A task with `parent` is a subtask of that feature, one level deep;
the instruction asks for 2–6 features with 2–6 checkable subtasks each. Tasks merge by id: an
update sends only the tasks that change, and an existing task needs only `{id, state}`; a new
one needs `title` and `state`. `replace: true` starts a new plan. The instruction asks to
publish the plan before work starts, update it when a feature closes or something blocks or
fails, and close it at the end. The tool does not infer a plan from chat or invent progress.
It answers with JSON text (core rejects a plain object from a mod tool's hook):
`{"accepted":true}`.

Each call draws in the chat in one of three forms, decided when it runs:

```
╭──────────────────────────────────────────────────────────────╮
│ PLAN ▰▰▰▰▱▱▱▱▱▱▱▱ 4/12                        feature 2 de 3 │
│                                                              │
│ ✓ Quitar el panel                                        4/4 │
│ ● Plan compacto en el chat                               0/3 │
│     ● Decidir caja o carril                                  │
│     ○ Pruebas                                                │
│ ○ Barra unificada                                        0/5 │
╰──────────────────────────────────────────────────────────────╯
▎ ✓ Decidir caja o carril ▰▰▰▰▰▱▱▱▱▱▱▱ 5/12 → Pruebas
```

| Form | When | Shows |
|---|---|---|
| Box, green | `replace`, a first plan, a feature that closes | Every feature with its count, the one in progress unfolded; at most 8 features, then «… y N más» |
| Box, amber or red | A task turns blocked or failed | The gauge and the tasks affected, at most 4 |
| Rail, one line | Any other update | The task just closed (`+N` when the call closed more), the gauge, and the task that comes next |

The box is 64 cells wide, or the terminal's width when that is narrower; the desktop sizes it.
The form is frozen when the call runs, so a later plan that reuses an id never rewrites an old
row. A call from before the process (a resume) is drawn from its input: `replace` as a box of
the tasks it sent, anything else as a rail without gauge that takes its titles from the saved
board. `replace` with no tasks reads «vaciado», `ticket: null` «ticket quitado». Under a box
the result folds to a dim «⎿ tablero actualizado»; under a rail it takes no line. A running,
interrupted or refused call keeps the engine's rows. The engine does not flag a mod tool's
refusal as an error on those rows, so the mod draws a row only when the call ran in this process
or its output is `{"accepted":true}`.

A task that turns blocked or failed, and a plan that completes, also raise a native
notification, or a toast when no channel takes it.

Questions to the user are not the board's job: they go through Claude Code's native
`AskUserQuestion` dialog. An update that still carries `decisions` (the field of an older
build) is refused with a message that says so.

Each session's board is saved under its own key of `$.store`, which holds 4 MiB for every
session on the machine. The first session start 24 h after the last prune (`prune:at`), or the
first failed save of a process, keeps the newest boards within 3 MiB and deletes the rest, so
resuming an older session starts a fresh board. A board saved by an older build loads its plan
and drops what the pane kept.

While the mod is loaded, a `tool.describe` hook keeps this one tool's schema in the prompt
instead of behind ToolSearch, and a `prompt.submit` line asks the model to publish its task
list once it knows the steps of work that edits files in several steps; questions, reads,
reviews and one-file edits get none. Without the mod neither exists, and both texts are fixed,
so the prompt cache holds.

## What the hud's bar reads

The mod adds a noun to the engine, `$.workboard`, with one method. The hud mod calls it each
second and draws the answer as segments of its row; without hud nothing draws it, and the chat
keeps the plan.

```ts
const work = await $.workboard.summary({ now });
// { plan?: { done, total, open, isStale }, ci?: { passed, total, failed, isDoubtful },
//   coverage?: { percent, isDoubtful }, local?: "passed" | "failed", isGithubDown?: true }
```

`types/index.d.ts` declares it, and `plugin.json` names that file under `types`, so a mod that
lists workboard as a dependency reads it typed. A mod that does not must spell the call
literally and wrap it in `try`: with workboard absent the call throws.

| Field | Source | Left out when |
|---|---|---|
| `plan` | Leaf tasks of the board. `isStale`: tasks still open, no turn running and nothing published for 10 minutes | There is no plan, or it finished and those 10 minutes passed |
| `ci` | The checks of the PR of each related repository. `isDoubtful`: they ran on a head that is not the local one, because the tree has edits or an unpushed commit | No PR has checks |
| `coverage` | The configured report, over the changed lines. `isDoubtful`: a changed file is newer than the report, or the report misses changed files and the figure covers only the measured ones | No report is configured or readable |
| `local` | The newest verdict of each test, type or lint tool run in the last hour: `failed` if one failed, else `passed`. A run that passes clears the failure before it | None gave a verdict in that hour |
| `isGithubDown` | `gh` failed where it should answer: no session, a timeout, an HTTP error | GitHub answered, the repository has no GitHub remote, or the checkout is on a detached HEAD, or the machine has no `gh` |

A local check is a command that runs a test, type or lint tool (`bun test`, `npm run lint`,
`.venv/bin/pytest`), never a word inside another command (`grep test`, `git diff --check`, the
shell's `test`). The shell runs without pipefail, so when a pipe, `||`, `;` or `&` follows the
check (`bun test | tail`) another command decides the exit status and the check gives no
verdict. Two runs are the same check when they spell the tool the same way (`bun test`,
`.venv/bin/pytest`), whatever files they name: the newest run decides, so a passing run of one
test file clears a failing run of another.

CI is the published head's: over local edits or an unpushed commit it is marked in doubt and
never reads green. GitHub reads are cached for sixty seconds, repository work is bounded to
four concurrent reads, and provider calls are read-only.

## Agents

The native list of agents keeps its rows. The mod only adds, ahead of each label, the model the
agent runs on and the tokens it holds: `Explore  haiku 5.5 · 16K tok · Leer las rutas`. The
count of agents at work on the bar is hud's own, from `$.agent.list()`.

## Repository configuration

Only the person invoking `/workboard-config` in Claude's composer can configure a repository.
Configuration lives outside the repository, keyed by its canonical path, in
`~/.claude/workboard/projects/`. `CLAUDE_CONFIG_DIR` and `WORKBOARD_HOME` can override that root.

```text
/workboard-config {"ticket":"ABC-123","base":"main","coverage":{"report":"coverage/lcov.info","format":"lcov","exclude":["coverage"]},"linked":["/absolute/path/to/related/repo"]}
```

Omit `ticket` to infer it from the branch, `base` to use the PR base/default branch, and
`linked` to use only discovered Agentic OS repositories/current checkout. At most twenty
explicitly linked repositories are accepted. Configuration merges supplied fields.
Each related repository needs its own coverage configuration.

Without a `coverage` entry, Workboard detects pytest-cov writing XML: `--cov-report=xml[:path]`
in the pytest options of `pytest.ini`, `pyproject.toml`, `setup.cfg` or `tox.ini`. The report is
that path (default `coverage.xml`, Cobertura). An explicit configuration always wins; other
tools need it.

Workboard reads the report and never runs the tests that write it. Coverage supports LCOV and
Cobertura with repository-relative file paths (or absolute paths inside the repository);
Cobertura filenames relative to a `<source>` directory inside the repository are resolved
against it. Executable added or modified lines form the denominator. Binary and deleted files
add no lines, and no changes or no executable lines means no percentage, not 100 %. Changed
files of a kind the report never measures (`.json` beside `.py`) do not count as missing. The
report and the paths under `exclude` stay out of the changed files; the report's parent
directory is not excluded by itself.

A configuration saved by an older build may carry `command` and `baseline`. Both still load;
nothing runs the command or compares against the baseline.

## Agentic OS bridge

Inside an Agentic OS terminal the mod reads `GET /api/workboard/context` for the related
repositories and posts its session to `POST /api/workboard/session`: the plan, the local
checks, the agents and whether a turn is running. Agentic OS draws its own progress from that.
`AOS_URL` must be a loopback HTTP origin. `AOS_AGENT_ID` identifies an existing running managed
agent terminal; it is local attribution, **not authentication against malicious local
processes**. The post still carries an empty `decisions` list and `robin: null`, two keys the
`/session` schema requires.

Repository discovery uses configured checkouts and worktrees, environment checkouts and known
sessions. A session started in a ticket environment folder, which holds one checkout per
repository but is not a repository itself, uses those checkouts (one level, at most twenty).
Ticket matching is exact (`ABC-12` never matches `ABC-123`). The quality signals come from the
related repositories that have changes, or from the current checkout when none has. No
entire-disk scan.

## Verification

```sh
claude plugin validate plugins/workboard
claude plugin test plugins/workboard
bun test plugins/workboard/tests/*.spec.ts
```

`*.test.ts` uses Claude's deterministic engine kit; `*.spec.ts` uses Bun and temporary Git
repositories. The engine tests prove the trees, the hooks and what is posted to Agentic OS with
stubbed host and provider operations. They do not launch a model or prove how a real terminal
paints. Two things the kit cannot observe are checked by hand in a live session: another mod
calling `$.workboard.summary`, and the label the native agent row receives.

Older builds wrote run records and terminal scripts under `~/.claude/workboard/runs/` and
`launches/`. Nothing reads them now; they can be deleted.
