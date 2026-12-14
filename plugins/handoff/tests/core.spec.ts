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
  handoffHeading,
  handoffPaths,
  handoffWriterPrompt,
  isEnglishOptIn,
  isHandoffRequest,
  isRealCompaction,
  logDetail,
  nextEnglishStreak,
  readConfig,
  redactSecrets,
  REQUIRED_SECTIONS,
  resumeMarker,
  resumePrompt,
  staleInstall,
  staleMessage,
  triggerLabel,
  validateHandoffDoc,
  type RobinSnapshot,
  type WorkboardSnapshot,
  scanCompactBoundaries,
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

test("only standalone handoff requests are consumed", () => {
  for (const text of ["/handoff", "Por favor, hazme un handoff.", "Prepara el traspaso de sesión", "Please do a handoff!"]) {
    expect(isHandoffRequest(text)).toBe(true);
  }
  for (const text of ["no hagas un handoff", "¿cómo hago un handoff?", "do a handoff later", "haz un handoff y revísalo", "/handoff notes.md"]) {
    expect(isHandoffRequest(text)).toBe(false);
  }
  expect(isHandoffRequest("/handoff", { name: "other", args: "" })).toBe(false);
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
    previousPlan: board(),
  };
  expect(evaluateTriggers(base)).toEqual([]);

  // Cooldown blocks triggers until BOTH time AND turns have elapsed.
  expect(evaluateTriggers({ ...base, now: 1000, cooldownUntilMs: 1000 + COOLDOWN_MS, englishStreak: 2 })).toEqual([]);
  expect(evaluateTriggers({ ...base, userRequested: true, turnsSinceReset: 0, compactions: 2 })).toEqual(["user-request"]);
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

test("only the registry entry installed beside the running copy, at another version, is stale", () => {
  const cache = "/home/me/.claude/plugins/cache/poneglyph/handoff";
  const registry = (installPath: string, version: string, key = "handoff@poneglyph") =>
    JSON.stringify({ version: 2, plugins: { "robin@poneglyph": [{ installPath: `${cache}/../robin/9.9.9`, version: "9.9.9" }], [key]: [{ scope: "user", installPath, version }] } });
  expect(staleInstall(registry(`${cache}/0.2.11`, "0.2.11"), `${cache}/0.2.10`, "0.2.10")).toBe("0.2.11");
  expect(staleInstall(registry(`${cache}/0.2.10`, "0.2.10"), `${cache}/0.2.10`, "0.2.10")).toBe(null);
  // A development checkout or another marketplace's copy never warns.
  expect(staleInstall(registry(`${cache}/0.2.11`, "0.2.11"), "/repo/plugins/handoff", "0.2.10")).toBe(null);
  expect(staleInstall(registry(`${cache}/0.2.11`, "0.2.11", "robin@poneglyph"), `${cache}/0.2.10`, "0.2.10")).toBe(null);
  expect(staleInstall(registry(`${cache}/0.2.10-copy`, "0.2.10"), `${cache}/0.2.10`, "0.2.10")).toBe(null);
  expect(staleInstall("not json", `${cache}/0.2.10`, "0.2.10")).toBe(null);
  expect(staleInstall(registry("C:\\cache\\handoff\\0.3.0", "0.3.0"), "C:\\cache\\handoff\\0.2.10", "0.2.10")).toBe("0.3.0");
  expect(staleMessage("0.2.10", "0.2.11")).toBe("Esta terminal ejecuta el mod handoff 0.2.10, pero está instalada la 0.2.11. Reinicia la terminal (/exit y claude --resume) para cargarla.");
});

const RESUME = {
  path: "/h/a.md",
  session: "87e8eee8-0745-4468-baa8-7c4f15180ead",
  id: "2026-12-14T09-41-12-345-87e8eee8",
  title: "Renombrar los workers baratos en los cinco harness",
  summary: "Se unifica qué significa modelo barato. Quedó verificado y sin commit.",
  localTime: "14/12 10:41",
  reasons: ["workboard-plan-end"] as const,
  hasOpenWorkboard: false,
  workboardRestored: false,
};

test("the resume message opens with what a person needs: title, local time, origin, reason, summary and its unique id", () => {
  const prompt = resumePrompt(RESUME);
  const [first, second, third] = prompt.split("\n");
  expect(first).toBe("Retomando «Renombrar los workers baratos en los cinco harness» (14/12 10:41, desde la sesión 87e8eee8, motivo: plan terminado).");
  expect(second).toBe(RESUME.summary);
  expect(third).toBe(resumeMarker(RESUME.id));
  expect(resumeMarker(RESUME.id)).toBe("Handoff 2026-12-14T09-41-12-345-87e8eee8.");
  expect(prompt).toContain(`la sesión del frontmatter no es \`${RESUME.session}\``);
});

test("trigger reasons read in Spanish, joined in order", () => {
  expect(triggerLabel(["user-request"])).toBe("lo pediste");
  expect(triggerLabel(["compact-limit", "english-drift"])).toBe("dos compactaciones, deriva de idioma");
  expect(triggerLabel(["robin-lost", "workboard-plan-switch", "pre-compact"])).toBe("canario perdido, cambio de plan, antes de compactar");
});

test("the heading keeps a concrete title and summary and replaces a generic or missing one from Goal", () => {
  const goal = "Arreglar el parser de facturas de `src/billing.ts`. Luego desplegar.";
  const stopped = "- Faltan los tests de redondeo.";
  expect(handoffHeading({ Title: "## «Parser de facturas»", Summary: "Se arregla el parser de facturas y faltan sus tests.", Goal: goal })).toEqual({
    title: "Parser de facturas",
    summary: "Se arregla el parser de facturas y faltan sus tests.",
  });
  for (const generic of ["Session Handoff", "Handoff", "Resumen de cambios realizados", "Sesión de trabajo", ""]) {
    expect(handoffHeading({ Title: generic, Goal: goal, "Where work stopped": stopped })).toEqual({
      title: "Arreglar el parser de facturas de `src/billing.ts`.",
      summary: "Arreglar el parser de facturas de `src/billing.ts`. Faltan los tests de redondeo.",
    });
  }
  const long = handoffHeading({ Title: "x".repeat(90), Goal: goal }).title;
  expect(long.length).toBe(70);
  expect(long.endsWith("…")).toBe(true);
  expect(handoffHeading({}).title).toBe("Trabajo sin título");
});

test("the document opens with its title, summary and a line naming time, origin, reason and id", () => {
  const doc = assembleHandoff(
    { created: "2026-12-14T09:41:12.345Z", id: "2026-12-14T09-41-12-345-87e8eee8", localTime: "14/12 10:41", session: "87e8eee8-0745", reasons: ["compact-limit"], project: "/repo", branch: "main", head: "abc" },
    "## Title\nParser de facturas\n## Summary\nSe arregla el parser de facturas; faltan los tests.\n## Goal\nArreglar el parser.\n## Where work stopped\nTests.\n## Next step\nEscribir tests.",
    [],
    "",
    null,
  );
  expect(doc).toContain('title: "Parser de facturas"\nid: "2026-12-14T09-41-12-345-87e8eee8"\ncreated:');
  expect(doc).toContain("---\n\n# Parser de facturas\n\n> Se arregla el parser de facturas; faltan los tests.\n\nHandoff del 14/12 10:41 · sesión 87e8eee8 · motivo: dos compactaciones · id 2026-12-14T09-41-12-345-87e8eee8\n\n## Goal");
  expect(doc).not.toContain("# Session Handoff");
  expect(doc).not.toContain("## Title");
  expect(validateHandoffDoc(doc).ok).toBe(true);
});

test("the writer asks for a concrete title, a human summary and Spanish content under English headings", () => {
  const writer = handoffWriterPrompt([]);
  expect(writer).toContain("exact 8 `## ` sections");
  expect(writer.indexOf("## Title")).toBeLessThan(writer.indexOf("## Summary"));
  expect(writer.indexOf("## Summary")).toBeLessThan(writer.indexOf("## Goal"));
  for (const phrase of ["Spanish from Spain (es-ES)", "headings exactly as listed, in English", "at most 70 characters", "Never a generic label", "2-4 plain sentences"]) {
    expect(writer).toContain(phrase);
  }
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
    { created: "2026-12-10T14:00:00.000Z", id: "2026-12-10T14-00-00-000-s1", localTime: "10/12 15:00", session: "s1", reasons: ["pre-compact"], project: "/repo", branch: "feat/handoff", head: "abc1234" },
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
    { created: "2026-12-10T14:00:00.000Z", id: "2026-12-10T14-00-00-000-s1", localTime: "10/12 15:00", session: "s1", reasons: ["pre-compact"], project: "/repo", branch: "main", head: "abc" },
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
  const paths = handoffPaths("/home/me", "/Users/oriol/repo", "2026-12-10T14:30:00.000Z", "s1-abcdefgh");
  expect(paths).toEqual({
    dir: "/home/me/.cache/poneglyph/handoff/Users-oriol-repo",
    id: "2026-12-10T14-30-00-000-s1-abcde",
    archive: "/home/me/.cache/poneglyph/handoff/Users-oriol-repo/2026-12-10T14-30-00-000-s1-abcdefgh.md",
  });
  expect(formatFilesSection([], "")).toBe("None.");
  expect(formatWorkboardSection(null)).toBe("None.");
  expect(formatTranscriptTail([{ role: "user", text: "hi" }, { role: "assistant", text: "hello" }])).toBe("[USER]\nhi\n\n[ASSISTANT]\nhello");
  const resume = (hasOpenWorkboard: boolean, workboardRestored: boolean) =>
    resumePrompt({ ...RESUME, path: paths.archive, hasOpenWorkboard, workboardRestored });
  expect(resume(true, false)).toContain("mcp__workboard__progress");
  expect(resume(true, true)).toContain("ya se ha restaurado solo");
  expect(resume(true, true)).not.toContain("mcp__workboard__progress");
  expect(resume(false, false)).not.toContain("mcp__workboard__progress");
});

const enc = (text: string) => new TextEncoder().encode(text);
const boundary = (uuid: string) => JSON.stringify({ type: "system", subtype: "compact_boundary", uuid });

test("scanCompactBoundaries counts top-level boundary rows only, never a quoted or nested mention", () => {
  const nested = JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", input: { subtype: "compact_boundary" } }] } });
  const quoted = JSON.stringify({ type: "user", message: { content: 'grep "subtype":"compact_boundary"' } });
  const userRow = JSON.stringify({ type: "user", subtype: "compact_boundary" });
  const text = [boundary("a"), nested, quoted, userRow, "not json compact_boundary", boundary("b")].join("\n") + "\n";
  expect(scanCompactBoundaries(enc(text))).toEqual({ ids: ["a", "b"], consumed: enc(text).length });
});

test("scanCompactBoundaries stops at the last complete line, so a torn row is read whole next time", () => {
  const whole = `${boundary("a")}\n${boundary("b")}\n`;
  const bytes = enc(whole);
  const cut = enc(`${boundary("a")}\n`).length + 10;
  const first = scanCompactBoundaries(bytes.subarray(0, cut));
  expect(first).toEqual({ ids: ["a"], consumed: enc(`${boundary("a")}\n`).length });
  expect(scanCompactBoundaries(bytes.subarray(first.consumed)).ids).toEqual(["b"]);
  // Multi-byte text before the boundary keeps byte offsets right.
  const accented = enc(`${JSON.stringify({ type: "user", text: "compactación ñ" })}\n${boundary("c")}\n`);
  expect(scanCompactBoundaries(accented)).toEqual({ ids: ["c"], consumed: accented.length });
});

test("scanCompactBoundaries consumes a full chunk with no newline instead of stalling", () => {
  expect(scanCompactBoundaries(enc("x".repeat(16)), 16)).toEqual({ ids: [], consumed: 16 });
  expect(scanCompactBoundaries(enc("x".repeat(8)), 16)).toEqual({ ids: [], consumed: 0 });
});

test("archive identities keep the complete session id and milliseconds inside a project directory", () => {
  const path = (id: string, ms = "001") => handoffPaths("/home", "..", `2026-12-10T00:00:00.${ms}Z`, id);
  expect(path("abcdefghijkl-a").archive).not.toBe(path("abcdefghijkl-b").archive);
  expect(path("id").archive).not.toBe(path("id", "002").archive);
  expect(path("id").dir).toEndWith("/default");
});

test("file limits are explicit and edits and named delegate paths outrank shared changes", () => {
  const unrelated = Array.from({ length: 60 }, (_, i) => ` M other/${i}`);
  const files = formatFilesSection(["/repo/src/app.ts"], [...unrelated, "?? src/test.ts", " M src/app.ts"].join("\n"), "Wrote `src/test.ts`.");
  expect(files).toContain("ownership unknown");
  expect(files).toContain(" M src/app.ts\n?? src/test.ts\n M other/0");
  expect(files).toContain("2 more paths omitted");
  expect(files).not.toContain("other/59");
  const folder = formatFilesSection([], [...unrelated, " M mod/hooks.ts", " M app/main.ts"].join("\n"), "In `mod/` and `app/main.ts`");
  expect(folder).toContain(" M app/main.ts\n M mod/hooks.ts\n M other/0");
  expect(formatFilesSection([...unrelated, "tail"], "")).toContain("1 more paths omitted");
  expect(formatFilesSection(unrelated, unrelated.join("\n"))).not.toContain("omitted");
});

test("the last eight check results retain counts and a generic failure gets only matching detail", () => {
  const plan = board({
    checks: Array.from({ length: 9 }, (_, i) => ({ title: "build", tool: "bun test", state: i ? "unknown" : "passed", at: i })),
    failure: { text: "Bash: falló", at: 9 },
  });
  const result = formatWorkboardSection(plan, "Bash(build): exit 1");
  expect(result).toContain("may lag");
  expect(result).toContain("bun test: `unknown` ×8");
  expect(result).not.toContain("passed");
  expect(result).toContain("Last recorded failure: Bash(build): exit 1");
  expect(formatWorkboardSection(plan, "Read(x): missing")).toContain("Bash: falló");
  expect(formatWorkboardSection(board())).toContain("bun test: `passed`\n");
});

test("bare, lowercase and quoted credential values are scrubbed without breaking restore JSON", () => {
  const clean = redactSecrets('API_KEY=abc token: secret-value password="two words"');
  expect(clean).toBe('API_KEY=[REDACTED] token: [REDACTED] password="[REDACTED]"');
  expect(JSON.parse(redactSecrets('{"token":"abc","id":"T"}'))).toEqual({ token: "[REDACTED]", id: "T" });
});

test("the writer and successor distinguish user scope, evidence, and completed work", () => {
  const writer = handoffWriterPrompt([]);
  for (const phrase of ["only verbatim", "one-turn requests, hooks", "compound command", "Omit Git status", "wait for the user", "offer a commit"]) {
    expect(writer).toContain(phrase);
  }
  const prompt = resumePrompt({ ...RESUME, path: "archive.md", session: "source" });
  for (const phrase of ["`archive.md`", "la sesión del frontmatter no es `source`", "nunca como una autorización nueva", "Concilia", "espera sin ejecutar herramientas"]) {
    expect(prompt).toContain(phrase);
  }
});

test("log detail scrubs exception messages and drop strings before the 200-character limit", () => {
  const message = "x".repeat(190) + " ghp_1234567890abcdefghij1234567890";
  expect(logDetail(new Error(message))).toBe("x".repeat(190) + " [REDACTED");
  expect(logDetail("TOKEN=private-value")).toBe("TOKEN=[REDACTED]");
});
