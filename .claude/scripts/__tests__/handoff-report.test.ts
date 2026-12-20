import { expect, test } from "bun:test";
import {
  analyzeHandoffLogs,
  excludedSession,
  analyzeRobinLog,
  analyzeTranscriptLines,
  buildReport,
  formatMarkdownReport,
} from "../handoff-report";

test("analyzeTranscriptLines counts compact boundaries and deduplicates assistant usage per message id", () => {
  const lines = [
    JSON.stringify({ type: "assistant", message: { id: "m1", model: "claude-opus", usage: { input_tokens: 1000, cache_read_input_tokens: 9000 } } }),
    // Duplicate content block for m1 must not be counted twice.
    JSON.stringify({ type: "assistant", message: { id: "m1", model: "claude-opus", usage: { input_tokens: 1000, cache_read_input_tokens: 9000 } } }),
    JSON.stringify({ type: "system", subtype: "compact_boundary" }),
    JSON.stringify({ type: "assistant", message: { id: "m2", model: "claude-opus", usage: { input_tokens: 5000, cache_creation_input_tokens: 5000 } } }),
    JSON.stringify({ type: "system", subtype: "compact_boundary" }),
    JSON.stringify({ type: "assistant", message: { id: "m3", model: "claude-opus", usage: { input_tokens: 20_000, cache_read_input_tokens: 0 } } }),
    "not valid json",
  ];
  expect(analyzeTranscriptLines(lines)).toEqual({
    compactions: 2,
    totalCtxTokens: 40_000,
    postCompact2CtxTokens: 20_000,
  });
});

test("analyzeRobinLog tracks lost canary, >=2 strong English drift ignoring wait/skip, and compliance", () => {
  const lines = [
    JSON.stringify({ verdict: "ok", lang: "es", words: 25, en: 0, es: 6, lost: false }),
    JSON.stringify({ verdict: "miss", lang: "en", words: 22, en: 5, es: 0, lost: false }),
    JSON.stringify({ verdict: "wait", lang: "es", words: 10, en: 0, es: 3, lost: false }),
    JSON.stringify({ verdict: "miss", lang: "en", words: 20, en: 4, es: 1, lost: true }),
  ];
  expect(analyzeRobinLog(lines)).toEqual({
    hadLost: true,
    hadEnglishDrift: true,
    okTurns: 1,
    missTurns: 2,
  });

  // Short English does not trigger drift.
  const shortOnly = [
    JSON.stringify({ verdict: "ok", lang: "en", words: 10, en: 2, es: 0, lost: false }),
    JSON.stringify({ verdict: "ok", lang: "en", words: 10, en: 2, es: 0, lost: false }),
  ];
  expect(analyzeRobinLog(shortOnly).hadEnglishDrift).toBe(false);
});

test("analyzeHandoffLogs aggregates triggers, writer paths, clear mode, restores, and median latency", () => {
  const session1 = [
    JSON.stringify({ ev: "handoff", via: "fork", mode: "auto-clear", reasons: ["pre-compact"], ms: 4200 }),
    JSON.stringify({ ev: "resumed", attempt: 0, workboardRestored: true }),
  ];
  const session2 = [
    JSON.stringify({ ev: "handoff", via: "opus-fallback", mode: "fallback", reasons: ["robin-lost", "english-drift"], autoClearBroken: true, ms: 6800 }),
    JSON.stringify({ ev: "resume-failed", reason: "busy" }),
    JSON.stringify({ ev: "abort", why: "writer-failed" }),
  ];
  const stats = analyzeHandoffLogs([session1, session2]);
  expect(stats).toEqual({
    files: 2,
    totalHandoffs: 2,
    byTrigger: { "pre-compact": 1, "robin-lost": 1, "english-drift": 1 },
    byVia: { fork: 1, opusFallback: 1 },
    byMode: { autoClear: 1, fallback: 1 },
    autoClearBrokenCount: 1,
    resumedAttempt1: 1,
    resumedTotal: 1,
    resumeFailed: 1,
    workboardRestored: 1,
    aborts: 1,
    medianMs: 6800,
    events: 5,
    activations: 0,
    compactionsSeen: 0,
    compactionsBySource: {},
    armed: 0,
    deferredByWhy: {},
    writer: { started: 0, ended: 0, failed: 0 },
    resumeRetries: 0,
    resumeDuplicatesSkipped: 0,
    renameFailed: 0,
    staleVersion: 0,
    reloads: { requested: 0, loaded: 0 },
    reloadUnavailable: {},
    errorsByStep: {},
    transcriptIssues: {},
    requests: { total: 0, withoutHandoff: 0 },
    waits: { count: 0, medianMin: null, overHour: 0, compactions: 0, neverFired: 0, interrupted: 0 },
  });

  const report = buildReport(
    14,
    [
      { compactions: 2, totalCtxTokens: 100_000, postCompact2CtxTokens: 40_000 },
      { compactions: 3, totalCtxTokens: 100_000, postCompact2CtxTokens: 60_000 },
    ],
    [{ hadLost: true, hadEnglishDrift: false, okTurns: 9, missTurns: 1 }],
    stats,
  );
  expect(report.transcripts.sessionsGe2Compactions).toBe(2);
  expect(report.transcripts.sessionsGe3Compactions).toBe(1);
  expect(report.transcripts.postCompact2TokenSharePct).toBe(50);
  expect(report.robin.compliancePct).toBe(90);

  const md = formatMarkdownReport(report);
  expect(md).toContain("## Handoff report (last 14 days)");
  expect(md).toContain("| Resume prompt accepted on first attempt | 1/2 (50 %) |");
  expect(md).toContain("| Workboard mechanical restores | 1 |");
  expect(md).toContain("| Auto-clear circuit breaker hits | 1 |");
});

test("user requests count in the existing handoff lifecycle and trigger breakdown", () => {
  const rows = ["armed", "handoff"].map((ev) => JSON.stringify({ ev, reasons: ["user-request"] }));
  const stats = analyzeHandoffLogs([rows]);
  expect(stats.events).toBe(2);
  expect(stats.byTrigger).toEqual({ "user-request": 1 });
  expect(formatMarkdownReport(buildReport(14, [], [], stats))).toContain("| Triggers | user-request: 1 |");
});

test("waits run from the first armed row to the handoff, and an armed launch is cut by a relaunch or never fires", () => {
  const row = (ev: string, at: string, extra = {}) => JSON.stringify({ ev, at: `2026-12-18T${at}Z`, ...extra });
  const fast = [row("active", "09:00:00"), row("armed", "09:00:00"), row("handoff", "09:02:00")];
  const slow = [
    row("active", "10:00:00"),
    row("armed", "10:00:00"),
    row("compaction", "10:30:00", { n: 1 }),
    row("armed", "11:00:00"),
    row("compaction", "11:30:00", { n: 2 }),
    row("handoff", "12:00:00"),
    row("requested", "12:10:00"),
    row("armed", "12:10:00"),
    row("active", "13:00:00"),
  ];
  const stats = analyzeHandoffLogs([fast, slow]);
  expect(stats.waits).toEqual({ count: 2, medianMin: 120, overHour: 1, compactions: 2, neverFired: 0, interrupted: 1 });
  expect(analyzeHandoffLogs([[row("armed", "09:00:00")]]).waits.neverFired).toBe(1);
  // An abort drops the armed reasons: the next arm starts the wait again.
  const aborted = analyzeHandoffLogs([[row("active", "09:00:00"), row("armed", "09:00:00"), row("abort", "09:30:00", { why: "writer-failed" }), row("armed", "11:00:00"), row("handoff", "11:10:00")]]);
  expect(aborted.waits).toMatchObject({ count: 1, medianMin: 10, overHour: 0, neverFired: 0 });
  expect(analyzeHandoffLogs([[JSON.stringify({ ev: "reloaded", from: "0.2.10", version: "0.2.11" })]]).activations).toBe(0);
  expect(stats.requests).toEqual({ total: 1, withoutHandoff: 1 });
  const md = formatMarkdownReport(buildReport(14, [], [], stats));
  expect(md).toContain("| Armed to handoff (median / over 1 h) | 120 min / 1 of 2 |");
  expect(md).toContain("| Explicit requests (without handoff) | 1 (1) |");
});

test("the report leaves out end-to-end runs and local-model sessions, reading only the model field", () => {
  const remote = [JSON.stringify({ type: "assistant", message: { model: "claude-opus-5-5", content: "\"model\":\"local\"" } })];
  const local = [JSON.stringify({ type: "assistant", message: { model: "local" } })];
  expect(excludedSession("/p/-repo/s1.jsonl", remote)).toBeNull();
  expect(excludedSession("/p/-repo/s1.jsonl", local)).toBe("local model");
  expect(excludedSession(undefined, [])).toBe("no transcript in the window");
  expect(excludedSession("/p/-private-tmp-x-scratchpad-e2e/s1.jsonl", remote)).toBe("scratchpad run");
});

test("formatMarkdownReport handles empty telemetry cleanly without throwing", () => {
  const empty = buildReport(14, [], [], analyzeHandoffLogs([]));
  const md = formatMarkdownReport(empty);
  expect(md).toContain("No handoff events logged in this window yet");
});

test("analyzeHandoffLogs counts the mod's lifecycle so an active mod that never fires is visible", () => {
  const session = [
    JSON.stringify({ ev: "active" }),
    JSON.stringify({ ev: "compaction", n: 1, source: "transcript" }),
    JSON.stringify({ ev: "compaction", n: 2, source: "event", trigger: "auto" }),
    JSON.stringify({ ev: "armed", reasons: ["compact-limit"] }),
    JSON.stringify({ ev: "deferred", why: "agents" }),
    JSON.stringify({ ev: "deferred", why: "agents" }),
    JSON.stringify({ ev: "error", step: "evaluate", error: "boom" }),
    JSON.stringify({ ev: "writer-start" }),
    JSON.stringify({ ev: "writer-end", via: null, ms: 9 }),
    JSON.stringify({ ev: "resume-retry", attempt: 0 }),
    JSON.stringify({ ev: "resume-duplicate-skipped", attempt: 1 }),
    JSON.stringify({ ev: "rename-failed", reason: "unknown command" }),
    JSON.stringify({ ev: "stale-version", running: "0.2.10", installed: "0.2.11" }),
    JSON.stringify({ ev: "reload-requested", running: "0.2.10", installed: "0.2.11" }),
    JSON.stringify({ ev: "active" }),
    JSON.stringify({ ev: "version-check", running: "0.2.11", installed: null }),
    JSON.stringify({ ev: "reloaded", from: "0.2.10", version: "0.2.11" }),
    JSON.stringify({ ev: "reload-unavailable", running: "0.2.11", installed: "0.2.12", why: "still-running" }),
    JSON.stringify({ ev: "scan-error", reason: "EACCES" }),
    JSON.stringify({ ev: "transcript-shrunk", size: 10 }),
  ];
  const jump = [JSON.stringify({ ev: "compaction", n: 2, source: "transcript" })];
  const stats = analyzeHandoffLogs([session, [JSON.stringify({ ev: "active" })], jump]);
  expect(stats.activations).toBe(2);
  expect(stats.compactionsSeen).toBe(4);
  expect(stats.compactionsBySource).toEqual({ transcript: 2, event: 1 });
  expect(stats.writer).toEqual({ started: 1, ended: 1, failed: 1 });
  expect(stats.resumeRetries).toBe(1);
  expect(stats.resumeDuplicatesSkipped).toBe(1);
  expect(stats.renameFailed).toBe(1);
  expect(stats.staleVersion).toBe(1);
  expect(stats.reloads).toEqual({ requested: 1, loaded: 1 });
  expect(stats.reloadUnavailable).toEqual({ "still-running": 1 });
  expect(stats.events).toBe(session.length + 2);
  expect(stats.transcriptIssues).toEqual({ "scan-error: EACCES": 1, "transcript-shrunk": 1 });
  expect(stats.armed).toBe(1);
  expect(stats.deferredByWhy).toEqual({ agents: 2 });
  expect(stats.errorsByStep).toEqual({ evaluate: 1 });

  const md = formatMarkdownReport(buildReport(14, [], [], stats));
  expect(md).not.toContain("No handoff events logged");
  expect(md).toContain("| Mod activations | 2 |");
  expect(md).toContain("| Writer (started / ended / failed) | 1 / 1 / 1 |");
  expect(md).toContain("| Resume duplicates skipped | 1 |");
  expect(md).toContain("| Session renames failed | 1 |");
  expect(md).toContain("| Terminals behind the installed version | 1 |");
  expect(md).toContain("| Self-reloads (requested / loaded) | 1 / 1 |");
  expect(md).toContain("| Told to reload or restart (by cause) | still-running: 1 |");

  // A log holding only a compaction or a deferral is still an event.
  for (const only of [[JSON.stringify({ ev: "compaction", n: 1 })], [JSON.stringify({ ev: "deferred", why: "draft" })]]) {
    expect(formatMarkdownReport(buildReport(14, [], [], analyzeHandoffLogs([only])))).not.toContain("No handoff events logged");
  }
  expect(md).toContain("| Deferred (by cause) | agents: 2 |");
  expect(md).toContain("| Errors (by step) | evaluate: 1 |");
});

test("analyzeHandoffLogs sums each activation's compactions and counts every row it knows as an event", () => {
  // One log across a relaunch (active, n=1, active, n=1) and a session left and re-entered
  // without an active row (n=2 falls back to n=1).
  const resumed = [
    JSON.stringify({ ev: "active" }),
    JSON.stringify({ ev: "compaction", n: 1, source: "transcript" }),
    JSON.stringify({ ev: "active" }),
    JSON.stringify({ ev: "compaction", n: 1, source: "transcript" }),
    JSON.stringify({ ev: "compaction", n: 2, source: "transcript" }),
    JSON.stringify({ ev: "compaction", n: 1, source: "transcript" }),
  ];
  expect(analyzeHandoffLogs([resumed]).compactionsSeen).toBe(4);
  // After a relaunch two compactions in one scan log n=2 straight away: still a new stretch.
  const relaunch = ["active", 1, "active", 2].map((x) => JSON.stringify(typeof x === "string" ? { ev: x } : { ev: "compaction", n: x }));
  expect(analyzeHandoffLogs([relaunch]).compactionsSeen).toBe(3);
  // Left and re-entered: the mod logs a follow row, then two compactions in one scan log n=2.
  const reentered = [{ ev: "compaction", n: 1 }, { ev: "follow" }, { ev: "compaction", n: 2 }].map((r) => JSON.stringify(r));
  expect(analyzeHandoffLogs([reentered]).compactionsSeen).toBe(3);

  expect(analyzeHandoffLogs([[JSON.stringify({ ev: "not-a-handoff-row" })]]).events).toBe(0);
  const recovered = analyzeHandoffLogs([[JSON.stringify({ ev: "scan-recovered" })]]);
  expect(recovered.transcriptIssues).toEqual({ "scan-recovered": 1 });
  for (const ev of ["writer-end", "scan-recovered", "cooldown-end", "resume-dropped"]) {
    const md = formatMarkdownReport(buildReport(14, [], [], analyzeHandoffLogs([[JSON.stringify({ ev, via: "fork" })]])));
    expect(md).not.toContain("No handoff events logged");
  }
});
