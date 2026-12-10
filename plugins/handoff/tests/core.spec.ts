import { expect, test } from "bun:test";
import {
  assembleHandoff,
  COOLDOWN_MS,
  COOLDOWN_TURNS,
  effectiveContext,
  evaluateTriggers,
  formatFilesSection,
  formatTranscriptTail,
  formatWorkboardSection,
  handoffPaths,
  isEnglishOptIn,
  isRealCompaction,
  nextEnglishStreak,
  readConfig,
  redactSecrets,
  REQUIRED_SECTIONS,
  resumePrompt,
  validateHandoffDoc,
  type RobinSnapshot,
  type WorkboardSnapshot,
} from "../hooks/core.ts";

const cfg = readConfig(() => undefined);

const robin = (over: Partial<RobinSnapshot> = {}): RobinSnapshot => ({
  sessionId: "s1",
  streak: 0,
  lost: false,
  lastVerdict: "ok",
  lastLang: "es",
  lastWords: 30,
  lastEn: 0,
  lastEs: 8,
  lastTurnId: "t1",
  updatedAt: 1000,
  ...over,
});

const board = (over: Partial<WorkboardSnapshot> = {}): WorkboardSnapshot => ({
  sessionId: "s1",
  ticket: "ABC-1",
  tasks: [
    { id: "f1", title: "API", state: "running" },
    { id: "f1a", parent: "f1", title: "Route", state: "pending" },
  ],
  checks: [{ title: "bun test", state: "passed", tool: "bun test", at: 1000 }],
  failure: null,
  planSwitchSeq: 0,
  planCompletedSeq: 0,
  open: 1,
  total: 1,
  ...over,
});

test("readConfig parses defaults and environment overrides safely", () => {
  expect(cfg).toEqual({
    compactLimit: 2,
    preCompactPct: 80,
    englishStreak: 2,
    onPlanEnd: false,
    autoClear: true,
  });
  const custom = readConfig((k) => ({
    HANDOFF_COMPACT_LIMIT: "1",
    HANDOFF_PRE_COMPACT_PCT: "75",
    HANDOFF_ENGLISH_STREAK: "3",
    HANDOFF_ON_PLAN_END: "1",
    HANDOFF_AUTO_CLEAR: "0",
  })[k]);
  expect(custom).toEqual({
    compactLimit: 1,
    preCompactPct: 75,
    englishStreak: 3,
    onPlanEnd: true,
    autoClear: false,
  });
  // Invalid values fall back to defaults.
  expect(readConfig((k) => ({ HANDOFF_COMPACT_LIMIT: "0", HANDOFF_PRE_COMPACT_PCT: "999" })[k])).toEqual(cfg);
});

test("effectiveContext matches hud's compaction-window math", () => {
  expect(effectiveContext({ tokens: 240_000, percent: 24, window: 1_000_000 }, 300_000)).toEqual({
    percent: 80,
    window: 300_000,
  });
  expect(effectiveContext({ tokens: 120_000, percent: 60, window: 200_000 }, undefined)).toEqual({
    percent: 60,
    window: 200_000,
  });
});

test("isRealCompaction counts only real main-conversation compactions", () => {
  expect(isRealCompaction({ trigger: "auto" }, {})).toBe(true);
  expect(isRealCompaction({ trigger: "manual" }, {})).toBe(true);
  expect(isRealCompaction({ trigger: "precompute" }, {})).toBe(false);
  expect(isRealCompaction({ trigger: "auto", agentId: "sub-1" }, {})).toBe(false);
  expect(isRealCompaction({ trigger: "auto" }, { skip: "vetoed" })).toBe(false);
});

test("nextEnglishStreak reuses Robin counts, ignores wait/skip, and respects explicit English opt-in", () => {
  const strongEn = robin({ lastLang: "en", lastWords: 25, lastEn: 6, lastEs: 1 });
  const weakEn = robin({ lastLang: "en", lastWords: 12, lastEn: 2, lastEs: 0 });
  const waitEn = robin({ lastVerdict: "wait", lastLang: "en", lastWords: 25, lastEn: 6, lastEs: 0 });

  expect(nextEnglishStreak(0, strongEn, false)).toBe(1);
  expect(nextEnglishStreak(1, strongEn, false)).toBe(2);
  // Weak / short English does not accumulate.
  expect(nextEnglishStreak(1, weakEn, false)).toBe(0);
  // Waiting turn leaves streak untouched.
  expect(nextEnglishStreak(1, waitEn, false)).toBe(1);
  // Explicit user opt-in and implicit English user prompts reset streak.
  expect(isEnglishOptIn("Write the PR description in English please")).toBe(true);
  expect(isEnglishOptIn("Responde en inglés para el cliente")).toBe(true);
  expect(isEnglishOptIn("Arregla el bug del login")).toBe(false);
  expect(nextEnglishStreak(1, strongEn, true)).toBe(0);
  expect(nextEnglishStreak(1, robin({ lastLang: "en", lastPromptLang: "en", lastWords: 25, lastEn: 6, lastEs: 0 }), false)).toBe(0);
});

test("evaluateTriggers fires pre-compact before N, backstop at N, canary, drift, plan switch, and optional plan end", () => {
  const base = {
    sessionId: "s1",
    now: 500_000,
    turnsSinceReset: COOLDOWN_TURNS,
    cooldownUntilMs: 0,
    config: cfg,
    compactions: 0,
    effectiveContextPct: 50,
    englishStreak: 0,
    robin: robin(),
    lastRobinTurnId: null,
    workboard: board(),
    lastPlanSwitchSeq: 0,
    lastPlanCompletedSeq: 0,
  };
  expect(evaluateTriggers(base)).toEqual([]);

  // Cooldown blocks triggers until BOTH time AND turns have elapsed.
  expect(evaluateTriggers({ ...base, now: 1000, cooldownUntilMs: 1000 + COOLDOWN_MS, englishStreak: 2 })).toEqual([]);
  expect(evaluateTriggers({ ...base, now: 500_000, cooldownUntilMs: 1000, turnsSinceReset: COOLDOWN_TURNS - 1, englishStreak: 2 })).toEqual([]);

  // Pre-compact fires at compactions = N - 1 (1) AND effectiveContext >= 80%.
  expect(evaluateTriggers({ ...base, compactions: 1, effectiveContextPct: 79 })).toEqual([]);
  expect(evaluateTriggers({ ...base, compactions: 1, effectiveContextPct: 80 })).toEqual(["pre-compact"]);
  // Backstop at compactions >= N even if context is low right after compaction.
  expect(evaluateTriggers({ ...base, compactions: 2, effectiveContextPct: 25 })).toEqual(["compact-limit"]);

  // Simultaneous triggers merge cleanly into one list.
  expect(
    evaluateTriggers({
      ...base,
      compactions: 1,
      effectiveContextPct: 85,
      englishStreak: 2,
      robin: robin({ lost: true, streak: 2, lastTurnId: "t9" }),
      workboard: board({ planSwitchSeq: 1, planCompletedSeq: 1 }),
    }),
  ).toEqual(["robin-lost", "english-drift", "workboard-plan-switch", "pre-compact"]);

  // Plan end only fires when onPlanEnd is enabled.
  expect(
    evaluateTriggers({
      ...base,
      config: { ...cfg, onPlanEnd: true },
      workboard: board({ planCompletedSeq: 1 }),
    }),
  ).toEqual(["workboard-plan-end"]);
});

test("redactSecrets scrubs keys, bearer tokens, private keys and credential env assignments", () => {
  const dirty = [
    "key sk-ant-api03-abcdefghijklmnopqrstuvwx",
    "gh ghp_1234567890abcdefghij1234567890",
    "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc",
    "DATABASE_PASSWORD=supersecretvalue123",
    "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----",
  ].join("\n");
  const clean = redactSecrets(dirty);
  expect(clean).not.toContain("sk-ant-");
  expect(clean).not.toContain("ghp_");
  expect(clean).not.toContain("eyJhbGci");
  expect(clean).not.toContain("supersecretvalue123");
  expect(clean).not.toContain("MIIEowIBAAKCAQEA");
  expect(clean).toContain("[REDACTED_PRIVATE_KEY]");
});

test("assembleHandoff + validateHandoffDoc enforce all 8 required sections and embed workboard JSON", () => {
  const semantic = [
    "## Goal",
    "Ship the handoff mod.",
    "## Where work stopped",
    "Finished core.ts; register.ts pending.",
    "## What changed",
    "Added Robin status API and Workboard plan API.",
    "## What failed (do not retry it)",
    "Assigning const robin = $.robin fails engine static validation.",
    "## Next step",
    "Run claude plugin test plugins/handoff.",
    "## Rules the session gave itself",
    "Never use Sonnet for fallback synthesis.",
  ].join("\n\n");

  const doc = assembleHandoff(
    { created: "2026-12-10T14:00:00.000Z", session: "s1", reasons: ["pre-compact"], project: "/repo", branch: "feat/handoff", head: "abc1234" },
    semantic,
    ["plugins/handoff/hooks/core.ts"],
    " M plugins/handoff/hooks/core.ts",
    board(),
  );
  for (const h of REQUIRED_SECTIONS) expect(doc).toContain(`## ${h}`);
  expect(doc).toContain('"replace": true');
  expect(doc).toContain("plugins/handoff/hooks/core.ts");
  expect(validateHandoffDoc(doc)).toEqual({ ok: true, missing: [] });

  // Incomplete doc fails validation.
  const bad = assembleHandoff(
    { created: "2026-12-10T14:00:00.000Z", session: "s1", reasons: ["pre-compact"], project: "/repo", branch: "main", head: "abc" },
    "## Goal\nTBD\n",
    [],
    "",
    null,
  );
  const res = validateHandoffDoc(bad);
  expect(res.ok).toBe(false);
  expect(res.missing).toContain("empty:Goal");
  expect(res.missing).toContain("empty:Next step");
});

test("handoffPaths, formatFilesSection, formatWorkboardSection, formatTranscriptTail and resumePrompt", () => {
  const paths = handoffPaths("/home/me", "/Users/oriol/repo", "2026-12-10T14:30:00.000Z", "s1-abc");
  expect(paths.latest).toBe("/home/me/.cache/poneglyph/handoff/Users-oriol-repo/handoff.md");
  expect(paths.archive).toBe("/home/me/.cache/poneglyph/handoff/Users-oriol-repo/2026-12-10T14-30-00-s1-abc.md");
  expect(formatFilesSection([], "")).toBe("None.");
  expect(formatWorkboardSection(null)).toBe("None.");
  expect(formatTranscriptTail([{ role: "user", text: "hi" }, { role: "assistant", text: "hello" }])).toBe("[USER]\nhi\n\n[ASSISTANT]\nhello");
  expect(resumePrompt(paths.latest, true)).toContain("mcp__workboard__progress");
  expect(resumePrompt(paths.latest, true, true)).toContain("restored automatically");
  expect(resumePrompt(paths.latest, true, true)).not.toContain("mcp__workboard__progress");
  expect(resumePrompt(paths.latest, false)).not.toContain("mcp__workboard__progress");
});
