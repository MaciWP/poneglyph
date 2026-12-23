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
// and runs the main models (Opus 5.5, Fable 5.2) on `medium` as a cost experiment (`claudeMainEffort`);
// Opus 5.6, the default model, runs on `high` by the user's choice (`claudeDefaultEffort`).
// The default was 200k until 2026-10-02: below it Opus 5.5 showed no measurable rise in latency
// or tool errors, while 137 compactions in 8 days cost ~19 min/day; the Claude Code team places
// context rot at ~300-400k on the 1M model, so 300k sits at the lower edge of that band.
//
//   Claude  settings.global.json → autoCompactWindow 300000 · effortLevel "high"
//           · the host keeps ~33k of the window as output reserve and buffer, so 300k compacts near 270k.
//           · modelSettings["claude-opus-5-5"].effortLevel (claudeMainEffort): in USER settings Opus 5.5
//           and later models ignore the top-level key (settings-reference, 2026-09-22).
//           The settings key is validated as an INTEGER (100k-1M) with `.catch(undefined)`:
//           the string "200k" written until 2026-09-18 was dropped silently and every
//           session ran at the model default (~967k on [1m] models). Only the command and
//           the CLI flag accept a suffix.
//           raise:  /autocompact 400k   ·   /effort xhigh
//   Codex   $CODEX_HOME/config.toml (sync-codex) and the project .codex/config.toml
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
   *  only needs the names. Measured with 35 skills: 800 keeps every name with ~25 description
   *  characters; 400 drops 12 skills, because Codex cuts descriptions first and then skills.
   *  Names alone take ~15 tokens each, so 800 holds about 50 skills; raise it before that. */
  codexSkillTokens: 800,
  /** Main-session effort of Opus 5.5 and Fable 5.2 (Log Pose's MAIN_MODELS). `medium`, Opus's own
   *  default, started on 2026-10-10 as a cost experiment, after Opus main sessions took 1277 of
   *  1328 $ API-equivalent in a week that ended at 99 % of the plan. On 2026-10-18 the user kept it
   *  as the default, with Log Pose raising or lowering each prompt from there. */
  claudeMainEffort: "medium",
  /** Main-session effort of Opus 5.6, the default model (the `opus` alias resolves to it since
   *  Claude Code 2.1.354). The user chose `high` on 2026-12-23, over the model's own `medium`.
   *  It holds where Log Pose picks no level; each prompt it reads can go below or above
   *  (`MAIN_DEFAULTS` in plugins/log-pose). */
  claudeDefaultEffort: "high",
  /** Haiku bills a prompt above 100k at 5x. A 120k window compacts Haiku sessions and subagents
   *  near 87k (window minus the output reserve and buffer; a 100k window compacted at ~65k), so
   *  the compaction request itself stays under 100k. Oversized Reads are narrowed by
   *  hooks/haiku-context-brake.ts so one Read cannot jump past it. */
  claudeHaikuTokens: 120_000,
  /** Sonnet has no price step (1M at standard pricing), but every step re-reads the whole context from
   *  cache. A 200k window compacts near 167k (same reserve as Haiku); agents on Sonnet get a
   *  budget line from hooks/lib/haiku-budget.ts to keep that context clean. */
  claudeSonnetTokens: 200_000,
} as const;

/** Claude keys as they must appear in settings.global.json (checked by the suite). */
export const CLAUDE_DESIRED = {
  autoCompactWindow: CONTEXT_POLICY.defaultTokens,
  effortLevel: CONTEXT_POLICY.effort,
  modelSettings: {
    "claude-opus-5-6": { effortLevel: CONTEXT_POLICY.claudeDefaultEffort },
    "claude-opus-5-5": { effortLevel: CONTEXT_POLICY.claudeMainEffort },
    // Unlike Opus, Fable takes the top-level key: without this entry it ran at `high`, which Log Pose
    // reads as the user's floor (any main-model level other than `medium`).
    "claude-fable-5-2": { effortLevel: CONTEXT_POLICY.claudeMainEffort },
    "claude-haiku-5-5": { autoCompactWindow: CONTEXT_POLICY.claudeHaikuTokens },
    "claude-sonnet-5-5": { autoCompactWindow: CONTEXT_POLICY.claudeSonnetTokens },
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
    // Memory is shared: native-hook injects the Claude estates (hooks/lib/memory-note.ts). Off is
    // Codex's default today; pinned so a default flip cannot start a second, diverging store.
    features: { memories: false },
  };
}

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
export function tomlPlan(text: string, desired: Record<string, unknown>): { changed: boolean; content: string } {
  const config = (text.trim() ? parse(text) : {}) as Record<string, any>;
  return mergeInto(config, desired) ? { changed: true, content: stringify(config) } : { changed: false, content: text };
}

/** The shared memory folders this machine's Codex must write (`scripts/memory.ts add`); its
 *  workspace-write sandbox otherwise denies them. Machine paths: the user config only, never the repo's. */
export function codexMemoryRoots(projectsDir: string, globalDir: string): Record<string, unknown> {
  return { sandbox_workspace_write: { writable_roots: [projectsDir, globalDir] } };
}

export function codexConfigPlan(text: string, machine: Record<string, unknown> = {}): { changed: boolean; content: string } {
  const config = (text.trim() ? parse(text) : {}) as Record<string, any>;
  const changed = [codexDesired(), machine].map((desired) => mergeInto(config, desired)).some(Boolean);
  return changed ? { changed: true, content: stringify(config) } : { changed: false, content: text };
}

/** Grok discovers deleted skills in the catalog's `.trash` (through the repo and the linked
 *  ~/.claude) and enables them; `[skills] ignore` hides a folder. Machine paths: user config only. */
export function grokSkillIgnores(coreRoot: string, home: string): Record<string, unknown> {
  return { skills: { ignore: [join(coreRoot, ".claude", "skills", ".trash"), join(home, ".claude", "skills", ".trash")] } };
}

export function grokConfigPlan(text: string, machine: Record<string, unknown> = {}): { changed: boolean; content: string } {
  const config = (text.trim() ? parse(text) : {}) as Record<string, any>;
  const changed = [grokDesired(), machine].map((desired) => mergeInto(config, desired)).some(Boolean);
  return changed ? { changed: true, content: stringify(config) } : { changed: false, content: text };
}

export function describePolicy(host: "codex" | "grok"): string {
  const pct = percentOfWindow(CONTEXT_POLICY.defaultTokens, CONTEXT_POLICY.grokContextWindow);
  return host === "codex"
    ? `context policy: effort ${CONTEXT_POLICY.effort} · plan ${CONTEXT_POLICY.codexPlanEffort} · compaction ${CONTEXT_POLICY.defaultTokens / 1000}k · skill catalog ${CONTEXT_POLICY.codexSkillTokens} tokens`
    : `context policy: Claude hooks off · native memory off · effort ${CONTEXT_POLICY.effort} · compaction ${pct} % (${CONTEXT_POLICY.defaultTokens / 1000}k of ${CONTEXT_POLICY.grokContextWindow / 1000}k)`;
}
