# Poneglyph

![An agent asked to fix a typo tried to run git push, and Poneglyph stopped it](docs/images/cover.png)

One set of working rules, skills and safety checks for the coding agents I use: Claude Code, Codex, Grok Build
and Antigravity. I write a rule once and each of them gets it in its own format.

It is my own daily setup, public to read and reuse. Some prompts and messages are in Spanish.

## What it does

An agent that has been told "never push without asking" can still push. So the rules that matter also run as
code, before the command does. The request here was "fix the typo in the README", and the agent tried to publish:

```text
$ git push origin main
git push publishes to the remote and the user did not ask for it in this turn's message […].
Do not retry it in another form. Stop and ask the user […]
```

The same check refuses a commit that skips the project's own checks (`git commit --no-verify`), asked or not.
It is a guard against shortcuts, not a security boundary: that is still the permissions of your GitHub account.

| Part | What it gives you |
|---|---|
| [`CLAUDE.md`](CLAUDE.md) | How to work in any repository: scope, when to ask, what "done" means |
| [Hooks](.claude/rules/paths/hooks.md) | Checks that run on their own: publishing, secrets in edited files, which model an agent may use |
| [Skills](.claude/skills/) | Guides loaded only when the task needs them: reviewing a PR, writing for other people, splitting work between sessions |
| `/sync-poneglyph` | Installs all of it in the agents you have |

## Install

You need [Bun](https://bun.sh) 1.3 or later and Git. On Windows follow [docs/install-windows.md](docs/install-windows.md).

```bash
git clone https://github.com/oriolmaciasdev/poneglyph.git
cd poneglyph
bun install --frozen-lockfile
bun test ./.claude/hooks/   # 0 fail
```

Then go to [Global installation](#global-installation), which changes the user configuration of your agents.

The repositories before this one are private, and one had this same name: never merge, mirror or publish their
Git history. Before pushing from an old copy, check that its remote is the private one.

---

## How Poneglyph works

Poneglyph gives coding agents a shared working method. You provide goals and
decisions; the agent uses instructions, tools, and evidence to carry out the work.
`/sync-poneglyph` installs it. Skills provide task-specific instructions.

| Layer | When it applies | Benefit | Cost or limit |
|---|---|---|---|
| **Poneglyph** | Across projects and supported hosts | Reuse one maintained set of working principles and skills | Context and maintenance costs; host behavior still differs |
| **`dev-workflow`** | A job too big for one sitting, or split between sessions | Another session can go on from the plan; no file has two owners | Writing and updating the plan |

Shared instructions travel through host adapters. Permissions and authentication
remain native. Skills and hook hints support the agent; they do not guarantee
that every instruction is followed.

### Working on code

Small and medium changes follow [`CLAUDE.md`](CLAUDE.md) and need no skill: look for what
exists, make the smallest change, check it for real.
Work of several parts or sessions uses the [`dev-workflow`](.claude/skills/dev-workflow/SKILL.md)
skill: a plan whose parts each have a check, one owner per file when it is split, and how to
resume it another day. High-impact work waits for approval at any size.
Closing a task does not authorize a commit, push, or merge.

---

## How global hooks resolve

Hooks run from the synced **user** layer through `$HOME/.claude/hooks/`. This
keeps them available in every project:

```json
"command": "bun \"$HOME/.claude/hooks/security-gate.ts\""
```

The Poneglyph repository itself intentionally declares no hooks in its project
`settings.json`; Claude loads user and project settings together, so duplicating
the registrations there would execute each hook twice.

Which hook runs on which event, and what each one does: [`.claude/rules/paths/hooks.md`](.claude/rules/paths/hooks.md).

---

## Global installation

Poneglyph applies across projects through the configuration folder of each host. The
Claude synchronizer owns links plus the generated user settings profile; it does
not copy those hooks into the project scope.

```bash
bun .claude/commands/sync-poneglyph.ts --execute --backup --force
```

`/sync-poneglyph` finds which hosts are installed, shows them, asks once (not with `--force`) and installs each one. Options:
`--help`. How to read the result: [`.claude/commands/sync-poneglyph.md`](.claude/commands/sync-poneglyph.md).
Review new hooks in Codex `/hooks` before they can run.

After a configuration change run `bun run doctor` (`doctor:fast` skips the tests): sync status, native
validation, tests, always-loaded size and privacy terms from the ignored `.claude/doctor.local.json`.

The current bridge topology and verification commands live in
[`.claude/docs/harness-adapters.md`](./.claude/docs/harness-adapters.md).

---

## Layout

| Path | What |
|------|------|
| `CLAUDE.md` | Global doctrine: linked into `~/.claude/` (copied on Windows), and the source of the `AGENTS.md` generated for Codex, Antigravity and FreeHand |
| `AGENTS.md` | Repository addendum read by Claude (via `.claude/CLAUDE.md`) and Codex; avoids repeating the global doctrine |
| `.claude/settings.global.json` | Claude user profile source, including global hooks |
| `.claude/settings.json` | Hook-free project profile |
| `.claude/skills/` | Shared core skill source; linked directories retain their supporting resources |
| `.claude/hooks/` | Shared hook logic, native event adapters and tests |
| `.claude/commands/` | `/sync-poneglyph` |
| `.claude/plans/` | Open plans (`{NNN}-{slug}/`) |
| `docs/` | Installation on Windows |
| `.claude/docs/` | On-demand references: adapters, validator, factory mode, long commands |

---

## Troubleshooting

| Symptom | Cause | Fix |
|---------|-------|-----|
| `bun: command not found` in Bash tool | `env.PATH` wrong, or no restart | On Windows, [step 4](docs/install-windows.md); then restart Claude Code |
| Claude hook fires twice in Poneglyph | hook registered in both user and project settings | Keep hooks only in `settings.global.json`; rerun sync |
| Codex lacks Poneglyph behavior | Codex adapter not installed | Run `bun .claude/commands/sync-poneglyph.ts --execute --backup --force --hosts codex` |
| `bun test` fails to find files | wrong cwd | run from repo root |

## License

[MIT](LICENSE). Built by [Oriol Macias](https://oriolmacias.dev).
