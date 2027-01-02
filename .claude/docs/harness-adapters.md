# Harness Adapters

Poneglyph maintains one doctrine, one skill catalog, and one source for each
command. Host adapters install native entrypoints. Shared procedures do not
guarantee identical model decisions or permission systems.

## Source and installation

| Surface | Claude Code | Codex | Grok Build |
|---|---|---|---|
| Doctrine | Linked core CLAUDE.md | Generated AGENTS.md: doctrine, style, runtime contract | Existing Claude compatibility loads shared doctrine and rules |
| Style | Poneglyph output style | Included once in AGENTS.md | Generated style twin, linked or checked Windows copy |
| Skills | Shared .claude/skills | Each core skill directory links into the selected profile | Existing Claude discovery, without another set of links |
| Commands | One shared markdown command | Generated $name skills read the original command | Existing Claude command discovery exposes /name |
| Permissions and authentication | Native profile plus ignored overlay | Native Codex configuration | Native Grok configuration and enabled compatibility sources |

The adapter discovers core skill directories from source, excluding links into
optional addons. The core has one command, `sync-poneglyph`.
References and scripts stay with their skill. Generated wrappers contain
invocation glue, not independently maintained command bodies.

`docs/harness-runtime.md` resolves resources from the installation. Project
plans and source changes stay in the current project. A Claude tool name does
not provide another host with that API. If a vendor plugin is unavailable,
report the gap and use an available equivalent only where it fulfills the
operation. File search must not be described as semantic LSP inspection.
Claude settings recipes still configure Claude when read from another host.

## Handoff

| Claude Code | Codex | Grok Build | Antigravity (`agy`) | FreeHand |
|---|---|---|---|---|
| `handoff` mod (`plugins/handoff`) + `/handoff` skill | `$handoff` linked skill | `/handoff` via Claude compat | `handoff` linked skill (`~/.gemini/config/skills/handoff`) | `handoff` card (`~/.freehand/skills/handoff/SKILL.md`) |

Automatic trigger detection, clear and resume exist only in Claude Code's `handoff` mod.
On every host, the shared user-invocable skill `.claude/skills/handoff/SKILL.md` writes the
same 8-section document (mode `0600`, no secrets); the user then clears and pastes the resume line.

## Web researcher

| Host | Launch |
|---|---|
| Claude Code | `claude -p --restricted` Haiku, `--tools` and `--allowedTools` `WebSearch,WebFetch`, `--json-schema`, ~4k. Known URL: built-in `web-fetch` |
| Codex | `codex exec -m gpt-6-luna -s read-only --web-search live --skip-git-repo-check --output-schema` in an empty `$TMPDIR` |
| Grok Build, Antigravity, FreeHand | Refused before launch until a real run is verified (§Model tiers); agy may search inline with `search_web` |

A Claude run whose web tools were denied, that ends without a result, or that made no web call
exits 1; the header and `delegation.log` carry `webCalls=N`.

Role source: `.claude/skills/delegate/roles/web-researcher.md` (synced to every host
through `skills`; no `.claude/agents/web-researcher.md` file by default, so zero Grok agent
collision). Never pass secrets or private source code in a web-researcher brief.

## Hook contracts and limits

The Claude registrations stay in `settings.global.json`. Native adapters
reuse command judgement, skill matching, the prompt router and secret detection.

| Shared operation | Claude Code | Codex | Grok Build |
|---|---|---|---|
| Headless command guard | PreToolUse | Native PreToolUse response | Native PreToolUse response |
| Skipped git hook, `rm -rf`, remote git without the user's order, sensitive files | `remote-git-gate.ts`, `permissions` | PreToolUse on the shell and `apply_patch`; UserPromptSubmit keeps which remote actions the message orders, never its words, and Stop keeps only which ones its closing question offered | Native permissions only |
| Prompt router (dictation fixes, ≤3 skills) | The `log-pose` mod, before step 0, also sets the turn's effort; the async UserPromptSubmit hook only while the mod is off or failing | UserPromptSubmit starts it detached. The first message of a session waits up to 10 s for the note; for the others, the first PreToolUse after it finishes delivers it once (`$skill`) | Same as Codex (`/skill`); the note arrives with that tool's result |
| Modified-file secret heuristic | Stop warning and explicit review command | Stop user warning and explicit review command | Explicit review command |
| Instruction-load telemetry | InstructionsLoaded | No equivalent installed | No equivalent installed |
| Shared memory index | Native: the repo estate's `MEMORY.md` and the `CLAUDE.md` import of `~/.claude/memory-global/MEMORY.md` | The first UserPromptSubmit of a session (a `$skill` prompt included) carries both indexes, each under the folder its links resolve in, plus the `scripts/memory.ts add` line to save a note (`hooks/lib/memory-note.ts`; never for a `PONEGLYPH_DELEGATE` worker, off with `PONEGLYPH_MEMORY_NOTE=0`); native `features.memories` pinned off | The first PreToolUse of a session carries them; native `[memory_v2]` pinned off |
| The project's own Claude files | Native | CLAUDE.md where there is no AGENTS.md (`project_doc_fallback_filenames`); its rules, skills and commands are named by path in the memory note (`hooks/lib/project-note.ts`), as on agy and FreeHand | Existing Claude compatibility |
| Expensive subagent | The `log-pose` mod | PreToolUse on `spawn_agent` denies the top tier unless the message names the model; `agents.default_subagent_model` makes an unnamed one cheap | Not wired |
| Handoff offer | The `handoff` mod | One line with the first message: the project's handoff under 24 h old (`hooks/lib/handoff-note.ts`), as on agy | Same line, with the first PreToolUse |
| `ROBIN:` line and es-ES reminder | The `robin` mod; PostToolUse context from `turn-nudges.ts`; never blocks | Stop reads the last answer: the user sees the warning, the model reads it with the next message | Not wired; duties stay in the doctrine |
| Git-intent transcript warning | Existing Claude parser | No guessed transcript parser; shared approval doctrine | No guessed transcript parser; shared approval doctrine |

Codex needs those guards because it runs here with approval `never` and full access. A bare «sí»
orders a push or PR on Codex and agy when the previous answer closed offering it; a force push still needs the words.
Subagents and runs another agent launched carry no order, and neither does an Agentic OS message or room
post pasted into the session, unless it says `from user` (`ownWords` in `hooks/lib/transcript.ts`).
`rm -r` without `-f` runs on Codex: the user's choice.
On Claude every `rm -r` asks. `scripts/scratch-rm.ts` deletes without asking, and only below a session's scratchpad
or build output Git ignores in the current repository, unless that repository denies `rm`. No rule names it: its
own checks are the guard. It finds no scratchpad on Windows. When an agent types `rm -r` for one of those paths,
`hooks/scratch-rm-hint.ts` stops the call before the prompt and names the script; Claude only.

The headless guard covers its existing command patterns. It does not prove
authorization or intercept every worker surface. Native hook failures can fail
open. A registration is not a universal security boundary.

Codex requires review and trust of changed hooks through `/hooks`. Its transcript
format is not stable. This adapter neither grants trust nor forces continuation
to simulate a warning. [Codex hooks](https://learn.chatgpt.com/docs/hooks).

Grok uses camelCase input and a different denial response; its shell tool is
`run_terminal_command`. Only PreToolUse blocks, and only its `additionalContext`
reaches the model, after the tool has run; UserPromptSubmit and Stop output is
dropped. Remote git is always denied, as on FreeHand: the tool call carries no user message. Keep `[compat.claude] hooks = false` and install the native hook once.
Other integrations remain independent.

Codex has no `ask` answer for a hook: it marks the hook failed and lets the call run. The sync sets
`tui.status_line` and `agents.default_subagent_model` only when absent.

The router child is the same `prompt-router.ts --host codex|grok` with the same
model through `claude -p`. Its note waits in `<tmp>/poneglyph-router/<session>.note`
for ten minutes; a new prompt drops it. It skips runs launched from a Claude session
(`CLAUDECODE` set), because neither host marks a headless run. A reply that uses no
tool never sees the note. The catalog holds the project's and the core's skills;
memory reuses the Claude index, and only a Claude transcript filters loaded skills.
With the router in place, Codex keeps its skill catalog near names-only
(`[skills] max_context_tokens`, set by sync-codex); Grok keeps its descriptions.
`outcome=error` in `prompt-router.log` carries a `reason`: every host's router runs on `claude -p`.
[Grok hooks](https://docs.x.ai/build/features/hooks).

### Antigravity (`agy`) and FreeHand

Both read an AGENTS.md and Agent Skills directories from one config home, so one engine
(`scripts/lib/agents-md-host.ts`) installs them from the shared sources. agy links the core skills.
FreeHand gets generated SKILL.md cards with up to 250 characters of description and a pointer
to the source skill. Its AGENTS.md warns at 36,000 characters and sync fails above 40,000.
For commands, agy keeps sync-codex's wrappers as `/name` skills. FreeHand gets
`~/.freehand/commands/<name>.md`, a prompt that reads the source. agy also gets the
skills of the enabled local plugins: their directories go into a manifest Poneglyph owns (`~/.gemini/poneglyph/skills.json`),
and `~/.gemini/config/skills.json` gets one `inherits` entry to it, the user's own entries
kept. `~/.gemini/antigravity-cli/settings.json` gets `usageIndicators: ["context", "quota",
"reset"]` (agy draws them natively, no status-line process) and `notifications: true` (a desktop notice when it
waits or ends its turn), each once, when the key is absent; a value the user set stays. With no command of the user's in `statusLine`, it also gets `scripts/agy-statusline.ts`, stacked
under the native bar: cost, running subagents and tasks. agy fails the sync when the
AGENTS.md passes its 24,000-byte read limit. Both run commands without asking, so their shell gate
also denies a skipped git hook, `rm -rf` (`recursiveRemoval`, a guard, not a boundary) and
remote git without the user's order. agy's own file permissions take a path, not a pattern (only
`command(regex:…)` does), so its hook also
keeps the sensitive files of Claude's `permissions.deny` (`hooks/lib/sensitive-paths.ts`) from the
file tools and from the shell commands that print a file (`cat`, `head`, `grep`; `printedFiles` lists what
passes). `rm -r` without `-f` answers `force_ask`: agy asks, refuses it in `-p`, and lets it run under
`--dangerously-skip-permissions`. A subagent whose model is, or inherits, the top
tier is denied unless the user's message names that model.

| Shared operation | Antigravity | FreeHand |
|---|---|---|
| Hook file | `~/.gemini/config/hooks.json`: the `poneglyph` group; other groups (Orca's) kept | `~/.freehand/config.json`: one `hooks.pre_bash` entry; other settings kept |
| Gate | PreToolUse on the shell, file and subagent tools, `{"decision":"deny"}` | `pre_bash`: exit 2 and the reason on stderr; its own error exits 0 |
| Remote git | Allowed when `lastUserInput` (the user's message) asks for it | Always denied: no user message reaches hooks |
| Prompt router | PreInvocation: a message it has not read starts it; the conversation's first one waits up to 10 s, and otherwise a later call of the turn takes the note through `injectSteps` | None: its other events drop their output |
| Secret heuristic | Stop answers `decision: "continue"` once with the warning, so the model fixes it in the same turn; the first PreInvocation of the next turn repeats the check |
| `ROBIN:` line and es-ES reminder | Read from the transcript, told to the model with the next message | Not wired | Explicit review command |
| Shared memory index | The conversation's first PreInvocation, first among the injected steps | Generated AGENTS.md asks the agent to run `bun "<root>/.claude/hooks/lib/memory-note.ts"` in the project for both indexes and the save rule |

Last probed on agy 1.6.7: a hook's non-zero exit does not block; hooks also run inside subagents, with
their own `conversationId` and an empty `lastUserInput`; a subagent's report starts a turn with
`invocationNum` 0 and the user's old message; `metadata.user_markdown` drew nothing in the terminal
from PreInvocation, PostInvocation or Stop. On FreeHand 0.2.2 (source read, not run): every event except `pre_bash`
discards what a hook prints. FreeHand is an alpha: re-probe both after an update.
ponytail: the prompt-router subagent is not installed in either; install it when a crew runs
agy or FreeHand as its lead.

## Install and verify

Preview before execution. Preserve matching links, native settings and other
hooks. Recovery copies stay outside skill discovery roots in the user's Poneglyph
installation-backups directory. Backups are not auto-deleted.

`/sync-poneglyph` is the single entrypoint; its `--help` and that of each engine own detection,
engine order and flags, and `.claude/commands/sync-poneglyph.md` says how to run it and read the
result. Per-host status and verification:

```bash
bun .claude/scripts/sync-claude.ts --status      # one host at a time
bun .claude/scripts/sync-codex.ts --status
bun .claude/scripts/sync-grok.ts --status
bun .claude/scripts/sync-agy.ts --status
bun .claude/scripts/sync-freehand.ts --status
bun run check:config
bun run doctor --ci
bun run doctor
```

### Shared context/effort policy

Claude, Codex and Grok carry one policy (Antigravity and FreeHand keep their own): compact at 300k tokens and
reason at `high`. The keys, the level of each model and the reasons are in `.claude/scripts/lib/host-config.ts`.
To raise them for one session: Claude `/autocompact 400k` and `/effort xhigh`; Codex
`codex -c model_auto_compact_token_limit=400000 -c model_reasoning_effort=xhigh`; Grok `grok --effort xhigh`.

Grok takes only a percent of the model window and assumes 200,000 tokens when the window is not stated, so
`sync-grok` pins `model."grok-4.6".context_window`.

The Codex policy lives in the profile's `$CODEX_HOME/config.toml` (default `~/.codex`). A project
`.codex/config.toml` overrides it in a trusted project, so this repo has none.
The sync merges only these keys and needs `--backup` when they differ; TOML comments in that file are lost.

Sync the shared doctrine before the account profiles linked to it, and Claude before Grok, which reuses its
installation. To test an installation use a disposable home, never the active one: `--home-dir` in `sync-grok`,
`sync-agy` and `sync-freehand`, `CODEX_HOME` with `sync-codex` alone. `sync-claude` has no such option, and
`sync-poneglyph` with `CODEX_HOME` also writes `~/.codex`.
Claude settings validation returns 0 accepted, 1 rejected, 2 not verified; `--no-validate` proves nothing.

## Claude Code: facts kept only here

- **macOS**: the desktop app starts with a minimal PATH. Without `env.PATH` in `.claude/settings.machine.json`,
  hooks and the status line cannot find `bun`.
- **Plugins**: `claude plugin install` writes to `~/.claude/settings.json`, which the next sync regenerates. Put
  `enabledPlugins` and `extraKnownMarketplaces` in `settings.machine.json`, or in `settings.global.json` if shared.
  Updating a local plugin without a new version can say "up to date" and keep the old files: check the
  cache, and reinstall with `--keep-data`.
- **Permissions** are relaxed on purpose, for one user: `defaultMode: auto`, held by `permissions.deny` and
  `autoMode.hard_deny`. No hook approves a PermissionRequest: it would silently skip the `ask` list.
- **`minimumVersion`** must stay at 2.1.198 or later: before it, rules with `paths` failed through symlinks.
- **Which instructions loaded**: read `.claude/learned/instructions-loaded.log`, do not assume. In a project
  that does not ignore that folder in Git, the logs are in `~/.claude/learned/<project>/`.
- `system-prompts/poneglyph-sp.md` is generated from the output style; edit the style.

## Optional private addon and MCP

Work remains an optional machine addon. Activation and its marketplace belong in
ignored `settings.machine.json`. Claude and Grok share its enabled Claude plugin.
Codex profiles link only its unique skills. Do not also install those skills in
`~/.agents/skills`: this produced duplicate Grok discovery. Preserve private
memory and verify the installed cache has no retired Work hook.

MCP endpoints, credentials, enabled tools and permissions remain private machine
configuration. The adapters do not export credentials or establish connections.
Compare services and transport requirements independently: different
host-specific names or loopback ports do not prove different services.
Matching configuration does not prove authentication or connectivity.

## Model tiers

Agent authorization and the tier per unit are governed by CLAUDE.md §Agents and
skills. No adapter starts or evaluates a model. Doctrine names capability tiers (cheapest, mid, top), never a model. Resolve the
names from the active host at runtime, never from memory:

- **Claude Code**: the `Agent` tool's own model options list the live tiers. Pick
  one explicitly on every spawn; never let a spawn inherit the session model silently.
  A session started through Agentic OS (`aos create --model`, `aos crew launch --slot`)
  takes the tier's alias (`opus`, `sonnet`, `haiku`), never a dated model id: the app
  stores it on the terminal and every resume reapplies it, so a dated id pins an old model.
- **Codex**: the CLI's configured model is the baseline (run without `-m`). Pass
  `-m` only for a tier the user named, and never name a tier the host does not expose.
- **Grok Build**: inspect `grok models` / `grok --help` and use an approved model
  with a supported effort. On a single-model host, model choice is N/A; say so.
- **Antigravity** and **FreeHand**: the session's own model is the main tier. An agy
  subagent may set `flash_lite`, `flash` or `pro`; `inherit` on Neon, Carbon or Opus is denied. Any other tier is a new
  session the user starts.

"Headless" means `delegate.ts` workers on every host; so do "cheap agents" and "search agents", except
that local reading in Claude Code goes to cheapest-tier `Explore` (CLAUDE.md §Agents and skills). A worker runs on the active host; its model is the role profile's
`hostOverrides.<host>` (`.claude/skills/delegate/roles/`). A host missing there is refused before
launch: report it as blocked. `Explore` and `web-fetch` exist only on Claude Code; elsewhere a refused role
means an inline read or the host's own tool (agy `search_web`), announced, and never when headless was asked.

| Host | Headless launcher | `web-researcher` |
|---|---|---|
| Claude Code | `claude -p --restricted --allowedTools` | Verified |
| Codex | `codex exec -s read-only` | Verified |
| Grok Build | Refused: no read-only launcher | Refused: no read-only launcher |
| Antigravity | `agy -p --sandbox` | Refused: no verified run |
| FreeHand | Refused: no read-only launcher | Refused: no read-only launcher |

Add a host to `web-researcher` only after a real run that searches and fetches with zero denials,
and list it in `VERIFIED_WEB_HOSTS` (`.claude/scripts/__tests__/web-researcher.test.ts`).
