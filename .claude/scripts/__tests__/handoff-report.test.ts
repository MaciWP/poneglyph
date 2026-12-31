import { expect, test } from "bun:test";
import { analyzeHandoffLogs, analyzeTranscript, excludedSession, render, summarize } from "../handoff-report";

const row = (ev: string, at = "", extra = {}) => JSON.stringify({ ev, ...(at ? { at: `2026-12-18T${at}Z` } : {}), ...extra });

test("a transcript counts its compactions, and each message's context once", () => {
  const usage = (id: string, u: object) => JSON.stringify({ type: "assistant", message: { id, model: "claude-opus", usage: u } });
  const compacted = JSON.stringify({ type: "system", subtype: "compact_boundary" });
  const lines = [
    usage("m1", { input_tokens: 1000, cache_read_input_tokens: 9000 }),
    usage("m1", { input_tokens: 1000, cache_read_input_tokens: 9000 }), // a second block of m1
    compacted,
    usage("m2", { input_tokens: 5000, cache_creation_input_tokens: 5000 }),
    compacted,
    usage("m3", { input_tokens: 20_000 }),
    "not valid json",
  ];
  expect(analyzeTranscript(lines)).toEqual({ compactions: 2, tokens: 40_000, tokensAfterSecond: 20_000 });
  const sessions = [analyzeTranscript(lines), { compactions: 3, tokens: 40_000, tokensAfterSecond: 40_000 }, { compactions: 0, tokens: 0, tokensAfterSecond: 0 }];
  expect(summarize(sessions)).toEqual({ sessions: 3, ge2: 2, ge3: 1, afterSecondPct: 75 });
});

test("waits run from the first armed row to the handoff, and an armed launch is cut by a relaunch or never fires", () => {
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
  expect(stats).toMatchObject({ handoffs: 2, waitsMin: [2, 120], compactionsWaiting: 2, lost: { ended: 0, relaunched: 1 }, requestsLost: 1 });
  expect(render(14, summarize([]), stats)).toContain("median 120 min, over 1 h 1 of 2, 2 compactions meanwhile");
  expect(analyzeHandoffLogs([[row("armed", "09:00:00")]]).lost.ended).toBe(1);
  // An abort drops the armed reasons: the next arm starts the wait again.
  const aborted = [row("armed", "09:00:00"), row("abort", "09:30:00"), row("armed", "11:00:00"), row("handoff", "11:10:00")];
  expect(analyzeHandoffLogs([aborted])).toMatchObject({ waitsMin: [10], lost: { ended: 0, relaunched: 0 } });
});

test("the table shows who wrote each handoff, whether it was taken up, and the drafts thrown away", () => {
  const stats = analyzeHandoffLogs([
    [row("writer-end", "", { via: "fork" }), row("writer-end", "", { via: "fork" }), row("writer-end", "", { via: null }), row("handoff", "", { via: "fork", reasons: ["pre-compact"], ms: 4200 }), row("resumed", "", { attempt: 0 })],
    [row("writer-end", "", { via: "opus-fallback" }), row("handoff", "", { via: "opus-fallback", reasons: ["user-request"], ms: 6800 }), row("resumed", "", { attempt: 1 }), row("deferred", "", { why: "agents" })],
  ]);
  const md = render(14, summarize([{ compactions: 3, tokens: 10, tokensAfterSecond: 5 }]), stats);
  for (const line of [
    "| Sessions with 3 or more | 100 % (1) | 16.9 % |",
    "| Handoffs | 2, median 7 s (pre-compact 1, user-request 1) |",
    "| Written by the spare model | 1 |",
    "| Taken up by the new session | 2, 1 at the first try |",
    "| Drafts thrown away | 1 of 3 |",
    "| Put off because | agents 1 |",
  ]) expect(md).toContain(line);
});

test("every kind of failure the mod logs reaches the table", () => {
  const md = render(14, summarize([]), analyzeHandoffLogs([[
    row("handoff", "", { mode: "fallback", autoClearBroken: true }),
    row("abort", "", { why: "writer-failed" }),
    row("error", "", { step: "evaluate" }),
    row("scan-error", "", { reason: "EACCES" }),
    row("reload-unavailable", "", { why: "still-running" }),
    ...["rename-failed", "resume-failed", "resume-retry", "resume-duplicate-skipped", "transcript-shrunk", "transcript-switch", "stale-version"].map((ev) => row(ev)),
  ]]));
  const problems = md.split("\n").find((line) => line.startsWith("| Problems"))!;
  for (const problem of [
    "the user had to clear 1", "auto-clear gave up 1", "abort: writer-failed 1", "error: evaluate 1", "scan-error: EACCES 1", "reload-unavailable: still-running 1",
    "rename-failed 1", "resume-failed 1", "resume-retry 1", "resume-duplicate-skipped 1", "transcript-shrunk 1", "transcript-switch 1",
  ]) expect(problems).toContain(problem);
  expect(md).toContain("| Terminals on an older version | 1 |");
  expect(render(14, summarize([]), analyzeHandoffLogs([]))).toContain("No handoffs logged.");
});

test("the report leaves out end-to-end runs and local-model sessions, reading only the model field", () => {
  const remote = [JSON.stringify({ type: "assistant", message: { model: "claude-opus-5-5", content: "\"model\":\"local\"" } })];
  const local = [JSON.stringify({ type: "assistant", message: { model: "local" } })];
  expect(excludedSession("/p/-repo/s1.jsonl", remote)).toBeNull();
  expect(excludedSession("/p/-repo/s1.jsonl", local)).toBe("local model");
  expect(excludedSession(undefined, [])).toBe("no transcript in the window");
  expect(excludedSession("/p/-private-tmp-x-scratchpad-e2e/s1.jsonl", remote)).toBe("scratchpad run");
});
