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
| Commands | Three shared markdown commands | Generated $name skills read the original command | Existing Claude command discovery exposes /name |
| Lifecycle | Shared flow-lifecycle.md | Same phases, artifacts and human gates through $flow-lifecycle | Same phases, artifacts and human gates through /flow-lifecycle |
| Permissions and authentication | Native profile plus ignored overlay | Native Codex configuration | Native Grok configuration and enabled compatibility sources |

The adapter discovers core skill directories from source, excluding links into
optional addons. The core has three commands (`flow-lifecycle`, `expert-role`,
`sync-poneglyph`); commit-message and pr-description live in the private work plugin as skills.
References and scripts stay with their skill. Generated wrappers contain
invocation glue, not independently maintained command bodies.

`docs/harness-runtime.md` resolves resources from the installation. Project
plans and source changes stay in the current project. A Claude tool name does
not provide another host with that API. If a vendor plugin is unavailable,
report the gap and use an available equivalent only where it fulfills the
operation. File search must not be described as semantic LSP inspection.
Claude settings recipes still configure Claude when read from another host.

## Consultations

A bounded opinion from another model (“Consulta a Codex”) loads `aos-messages`: the Lead
opens that model's session in its own Deck with `aos create` and talks to it by message
([references/consult.md](../skills/aos-messages/references/consult.md)). The answer is a
hypothesis for the Lead to verify. Without Agentic OS, Claude Code uses the official
Codex/Grok plugins; with neither, report the gap and ask. Explanations, quoted examples and
hook hints authorize no launch.

## Review

Every host runs the same review: `pr-review` with its final re-check
(`references/07-depth-and-verification.md`). No host runs an automatic review gate. A
fresh-context second opinion from another model is on demand, through an `aos-messages`
consultation in refutation mode (`references/consult.md`); it is an other-provider call, so it
is asked first.

Fresh-context workers (Deep finders, the verification pass) follow what the host can start:

| Claude Code | Codex | Grok Build | Antigravity (`agy`) | FreeHand |
|---|---|---|---|---|
| New subagent, never `fork` | Worker with no forked turns | Angles in series | `pr-auditor` subagent | Angles in series |

In series, the reviewer refutes each finding itself after re-reading its code. A fresh context
is neither another model nor read-only by itself.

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
| Claude Code | `claude -p --restricted` Haiku, `--tools` and `--allowedTools` `WebSearch,WebFetch`, `--json-schema`, ~4k; `--resume` for multi-turn. Known URL: built-in `web-fetch` |
| Codex | `codex exec -m gpt-6-luna -s read-only -c web_search=live --skip-git-repo-check --output-schema` in an empty `$TMPDIR`; resume keeps the same flags |
| Grok Build, Antigravity, FreeHand | Refused before launch until a real run is verified (§Model tiers); agy may search inline with `search_web` |

A Claude run whose web tools were denied, that ends without a result, or that made no web call
exits 1; the header and `delegation.log` carry `webCalls=N`.

Role source: `.claude/skills/delegate/roles/web-researcher.md` (synced to every host
through `skills`; no `.claude/agents/web-researcher.md` file by default, so zero Grok agent
collision). Never pass secrets or private source code in a web-researcher brief.

Do not replace active global profiles with a development worktree to test
installation; use disposable homes and the existing adapter integration tests.

## Hook contracts and limits

The Claude registrations stay in `settings.global.json`. Native adapters
reuse command judgement, skill matching, the prompt router, the design-file note and
secret detection.

| Shared operation | Claude Code | Codex | Grok Build |
|---|---|---|---|
| Headless command guard | PreToolUse | Native PreToolUse response | Native PreToolUse response |
| Skill hints | UserPromptSubmit context | Native UserPromptSubmit context | Explicit shared routing; UserPromptSubmit takes no context |
| Prompt router (dictation fixes, ≤3 skills) | The `log-pose` mod, before step 0, also sets the turn's effort; the async UserPromptSubmit hook only while the mod is off or failing | UserPromptSubmit starts it detached; the first PreToolUse after it finishes delivers the note once (`$skill`) | Same as Codex (`/skill`); the note arrives with that tool's result |
| Modified-file secret heuristic | Stop warning and explicit review command | Stop user warning and explicit review command | Explicit review command |
| Instruction-load telemetry | InstructionsLoaded | No equivalent installed | No equivalent installed |
| Design-file note | PreToolUse context on the first UI-file contact per session (edit tools, or a UI path in a Bash command); never blocks | Native PreToolUse context on `apply_patch` (paths from `*** Add File:` / `*** Update File:`); needs `/hooks` trust | Not wired |
| Shared memory index | Native: the repo estate's `MEMORY.md` and the `CLAUDE.md` import of `~/.claude/memory-global/MEMORY.md` | The first UserPromptSubmit of a session (a `$skill` prompt included) carries both indexes, each under the folder its links resolve in, plus the `scripts/memory.ts add` line to save a note (`hooks/lib/memory-note.ts`; never for a `PONEGLYPH_DELEGATE` worker, off with `PONEGLYPH_MEMORY_NOTE=0`); native `features.memories` pinned off | The first PreToolUse of a session carries them; native `[memory_v2]` pinned off |
| Turn reminders (router answer, es-ES note, `harness-config`, question tool) | PostToolUse and UserPromptSubmit context from `turn-nudges.ts`; never blocks | Not wired; duties stay in the doctrine | Not wired; duties stay in the doctrine |
| Loop guard (repeated failures & shell debugging cycles) | PostToolUseFailure `additionalContext` from `loop-guard.ts` (main + subagents; turn-scoped via `prompt_id`, 0 ms on successes); never blocks | Thin PostToolUse `loop-guard.ts` `additionalContext` on error; UserPromptSubmit resets; needs `/hooks` trust (error shape `[unverified]` live) | Thin PostToolUse `loop-guard.ts` stages warning on error; next PreToolUse delivers `additionalContext`; UserPromptSubmit resets (error shape `[unverified]` live) |
| Git-intent transcript warning | Existing Claude parser | No guessed transcript parser; shared approval doctrine | No guessed transcript parser; shared approval doctrine |

The headless guard covers its existing command patterns. It does not prove
authorization or intercept every worker surface. Native hook failures can fail
open. A registration is not a universal security boundary.

Codex requires review and trust of changed hooks through `/hooks`. Its transcript
format is not stable. This adapter neither grants trust nor forces continuation
to simulate a warning. [Codex hooks](https://learn.chatgpt.com/docs/hooks).

Grok uses camelCase input and a different denial response; its shell tool is
`run_terminal_command`. Only PreToolUse blocks, and only its `additionalContext`
reaches the model, after the tool has run; UserPromptSubmit and Stop output is
dropped. Keep `[compat.claude] hooks = false` and install the native hook once.
Other integrations remain independent.

The router child is the same `prompt-router.ts --host codex|grok` with the same
model through `claude -p`. Its note waits in `<tmp>/poneglyph-router/<session>.note`
for ten minutes; a new prompt drops it. It skips runs launched from a Claude session
(`CLAUDECODE` set), because neither host marks a headless run. A reply that uses no
tool never sees the note. The catalog holds the project's and the core's skills;
memory reuses the Claude index, and only a Claude transcript filters loaded skills.
With the router in place, Codex keeps its skill catalog near names-only
(`[skills] max_context_tokens`, set by sync-codex); Grok keeps its descriptions.
[Grok hooks](https://docs.x.ai/build/features/hooks).

### Antigravity (`agy`) and FreeHand

Both read an AGENTS.md and Agent Skills directories from one config home, so one engine
(`scripts/lib/agents-md-host.ts`) installs them from the shared sources. agy links the core skills.
FreeHand gets generated SKILL.md cards with up to 250 characters of description and a pointer
to the source skill. Its AGENTS.md warns at 36,000 characters and sync fails above 40,000.
For commands, agy keeps sync-codex's wrappers as `/name` skills. FreeHand gets
`~/.freehand/commands/<name>.md`, a prompt that reads the source. agy also gets the
`pr-auditor` subagent (`~/.gemini/config/agents/`) and the skills of the enabled local
plugins: their directories go into a manifest Poneglyph owns (`~/.gemini/poneglyph/skills.json`),
and `~/.gemini/config/skills.json` gets one `inherits` entry to it, the user's own entries
kept. `~/.gemini/antigravity-cli/settings.json` gets `usageIndicators: ["context", "quota",
"reset"]` once, when the key is absent (agy draws them natively, no status-line process); a value
the user set stays. agy fails the sync when the
AGENTS.md passes its 24 KB read limit. Both run commands without asking, so their shell gate
also denies a skipped git hook, `rm -rf` (`removesRecursively`, a guard, not a boundary) and
remote git without the user's order.

| Shared operation | Antigravity 1.5.26 | FreeHand 0.1.3 |
|---|---|---|
| Hook file | `~/.gemini/config/hooks.json`: the `poneglyph` group; other groups (Orca's) kept | `~/.freehand/config.json`: one `hooks.pre_bash` entry; other settings kept |
| Shell gate | PreToolUse on `run_command`, `{"decision":"deny"}` | `pre_bash`: exit 2 and the reason on stderr; its own error exits 0 |
| Remote git | Allowed when `lastUserInput` (the user's message) asks for it | Always denied: no user message reaches hooks |
| Prompt router | PreInvocation: a new message starts it; a later call of the turn takes the note through `injectSteps` | None: its other events drop their output |
| Secret heuristic | Injected into the model at the next message's first PreInvocation | Explicit review command |
| Shared memory index | The conversation's first PreInvocation, first among the injected steps | Generated AGENTS.md asks the agent to run `bun "<root>/.claude/hooks/lib/memory-note.ts"` in the project for both indexes and the save rule |
| Design-file note | PreToolUse on `write_file`/`edit_file` (`args.Path`) stages it; the next PreInvocation delivers it once | None |
| Loop guard | Thin PostToolUse (`*`) `loop-guard.ts` records `error` (`exit status N`), resets on successful edits, and stages a warning once at 3; next PreInvocation delivers via `injectSteps`; new message resets | `pre_bash` soft one-shot block (exit 2 + stderr) on the 4th consecutive identical non-polling command within 2 min (5th allowed); no error/stderr visibility |

Probed on agy 1.5.26: a hook's non-zero exit does not block, and Stop's `systemMessage` is not
shown. On FreeHand 0.1.3 (source read): `on_session_start`, `post_bash` and `post_turn`
discard what a hook prints. FreeHand is an alpha: re-probe both after an update. The file
tools' `Path` argument and the `pr-auditor` frontmatter come from agy's docs
(antigravity.google/docs/hooks, /subagents), not yet from a probe.
ponytail: the prompt-router subagent is not installed in either; install it when a crew runs
agy or FreeHand as its lead.

## Install and verify

Preview before execution. Preserve matching links, native settings and other
hooks. Recovery copies stay outside skill discovery roots in the user's Poneglyph
installation-backups directory. Backups are not auto-deleted.

`/sync-poneglyph` is the single entrypoint; detection, engine order, flags and
engine-only options are owned by `.claude/commands/sync-poneglyph.md`. Per-host status
and verification:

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

All three hosts carry one tiered policy, so a session behaves the same everywhere:
compact at **300k tokens** by default, raise to **400k** per session when a task
needs it, reasoning effort **high** (each host's own default) with the stronger
tier one command away. Source of truth: `.claude/scripts/lib/host-config.ts`.

| Host | Keys written | Default | Raise for one session |
|---|---|---|---|
| Claude | `autoCompactWindow`, `effortLevel` + `modelSettings[<model>].effortLevel` for each Log Pose `MAIN_MODELS` entry (settings.global.json; Opus 5.5+ ignore the top-level key in user settings): Opus 5.6, the default model, `high` by the user's choice (Log Pose lowers or raises it per prompt); Opus 5.5 and Fable 5.2 `medium` as a cost experiment + `modelSettings["claude-haiku-5-5"].autoCompactWindow` 120k (compacts near 87k, under the 100k price step) and `modelSettings["claude-sonnet-5-5"|"claude-sonnet-5-6"].autoCompactWindow` 200k (compacts near 167k; no price step, cheaper steps), both of which reach Haiku subagents. Also `switchModelsOnFlag: false`, taken from the Opus 5.5 playbook; the official settings reference does not list it (checked 2026-09-23), so its effect is unverified | 300000, compacts near 270k (integer; a suffixed string is dropped silently) · high | `/autocompact 400k` · `/effort xhigh` |
| Codex | `model_auto_compact_token_limit`, `model_reasoning_effort`, `plan_mode_reasoning_effort`, `features.memories = false`, and in the user config only `sandbox_workspace_write.writable_roots` += the Claude `projects/` and `memory-global/` folders so `memory.ts add` can write (config.toml, via `sync-codex`) | 300k · high · plan xhigh | `codex -c model_auto_compact_token_limit=400000 -c model_reasoning_effort=xhigh` |
| Grok | `session.auto_compact_threshold_percent`, `models.default_reasoning_effort`, `model."grok-4.6".context_window`, `memory_v2.enabled = false`, `skills.ignore` includes the source and installed `.trash` paths (config.toml, via `sync-grok`) | 60 % of a pinned 500k = 300k · high | `grok --effort xhigh` (per session) |

Grok has no absolute compaction limit, only a percent of the model window, and
left implicit it "assumes 200,000 tokens and mis-times auto-compaction" (its
config guide), so the percent would silently mean 80k. `sync-grok` pins
`model."grok-4.6".context_window = 500000` so `60 %` is a stated 300k; grok-4.6's
window is `[Probable — vendor pages, 2026-09-09]`, and `grok inspect` accepts the
block. Codex and Claude take an absolute token limit directly, so they need no pin.

The Codex policy that actually takes effect is the one `sync-codex` writes to the
profile's `$CODEX_HOME/config.toml`; the repo `.codex/config.toml` carries the
same values for uniformity across checkouts, but a project file only applies in a
trusted project and does not override the profile's own compaction/effort keys.

The sync scripts merge only these keys, preserving every other setting; they
back up `config.toml` before writing (`--backup`, `sync-codex --execute` now
requires `--backup` whenever the policy differs). TOML comments are not preserved
by the round-trip, both live configs on this machine carry none.
`ponytail: comment loss on config.toml rewrite; upgrade trigger = a host config
that needs inline comments preserved.`

Sync shared generated doctrine before account profiles linked to it.
`CODEX_HOME` selects the Codex profile; the default is `~/.codex`.
`sync-grok --home-dir PATH` supports a disposable profile without replacing HOME.
Grok reuses the shared Claude installation, which must be installed first.

Check an unrelated scratch project, repeated-sync stability, native discovery,
and preserved integrations. Test hook input, output and failures without a model.
Complete native trust and human session checks separately. Timeouts, skipped
checks and static listings do not establish successful activation.

Claude settings validation returns 0 for acceptance, 1 for rejection, and 2
when acceptance is unverified. The combined sync preserves warnings and broken
inventory rows. `--no-validate` never establishes acceptance. A nonzero doctor
exit without a settings diagnostic also remains unverified.

The output-shaper hook processes Claude's Bash results only. It does not shape
Codex `exec_command` output, PowerShell-native output, or Grok tool results.
Registration and shared source do not establish cross-host output shaping.

Keep an IDE-observed checkout and its `.git` directory in place during updates.
IDEs use Git metadata to identify their workspaces. Prepare source changes in a
separate review checkout, then use ordinary Git integration after checking for
overlap with local work. A failed directory move can leave a partially moved
repository; never assume that a nonzero exit left the source unchanged.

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

### Context7 without an account or API key

Context7 supports anonymous access to public documentation at
`https://mcp.context7.com/mcp`, subject to its anonymous rate limits. The native
Codex configuration is:

```toml
[mcp_servers.context7]
url = "https://mcp.context7.com/mcp"
```

Add this entry to the selected profile's `config.toml`; preserve its other
settings. Configure each opted-in `CODEX_HOME` separately, including the default
profile when it is used. Do not add credentials, an OAuth endpoint, or another
Context7 plugin merely to reproduce the same documentation service. Claude's
existing Context7 plugin and Grok's compatible discovery can remain in place.

Inspect the entry with `codex mcp get context7 --json`, then open a new session
and check `/mcp`. Configuration inspection alone does not prove a connection.
Verify a public-library documentation lookup separately; do not send private
source or incident details. If the anonymous service is unavailable or rate
limited, report that limit and consult the library's official documentation.
Do not silently introduce a paid plan or require a new account.

[Context7 anonymous access](https://context7.com/docs/resources/all-clients),
[Codex native MCP configuration](https://learn.chatgpt.com/docs/extend/mcp).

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
  subagent may set `model: flash|pro`; `pr-auditor` inherits by choice. Any other tier is a new
  session the user starts.

"Headless" means `delegate.ts` workers on every host; so do "cheap agents" and "search agents", except
that a local code sweep in Claude Code may use cheapest-tier `Explore` (CLAUDE.md §Agents and skills). A worker runs on the active host; its model is the role profile's
`hostOverrides.<host>` (`.claude/skills/delegate/roles/`). A host missing there is refused before
launch: report it as blocked. `Explore` and `web-fetch` exist only on Claude Code; elsewhere a refused role
means an inline read or the host's own tool (agy `search_web`), announced, and never when headless was asked.

| Host | Headless launcher | `web-researcher` |
|---|---|---|
| Claude Code | `claude -p --restricted --allowedTools` | Verified |
| Codex | `codex exec -s read-only` | Verified |
| Grok Build | `grok -p` | Refused: no verified run |
| Antigravity | `agy -p --sandbox` | Refused: no verified run |
| FreeHand | `freehand -p` | Refused: no web isolation |

Add a host to `web-researcher` only after a real run that searches and fetches with zero denials,
and list it in `VERIFIED_WEB_HOSTS` (`.claude/scripts/__tests__/web-researcher.test.ts`).
