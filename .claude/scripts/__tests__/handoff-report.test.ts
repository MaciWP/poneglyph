import { expect, test } from "bun:test";
import {
  analyzeHandoffLogs,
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
  expect(md).toContain("| Workboard mechanical restores | 1 |");
  expect(md).toContain("| Auto-clear circuit breaker hits | 1 |");
});

test("formatMarkdownReport handles empty telemetry cleanly without throwing", () => {
  const empty = buildReport(14, [], [], analyzeHandoffLogs([]));
  const md = formatMarkdownReport(empty);
  expect(md).toContain("No handoff events logged in this window yet");
});
