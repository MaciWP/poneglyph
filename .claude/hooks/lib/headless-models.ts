// Single owner of "which model tiers are expensive" for headless runs.
// Imported by the PreToolUse hook (runs from ~/.claude/hooks, junction of this dir)
// and by scripts/lib/headless.ts (runs from the repo). Names are host capabilities:
// keep the regex on the FAMILY, not on dated IDs, so a new Fable/Opus build is still
// caught without an edit.
// Antigravity's Neon and Carbon and Codex's Astra are the top tiers of their hosts. delegate resolves a
// Codex `baseline` to its config.toml model before testing it (`codexBaselineModel`).
export const EXPENSIVE_MODEL_RE = /fable|opus|neon|carbon|astra/i;

export const CHEAP_TIER = "claude-haiku-5-5"; // prose graders, smoke (`READY`)
export const MID_TIER = "claude-sonnet-5-6"; // skill-trigger cases, activation probes
