import { test, expect, mock, type Plugin } from "claude-code/testing";
import type { On } from "claude-code";

const NOW = Date.parse("2026-12-10T14:00:00Z");
const START = { cwd: "/work/project", surface: "terminal" as const, isInteractive: true };
const BAND = {
  plugin: "handoff",
  surface: "terminal" as const,
  component: "AbovePrompt" as const,
  props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 10 }, view: {} },
};

const VALID_SEMANTIC = [
  "## Goal",
  "Finish implementing feature X.",
  "## Where work stopped",
  "Completed step 1; step 2 is next.",
  "## What changed",
  "Edited src/app.ts.",
  "## What failed (do not retry it)",
  "Running npm test without bun failed; secret token sk-ant-api03-1234567890abcdef1234567890 must not leak.",
  "## Next step",
  "Run bun test src/app.test.ts.",
  "## Rules the session gave itself",
  "Keep commits small.",
].join("\n\n");

// Inline sibling plugins simulating Robin and Workboard inside the real Claude Code test engine.
// Controlled by env vars so each test can drive exact Robin / Workboard snapshots without closures.
const MOCK_ROBIN: Plugin = {
  name: "robin",
  register(on) {
    let lastJson = "";
    on("command.run", { command: "set-robin" }, async (_, e) => {
      lastJson = e.args;
      return { text: "ok" };
    });
    on("engine.create", async (_, e, next) => ({
      ...(await next(e)),
      robin: {
        status: async (input?: { sessionId?: string }) => {
          if (!lastJson) return { sessionId: input?.sessionId ?? "s1", streak: 0, lost: false, lastVerdict: null, lastLang: null, lastWords: 0, lastEn: 0, lastEs: 0, lastTurnId: null, updatedAt: 0 };
          return JSON.parse(lastJson);
        },
      },
    }));
  },
};

const MOCK_WORKBOARD: Plugin = {
  name: "workboard",
  register(on) {
    let lastJson = "";
    let restoreFails = false;
    const restored: unknown[] = [];
    on("command.run", { command: "set-workboard" }, async (_, e) => {
      lastJson = e.args;
      return { text: "ok" };
    });
    on("command.run", { command: "set-workboard-restore-fail" }, async (_, e) => {
      restoreFails = e.args === "1";
      return { text: "ok" };
    });
    on("command.run", { command: "get-workboard-restored" }, async () => ({
      text: JSON.stringify(restored),
    }));
    on("engine.create", async (_, e, next) => ({
      ...(await next(e)),
      workboard: {
        plan: async (input?: { sessionId?: string }) => {
          if (!lastJson) return { sessionId: input?.sessionId ?? "s1", ticket: null, tasks: [], checks: [], failure: null, planSwitchSeq: 0, planCompletedSeq: 0, open: 0, total: 0 };
          return JSON.parse(lastJson);
        },
        restore: async (input: { sessionId: string; ticket?: string | null; tasks: unknown[] }) => {
          if (restoreFails) return { restored: false, count: 0, reason: "simulated failure" };
          restored.push(input);
          return { restored: true, count: input.tasks.length };
        },
      },
    }));
  },
};

const SIBLINGS = [MOCK_ROBIN, MOCK_WORKBOARD] as const;

type WorldOpts = {
  env?: Record<string, string>;
  clearBehavior?: "ok" | "throw" | "noop";
  forkAnswer?: string | null;
  completeAnswer?: string | null;
  submitDrops?: number;
  draft?: string;
  agents?: string[];
  compactWindow?: number;
};

function world(testEngine: { session: { end: (e: never) => Promise<unknown> } }, on: On, opts: WorldOpts = {}) {
  const clock = mock.clock(on, { now: NOW });
  mock.env(on, { HOME: "/home/me", ...opts.env });
  mock.store(on, {});
  let sessionId = "s1";
  let draft = opts.draft ?? "";
  let dropsLeft = opts.submitDrops ?? 0;
  let clearCalls = 0;
  const agents = [...(opts.agents ?? [])];
  const written = new Map<string, string>();
  const chmods: string[] = [];
  const submits: string[] = [];
  const fills: string[] = [];
  const toasts: string[] = [];
  const notifies: string[] = [];
  const completeRequests: Array<{ model?: string; effort?: string }> = [];
  let forkCalls = 0;

  on("session.start", (_, e) => ({ cwd: e.cwd }));
  on("session.attach", (_, e) => ({ clientId: e.clientId }));
  on("session.end", (_, e) => ({ sessionId: e.sessionId }));
  on("session.id", () => ({ value: sessionId }));
  on("session.root", () => ({ value: "/work/project" }));
  on("session.cwd", () => ({ value: "/work/project" }));
  on("session.model", () => ({ value: "claude-opus-5-5" }));
  on("session.messages", () => ({ value: [{ role: "user" as const, text: "Implement feature X", toolUses: [] }] }));
  on("session.usage", () => ({
    value: {
      startedAt: NOW,
      context: {
        window: 1_000_000,
        tokens: 50_000,
        percent: 5,
        breakdown: opts.compactWindow ? ({ rawMaxTokens: opts.compactWindow } as never) : undefined,
      },
      rateLimits: [],
    },
  }));
  on("session.measure", (_, e) => ({ changed: e.changed }));
  on("session.compact", (_, e) =>
    e.instructions === "skip-me"
      ? { skip: "vetoed" }
      : { messages: [{ role: "user" as const, text: "summary", toolUses: [] }] },
  );
  on("agent.list", () => ({ value: agents.map((status, i) => ({ id: `a${i}`, description: "sub", status })) as never }));
  on("prompt.read", () => ({ value: { text: draft, cursor: draft.length } }));
  on("prompt.fill", (_, e) => {
    fills.push(e.text);
    return { isFilled: true };
  });
  on("prompt.submit", (_, e) => {
    if (e.origin.kind === "plugin") {
      submits.push(e.text);
      if (dropsLeft > 0) {
        dropsLeft--;
        return { drop: "busy" };
      }
    }
    return { text: e.text };
  });
  on("turn.start", (_, e) => ({ turnId: e.turnId }));
  on("turn.complete", (_, e) => ({ text: e.answer }));
  on("tool.call", (_, e) => {
    const call = e as unknown as { tool: string; command?: string };
    if (call.tool === "Bash" && call.command === "bg-job") {
      return { result: { backgroundTaskId: "bg-1" } };
    }
    return { result: "ok" };
  });
  on("model.fork", () => {
    forkCalls++;
    if (opts.forkAnswer === null) return { value: { isAnswered: false as const, reason: "api-error" as const, error: "overload" } as never };
    return { value: { isAnswered: true as const, text: opts.forkAnswer ?? VALID_SEMANTIC, usage: { input_tokens: 10, output_tokens: 50, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 } } as never };
  });
  on("model.complete", (_, e) => {
    completeRequests.push({ model: e.model, effort: e.effort });
    if (opts.completeAnswer === null) return { value: { isAnswered: false as const, reason: "api-error" as const, error: "down" } as never };
    return { value: { isAnswered: true as const, text: opts.completeAnswer ?? VALID_SEMANTIC, usage: { input_tokens: 10, output_tokens: 50, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } as never };
  });
  on("command.run", async (_, e) => {
    if (e.command !== "clear") return { text: "" };
    clearCalls++;
    if (opts.clearBehavior === "throw") throw new Error("unknown command: clear");
    if (opts.clearBehavior === "noop") return { text: "" };
    const oldId = sessionId;
    sessionId = `s${Number(sessionId.slice(1)) + 1}`;
    await testEngine.session.end({ reason: "clear", sessionId: oldId, resume: { id: oldId } } as never);
    return { text: "cleared" };
  });
  on("fs.exists", (_, e) => ({ value: written.has(e.path) }));
  on("fs.read", (_, e) => ({ value: written.get(e.path) ?? "" }));
  on("fs.write", (_, e) => {
    written.set(e.path, e.text);
    return { value: undefined };
  });
  on("fs.list", () => ({ value: [] }));
  on("process.run", (_, e) => {
    const argv = e.argv;
    if (argv[0] === "/bin/sh" && argv[1] === "-c" && argv[2]?.includes("chmod 600")) {
      const target = argv.at(-1)!;
      chmods.push(target);
      const stdin = String(e.init?.stdin ?? "");
      if (argv[2].includes(">>")) written.set(target, (written.get(target) ?? "") + stdin);
      else written.set(target, stdin);
      return { value: { exitCode: 0, stdout: "", stderr: "", isStdoutTruncated: false, isStderrTruncated: false } };
    }
    if (argv[0] === "git") {
      if (argv.includes("--abbrev-ref")) return { value: { exitCode: 0, stdout: "feat/handoff\n", stderr: "", isStdoutTruncated: false, isStderrTruncated: false } };
      if (argv.includes("--short") && argv.includes("HEAD")) return { value: { exitCode: 0, stdout: "abc1234\n", stderr: "", isStdoutTruncated: false, isStderrTruncated: false } };
      if (argv.includes("status")) return { value: { exitCode: 0, stdout: " M src/app.ts\n", stderr: "", isStdoutTruncated: false, isStderrTruncated: false } };
    }
    return { value: { exitCode: 0, stdout: "", stderr: "", isStdoutTruncated: false, isStderrTruncated: false } };
  });
  on("ui.toast", (_, e) => {
    toasts.push(e.text);
    return { value: undefined };
  });
  on("ui.notify", (_, e) => {
    notifies.push(e.text);
    return { value: { isSent: true as const, channel: "iterm2" as const } };
  });
  on("ui.render", ($, e) => {
    const { Text } = $.ui.resolve(e);
    return Text({ children: "Existing band" });
  });

  return {
    clock,
    written,
    chmods,
    submits,
    fills,
    toasts,
    notifies,
    completeRequests,
    agents,
    forkCalls: () => forkCalls,
    clearCalls: () => clearCalls,
    sessionId: () => sessionId,
    setDraft: (d: string) => (draft = d),
    triggerManualClear: async ($: { session: { end: (e: never) => Promise<unknown> } }) => {
      const oldId = sessionId;
      sessionId = `s${Number(sessionId.slice(1)) + 1}`;
      await $.session.end({ reason: "clear", sessionId: oldId, resume: { id: oldId } } as never);
    },
  };
}

const completeTurn = ($: { turn: { complete: (e: never) => Promise<unknown> } }, turnId = "t1") =>
  $.turn.complete({ answer: "Listo.\n\nROBIN: hecho.", durationMs: 10, isAborted: false, turnId, reason: "answer" } as never);

const setRobin = ($: { command: { run: (e: never) => Promise<unknown> } }, snap: object) =>
  $.command.run({ command: "set-robin", args: JSON.stringify(snap) } as never);

const setWorkboard = ($: { command: { run: (e: never) => Promise<unknown> } }, snap: object) =>
  $.command.run({ command: "set-workboard", args: JSON.stringify(snap) } as never);

const HANDOFF_FILE = "/home/me/.cache/poneglyph/handoff/work-project/handoff.md";

const SAMPLE_MSGS = [{ role: "user" as const, text: "previous turn", toolUses: [] }];

test("pre-compaction trigger fires BEFORE compaction #2 at 80% effective fill, redacts secrets, writes 0600, clears and resumes", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { compactWindow: 300_000 });
  await $.session.start(START);
  await w.clock.settle();

  // Ignored compactions: precompute, subagent, skipped.
  await $.session.compact({ trigger: "precompute", messages: SAMPLE_MSGS } as never);
  await $.session.compact({ trigger: "auto", agentId: "sub-1", messages: SAMPLE_MSGS } as never);
  await $.session.compact({ trigger: "auto", instructions: "skip-me", messages: SAMPLE_MSGS } as never);

  // Compaction #1 (real) + context fill reaches 80% of 300k (240k tokens).
  await $.session.compact({ trigger: "auto", messages: SAMPLE_MSGS } as never);
  await $.session.measure({ context: { window: 1_000_000, tokens: 240_000, percent: 24 }, rateLimits: [], changed: ["context"] });
  await $.tool.call({ tool: "Edit", file_path: "src/app.ts" } as never);
  await completeTurn($, "t1");
  await w.clock.advance(250);
  await w.clock.settle();

  expect(w.clearCalls()).toBe(1);
  expect(w.sessionId()).toBe("s2");
  expect(w.chmods).toContain(HANDOFF_FILE);
  const doc = w.written.get(HANDOFF_FILE) ?? "";
  expect(doc).toContain("## Goal");
  expect(doc).toContain("## Workboard plan");
  expect(doc).toContain("src/app.ts");
  expect(doc).not.toContain("sk-ant-api03");
  expect(w.submits).toHaveLength(1);
  expect(w.submits[0]).toContain(HANDOFF_FILE);
});

test("English drift streak via $.robin.status triggers at 2 turns, while explicit English opt-in suppresses it", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await w.clock.settle();

  // Explicit English opt-in prompt suppresses counting.
  await $.prompt.submit({ text: "Write this summary in English please", origin: { kind: "composer" } } as never);
  await setRobin($, { sessionId: "s1", streak: 0, lost: false, lastVerdict: "ok", lastLang: "en", lastPromptLang: "en", lastWords: 30, lastEn: 8, lastEs: 0, lastTurnId: "t1", updatedAt: NOW });
  await completeTurn($, "t1");
  await w.clock.advance(100);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(0);

  // Implicit English user prompt (no "in English" phrase) also suppresses counting via Robin's lastPromptLang.
  await $.prompt.submit({ text: "Fix the failing test in core.ts and run the full test suite", origin: { kind: "composer" } } as never);
  await setRobin($, { sessionId: "s1", streak: 0, lost: false, lastVerdict: "ok", lastLang: "en", lastPromptLang: "en", lastWords: 30, lastEn: 8, lastEs: 0, lastTurnId: "t1b", updatedAt: NOW });
  await completeTurn($, "t1b");
  await w.clock.advance(100);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(0);

  // Two Spanish prompts whose replies drift to English trigger handoff on the 2nd reply.
  await $.prompt.submit({ text: "Arregla la ruta ahora", origin: { kind: "composer" } } as never);
  await setRobin($, { sessionId: "s1", streak: 0, lost: false, lastVerdict: "ok", lastLang: "en", lastPromptLang: "es", lastWords: 28, lastEn: 7, lastEs: 0, lastTurnId: "t2", updatedAt: NOW });
  await completeTurn($, "t2");
  await w.clock.advance(100);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(0);

  await $.prompt.submit({ text: "Sigue con las pruebas", origin: { kind: "composer" } } as never);
  await setRobin($, { sessionId: "s1", streak: 0, lost: false, lastVerdict: "ok", lastLang: "en", lastPromptLang: "es", lastWords: 26, lastEn: 6, lastEs: 1, lastTurnId: "t3", updatedAt: NOW });
  await completeTurn($, "t3");
  await w.clock.advance(250);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(1);
});

test("robin-lost read inside $.clock.after triggers handoff and cooldown blocks immediate re-trigger", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await w.clock.settle();

  await setRobin($, { sessionId: "s1", streak: 2, lost: true, lastVerdict: "miss", lastLang: "es", lastWords: 20, lastEn: 0, lastEs: 5, lastTurnId: "t1", updatedAt: NOW });
  await completeTurn($, "t1");
  await w.clock.advance(250);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(1);
  expect(w.sessionId()).toBe("s2");

  // Immediately after /clear (within cooldown), even a noisy signal cannot loop.
  await setRobin($, { sessionId: "s2", streak: 2, lost: true, lastVerdict: "miss", lastLang: "es", lastWords: 20, lastEn: 0, lastEs: 5, lastTurnId: "t2", updatedAt: NOW });
  await completeTurn($, "t2");
  await w.clock.advance(250);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(1);

  // Even after 120s have elapsed, turnsSinceReset (< 3) still blocks re-trigger on turn 2.
  await w.clock.advance(125_000);
  await setRobin($, { sessionId: "s2", streak: 2, lost: true, lastVerdict: "miss", lastLang: "es", lastWords: 20, lastEn: 0, lastEs: 5, lastTurnId: "t3", updatedAt: NOW + 125_000 });
  await completeTurn($, "t3");
  await w.clock.advance(250);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(1);

  // Turn 3 after /clear (with >120s elapsed) lifts cooldown and allows triggering again.
  await setRobin($, { sessionId: "s2", streak: 2, lost: true, lastVerdict: "miss", lastLang: "es", lastWords: 20, lastEn: 0, lastEs: 5, lastTurnId: "t4", updatedAt: NOW + 126_000 });
  await completeTurn($, "t4");
  await w.clock.advance(250);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(2);
});

test("workboard plan switch embeds the new plan and resumes; plan-end fires only when HANDOFF_ON_PLAN_END=1", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await w.clock.settle();

  // Plan completion with HANDOFF_ON_PLAN_END unset: does NOT trigger.
  await setWorkboard($, {
    sessionId: "s1", ticket: "ABC-1", tasks: [{ id: "a", title: "Done", state: "completed" }],
    checks: [], failure: null, planSwitchSeq: 0, planCompletedSeq: 1, open: 0, total: 1,
  });
  await completeTurn($, "t1");
  await w.clock.advance(100);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(0);

  // Disjoint plan switch: triggers, embeds the new open plan, and mechanically restores it via $.workboard.restore.
  await setWorkboard($, {
    sessionId: "s1", ticket: "ABC-2", tasks: [{ id: "b1", title: "Billing export", state: "running" }],
    checks: [], failure: null, planSwitchSeq: 1, planCompletedSeq: 1, open: 1, total: 1,
  });
  await completeTurn($, "t2");
  await w.clock.advance(250);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(1);
  expect(w.written.get(HANDOFF_FILE)).toContain("Billing export");
  expect(w.submits[0]).toContain("restored automatically");
  expect(w.submits[0]).not.toContain("mcp__workboard__progress");
  const restored = JSON.parse(String((await $.command.run({ command: "get-workboard-restored" } as never)).text));
  expect(restored).toEqual([
    { sessionId: "s2", ticket: "ABC-2", tasks: [{ id: "b1", title: "Billing export", state: "running" }] },
  ]);
});

test("workboard restore failure falls back to instructing mcp__workboard__progress in the resume prompt", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await w.clock.settle();
  await $.command.run({ command: "set-workboard-restore-fail", args: "1" } as never);
  await setWorkboard($, {
    sessionId: "s1", ticket: "ABC-3", tasks: [{ id: "c1", title: "Retry fallback", state: "running" }],
    checks: [], failure: null, planSwitchSeq: 1, planCompletedSeq: 0, open: 1, total: 1,
  });
  await completeTurn($, "t1");
  await w.clock.advance(250);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(1);
  expect(w.submits[0]).toContain("mcp__workboard__progress");
});

test("fallback writer uses opus at low effort when fork fails, and aborts without clearing if both fail", { plugins: SIBLINGS }, async ($, on) => {
  const w1 = world($, on, { forkAnswer: null });
  await $.session.start(START);
  await w1.clock.settle();
  await setRobin($, { sessionId: "s1", streak: 2, lost: true, lastVerdict: "miss", lastLang: "es", lastWords: 20, lastEn: 0, lastEs: 5, lastTurnId: "t1", updatedAt: NOW });
  await completeTurn($, "t1");
  await w1.clock.advance(250);
  await w1.clock.settle();
  expect(w1.forkCalls()).toBe(1);
  expect(w1.completeRequests).toEqual([{ model: "opus", effort: "low" }]);
  expect(w1.clearCalls()).toBe(1);
});

test("both fork and opus fallback failing aborts clear so the session is never lost", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { forkAnswer: null, completeAnswer: null });
  await $.session.start(START);
  await w.clock.settle();
  await setRobin($, { sessionId: "s1", streak: 2, lost: true, lastVerdict: "miss", lastLang: "es", lastWords: 20, lastEn: 0, lastEs: 5, lastTurnId: "t1", updatedAt: NOW });
  await completeTurn($, "t1");
  await w.clock.advance(250);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(0);
  expect(w.toasts.some((t) => t.includes("Handoff abortado"))).toBe(true);
});

test("idle gate waits for background shell tasks and typed user drafts before clearing", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { draft: "escribiendo algo..." });
  await $.session.start(START);
  await w.clock.settle();

  // Trigger armed while draft is non-empty: defers.
  await setRobin($, { sessionId: "s1", streak: 2, lost: true, lastVerdict: "miss", lastLang: "es", lastWords: 20, lastEn: 0, lastEs: 5, lastTurnId: "t1", updatedAt: NOW });
  await completeTurn($, "t1");
  await w.clock.advance(100);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(0);
  expect(w.toasts.some((t) => t.includes("borrador"))).toBe(true);

  // Draft cleared, but a background Bash task starts during turn 2: still defers.
  w.setDraft("");
  await $.turn.start({ turnId: "t2" } as never);
  await $.tool.call({ tool: "Bash", command: "bg-job" } as never);
  await completeTurn($, "t2");
  await w.clock.advance(100);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(0);

  // Next normal turn ends idle with empty draft: pending handoff runs now.
  await $.turn.start({ turnId: "t3" } as never);
  await completeTurn($, "t3");
  await w.clock.advance(250);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(1);
});

test("resume retries with $.clock.after 1s and 5s backoff, then notifies and toasts naming the file on final drop", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { submitDrops: 3 });
  await $.session.start(START);
  await w.clock.settle();

  await setRobin($, { sessionId: "s1", streak: 2, lost: true, lastVerdict: "miss", lastLang: "es", lastWords: 20, lastEn: 0, lastEs: 5, lastTurnId: "t1", updatedAt: NOW });
  await completeTurn($, "t1");
  // Initial submit after 50 + 150 ms.
  await w.clock.advance(250);
  await w.clock.settle();
  expect(w.submits).toHaveLength(1);
  // First backoff retry after 1 s.
  await w.clock.advance(1_000);
  await w.clock.settle();
  expect(w.submits).toHaveLength(2);
  // Second backoff retry after 5 s -> exhausts retries -> toast + notify naming the file.
  await w.clock.advance(5_000);
  await w.clock.settle();
  expect(w.submits).toHaveLength(3);
  expect(w.toasts.some((t) => t.includes(HANDOFF_FILE))).toBe(true);
  expect(w.notifies.some((n) => n.includes(HANDOFF_FILE))).toBe(true);
});

test("Outcome B fallback renders AbovePrompt banner with Descartar only (no compact button) and auto-resumes after user /clear", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { clearBehavior: "throw" });
  await $.session.start(START);
  await w.clock.settle();

  await setRobin($, { sessionId: "s1", streak: 2, lost: true, lastVerdict: "miss", lastLang: "es", lastWords: 20, lastEn: 0, lastEs: 5, lastTurnId: "t1", updatedAt: NOW });
  await completeTurn($, "t1");
  await w.clock.advance(250);
  await w.clock.settle();

  expect(w.fills).toEqual(["/clear"]);
  const above = await $.ui.mount(BAND);
  expect(await above.find({ text: "Handoff listo" })).toBeDefined();
  expect(await above.find({ type: "Button", text: "Descartar" })).toBeDefined();
  expect(await above.find({ type: "Button", text: /Compactar/ })).toBeUndefined();

  // User runs /clear manually -> mod auto-resumes in s2.
  await w.triggerManualClear($);
  await w.clock.advance(250);
  await w.clock.settle();
  expect(w.sessionId()).toBe("s2");
  expect(w.submits).toHaveLength(1);
  expect(w.submits[0]).toContain(HANDOFF_FILE);

  // Circuit breaker: a later handoff in the same process skips $.command.run("clear") entirely.
  await w.clock.advance(125_000);
  await completeTurn($, "t2");
  await completeTurn($, "t3");
  await setRobin($, { sessionId: "s2", streak: 2, lost: true, lastVerdict: "miss", lastLang: "es", lastWords: 20, lastEn: 0, lastEs: 5, lastTurnId: "t4", updatedAt: NOW + 126_000 });
  await completeTurn($, "t4");
  await w.clock.advance(250);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(1);
  expect(w.fills).toEqual(["/clear", "/clear"]);
});
