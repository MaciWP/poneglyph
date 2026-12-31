import { join } from "node:path";
// One context-ceiling and effort policy for every host (measured 2026-09-09).
//
// Measured on this machine (14 days of ~/.claude/projects JSONL): 48.7 % of the assistant
// messages ran with >200k tokens of context and carried 80.7 % of all context tokens; two
// sessions (890k and 654k max context) were 71 % of the spend. The same shape sat in Codex
// (`model_auto_compact_token_limit = 800000`, xhigh) and Grok (xhigh). The policy is tiered:
// compact at 300k by default, raise to 400k per session when a task needs it, effort `high`
// with the stronger tier one command away. `high` was the hosts' own default until Opus 5.5,
// which defaults to `medium` (Claude Code 2.1.280); the policy pins the top-level key to `high`
// and runs the main models (Opus 5.6, Fable 5.2) on `high` by the user's choice (`claudeMainEffort`).
// The default was 200k until 2026-10-02: below it Opus 5.5 showed no measurable rise in latency
// or tool errors, while 137 compactions in 8 days cost ~19 min/day; the Claude Code team places
// context rot at ~300-400k on the 1M model, so 300k sits at the lower edge of that band.
//
//   Claude  settings.global.json → autoCompactWindow 300000 · effortLevel "high"
//           · the host keeps ~33k of the window as output reserve and buffer, so 300k compacts near 270k.
//           · modelSettings["claude-opus-5-6"].effortLevel (claudeMainEffort): in USER settings Opus 5.5
//           and later models ignore the top-level key (settings-reference, 2026-09-22).
//           The settings key is validated as an INTEGER (100k-1M) with `.catch(undefined)`:
//           the string "200k" written until 2026-09-18 was dropped silently and every
//           session ran at the model default (~967k on [1m] models). Only the command and
//           the CLI flag accept a suffix.
//           raise:  /autocompact 400k   ·   /effort xhigh
//   Codex   $CODEX_HOME/config.toml (sync-codex)
//           raise:  codex -c model_auto_compact_token_limit=400000 -c model_reasoning_effort=xhigh
//   Grok    ~/.grok/config.toml (sync-grok): percent of the model window (grok-4.6 = 500k)
//           raise:  GROK_CONFIG='{"session":{"auto_compact_threshold_percent":80}}' grok --effort xhigh
import { parse, stringify } from "smol-toml";

export const CONTEXT_POLICY = {
  defaultTokens: 300_000,
  largeTokens: 400_000,
  effort: "high",
  /** Codex plan mode keeps the stronger tier: planning is where the extra reasoning pays. */
  codexPlanEffort: "xhigh",
  /** grok-4.6 context window; Grok's threshold is a percent of it. [Probable, vendor pages, 2026-09-09] */
  grokContextWindow: 500_000,
  /** Codex skill catalog budget. The prompt router is the discovery channel, so the catalog
   *  only needs the names. Codex cuts descriptions first and then whole skills, plugin and
   *  bundled ones included. Measured in a real session with 47 skills: 800 drops 7 of them,
   *  1200 lists them all for 170 more tokens. */
  codexSkillTokens: 1200,
  /** Main-session effort of Opus 5.6, the default model (the `opus` alias resolves to it since
   *  Claude Code 2.1.354), and Fable 5.2: Log Pose's MAIN_MODELS. The user chose `high` over the
   *  models' own `medium`. It holds where Log Pose picks no level; each prompt it reads can go below
   *  or above (`MAIN_DEFAULTS` in plugins/log-pose). */
  claudeMainEffort: "high",
  /** Haiku bills a prompt above 100k at 5x. A 120k window compacts Haiku sessions and subagents
   *  near 87k (window minus the output reserve and buffer; a 100k window compacted at ~65k), so
   *  the compaction request itself stays under 100k. One step with several large results can still
   *  jump past it: 10 of 7,651 requests did in 45 days. */
  claudeHaikuTokens: 120_000,
  /** Sonnet has no price step (1M at standard pricing), but every step re-reads the whole context from
   *  cache. A 200k window compacts near 167k (same reserve as Haiku); agents on Sonnet get
   *  `SUBAGENT_LINE` from hooks/router/agent-hooks.ts to keep that context clean. */
  claudeSonnetTokens: 200_000,
} as const;

/** Claude keys as they must appear in settings.global.json (checked by the suite). */
export const CLAUDE_DESIRED = {
  autoCompactWindow: CONTEXT_POLICY.defaultTokens,
  effortLevel: CONTEXT_POLICY.effort,
  modelSettings: {
    "claude-opus-5-6": { effortLevel: CONTEXT_POLICY.claudeMainEffort },
    "claude-fable-5-2": { effortLevel: CONTEXT_POLICY.claudeMainEffort },
    "claude-haiku-5-5": { autoCompactWindow: CONTEXT_POLICY.claudeHaikuTokens },
    // The `sonnet` alias, and so the mid-tier subagents, resolve to Sonnet 5.6 since 2.1.354.
    "claude-sonnet-5-6": { autoCompactWindow: CONTEXT_POLICY.claudeSonnetTokens },
  },
} as const;

export function percentOfWindow(tokens: number, window: number): number {
  return Math.max(1, Math.min(100, Math.round((tokens / window) * 100)));
}

export function codexDesired(): Record<string, unknown> {
  return {
    model_reasoning_effort: CONTEXT_POLICY.effort,
    plan_mode_reasoning_effort: CONTEXT_POLICY.codexPlanEffort,
    model_auto_compact_token_limit: CONTEXT_POLICY.defaultTokens,
    skills: { max_context_tokens: CONTEXT_POLICY.codexSkillTokens },
    // A folder with a CLAUDE.md and no AGENTS.md: without this Codex reads no project instructions.
    // Top level only: the same key inside `[projects]` is ignored.
    project_doc_fallback_filenames: ["CLAUDE.md"],
    // Memory is shared: native-hook injects the Claude estates (hooks/lib/memory-note.ts). Off is
    // Codex's default today; pinned so a default flip cannot start a second, diverging store.
    features: { memories: false },
  };
}

/** Codex keys set only where the user has none: a value he chose, an empty list included, stays. */
export const CODEX_DEFAULTS = {
  // An agent that spawns without naming a model would otherwise get the session's, the top tier.
  agents: { default_subagent_model: "gpt-6-luna" },
  // Codex draws it: what the `hud` mod shows on Claude, with the plan's progress.
  tui: { status_line: ["model-with-reasoning", "context-remaining", "five-hour-limit", "weekly-limit", "git-branch", "task-progress", "estimated-thread-cost", "pull-request-number"] },
};

export function grokDesired(): Record<string, unknown> {
  // Grok has no absolute compaction limit, only a PERCENT of the model window. Left implicit,
  // Grok "assumes 200,000 tokens and mis-times auto-compaction" (its config guide), so 40 % would
  // silently mean 80k, the opposite of the ceiling. Pin the window (comment in the guide:
  // "context window size (for auto-compact)") so percent × window is a stated ceiling on this machine (60 % = 300k).
  return {
    compat: { claude: { hooks: false } },
    models: { default_reasoning_effort: CONTEXT_POLICY.effort },
    model: { "grok-4.6": { context_window: CONTEXT_POLICY.grokContextWindow } },
    session: { auto_compact_threshold_percent: percentOfWindow(CONTEXT_POLICY.defaultTokens, CONTEXT_POLICY.grokContextWindow) },
    // Grok lists ~/.claude/agents/prompt-router.md as a user agent, but its memory and answer
    // check come from the Claude hooks (router/agent-hooks.ts), off here: never let Grok launch it.
    subagents: { toggle: { "prompt-router": false } },
    // Shared memory comes from native-hook (hooks/lib/memory-note.ts). Grok's guide: `[memory_v2]
    // enabled` wins over `[memory] enabled`, and its /settings toggle writes memory_v2.
    memory_v2: { enabled: false },
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date);
}

// Deep-merges `desired` into `target`; returns whether anything changed. Keys the policy does
// not name are never touched, so foreign settings (MCP servers, plugins, hooks) survive. A list
// gains the items it lacks and keeps its own (a user's other writable roots).
function mergeInto(target: Record<string, any>, desired: Record<string, unknown>): boolean {
  let changed = false;
  for (const [key, value] of Object.entries(desired)) {
    if (isPlainObject(value)) {
      if (!isPlainObject(target[key])) { target[key] = {}; changed = true; }
      if (mergeInto(target[key], value)) changed = true;
    } else if (Array.isArray(value)) {
      const own: unknown[] = Array.isArray(target[key]) ? target[key] : [];
      const missing = value.filter((item) => !own.includes(item));
      if (missing.length || !Array.isArray(target[key])) { target[key] = [...own, ...missing]; changed = true; }
    } else if (!Object.is(target[key], value)) {
      target[key] = value;
      changed = true;
    }
  }
  return changed;
}

/** Pure: a TOML document plus the keys it must contain → the same text, or the merged document.
 *  smol-toml round-trips both live configs on this machine value-for-value (verified 2026-09-09);
 *  comments are not preserved, neither file carries any. */
export function tomlPlan(text: string, ...desired: Record<string, unknown>[]): { changed: boolean; content: string } {
  const config = (text.trim() ? parse(text) : {}) as Record<string, any>;
  const changed = desired.map((keys) => mergeInto(config, keys)).some(Boolean);
  return changed ? { changed: true, content: stringify(config) } : { changed: false, content: text };
}

/** The shared memory folders this machine's Codex must write (`scripts/memory.ts add`); its
 *  workspace-write sandbox otherwise denies them. Machine paths: the user config only, never the repo's. */
export function codexMemoryRoots(projectsDir: string, globalDir: string): Record<string, unknown> {
  return { sandbox_workspace_write: { writable_roots: [projectsDir, globalDir] } };
}

/** The part of `defaults` that `config` does not set, table by table. */
function absentIn(config: Record<string, unknown>, defaults: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(defaults).flatMap(([key, value]) => {
    if (!(key in config)) return [[key, value]];
    const own = config[key];
    const rest = isPlainObject(value) && isPlainObject(own) ? absentIn(own, value) : {};
    return Object.keys(rest).length ? [[key, rest]] : [];
  }));
}

export const codexConfigPlan = (text: string, machine: Record<string, unknown> = {}) =>
  tomlPlan(text, codexDesired(), machine, absentIn(text.trim() ? parse(text) : {}, CODEX_DEFAULTS));

/** Grok discovers deleted skills in the catalog's `.trash` (through the repo and the linked
 *  ~/.claude) and enables them; `[skills] ignore` hides a folder. Machine paths: user config only. */
export function grokSkillIgnores(coreRoot: string, home: string): Record<string, unknown> {
  return { skills: { ignore: [join(coreRoot, ".claude", "skills", ".trash"), join(home, ".claude", "skills", ".trash")] } };
}

export const grokConfigPlan = (text: string, machine: Record<string, unknown> = {}) => tomlPlan(text, grokDesired(), machine);

export function describePolicy(host: "codex" | "grok"): string {
  const pct = percentOfWindow(CONTEXT_POLICY.defaultTokens, CONTEXT_POLICY.grokContextWindow);
  return host === "codex"
    ? `context policy: effort ${CONTEXT_POLICY.effort} · plan ${CONTEXT_POLICY.codexPlanEffort} · compaction ${CONTEXT_POLICY.defaultTokens / 1000}k · skill catalog ${CONTEXT_POLICY.codexSkillTokens} tokens`
    : `context policy: Claude hooks off · native memory off · effort ${CONTEXT_POLICY.effort} · compaction ${pct} % (${CONTEXT_POLICY.defaultTokens / 1000}k of ${CONTEXT_POLICY.grokContextWindow / 1000}k)`;
}
