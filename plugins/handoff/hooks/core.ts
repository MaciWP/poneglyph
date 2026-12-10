// Pure logic for the handoff mod: triggers, compaction filtering, English-drift streak over
// Robin's per-answer language verdict, secret redaction, 8-section document assembly & validation.
// No engine calls, so bun tests every rule deterministically.

export const DEFAULT_COMPACT_LIMIT = 2;
export const DEFAULT_PRE_COMPACT_PCT = 80;
export const DEFAULT_ENGLISH_STREAK = 2;
export const COOLDOWN_TURNS = 3;
export const COOLDOWN_MS = 120_000;
export const MAX_AUTO_CHAIN = 3;
export const CLEAR_TIMEOUT_MS = 10_000;
export const RESUME_BACKOFF_MS = [1_000, 5_000] as const;
export const MAX_ARCHIVE_FILES = 10;

export const REQUIRED_SECTIONS = [
  "Goal",
  "Where work stopped",
  "Files touched",
  "What changed",
  "What failed (do not retry it)",
  "Next step",
  "Workboard plan",
  "Rules the session gave itself",
] as const;

export const SEMANTIC_SECTIONS = [
  "Goal",
  "Where work stopped",
  "What changed",
  "What failed (do not retry it)",
  "Next step",
  "Rules the session gave itself",
] as const;

export type TriggerReason =
  | "english-drift"
  | "robin-lost"
  | "workboard-plan-switch"
  | "workboard-plan-end"
  | "pre-compact"
  | "compact-limit";

export type HandoffConfig = {
  compactLimit: number;
  preCompactPct: number;
  englishStreak: number;
  onPlanEnd: boolean;
  autoClear: boolean;
};

export type RobinSnapshot = {
  sessionId: string;
  streak: number;
  lost: boolean;
  lastVerdict: "ok" | "miss" | "wait" | "skip" | null;
  lastLang: "es" | "en" | "none" | null;
  lastPromptLang?: "es" | "en" | "none" | null;
  lastWords: number;
  lastEn: number;
  lastEs: number;
  lastTurnId: string | null;
  updatedAt: number;
};

export type WorkboardTask = {
  id: string;
  title: string;
  state: "pending" | "running" | "blocked" | "completed" | "failed";
  dependsOn?: string[];
  parent?: string;
};

export type WorkboardSnapshot = {
  sessionId: string;
  ticket: string | null;
  tasks: WorkboardTask[];
  checks: { title: string; state: string; tool?: string; at: number }[];
  failure: { text: string; at: number } | null;
  planSwitchSeq: number;
  planCompletedSeq: number;
  open: number;
  total: number;
};

function positiveInt(raw: string | undefined, fallback: number, min = 1, max = 100): number {
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

export function readConfig(getEnv: (key: string) => string | undefined): HandoffConfig {
  return {
    compactLimit: positiveInt(getEnv("HANDOFF_COMPACT_LIMIT"), DEFAULT_COMPACT_LIMIT, 1, 20),
    preCompactPct: positiveInt(getEnv("HANDOFF_PRE_COMPACT_PCT"), DEFAULT_PRE_COMPACT_PCT, 1, 100),
    englishStreak: positiveInt(getEnv("HANDOFF_ENGLISH_STREAK"), DEFAULT_ENGLISH_STREAK, 1, 10),
    onPlanEnd: getEnv("HANDOFF_ON_PLAN_END") === "1",
    autoClear: getEnv("HANDOFF_AUTO_CLEAR") !== "0",
  };
}

// Parity copy of plugins/hud/hooks/core.ts:492 (a mod cannot import another).
export function effectiveContext(
  c: { tokens?: number; percent?: number; window?: number },
  compactWindow?: number,
): { percent?: number; window?: number } {
  if (compactWindow && c.tokens !== undefined && (!c.window || compactWindow < c.window)) {
    return { percent: Math.min(100, (c.tokens / compactWindow) * 100), window: compactWindow };
  }
  return { percent: c.percent, window: c.window };
}

/** True only for real main-conversation compactions (ignores precompute, subagents, and vetoed skips). */
export function isRealCompaction(
  e: { trigger: string; agentId?: string },
  r: { skip?: string } | undefined,
): boolean {
  return !e.agentId && e.trigger !== "precompute" && !r?.skip;
}

const ENGLISH_OPT_IN =
  /\b(in english|en ingl[eé]s|english only|traduce al ingl[eé]s|reply in english|write\b.{0,24}\benglish)\b/i;

/** False-positive guard: suppresses English-drift counting when the user explicitly asked for English. */
export function isEnglishOptIn(prompt: string): boolean {
  return ENGLISH_OPT_IN.test(prompt);
}

/** Reuses Robin's own per-answer language counts (`languageOf`, plugins/robin/hooks/core.ts:54,90)
 *  without implementing a second detector. Ignores `wait`/`skip`, resets on opt-in or non-strong English. */
export function nextEnglishStreak(
  streak: number,
  status: RobinSnapshot | null,
  optIn: boolean,
): number {
  if (!status || status.lastVerdict === "wait" || status.lastVerdict === "skip" || status.lastVerdict === null) {
    return streak;
  }
  if (optIn || status.lastPromptLang === "en") return 0;
  if (status.lastLang === "en" && status.lastWords >= 15 && status.lastEn >= 3 && status.lastEn >= status.lastEs * 2) {
    return streak + 1;
  }
  return 0;
}

export type TriggerInput = {
  sessionId: string;
  now: number;
  turnsSinceReset: number;
  cooldownUntilMs: number;
  config: HandoffConfig;
  compactions: number;
  effectiveContextPct: number | undefined;
  englishStreak: number;
  robin: RobinSnapshot | null;
  lastRobinTurnId: string | null;
  workboard: WorkboardSnapshot | null;
  lastPlanSwitchSeq: number;
  lastPlanCompletedSeq: number;
};

export function evaluateTriggers(input: TriggerInput): TriggerReason[] {
  if (input.turnsSinceReset < COOLDOWN_TURNS || input.now < input.cooldownUntilMs) return [];

  const reasons: TriggerReason[] = [];
  if (
    input.robin &&
    input.robin.lost &&
    input.robin.sessionId === input.sessionId &&
    input.robin.lastTurnId !== input.lastRobinTurnId
  ) {
    reasons.push("robin-lost");
  }
  if (input.englishStreak >= input.config.englishStreak) {
    reasons.push("english-drift");
  }
  if (
    input.workboard &&
    input.workboard.sessionId === input.sessionId &&
    input.workboard.planSwitchSeq > input.lastPlanSwitchSeq
  ) {
    reasons.push("workboard-plan-switch");
  }
  if (
    input.config.onPlanEnd &&
    input.workboard &&
    input.workboard.sessionId === input.sessionId &&
    input.workboard.planCompletedSeq > input.lastPlanCompletedSeq
  ) {
    reasons.push("workboard-plan-end");
  }
  if (input.compactions >= input.config.compactLimit) {
    reasons.push("compact-limit");
  } else if (
    input.compactions >= input.config.compactLimit - 1 &&
    input.effectiveContextPct !== undefined &&
    input.effectiveContextPct >= input.config.preCompactPct
  ) {
    reasons.push("pre-compact");
  }
  return reasons;
}

export function projectSlug(root: string): string {
  const cleaned = root
    .replace(/^[\\/]+|[\\/]+$/g, "")
    .replace(/[^\w.-]+/g, "-")
    .replace(/-+/g, "-");
  return cleaned.slice(-80) || "default";
}

export function handoffPaths(home: string, root: string, iso: string, sessionId: string) {
  const dir = `${home.replace(/[\\/]+$/, "")}/.cache/poneglyph/handoff/${projectSlug(root)}`;
  const stamp = iso.replace(/[:.]/g, "-").slice(0, 19);
  const shortId = (sessionId || "session").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 12) || "session";
  return {
    dir,
    latest: `${dir}/handoff.md`,
    archive: `${dir}/${stamp}-${shortId}.md`,
  };
}

/** Deterministic defense-in-depth scrubbing of common token/key formats before writing to disk. */
export function redactSecrets(text: string): string {
  return text
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, "[REDACTED_PRIVATE_KEY]")
    .replace(/\b(sk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,})\b/g, "[REDACTED_KEY]")
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{20,})\b/g, "[REDACTED_GH_TOKEN]")
    .replace(/\b(xox[baprs]-[A-Za-z0-9-]{10,})\b/g, "[REDACTED_SLACK_TOKEN]")
    .replace(/\b(AKIA[0-9A-Z]{16})\b/g, "[REDACTED_AWS_KEY]")
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi, "$1[REDACTED_TOKEN]")
    .replace(
      /\b([A-Z][A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY)[A-Z0-9_]*)\s*([:=])\s*(?:"[^"\n]{6,}"|'[^'\n]{6,}'|[^\s"'`]{8,})/g,
      "$1$2[REDACTED]",
    );
}

export function formatFilesSection(touchedFiles: readonly string[], gitStatus: string): string {
  const lines: string[] = [];
  if (touchedFiles.length) {
    lines.push("Edited in this session:");
    for (const f of touchedFiles.slice(0, 60)) lines.push(`- \`${f}\``);
  }
  const statusLines = gitStatus
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter(Boolean)
    .slice(0, 60);
  if (statusLines.length) {
    if (lines.length) lines.push("");
    lines.push("`git status --short`:");
    lines.push("```text", ...statusLines, "```");
  }
  return lines.length ? lines.join("\n") : "None.";
}

export function formatWorkboardSection(plan: WorkboardSnapshot | null): string {
  if (!plan || plan.tasks.length === 0) return "None.";
  const lines: string[] = [];
  if (plan.ticket) lines.push(`Ticket: \`${plan.ticket}\``, "");
  lines.push("| ID | Parent | State | Title |", "|---|---|---|---|");
  for (const t of plan.tasks) {
    const title = t.title.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
    lines.push(`| \`${t.id}\` | ${t.parent ? `\`${t.parent}\`` : "—"} | ${t.state} | ${title} |`);
  }
  if (plan.checks.length) {
    lines.push("", "Recent checks:");
    for (const c of plan.checks.slice(-8)) {
      lines.push(`- ${c.tool ?? c.title}: \`${c.state}\``);
    }
  }
  if (plan.failure) {
    lines.push("", `Last recorded failure: ${plan.failure.text}`);
  }
  const payload = {
    replace: true,
    ...(plan.ticket ? { ticket: plan.ticket } : {}),
    tasks: plan.tasks.map((t) => ({
      id: t.id,
      title: t.title,
      state: t.state,
      ...(t.parent ? { parent: t.parent } : {}),
      ...(t.dependsOn?.length ? { dependsOn: t.dependsOn } : {}),
    })),
  };
  lines.push("", "Restore payload (`mcp__workboard__progress`):", "```json", JSON.stringify(payload, null, 2), "```");
  return lines.join("\n");
}

export function handoffWriterPrompt(failedCalls: readonly string[]): string {
  const failures = failedCalls.length
    ? `\nObserved tool/command failures in this session (include relevant dead-ends so the next session does not retry them):\n${failedCalls.map((f) => `- ${f}`).join("\n")}\n`
    : "";
  return [
    "Write a concise, factual session handoff in Markdown for a fresh session that will continue this work.",
    "Return ONLY these exact 6 `## ` sections in this order (do not add Files touched or Workboard plan; those are attached mechanically):",
    "",
    "## Goal",
    "## Where work stopped",
    "## What changed",
    "## What failed (do not retry it)",
    "## Next step",
    "## Rules the session gave itself",
    "",
    "Rules:",
    "- Be concrete: cite exact file paths, function/symbol names, commands, and decisions.",
    "- In `## Next step`, give the single concrete first action to take immediately upon resuming.",
    "- In `## Rules the session gave itself`, list only session-local agreements, constraints, user corrections, and preferences not already in CLAUDE.md (or write `None.`).",
    "- SECURITY: Never copy API keys, tokens, cookies, passwords, bearer headers, private keys, or `.env` values. Reference env-var names or file paths only.",
    failures,
  ]
    .join("\n")
    .trim();
}

export function formatTranscriptTail(
  messages: readonly { role: string; text: string }[],
  maxMessages = 24,
  maxChars = 40_000,
): string {
  const tail = messages.slice(-maxMessages);
  const blocks: string[] = [];
  let used = 0;
  for (let i = tail.length - 1; i >= 0; i--) {
    const m = tail[i]!;
    const entry = `[${m.role.toUpperCase()}]\n${m.text.trim()}`;
    if (!m.text.trim()) continue;
    if (used + entry.length > maxChars) {
      const remaining = maxChars - used;
      if (remaining > 200) blocks.unshift(entry.slice(-remaining));
      break;
    }
    blocks.unshift(entry);
    used += entry.length + 2;
  }
  return blocks.join("\n\n");
}

export function parseSemanticSections(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  let current: string | null = null;
  const buf: string[] = [];
  const flush = () => {
    if (current) out[current] = buf.join("\n").trim();
    buf.length = 0;
  };
  const lookup = new Map<string, string>(SEMANTIC_SECTIONS.map((s) => [s.toLowerCase(), s]));
  for (const line of lines) {
    const m = /^##\s+(.+?)\s*$/.exec(line);
    if (m) {
      flush();
      current = lookup.get(m[1]!.toLowerCase()) ?? null;
      continue;
    }
    if (current) buf.push(line);
  }
  flush();
  return out;
}

export type HandoffMeta = {
  created: string;
  session: string;
  reasons: readonly TriggerReason[];
  project: string;
  branch: string;
  head: string;
};

export function assembleHandoff(
  meta: HandoffMeta,
  semanticRaw: string,
  touchedFiles: readonly string[],
  gitStatus: string,
  workboard: WorkboardSnapshot | null,
): string {
  const semantic = parseSemanticSections(semanticRaw);
  const frontmatter = [
    "---",
    `created: ${JSON.stringify(meta.created)}`,
    'host: "claude-code"',
    `session: ${JSON.stringify(meta.session)}`,
    `trigger: ${JSON.stringify(meta.reasons.join(", "))}`,
    `project: ${JSON.stringify(meta.project)}`,
    `branch: ${JSON.stringify(meta.branch)}`,
    `head: ${JSON.stringify(meta.head)}`,
    "---",
  ].join("\n");

  const sections: Record<(typeof REQUIRED_SECTIONS)[number], string> = {
    Goal: semantic["Goal"] ?? "",
    "Where work stopped": semantic["Where work stopped"] ?? "",
    "Files touched": formatFilesSection(touchedFiles, gitStatus),
    "What changed": semantic["What changed"] || "None.",
    "What failed (do not retry it)": semantic["What failed (do not retry it)"] || "None.",
    "Next step": semantic["Next step"] ?? "",
    "Workboard plan": formatWorkboardSection(workboard),
    "Rules the session gave itself": semantic["Rules the session gave itself"] || "None.",
  };

  const body = REQUIRED_SECTIONS.map((h) => `## ${h}\n\n${sections[h]}`).join("\n\n");
  return `${redactSecrets(`${frontmatter}\n\n# Session Handoff\n\n${body}`).trimEnd()}\n`;
}

const NON_EMPTY_REQUIRED = ["Goal", "Where work stopped", "Next step"] as const;

export function validateHandoffDoc(md: string): { ok: boolean; missing: string[] } {
  const missing: string[] = [];
  const normalized = md.replace(/\r\n/g, "\n");
  for (const h of REQUIRED_SECTIONS) {
    const re = new RegExp(`^## ${h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "m");
    if (!re.test(normalized)) missing.push(`heading:${h}`);
  }
  const parsed = parseSemanticSections(normalized);
  for (const h of NON_EMPTY_REQUIRED) {
    const val = (parsed[h] ?? "").trim();
    if (val.length < 3 || /^(\.{3}|tbd|todo|none\.?|n\/a)$/i.test(val)) missing.push(`empty:${h}`);
  }
  return { ok: missing.length === 0, missing };
}

export function resumePrompt(handoffPath: string, hasOpenWorkboard: boolean, workboardRestored = false): string {
  const boardStep = !hasOpenWorkboard
    ? ""
    : workboardRestored
      ? " The remaining Workboard plan has already been restored automatically; update task states as you progress."
      : " Republish the remaining Workboard plan via `mcp__workboard__progress` (`replace: true`) using the JSON payload in `## Workboard plan`.";
  return `Session resumed after automatic handoff. Read \`${handoffPath}\` in full.${boardStep} Follow every rule in \`## Rules the session gave itself\`, do not repeat anything in \`## What failed (do not retry it)\`, and continue immediately from \`## Next step\`.`;
}
