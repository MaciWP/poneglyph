# Workboard

Native Claude Code mod for the work plan. The model publishes its tasks through one tool, the
plan is drawn in the chat, and three readers use it: the hud mod's bar, the handoff mod and,
inside its terminals, Agentic OS. It opens no pane and registers no command.

## Load

`workboard@poneglyph` in the machine overlay, then `sync-poneglyph`. The marketplace is this
checkout, so a new session runs the files as they are on disk and an open one keeps what it loaded
until `/reload-plugins`. It works in an interactive terminal and in the desktop Code tab, which
starts its session as `-p` does and joins it afterwards (`session.attach`). `-p` and the SDK get no
tool. It uses `git`, and `gh` when there is one.

## The plan

`mcp__workboard__progress` merges tasks by id: a new one needs `id` and `title` (`pending` unless
it says otherwise), an existing one only what changes. `parent` makes a subtask, one level deep;
`replace: true` starts a new plan. Ids take letters, numbers, `_` and `-`: Agentic OS refuses the
rest, dots included. A `ticket` that is no ticket key is ignored, and so are unknown fields.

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

The box is 64 cells wide, or the terminal's width when that is narrower. The form is frozen when
the call runs, so a later plan that reuses an id never rewrites an old row. A call from before the
process (a resume) is drawn from its input. The engine does not flag a mod tool's refusal as an
error on its rows, so the mod draws a row only when the call ran in this process or its output is
`{"accepted":true}`.

A task that turns blocked or failed, and a plan that completes, raise a native notification, or a
toast when no channel takes it. Questions, plans to approve and an idle prompt are notified by
Claude Code itself.

A `tool.describe` hook keeps the tool's schema in the prompt instead of behind ToolSearch. A
`prompt.submit` line asks for a plan while none is open; with one open it says nothing, or names
the open tasks once every ten minutes if none was touched in that time.

The plan is saved under the session's own key of `$.store` each time it changes. The store holds
4 MiB for every session: once a day the empty boards and those of over 14 days go, and a save that
does not fit drops the oldest half and tries once more.

## What the other mods read

`$.workboard`, declared in `types/index.d.ts`. A mod that does not list workboard as a dependency
must spell the call literally and wrap it in `try`.

| Method | Reader | Gives |
|---|---|---|
| `summary({ now })` | hud, each second, from memory | The five fields below |
| `plan({ sessionId? })` | handoff | The tasks, the local checks, and counters of plan switches and completions |
| `restore({ sessionId, ticket, tasks })` | handoff, after a `/clear` | Puts a plan back in the new session |

| Field | Source | Left out when |
|---|---|---|
| `plan` | Leaf tasks. `isStale`: open tasks, no turn running and nothing published for 10 minutes | There is no plan, or it finished 10 minutes ago |
| `ci` | The checks of the branch's pull request. `isDoubtful`: the tree has edits or its commit is not the one they ran on | There is no pull request or it has no checks |
| `coverage` | `coverage.xml` (Cobertura) in the repository's root, over the lines changed since the base branch. `isDoubtful`: a changed file is newer than the report, or of a kind it measures and missing from it | There is no report, or no changed line is executable |
| `local` | The verdicts of the test, type and lint tools run through Bash in the last hour. A partial pass never hides another file's failure, and `stale` is a pass on other code than the one on disk when the last turn ended | None gave a verdict |
| `isGithubDown` | `gh` failed where it should answer | It answered, or there is no pull request, no GitHub remote or no `gh` |

A run whose status another command decides (`bun test | tail`) gives no verdict and takes back the
one its tool had. The mod never runs tests.

## What it costs

| When | Processes |
|---|---|
| Idle | None; while CI runs, `gh pr view` each minute for up to 15 minutes after the last turn |
| During a turn, each 15 s | `git status` |
| Start and end of a turn | `git status`; `gh pr view` unless it was asked under a minute ago or that commit's CI passed; one `git diff` if there is a `coverage.xml` |

The signals are those of the session's folder. A folder that holds several checkouts and is no
repository itself has none.

## Agents

Ahead of each label in the native list of agents goes the model it runs on and the tokens it
holds: `Explore  haiku 5.5 · 16K tok · Leer las rutas`.

## Agentic OS

With `AOS_AGENT_ID` in the environment, the plan is posted to `POST /api/workboard/session` when
it changes and at the end of each turn; a failed post goes again every 15 s with the plan as it is
then. `AOS_URL` must be a loopback HTTP origin. The id is local attribution, **not authentication
against malicious local processes**. The `/session` schema also requires `decisions`, `checks` and
`agents`, sent empty, and `robin` and `failure`, sent null.

## Verification

```sh
claude plugin validate plugins/workboard
claude plugin test plugins/workboard
bun test ./plugins/workboard/tests/*.spec.ts
```

The engine kit stubs the host, git, `gh` and Agentic OS. How a real terminal paints is checked by
hand in a live session.
