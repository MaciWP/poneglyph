import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  extractNativeError,
  FREEHAND_WINDOW_MS,
  GC_MAX_AGE_MS,
  matchEnvError,
  normalizeError,
  recordEditReset,
  recordFailure,
  recordFreehandPreBash,
  resetLoopState,
  ROTATE_BYTES,
  stableStringify,
  stageLoopNote,
  stateFilePath,
  takeLoopNote,
  WINDOW_MS,
} from "../lib/loop-guard";
import { handleLoopGuardEvent } from "../loop-guard";
import { emptyReport, renderLoopReport, scanTranscriptLines } from "../../scripts/loop-scan";
import { ignoreLearned } from "./learned-fixture";
import { SPAWN_TEST_TIMEOUT_MS } from "./spawn-timeout";

setDefaultTimeout(SPAWN_TEST_TIMEOUT_MS);

const HOOK = resolve(import.meta.dir, "../loop-guard.ts");
const IMPERATIVE = /^(Read|Ask|You must|Do not|Never|Answer|Load|Stop|Run)\b/m;

const freshDir = (prefix = "lg-test-") => mkdtempSync(join(tmpdir(), prefix));

// Calls without a cwd log to the project folder: without this, every run of this file wrote its
// warnings to the repo's real loop-guard.log and hid the count its removal gate needs.
const realProjectDir = process.env.CLAUDE_PROJECT_DIR;
beforeAll(() => { process.env.CLAUDE_PROJECT_DIR = ignoreLearned(freshDir("lg-project-")); });
afterAll(() => {
  if (realProjectDir === undefined) delete process.env.CLAUDE_PROJECT_DIR;
  else process.env.CLAUDE_PROJECT_DIR = realProjectDir;
});

function runCli(args: string[], stdin: string, envExtra: Record<string, string> = {}) {
  return Bun.spawnSync([process.execPath, HOOK, ...args], {
    stdin: Buffer.from(stdin),
    env: { ...process.env, ...envExtra },
  });
}

describe("loop-guard: 8 KB normalization and key stability", () => {
  it("folds volatile noise while keeping exit codes and 3-digit status codes distinct", () => {
    const a = "\x1b[31m2026-12-10T10:01:02.123Z\x1b[0m req=550e8400-e29b-41d4-a716-446655440000 ptr=0xdeadbeef failed in 42ms at foo.ts:12:5";
    const b = "2026-12-10T10:05:59.999Z req=11111111-2222-3333-4444-555555555555 ptr=0x1234abcd failed in 98ms at foo.ts:99:1";
    expect(normalizeError(a)).toBe(normalizeError(b));

    expect(normalizeError("HTTP 404 Not Found")).not.toBe(normalizeError("HTTP 500 Internal Server Error"));
    expect(normalizeError("status 409 conflict")).not.toBe(normalizeError("status 503 unavailable"));
    expect(normalizeError("Exit code 1\nboom")).not.toBe(normalizeError("Exit code 2\nboom"));
  });

  it("same test-runner header (>160 chars) with different assertions stays silent", () => {
    const stateDir = freshDir();
    const header = [
      "Exit code 1",
      "bun test v1.4.2 (744846f84)",
      "packages/core/src/runtime/__tests__/long-suite-name-with-many-segments.test.ts:",
      "Running setup fixture with verbose runner metadata padding to exceed one hundred and sixty characters cleanly.",
    ].join("\n");
    const errA = `${header}\nerror: expect(received).toBe(expected)\nExpected: "alpha"\nReceived: "beta"`;
    const errB = `${header}\nerror: expect(received).toBe(expected)\nExpected: "gamma"\nReceived: "delta"`;
    expect(header.length).toBeGreaterThan(160);

    const r1 = recordFailure({ host: "claude", session: "s1", promptId: "p1", toolName: "Bash", toolInput: { command: "bun test" }, error: errA, stateDir });
    const r2 = recordFailure({ host: "claude", session: "s1", promptId: "p1", toolName: "Bash", toolInput: { command: "bun test" }, error: errB, stateDir });
    expect(r1.warning).toBeNull();
    expect(r2.warning).toBeNull();
  });

  it("produces identical keys regardless of JSON property order", () => {
    expect(stableStringify({ b: 2, a: { d: 4, c: 3 } })).toBe(stableStringify({ a: { c: 3, d: 4 }, b: 2 }));
    const stateDir = freshDir();
    const first = recordFailure({ host: "claude", session: "s1", promptId: "p1", toolName: "Read", toolInput: { offset: 10, file_path: "/a.ts" }, error: "File does not exist", stateDir });
    const second = recordFailure({ host: "claude", session: "s1", promptId: "p1", toolName: "Read", toolInput: { file_path: "/a.ts", offset: 10 }, error: "File does not exist", stateDir });
    expect(first.warning).toBeNull();
    expect(second.warning).not.toBeNull();
  });
});

describe("loop-guard: thresholds, escalation, wording and fixtures", () => {
  it("warns once at 2, escalates once at 3, stays silent at 4+ with factual non-imperative wording", () => {
    const stateDir = freshDir();
    const base = { host: "claude" as const, session: "s1", promptId: "p1", toolName: "Bash", toolInput: { command: "bun test" }, error: "Exit code 1\nAssertionError: expected true", stateDir };
    const r1 = recordFailure(base);
    const r2 = recordFailure(base);
    const r3 = recordFailure(base);
    const r4 = recordFailure(base);
    const r5 = recordFailure(base);

    expect(r1).toEqual({ warning: null, count: 1, kind: null });
    expect(r2.kind).toBe("strict");
    expect(r2.count).toBe(2);
    expect(r2.warning).toContain("within this turn (last 10 minutes)");
    expect(r2.warning).toContain("Skill(troubleshooting)");
    expect(r2.warning).not.toContain("in a row");
    expect(r2.warning).not.toMatch(IMPERATIVE);

    expect(r3.kind).toBe("strict");
    expect(r3.count).toBe(3);
    expect(r3.warning).not.toBe(r2.warning);
    expect(r3.warning).toContain("3 times within this turn");
    expect(r3.warning).not.toMatch(IMPERATIVE);

    expect(r4).toEqual({ warning: null, count: 4, kind: null });
    expect(r5).toEqual({ warning: null, count: 5, kind: null });
  });

  it("detects a shell debugging cycle (same 8 KB error across varying Bash commands) once at 3", () => {
    const stateDir = freshDir();
    const err = "Exit code 1\nTypeError: undefined is not an object (evaluating 'cfg.host')";
    const call = (command: string) =>
      recordFailure({ host: "claude", session: "s1", promptId: "p1", toolName: "Bash", toolInput: { command }, error: err, stateDir });

    expect(call("bun test").warning).toBeNull();
    expect(call("bun test src/config.test.ts").warning).toBeNull();
    const third = call("bun test src/config.test.ts -t host");
    expect(third.kind).toBe("shell-cycle");
    expect(third.count).toBe(3);
    expect(third.warning).toContain("same normalized error 3 times");
    expect(third.warning).not.toMatch(IMPERATIVE);
    expect(call("bun test src/config.test.ts -t host --bail").warning).toBeNull();
  });

  it("anonymized fixtures: edit-test loop triggers; batch WebFetch probes and interrupts stay silent", () => {
    const stateDir = freshDir();
    // 1. Edit-test loop: Bash("bun test") fails with identical assertion across intervening edits -> warns at 2, escalates at 3, silent at 4
    const err = "Exit code 1\nbun test v1.4.2\ncache.test.ts:\nerror: expect(received).toBe(expected)\nExpected: 2\nReceived: 1";
    const runTest = () => recordFailure({ host: "claude", session: "s-edit", promptId: "p1", toolName: "Bash", toolInput: { command: "bun test" }, error: err, stateDir });
    expect(runTest().warning).toBeNull();
    recordEditReset("claude", "s-edit", stateDir); // full-error mode ignores edit resets when error text is unchanged
    expect(runTest().count).toBe(2);
    recordEditReset("claude", "s-edit", stateDir);
    expect(runTest().count).toBe(3);
    expect(runTest().warning).toBeNull();

    // 2. Batch WebFetch probe across 4 distinct URLs with same timeout -> silent (not a shell tool, varying input)
    for (const url of ["https://a.example/1", "https://b.example/2", "https://c.example/3", "https://d.example/4"]) {
      const r = recordFailure({ host: "claude", session: "s-web", promptId: "p1", toolName: "WebFetch", toolInput: { url }, error: "No data for 30s", stateDir });
      expect(r.warning).toBeNull();
    }
    // 3. User interrupts -> always silent
    for (let i = 0; i < 3; i++) {
      const r = recordFailure({ host: "claude", session: "s-int", promptId: "p1", toolName: "Bash", toolInput: { command: "bun test" }, error: "Interrupted", isInterrupt: true, stateDir });
      expect(r.warning).toBeNull();
    }
  });

  it("detects bounded environment-constraint repeats across varying inputs once at 3 without hitting batch probes", () => {
    const stateDir = freshDir();
    expect(matchEnvError("Concurrent subagent limit reached. You can run 20 subagents at once.")).toBe("subagent-limit");
    expect(matchEnvError("File does not exist. Note: your current working directory is /repo")).toBeNull();
    expect(matchEnvError('Exit code 1\n{"message":"Not Found"}')).toBeNull();

    // Agent concurrent limit across 4 distinct prompts -> warns once at 3, silent at 4
    const spawn = (n: number) =>
      recordFailure({
        host: "claude",
        session: "s-env",
        promptId: "p1",
        toolName: "Agent",
        toolInput: { description: `batch ${n}`, prompt: `inspect chunk ${n}` },
        error: "Concurrent subagent limit reached. You can run 20 subagents at once. Do not retry.",
        stateDir,
      });
    expect(spawn(1).warning).toBeNull();
    expect(spawn(2).warning).toBeNull();
    const third = spawn(3);
    expect(third.kind).toBe("env-limit");
    expect(third.count).toBe(3);
    expect(third.warning).toContain("subagent-limit");
    expect(third.warning).not.toMatch(IMPERATIVE);
    expect(spawn(4).warning).toBeNull();

    // Batch Read missing-file probe across 5 distinct paths stays silent
    for (let i = 0; i < 5; i++) {
      const r = recordFailure({
        host: "claude",
        session: "s-read",
        promptId: "p1",
        toolName: "Read",
        toolInput: { file_path: `/repo/candidate-${i}.ts` },
        error: "File does not exist.",
        stateDir,
      });
      expect(r.warning).toBeNull();
    }
  });
});

describe("loop-guard: isolation, TTL, atomic rotation and concurrency", () => {
  it("isolates by prompt_id, agent_id, and 10-minute TTL", () => {
    const stateDir = freshDir();
    const t0 = 1_700_000_000_000;
    const base = { host: "claude" as const, session: "s1", toolName: "Bash", toolInput: { command: "bun test" }, error: "Exit code 1\nfail", stateDir };

    // Different prompt_id -> separate turns on Claude (no UserPromptSubmit hook needed)
    expect(recordFailure({ ...base, promptId: "p1", now: t0 }).warning).toBeNull();
    expect(recordFailure({ ...base, promptId: "p2", now: t0 + 1000 }).warning).toBeNull();

    // Different agent_id -> main vs subagents isolated
    expect(recordFailure({ ...base, promptId: "p1", agentId: "a1", now: t0 + 2000 }).warning).toBeNull();
    expect(recordFailure({ ...base, promptId: "p1", agentId: "a2", now: t0 + 3000 }).warning).toBeNull();
    expect(recordFailure({ ...base, promptId: "p1", agentId: "a1", now: t0 + 4000 }).count).toBe(2);

    // Expired entry past WINDOW_MS does not count
    expect(recordFailure({ ...base, promptId: "p3", now: t0 }).warning).toBeNull();
    expect(recordFailure({ ...base, promptId: "p3", now: t0 + WINDOW_MS + 1000 }).warning).toBeNull();
  });

  it("rotates files > 64 KB via atomic rename to .prev and GCs files older than 24 h", () => {
    const stateDir = freshDir();
    const now = 1_700_100_000_000;
    const stale = join(stateDir, "stale-old-file.jsonl");
    writeFileSync(stale, '{"ts":1}\n');
    const oldSec = (now - GC_MAX_AGE_MS - 60_000) / 1000;
    utimesSync(stale, oldSec, oldSec);

    const file = stateFilePath("claude", "s-rot", undefined, "p1", stateDir);
    writeFileSync(file, "x".repeat(ROTATE_BYTES + 128) + "\n");

    recordFailure({ host: "claude", session: "s-rot", promptId: "p1", toolName: "Bash", toolInput: { command: "x" }, error: "Exit code 1\nerr", now, stateDir });
    expect(existsSync(`${file}.prev`)).toBe(true);
    expect(readFileSync(file, "utf8").trim().split("\n").length).toBe(1);
    expect(existsSync(stale)).toBe(false);
  });

  it("handles 6 parallel CLI processes without corrupting the append-only JSONL state file", async () => {
    const stateDir = freshDir();
    const cwd = ignoreLearned(freshDir("lg-cwd-"));
    const payload = JSON.stringify({
      hook_event_name: "PostToolUseFailure",
      session_id: "s-conc",
      prompt_id: "p-conc",
      cwd,
      tool_name: "Bash",
      tool_input: { command: "bun test" },
      error: "Exit code 1\nboom",
      is_interrupt: false,
    });

    const procs = Array.from({ length: 6 }, () =>
      Bun.spawn([process.execPath, HOOK, "--state-dir", stateDir], {
        stdin: Buffer.from(payload),
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env, NODE_ENV: "test" },
      }),
    );
    const exits = await Promise.all(procs.map((p) => p.exited));
    for (const code of exits) expect(code).toBe(0);

    const file = stateFilePath("claude", "s-conc", undefined, "p-conc", stateDir);
    const lines = readFileSync(file, "utf8").trim().split("\n");
    expect(lines.length).toBe(6);
    for (const line of lines) expect(() => JSON.parse(line)).not.toThrow();
  });
});

describe("loop-guard: multi-host adapters (Codex, Grok, Antigravity, FreeHand)", () => {
  it("extractNativeError handles Codex and Grok payloads defensively", () => {
    expect(extractNativeError("codex", { tool_response: { ok: true } })).toBeNull();
    expect(extractNativeError("codex", { tool_response: { exit_code: 0, stdout: "ok" } })).toBeNull();
    expect(extractNativeError("codex", { tool_response: { exit_code: 1, stderr: "AssertionError" } })).toEqual({
      error: "Exit code 1\nAssertionError",
      errorless: false,
    });
    expect(extractNativeError("codex", { tool_response: { exit_code: 1 } })).toEqual({
      error: "exit status 1",
      errorless: true,
    });
    expect(extractNativeError("grok", { toolResponse: { isError: true, error: "command failed" } })).toEqual({
      error: "command failed",
      errorless: false,
    });
    expect(extractNativeError("grok", { toolResponse: { exitCode: 0 } })).toBeNull();
  });

  it("Antigravity errorless mode resets on successful edits and stages warning once at 3", () => {
    const stateDir = freshDir();
    const fail = () =>
      handleLoopGuardEvent("agy", "PostToolUse", {
        conversationId: "c1",
        toolCall: { name: "run_command", args: { CommandLine: "bun test" } },
        error: "exit status 1",
      }, stateDir);
    const editOk = () =>
      handleLoopGuardEvent("agy", "PostToolUse", {
        conversationId: "c1",
        toolCall: { name: "edit_file", args: { Path: "/a.ts" } },
      }, stateDir);

    expect(fail().staged).toBeUndefined();
    expect(fail().staged).toBeUndefined();
    expect(takeLoopNote("agy", "c1", stateDir)).toBeNull();

    // Successful edit resets the errorless streak
    editOk();
    expect(fail().staged).toBeUndefined();
    expect(fail().staged).toBeUndefined();
    expect(takeLoopNote("agy", "c1", stateDir)).toBeNull();

    // 3rd failure without an intervening edit stages once
    expect(fail().staged).toBe(true);
    const note = takeLoopNote("agy", "c1", stateDir);
    expect(note).toContain("3 times within this turn since the last edit");
    expect(takeLoopNote("agy", "c1", stateDir)).toBeNull();

    // 4th stays silent
    expect(fail().staged).toBeUndefined();

    // Turn reset clears state
    stageLoopNote("agy", "c1", "leftover", stateDir);
    resetLoopState("agy", "c1", stateDir);
    expect(takeLoopNote("agy", "c1", stateDir)).toBeNull();
  });

  it("Codex returns PostToolUse additionalContext directly; Grok stages for next PreToolUse", () => {
    const stateDir = freshDir();
    const codexPayload = {
      session_id: "cx-1",
      tool_name: "exec_command",
      tool_input: { cmd: "bun test" },
      tool_response: { exit_code: 1, stderr: "TypeError: boom" },
    };
    expect(handleLoopGuardEvent("codex", "PostToolUse", codexPayload, stateDir).stdout).toBeNull();
    const second = handleLoopGuardEvent("codex", "PostToolUse", codexPayload, stateDir);
    expect(JSON.parse(second.stdout!).hookSpecificOutput.hookEventName).toBe("PostToolUse");
    expect(JSON.parse(second.stdout!).hookSpecificOutput.additionalContext).toContain("failed 2 times");

    const grokPayload = {
      sessionId: "gk-1",
      toolName: "run_terminal_command",
      toolInput: { command: "bun test" },
      toolResponse: { isError: true, stderr: "TypeError: boom" },
    };
    expect(handleLoopGuardEvent("grok", "PostToolUse", grokPayload, stateDir).staged).toBeUndefined();
    const gk2 = handleLoopGuardEvent("grok", "PostToolUse", grokPayload, stateDir);
    expect(gk2.stdout).toBeNull();
    expect(gk2.staged).toBe(true);
    expect(takeLoopNote("grok", "gk-1", stateDir)).toContain("failed 2 times");
    expect(takeLoopNote("grok", "gk-1", stateDir)).toBeNull();
  });

  it("FreeHand pre_bash soft-blocks once on 4th consecutive non-polling command, allows 5th, ignores polling", () => {
    const stateDir = freshDir();
    const t0 = 1_700_000_000_000;
    // Polling commands never trigger
    for (let i = 0; i < 6; i++) {
      expect(recordFreehandPreBash("fh-poll", "git status --short", undefined, t0 + i * 1000, stateDir)).toBeNull();
    }
    // 4th consecutive identical non-polling command warns once; 5th passes
    expect(recordFreehandPreBash("fh-1", "bun test", undefined, t0, stateDir)).toBeNull();
    expect(recordFreehandPreBash("fh-1", "bun test", undefined, t0 + 1000, stateDir)).toBeNull();
    expect(recordFreehandPreBash("fh-1", "bun test", undefined, t0 + 2000, stateDir)).toBeNull();
    const fourth = recordFreehandPreBash("fh-1", "bun test", undefined, t0 + 3000, stateDir);
    expect(fourth).toContain("4 times consecutively within 2 minutes");
    expect(fourth).not.toMatch(IMPERATIVE);
    expect(recordFreehandPreBash("fh-1", "bun test", undefined, t0 + 4000, stateDir)).toBeNull();

    // Window expiry resets
    expect(recordFreehandPreBash("fh-2", "bun test", undefined, t0, stateDir)).toBeNull();
    expect(recordFreehandPreBash("fh-2", "bun test", undefined, t0 + 1000, stateDir)).toBeNull();
    expect(recordFreehandPreBash("fh-2", "bun test", undefined, t0 + 2000, stateDir)).toBeNull();
    expect(recordFreehandPreBash("fh-2", "bun test", undefined, t0 + FREEHAND_WINDOW_MS + 5000, stateDir)).toBeNull();
  });
});

describe("loop-guard: CLI contract, privacy and run-log telemetry", () => {
  it("emits PostToolUseFailure JSON, logs metadata only on fire, and fails open on malformed stdin", () => {
    const stateDir = freshDir();
    const runLogDir = freshDir("lg-runlog-");
    const cwd = ignoreLearned(freshDir("lg-cwd-"));
    const logPath = join(cwd, ".claude", "learned", "loop-guard.log");
    const privateMarker = "private-cmd-arg-marker";
    const payload = JSON.stringify({
      hook_event_name: "PostToolUseFailure",
      session_id: "cli-s1",
      prompt_id: "cli-p1",
      cwd,
      tool_name: "Bash",
      tool_input: { command: `bun test --grep ${privateMarker}` },
      error: `Exit code 1\nError involving ${privateMarker}`,
      is_interrupt: false,
    });

    const first = runCli(["--state-dir", stateDir], payload, { PONEGLYPH_RUN_LOG_DIR: runLogDir, CLAUDE_PROJECT_DIR: "" });
    expect(first.exitCode).toBe(0);
    expect(first.stdout.toString()).toBe("");
    expect(existsSync(logPath)).toBe(false);

    const second = runCli(["--state-dir", stateDir], payload, { PONEGLYPH_RUN_LOG_DIR: runLogDir, CLAUDE_PROJECT_DIR: "" });
    expect(second.exitCode).toBe(0);
    const out = JSON.parse(second.stdout.toString());
    expect(out.hookSpecificOutput.hookEventName).toBe("PostToolUseFailure");
    expect(out.hookSpecificOutput.additionalContext).toContain("failed 2 times");

    // Privacy: neither learned log nor state file contains raw command or error content
    const logText = readFileSync(logPath, "utf8");
    expect(logText).toContain("claude cli-s1 main Bash strict count=2");
    expect(logText).not.toContain(privateMarker);
    const stateText = readFileSync(stateFilePath("claude", "cli-s1", undefined, "cli-p1", stateDir), "utf8");
    expect(stateText).not.toContain(privateMarker);

    // Run-log carries settled noteRun({ loopCount, loopTool }) fields
    const runLogFile = join(runLogDir, `${new Date().toISOString().slice(0, 7)}.jsonl`);
    const records = readFileSync(runLogFile, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(records.some((r) => r.loopCount === 2 && r.loopTool === "Bash")).toBe(true);

    // Fail-open on malformed JSON
    const broken = runCli(["--state-dir", stateDir], "{broken");
    expect(broken.exitCode).toBe(0);
    expect(broken.stdout.toString()).toBe("");
  });
});

describe("loop-scan: outcome metric separates truncation collisions and denials from strict repeats", () => {
  it("classifies strict non-deny, truncation collisions and PreToolUse denials accurately", () => {
    const ts = "2026-12-10T10:00:00.000Z";
    const mkTurn = (promptTs: string, pairs: Array<{ id: string; tool: string; input: Record<string, unknown>; error: string }>) => [
      JSON.stringify({ type: "user", timestamp: promptTs, message: { content: "fix the tests" } }),
      ...pairs.flatMap((p) => [
        JSON.stringify({ type: "assistant", message: { id: `m-${p.id}`, model: "claude-opus-5-5", content: [{ type: "tool_use", id: p.id, name: p.tool, input: p.input }] } }),
        JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: p.id, is_error: true, content: p.error }] } }),
      ]),
      JSON.stringify({ type: "assistant", message: { id: `end-${promptTs}`, model: "claude-opus-5-5", stop_reason: "end_turn", content: [{ type: "text", text: "Done.\nROBIN: ok" }] } }),
    ];

    const header = "Exit code 1\nbun test v1.4.2 (744846f84) packages/core/src/long-module-name/suite.test.ts:\n";
    const lines = [
      // Turn 1: 3 different assertions under same >80-char header -> C-RETRY truncationCollision, NOT strictNonDeny
      ...mkTurn("2026-12-10T10:01:00.000Z", [
        { id: "t1", tool: "Bash", input: { command: "bun test" }, error: `${header}Expected A got B` },
        { id: "t2", tool: "Bash", input: { command: "bun test" }, error: `${header}Expected C got D` },
        { id: "t3", tool: "Bash", input: { command: "bun test" }, error: `${header}Expected E got F` },
      ]),
      // Turn 2: 3 identical PreToolUse hook denials -> strictDeny, NOT strictNonDeny
      ...mkTurn("2026-12-10T10:02:00.000Z", [
        { id: "d1", tool: "ExitPlanMode", input: { plan: "p" }, error: "PreToolUse:ExitPlanMode hook error: plan gate" },
        { id: "d2", tool: "ExitPlanMode", input: { plan: "p" }, error: "PreToolUse:ExitPlanMode hook error: plan gate" },
        { id: "d3", tool: "ExitPlanMode", input: { plan: "p" }, error: "PreToolUse:ExitPlanMode hook error: plan gate" },
      ]),
      // Turn 3: 2 identical non-deny failures -> strictNonDeny2 = 1, strictNonDeny3 = 0
      ...mkTurn("2026-12-10T10:03:00.000Z", [
        { id: "s1", tool: "Bash", input: { command: "bun test" }, error: "Exit code 1\nsame assertion failure" },
        { id: "s2", tool: "Bash", input: { command: "bun test" }, error: "Exit code 1\nsame assertion failure" },
      ]),
    ];

    const report = emptyReport(30);
    scanTranscriptLines(lines, Date.parse(ts), report);
    expect(report.turns).toBe(3);
    expect(report.strictNonDeny2).toBe(1);
    expect(report.strictNonDeny3).toBe(0);
    expect(report.cretrySplit.truncationCollision).toBe(1);
    expect(report.cretrySplit.strictDeny).toBe(1);
    expect(report.cretrySplit.strictNonDeny).toBe(0);
    expect(renderLoopReport(report)).toContain("Strict non-deny");
  });
});
