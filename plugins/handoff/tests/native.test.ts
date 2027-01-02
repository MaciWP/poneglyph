import { test, expect, mock, type Engine, type Plugin } from "claude-code/testing";
import type { On } from "claude-code";

const NOW = Date.parse("2026-12-10T14:00:00Z");
const START = { cwd: "/work/project", surface: "terminal" as const, isInteractive: true };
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

// An inline sibling plugin that stands in for Workboard inside the real Claude Code test engine.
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

const SIBLINGS = [MOCK_WORKBOARD] as const;

type WorldOpts = {
  clearBehavior?: "ok" | "throw" | "noop";
  forkAnswer?: string | null;
  submitDrops?: number;
  dropReason?: string;
  draft?: string;
  fillBehavior?: "refuse" | "rewrite";
  agents?: string[];
  agentError?: boolean;
  git?: "unborn" | "detached" | "missing";
  io?: "archive" | "corrupt" | "log";
  echoSubmits?: boolean;
  clockFault?: boolean;
  renameFault?: boolean;
  /** What happens while the session takes its "(traspasada)" name. */
  duringHandedRename?: "draft" | "leave";
  /** `/reload-plugins` is refused (hot reloading turned off). */
  reloadFault?: boolean;
  /** The version the plugin registry lists beside the running copy; absent, no registry. */
  installed?: string;
  privateFault?: "dir" | "collision" | "write" | "rename" | "chmod";
  firstArchiveFault?: "exit" | "reject" | "missing";
  compactWindow?: number;
  /** Boundary rows already in the transcript when the session starts (a resumed session). */
  priorBoundaries?: number;
  /** model.fork answers only when the test calls releaseFork(). */
  holdFork?: boolean;

  /** The person leaves the session during evaluation, verification or the resume. */
  leaveDuring?: { at: "scan" | "verify" | "id-after-verify" | "read-resume"; how: "clear" | "silent-resume" };
};

// The names given to live sessions, without the one each handed-off session is left with.
const names = (w: { commands: string[] }) => w.commands.filter((c) => c.startsWith("rename") && !c.endsWith("(traspasada)"));

const TRANSCRIPT_DIR = "/home/me/.claude/projects/-work-project";
const boundaryRow = (uuid: string) => JSON.stringify({ type: "system", subtype: "compact_boundary", uuid, compactMetadata: { trigger: "auto" } });
const toBase64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));

function world(testEngine: Engine, on: On, opts: WorldOpts = {}) {
  const clock = mock.clock(on, { now: NOW });
  mock.env(on, { HOME: "/home/me" });
  let sessionId = "s1";
  let clearedDuring = false;
  let idArmed = false;
  const clearOnce = async (at: NonNullable<WorldOpts["leaveDuring"]>["at"]) => {
    if (opts.leaveDuring?.at !== at || clearedDuring) return;
    clearedDuring = true;
    const oldId = sessionId;
    if (opts.leaveDuring.how === "silent-resume") {
      sessionId = "s7";
      return;
    }
    sessionId = `s${Number(sessionId.slice(1)) + 1}`;
    await testEngine.session.end({ reason: "clear", sessionId: oldId, resume: { id: oldId } } as never);
  };
  const store = new Map<string, unknown>();
  on("store.get", (_, e) => ({ value: store.get(e.key) }));
  on("store.set", (_, e) => {
    store.set(e.key, e.value);
    return { value: undefined };
  });
  on("store.delete", (_, e) => (store.delete(e.key), { value: undefined }));
  on("store.keys", () => ({ value: [...store.keys()] }));
  // What the host keeps for the session across a reload of the mod's code.
  let hostMemory: unknown;
  on("state.get", () => ({ value: { value: hostMemory, version: 1 } as never }));
  on("state.set", (_, e) => {
    hostMemory = JSON.parse(JSON.stringify(e.value));
    return { value: { isSet: true, version: 2 } };
  });
  let draft = opts.draft ?? "";
  let dropsLeft = opts.submitDrops ?? 0;
  let clearCalls = 0;
  const agents = [...(opts.agents ?? [])];
  const written = new Map<string, string>();
  const chmods: string[] = [];
  const submits: string[] = [];
  const commands: string[] = [];
  const fills: string[] = [];
  const toasts: string[] = [];
  const notifies: string[] = [];
  let forkCalls = 0;
  let releaseFork = () => {};
  const forkGate = new Promise<void>((resolve) => (releaseFork = resolve));
  // Successful bytes reads left before the next one rejects; -1 never rejects.
  let bytesReadsBeforeFail = -1;
  // The session whose transcript session.info reports, when it lags behind session.id.
  let infoSessionId: string | null = null;
  const transcripts = new Map<string, string>();
  const transcriptPath = () => `${TRANSCRIPT_DIR}/${sessionId}.jsonl`;
  const appendRaw = (text: string) => transcripts.set(transcriptPath(), (transcripts.get(transcriptPath()) ?? "") + text);
  const appendTranscript = (row: string) => appendRaw(`${row}\n`);
  for (let i = 0; i < (opts.priorBoundaries ?? 0); i++) appendTranscript(boundaryRow(`old-${i}`));

  on("session.start", (_, e) => ({ cwd: e.cwd }));
  on("session.attach", (_, e) => ({ clientId: e.clientId }));
  on("session.end", (_, e) => {
    draft = "";
    return { sessionId: e.sessionId };
  });
  on("session.id", async () => {
    if (!idArmed) return { value: sessionId };
    // The clear lands while this call is out: it still answers the old id.
    idArmed = false;
    const oldId = sessionId;
    await clearOnce("id-after-verify");
    return { value: oldId };
  });
  on("session.root", () => ({ value: "/work/project" }));
  on("session.cwd", () => ({ value: "/work/project" }));
  on("session.model", () => ({ value: "claude-opus-5-5" }));
  on("session.messages", () => ({
    value: [
      { role: "user" as const, text: "Implement feature X", toolUses: [] },
      // A dropped submit that still landed: the session holds the message.
      ...(opts.echoSubmits ? submits.map((text) => ({ role: "user" as const, text, toolUses: [] })) : []),
    ],
  }));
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
  on("agent.list", () => {
    if (opts.agentError) throw new Error("list unavailable");
    return { value: agents.map((status, i) => ({ id: `a${i}`, description: "sub", status })) as never };
  });
  on("prompt.read", () => ({ value: { text: draft, cursor: draft.length } }));
  on("prompt.fill", (_, e) => {
    fills.push(e.text);
    if (opts.fillBehavior === "refuse") return { isFilled: false };
    draft = opts.fillBehavior === "rewrite" ? "new draft" : e.text;
    return { isFilled: true, text: draft, cursor: draft.length };
  });
  on("prompt.submit", (_, e) => {
    if (e.origin.kind === "plugin") {
      submits.push(e.text);
      if (dropsLeft > 0) {
        dropsLeft--;
        return { drop: opts.dropReason ?? "busy TOKEN=private-value" };
      }
    }
    return { text: e.text };
  });
  on("classic.Stop", () => ({}));
  on("turn.start", (_, e) => ({ turnId: e.turnId }));
  on("turn.complete", (_, e) => ({ text: e.answer }));
  on("tool.call", (_, e) => {
    const call = e as unknown as { tool: string; command?: string };
    if (call.tool === "Bash" && call.command === "bg-job") {
      return { result: { backgroundTaskId: "bg-1" } };
    }
    if (call.tool === "Bash" && call.command === "bg-two") return { result: { backgroundTaskId: "bg-2" } };
    if (call.tool === "Bash" && call.command?.startsWith("bad")) return { result: "exit 2", isError: true };
    if (call.tool === "Monitor" || call.tool === "Workflow") return { result: { taskId: "watch" } };
    if (call.tool === "TaskStop") return { result: { task_id: "watch" } };
    if (call.tool === "ScheduleWakeup") return { result: { stopped: Boolean((e as { stop?: boolean }).stop) } };
    return { result: "ok" };
  });
  const prompts: string[] = [];
  on("model.fork", async (_, e) => {
    prompts.push(e.prompt);
    forkCalls++;
    if (opts.holdFork) await forkGate;
    if (opts.forkAnswer === null) return { value: { isAnswered: false as const, reason: "api-error" as const, error: "overload" } as never };
    return { value: { isAnswered: true as const, effort: "medium", text: opts.forkAnswer ?? VALID_SEMANTIC, usage: { input_tokens: 10, output_tokens: 50, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 } } as never };
  });
  on("command.run", async (_, e) => {
    commands.push(`${e.command} ${e.args}`.trim());
    if (e.command === "rename" && opts.renameFault) throw new Error("unknown command: rename");
    if (e.command === "reload-plugins" && opts.reloadFault) throw new Error("hot-reloading is off in this session");
    if (e.command === "rename" && e.args.endsWith("(traspasada)")) {
      if (opts.duringHandedRename === "draft") draft = "espera, una cosa más";
      if (opts.duringHandedRename === "leave") sessionId = "s7";
      opts.duringHandedRename = undefined;
    }
    if (e.command !== "clear") return { text: "" };
    clearCalls++;
    if (opts.clearBehavior === "throw") throw new Error("unknown command: clear");
    if (opts.clearBehavior === "noop") return { text: "" };
    const oldId = sessionId;
    sessionId = `s${Number(sessionId.slice(1)) + 1}`;
    await testEngine.session.end({ reason: "clear", sessionId: oldId, resume: { id: oldId } } as never);
    return { text: "cleared" };
  });
  on("session.info", () => ({ value: { transcriptPath: `${TRANSCRIPT_DIR}/${infoSessionId ?? sessionId}.jsonl` } as never }));
  on("fs.exists", async (_, e) => {
    return { value: written.has(e.path) || transcripts.has(e.path) };
  });
  // The running copy's root is wherever the mod reads its own manifest from.
  let pluginRoot = "";
  let manifestVersion = "0.2.10";
  on("fs.stat", async (_, e) => {
    await clearOnce("scan");
    if (huge) return { value: { kind: "file" as const, size: huge.size, mtimeMs: NOW } as never };
    const text = transcripts.get(e.path);
    if (text === undefined) throw new Error(`ENOENT: ${e.path}`);
    return { value: { kind: "file" as const, size: new TextEncoder().encode(text).length, mtimeMs: NOW } as never };
  });
  // A transcript too big to hold: `text` sits at byte `at`, and each read ends a line.
  let huge: { size: number; at: number; text: string } | null = null;
  const blank = new Map<string, string>();
  const hugeChunk = (length: number, text: string) => {
    const key = `${length}:${text}`;
    if (!blank.has(key)) blank.set(key, btoa(`${text}${" ".repeat(length - text.length - 1)}\n`));
    return blank.get(key)!;
  };
  const docReads: string[] = [];
  on("fs.read", async (_, e) => {
    if (e.path.endsWith(".md")) {
      docReads.push(e.path);
      if (opts.leaveDuring?.at === "id-after-verify" && !clearedDuring) idArmed = true;
      await clearOnce(sessionId === "s1" ? "verify" : "read-resume");
    }
    if (e.as === "bytes") {
      if (bytesReadsBeforeFail === 0) {
        bytesReadsBeforeFail = -1;
        throw new Error("EIO: simulated read failure");
      }
      if (bytesReadsBeforeFail > 0) bytesReadsBeforeFail--;
      if (huge) {
        const [start, length] = [e.offset ?? 0, e.length ?? 0];
        const here = start <= huge.at && huge.at < start + length;
        return { value: { base64: here ? hugeChunk(length, huge.text) : hugeChunk(length, "") } as never };
      }
      const bytes = new TextEncoder().encode(transcripts.get(e.path) ?? "");
      const from = e.offset ?? 0;
      return { value: { base64: toBase64(bytes.subarray(from, from + (e.length ?? bytes.length))) } as never };
    }
    if (e.path.endsWith("/.claude-plugin/plugin.json")) {
      pluginRoot = e.path.slice(0, -"/.claude-plugin/plugin.json".length);
      return { value: JSON.stringify({ name: "handoff", version: manifestVersion }) };
    }
    if (e.path === REGISTRY && opts.installed !== undefined) {
      const installPath = opts.installed === "0.2.10" ? pluginRoot : `${pluginRoot.replace(/\/[^/]+$/, "")}/${opts.installed}`;
      return { value: JSON.stringify({ version: 2, plugins: { "handoff@poneglyph": [{ scope: "user", installPath, version: opts.installed }] } }) };
    }
    if (!written.has(e.path)) throw new Error("ENOENT");
    return { value: written.get(e.path)! };
  });
  const archiveWrites: string[] = [];
  const processInputs: string[] = [];
  const refused: string[] = [];
  const nativeWrites: string[] = [];
  const renames: string[] = [];
  const prepared = new Set<string>();
  const destination = (name: string) => name.split(".tmp-")[0]!;
  const kindOf = (target: string) => target.endsWith(".jsonl") ? "log" : "archive";
  on("fs.write", (_, e) => {
    const target = destination(e.path);
    nativeWrites.push(e.path);
    if (!prepared.has(target)) throw new Error("unprepared directory");
    if (kindOf(target) === "archive") {
      archiveWrites.push(e.text);
      if (opts.privateFault === "write") throw new Error("native write refused");
      if (opts.privateFault === "collision") written.set(e.path, "another writer");
    }
    if (e.ifVersion === 0 && written.has(e.path)) return { value: { isSet: false, version: 1 } };
    written.set(e.path, e.text);
    return { value: e.ifVersion === undefined ? undefined : { isSet: true, version: 2 } };
  });
  on("fs.rename", (_, e) => {
    const kind = kindOf(e.to);
    const text = written.get(e.from);
    if (text === undefined || destination(e.from) !== e.to) throw new Error("invalid rename");
    if (kind === "archive" && opts.privateFault === "rename") throw new Error("native rename refused");
    written.delete(e.from);
    renames.push(e.to);
    if (kind === "archive" && opts.firstArchiveFault === "missing" && archiveWrites.length === 1) return { value: undefined };
    written.set(e.to, kind === "archive" && opts.io === "corrupt" ? text.slice(0, 10) : text);
    return { value: undefined };
  });
  on("fs.remove", (_, e) => {
    written.delete(e.path);
    return { value: undefined };
  });
  on("fs.list", () => ({ value: [...written.keys()].map((path) => ({ kind: "file" as const, size: 1, mtimeMs: NOW, isLink: false, name: path.split("/").pop()! })) }));
  const result = (exitCode: number, stdout = "", stderr = "") => ({ value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false } });
  on("process.run", (_, e) => {
    const argv = e.argv;
    const input = JSON.stringify(e);
    processInputs.push(input);
    // Reproduce the two policy refusals at the process boundary. Neither is
    // a child exit. A real Write to a cache file still goes through fs.write.
    const refusal = input.includes(".claude/settings.json") ? SETTINGS_REFUSAL : input.includes(EXAMPLE_COMMAND) ? BASH_REFUSAL : "";
    if (refusal) {
      refused.push(refusal);
      throw new Error(refusal);
    }
    const target = destination(argv.at(-1)!);
    const kind = kindOf(target);
    if (argv[0] === "/bin/sh" && argv[1] === "-c") {
      if (opts.privateFault === "dir") return result(1, "", "directory not private");
      if (argv.at(-2) !== CACHE || !argv[2]?.includes("chmod 700")) return result(1);
      prepared.add(target);
      return result(0);
    }
    if (argv[0] === "chmod" && argv[1] === "600") {
      if (kind === "archive" && archiveWrites.length === 1) {
        if (opts.firstArchiveFault === "exit") return result(75, "unused", "chmod: TOKEN=private-value " + "x".repeat(220));
        if (opts.firstArchiveFault === "reject") throw new Error("cannot start chmod");
      }
      if (opts.io === kind || opts.privateFault === "chmod") return result(1, "", "write failed");
      chmods.push(target);
      return result(0);
    }
    if (argv[0] === "date") return opts.clockFault ? result(1) : result(0, "10/12 15:00\n");
    if (argv[0] === "git") {
      if (opts.git === "missing") return result(128);
      if (argv.includes("symbolic-ref")) return opts.git === "detached" ? result(1) : result(0, "feat/handoff\n");
      if (argv.includes("rev-parse")) return opts.git === "unborn" ? result(argv.includes("--quiet") ? 1 : 128) : result(0, "abc1234\n");
      if (argv.includes("status")) return result(0, argv.includes("--untracked-files=all") ? " M src/app.ts\n?? sub/new.ts\n" : " M src/app.ts\n?? sub/\n");
    }
    return result(0);
  });
  on("ui.toast", (_, e) => {
    toasts.push(e.text);
    return { value: undefined };
  });
  on("ui.notify", (_, e) => {
    notifies.push(e.text);
    return { value: { isSent: true as const, channel: "iterm2" as const } };
  });

  return {
    clock,
    written,
    archiveWrites,
    processInputs,
    refused,
    nativeWrites,
    renames,
    docReads,
    chmods,
    submits,
    commands,
    fills,
    toasts,
    notifies,
    prompts,
    agents,
    forkCalls: () => forkCalls,
    storedKeys: () => [...store.keys()],
    stored: (key: string) => store.get(key),
    /** A value already in the store when the mod loads (one a previous copy left). */
    seed: (key: string, value: unknown) => store.set(key, value),
    hugeTranscript: (size: number, at: number, text: string) => (huge = { size, at, text }),
    hostMemory: () => hostMemory as Record<string, unknown> | null | undefined,
    seedHostMemory: (value: unknown) => (hostMemory = value),
    clearCalls: () => clearCalls,
    sessionId: () => sessionId,
    install: (version: string) => {
      opts.installed = version;
    },
    /** A directory marketplace: the checkout this copy runs from moves to another version. */
    checkout: (version: string) => {
      manifestVersion = version;
    },
    draft: () => draft,
    setDraft: (d: string) => (draft = d),
    // The TUI puts a dropped submission back after the hook chain returns.
    // A hook that drops before next() never reaches the world's prompt.submit.
    submitUser: async (text: string, command?: { name: string; args: string }, kind: "composer" | "bridge" = "composer") => {
      const result = await testEngine.prompt.submit({ text, command, origin: { kind }, wait: false });
      if (kind === "composer") draft = result.drop ? text : "";
      return result;
    },
    /** Two compactions in the current session: the plainest reason for a handoff. */
    hitLimit: () => ["l1", "l2"].forEach((id) => appendTranscript(boundaryRow(`${sessionId}-${id}`))),
    compactInTranscript: (uuid: string) => appendTranscript(boundaryRow(uuid)),
    appendTranscript,
    appendRaw,
    releaseFork: () => releaseFork(),
    failBytesReadAfter: (ok: number) => (bytesReadsBeforeFail = ok),
    lagInfoAt: (id: string | null) => (infoSessionId = id),
    /** /resume as Claude Code reports it: session.end with reason "resume", then the new id. */
    resumeWithEnd: async ($: { session: { end: (e: never) => Promise<unknown> } }, id: string, priorBoundaries: number) => {
      const oldId = sessionId;
      sessionId = id;
      for (let i = 0; i < priorBoundaries; i++) appendTranscript(boundaryRow(`${id}-old-${i}`));
      await $.session.end({ reason: "resume", sessionId: oldId, resume: { id: oldId } } as never);
    },
    /** /resume into another session with no session.end reaching the mod. */
    resumeTo: (id: string, priorBoundaries: number) => {
      sessionId = id;
      for (let i = 0; i < priorBoundaries; i++) appendTranscript(boundaryRow(`${id}-old-${i}`));
    },
    triggerManualClear: async ($: { session: { end: (e: never) => Promise<unknown> } }) => {
      const oldId = sessionId;
      sessionId = `s${Number(sessionId.slice(1)) + 1}`;
      await $.session.end({ reason: "clear", sessionId: oldId, resume: { id: oldId } } as never);
    },
  };
}

const completeTurn = ($: { turn: { complete: (e: never) => Promise<unknown> } }, turnId = "t1") =>
  $.turn.complete({ answer: "Listo.\n\nROBIN: hecho.", durationMs: 10, isAborted: false, turnId, reason: "answer" } as never);

const startTurn = ($: Engine, turnId: string) => $.turn.start({ turnId } as never);

const fromMod = ($: Engine, name: string, text: string) => $.prompt.submit({ text, origin: { kind: "plugin", name }, wait: false } as never);

const setWorkboard = ($: { command: { run: (e: never) => Promise<unknown> } }, snap: object) =>
  $.command.run({ command: "set-workboard", args: JSON.stringify(snap) } as never);

const CACHE = "/home/me/.cache/poneglyph/handoff";
const REGISTRY = "/home/me/.claude/plugins/installed_plugins.json";
// Written by the manual handoff skill, and by this mod before 0.2.9: never by it now, never pruned.
const LEGACY_SHARED = `${CACHE}/work-project/handoff.md`;
const EXAMPLE_COMMAND = "python3 /work/project/example.py";
const SETTINGS_REFUSAL = "handoff: $.process.run: a Claude Code settings file is not for plugins outside policy to write; read settings with $.settings.read";
const BASH_REFUSAL = "handoff: $.process.run: this repeats a Bash call that is not allowed; serve an allowed call at tool.run";

const archiveOf = (w: { written: Map<string, string> }, id = "s1") =>
  [...w.written.keys()].find((key) => key.endsWith(`-${id}.md`)) ?? "missing archive";
// The newest handoff document, whichever session wrote it.
const docOf = (w: { written: Map<string, string> }) =>
  w.written.get([...w.written.keys()].filter((key) => /\/\d{4}-[^/]+\.md$/.test(key)).at(-1) ?? "");

test("after the first compaction, a context 70% full hands off: redacts secrets, writes 0600, clears and resumes", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { compactWindow: 300_000 });
  await $.session.start(START);
  await w.clock.settle();
  w.compactInTranscript("c1");
  await $.tool.call({ tool: "Edit", file_path: "src/app.ts" } as never);
  const fill = (tokens: number) => $.session.measure({ context: { window: 1_000_000, tokens, percent: tokens / 10_000 }, rateLimits: [], changed: ["context"] });
  await fill(204_000);
  await completeTurn($, "t1");
  await w.clock.advance(2_250);
  await w.clock.settle();
  expect(w.forkCalls()).toBe(0);

  await fill(210_000);
  await completeTurn($, "t2");
  await w.clock.advance(2_250);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(1);
  expect(w.sessionId()).toBe("s2");
  expect(w.chmods).toContain(archiveOf(w));
  const doc = docOf(w) ?? "";
  expect(doc).toContain('trigger: "pre-compact"');
  expect(doc).toContain("## Goal");
  expect(doc).toContain("## Workboard plan");
  expect(doc).toContain("src/app.ts");
  expect(doc).not.toContain("sk-ant-api03");
  expect(w.submits).toHaveLength(1);
  expect(w.submits[0]).toContain(archiveOf(w));
});

test("a turn that starts half a second after the last one gets no draft written over it", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await w.clock.settle();
  w.hitLimit();
  await startTurn($, "t1");
  await completeTurn($, "t1");
  await w.clock.advance(500);
  await startTurn($, "t2");
  await w.clock.advance(3_000);
  await w.clock.settle();
  expect(w.forkCalls()).toBe(0);
  await completeTurn($, "t2");
  await w.clock.advance(1_900);
  await w.clock.settle();
  expect(w.forkCalls()).toBe(0);
  await w.clock.advance(400);
  await w.clock.settle();
  expect(w.forkCalls()).toBe(1);
  expect(w.clearCalls()).toBe(1);
});

test("a finished plan is still handed off when the turn that followed at once is aborted", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await setWorkboard($, plan("Export", true, 1));
  await startTurn($, "t1");
  await completeTurn($, "t1");
  await w.clock.advance(500);
  await startTurn($, "t2");
  await w.clock.advance(2_000);
  await $.turn.complete({ answer: "", durationMs: 1, isAborted: true, turnId: "t2", reason: "aborted" });
  await w.clock.advance(15_000);
  await w.clock.settle();
  expect(docOf(w)).toContain('trigger: "workboard-plan-end"');
});

test("a courier message is handed back while the document is written and until the resume is sent", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { holdFork: true });
  await $.session.start(START);
  expect((await fromMod($, "courier", "before")).drop).toBeUndefined();
  await w.submitUser("/handoff");
  await w.clock.advance(100);
  expect(w.forkCalls()).toBe(1);
  expect((await fromMod($, "courier", "while writing")).drop).toBe("Handoff en curso.");
  // Another mod may not send a dropped prompt again: its own always goes through.
  expect((await fromMod($, "other", "from another mod")).drop).toBeUndefined();
  w.releaseFork();
  await w.clock.settle();
  await w.clock.advance(50);
  expect(w.clearCalls()).toBe(1);
  expect((await fromMod($, "courier", "just after the clear")).drop).toBe("Handoff en curso.");
  await w.clock.advance(250);
  await w.clock.settle();
  expect((await fromMod($, "courier", "after the resume")).drop).toBeUndefined();
  expect(w.submits.map((text) => text.split(" ")[0])).toEqual(["before", "from", "Retomando", "after"]);
});

test("a chain has no cap: the fourth automatic handoff in a row still clears and resumes", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await w.clock.settle();
  for (let n = 1; n <= 4; n++) {
    w.hitLimit();
    for (const turn of ["a", "b", "c"]) {
      await startTurn($, `${n}${turn}`);
      await completeTurn($, `${n}${turn}`);
      await w.clock.advance(2_250);
      await w.clock.settle();
      if (n === 1) break;
    }
    await w.clock.advance(135_000);
    await w.clock.settle();
    expect(w.submits).toHaveLength(n);
  }
  expect(w.sessionId()).toBe("s5");
  expect(w.fills).toEqual([]);
});

test("compactions only the transcript records trigger the handoff, counting from activation, without a new prompt", { plugins: SIBLINGS }, async ($, on) => {
  // A resumed session: three compactions happened before the mod began watching.
  const w = world($, on, { priorBoundaries: 3 });
  await $.session.start(START);
  await w.clock.settle();

  // Compaction #1 lands during the first turn, before any evaluation has read the transcript.
  w.compactInTranscript("c1");
  w.appendTranscript(JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", input: { subtype: "compact_boundary" } }] } }));
  await completeTurn($, "t1");
  await w.clock.advance(2_250);
  await w.clock.settle();
  expect(w.forkCalls()).toBe(0);

  // Compaction #2 is a manual /compact between turns: no turn completes after it.
  w.compactInTranscript("c2");
  await w.clock.advance(15_000);
  await w.clock.settle();
  expect(w.forkCalls()).toBe(1);
  expect(w.clearCalls()).toBe(1);
  const log = [...w.written.entries()].find(([k]) => k.endsWith("/s1.jsonl"))?.[1] ?? "";
  expect(log).toContain('"ev":"compaction","n":1');
  expect(log).toContain('"ev":"compaction","n":2');
  expect(log).not.toContain('"n":3');
  expect(log).toContain('"ev":"armed","reasons":["compact-limit"],"compactions":2');
  expect(log).toContain('"mode":"auto-clear","via":"fork","reasons":["compact-limit"]');
  expect(log).toMatch(/"mode":"auto-clear"[^\n]*"compactions":2/);
});

const logOf = (w: { written: Map<string, string> }, id: string) =>
  [...w.written.entries()].find(([k]) => k.endsWith(`/${id}.jsonl`))?.[1] ?? "";

for (const prompt of [
  { text: "/handoff", command: { name: "handoff", args: "" } },
  { text: "/handoff" },
  { text: "haz un handoff" },
  { text: "prepara el traspaso" },
  { text: "do a handoff" },
]) test(`explicit request ${JSON.stringify(prompt)} bypasses cooldown without a skill turn`, { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await w.triggerManualClear($);
  const kind = prompt.text === "do a handoff" ? "bridge" : "composer";
  const result = await w.submitUser(prompt.text, prompt.command, kind);
  expect(result.drop).toContain("Handoff");
  expect(w.clearCalls()).toBe(0);
  await w.clock.advance(350);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(1);
  expect(w.fills).toEqual(kind === "composer" ? [""] : []);
  expect(docOf(w)).toContain('trigger: "user-request"');
  expect(logOf(w, "s2")).toContain('"ev":"armed","reasons":["user-request"]');
  expect(logOf(w, "s2")).toContain(`"ev":"requested","via":"${kind}"`);
  expect(w.submits).toHaveLength(1);
  expect(w.submits[0]).toContain(archiveOf(w, "s2"));
});

test("the TUI restores /handoff on drop and the request runs without another keystroke", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await w.submitUser("/handoff", { name: "handoff", args: "" });
  expect(w.draft()).toBe("/handoff");
  await w.clock.advance(350);
  await w.clock.settle();
  expect(logOf(w, "s1")).not.toContain('"why":"draft"');
  expect(w.fills).toEqual([""]);
  expect(w.clearCalls()).toBe(1);
  expect(w.submits).toHaveLength(1);
});

test("an edited draft survives even if it is itself another handoff phrase", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await w.submitUser("/handoff");
  w.setDraft("haz un handoff");
  await w.clock.advance(250);
  await w.clock.settle();
  expect(logOf(w, "s1")).toContain('"why":"draft"');
  expect(w.draft()).toBe("haz un handoff");
  w.setDraft("/handoff");
  await w.clock.advance(15_000);
  await w.clock.settle();
  expect(w.draft()).toBe("/handoff");
  expect(w.fills).toEqual([]);
  expect(w.forkCalls()).toBe(0);
});

test("a bridge request never owns a matching local draft", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { draft: "/handoff" });
  await $.session.start(START);
  await w.submitUser("/handoff", undefined, "bridge");
  await w.clock.advance(250);
  await w.clock.settle();
  expect(logOf(w, "s1")).toContain('"why":"draft"');
  expect(w.draft()).toBe("/handoff");
  expect(w.fills).toEqual([]);
  expect(w.forkCalls()).toBe(0);
});

for (const fillBehavior of ["refuse", "rewrite"] as const) test(`composer clear keeps the handoff deferred on ${fillBehavior}`, { plugins: SIBLINGS }, async ($, on) => {
  const opts: WorldOpts = { fillBehavior };
  const w = world($, on, opts);
  await $.session.start(START);
  await w.submitUser("haz un handoff");
  await w.clock.advance(250);
  await w.clock.settle();
  expect(w.fills).toEqual([""]);
  expect(w.draft()).toBe(fillBehavior === "refuse" ? "haz un handoff" : "new draft");
  expect(w.forkCalls()).toBe(0);
  expect(logOf(w, "s1")).toContain('"why":"draft"');
  // Once a dialog closes, only the refused write can be retried.
  opts.fillBehavior = undefined;
  await w.clock.advance(15_250);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(fillBehavior === "refuse" ? 1 : 0);
});

test("manual paths, discussion, attachments, meta and non-user requests pass through", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  for (const prompt of [
    { text: "/handoff notes.md", command: { name: "handoff", args: "notes.md" } },
    { text: "No hagas un handoff" },
    { text: "¿Qué hace /handoff?" },
    { text: "Ejemplo: haz un handoff" },
    { isMeta: true },
    { attachments: [{}] },
    { origin: { kind: "peer" } },
    { origin: { kind: "plugin", name: "other" } },
  ]) {
    const r = await $.prompt.submit({ text: "haz un handoff", origin: { kind: "composer" }, ...prompt } as never);
    expect(r.drop).toBeUndefined();
  }
  await completeTurn($);
  await w.clock.advance(2_500);
  await w.clock.settle();
  expect(w.forkCalls()).toBe(0);
});

test("repeating a request during writing or manual clear keeps the same document", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { holdFork: true, clearBehavior: "noop" });
  await $.session.start(START);
  const request = () => w.submitUser("/handoff");
  await request();
  await w.clock.advance(250);
  expect((await request()).drop).toContain("en curso");
  w.releaseFork();
  await w.clock.advance(250);
  await w.clock.settle();
  expect((await request()).drop).toContain("/clear");
  await w.clock.advance(250);
  await w.clock.settle();
  expect(w.forkCalls()).toBe(1);
  expect(w.clearCalls()).toBe(1);
  await w.triggerManualClear($);
  await w.clock.advance(300);
  await w.clock.settle();
  expect(w.submits).toHaveLength(1);
});

test("explicit requests coalesce behind the idle gate and cannot follow a /resume", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  w.resumeTo("s7", 0);
  const request = () => w.submitUser("/handoff");
  await request();
  await request();
  w.setDraft("typing");
  await w.clock.advance(250);
  await w.clock.settle();
  expect(w.forkCalls()).toBe(0);
  expect(logOf(w, "s7")).toContain('"why":"draft"');
  w.setDraft("");
  await w.clock.advance(15_250);
  await w.clock.settle();
  expect(w.forkCalls()).toBe(1);
  await request();
  await w.resumeWithEnd($, "s9", 0);
  await w.clock.advance(500);
  await w.clock.settle();
  expect(w.forkCalls()).toBe(1);
});

test("a writer that never answers is cut after three minutes, and the request is not repeated", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { holdFork: true });
  await $.session.start(START);
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  expect(w.forkCalls()).toBe(1);
  await w.clock.advance(180_000);
  await w.clock.settle();
  expect(logOf(w, "s1")).toContain('"ev":"writer-end"');
  expect(logOf(w, "s1")).toContain('"error":"timeout"');
  expect(w.toasts.some((t) => t.includes("Handoff abortado"))).toBe(true);
  // A late answer from the cut fork changes nothing.
  w.releaseFork();
  await completeTurn($, "t1");
  await w.clock.advance(15_000);
  await w.clock.settle();
  expect(w.forkCalls()).toBe(1);
  expect(w.clearCalls()).toBe(0);
});

for (const leave of ["clear", "resume"] as const) test(`a /${leave} while the writer runs aborts the stale handoff: no file, no clear, no resume`, { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { holdFork: true });
  await $.session.start(START);
  await w.clock.settle();
  w.hitLimit();
  await completeTurn($, "t1");
  await w.clock.advance(2_250);
  expect(w.forkCalls()).toBe(1);

  // The person leaves the session while the writer is still out, then the writer answers.
  if (leave === "clear") await w.triggerManualClear($);
  else w.resumeTo("s7", 0);
  // The new session is followed before the writer answers: A's rows still go to A's log.
  await w.clock.advance(100);
  w.releaseFork();
  await w.clock.advance(250);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(0);
  expect(w.fills).toEqual([]);
  expect(w.submits).toEqual([]);
  expect(archiveOf(w)).toBe("missing archive");
  expect(logOf(w, "s1")).toContain('"ev":"writer-end"');
  expect(logOf(w, "s1")).toContain('"ev":"abort","why":"session-changed"');
});

for (const leaveDuring of [
  { at: "verify", how: "clear" },
  { at: "verify", how: "silent-resume" },
  { at: "id-after-verify", how: "clear" },
] as const) {
  test(`a ${leaveDuring.how} while the ${leaveDuring.at} step runs aborts the handoff: no clear, no resume`, { plugins: SIBLINGS }, async ($, on) => {
    const w = world($, on, { leaveDuring });
    await $.session.start(START);
    await w.clock.settle();
    w.hitLimit();
    await completeTurn($, "t1");
    await w.clock.advance(2_250);
    await w.clock.settle();
    expect(w.sessionId()).not.toBe("s1");
    expect(w.clearCalls()).toBe(0);
    expect(w.submits).toEqual([]);
    expect(logOf(w, "s1")).toContain('"ev":"abort","why":"session-changed","stage":"clear"');
  });
}

for (const resume of ["event", "silent"] as const) test(`a /clear followed by a ${resume} /resume reads the resumed session from where its file stood`, { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await w.clock.settle();
  await w.triggerManualClear($);
  await w.clock.advance(100);
  // Session s7 already holds two compactions; no poll ran in between.
  if (resume === "event") await w.resumeWithEnd($, "s7", 2);
  else w.resumeTo("s7", 2);
  await w.clock.advance(15_000);
  await w.clock.settle();
  w.compactInTranscript("c1");
  await w.clock.advance(15_000);
  await w.clock.settle();
  const log = logOf(w, "s7");
  expect(log).toContain('"ev":"compaction","n":1');
  expect(log).not.toContain('"n":2');
});

test("a /resume during a turn keeps the turn busy: the handoff waits for the turn to end", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await w.clock.settle();
  w.resumeTo("s7", 0);
  await $.turn.start({ turnId: "t1" } as never);
  await w.clock.advance(15_000);
  await w.clock.settle();
  w.compactInTranscript("b1");
  w.compactInTranscript("b2");
  await w.clock.advance(15_000);
  await w.clock.settle();
  expect(w.forkCalls()).toBe(0);
  expect(logOf(w, "s7")).toContain('"ev":"follow"');
  await completeTurn($, "t1");
  await w.clock.advance(2_250);
  await w.clock.settle();
  expect(w.forkCalls()).toBe(1);
});

test("a count the poll saw during a turn that was then aborted is still evaluated once idle", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await w.clock.settle();
  await $.turn.start({ turnId: "t1" } as never);
  w.compactInTranscript("c1");
  w.compactInTranscript("c2");
  await w.clock.advance(15_000);
  await w.clock.settle();
  expect(w.forkCalls()).toBe(0);
  await $.turn.complete({ answer: "", durationMs: 10, isAborted: true, turnId: "t1", reason: "answer" } as never);
  await w.clock.advance(15_000);
  await w.clock.settle();
  expect(w.forkCalls()).toBe(1);
});

test("after a /clear the new transcript is read from its first byte, and a handoff held by the cooldown fires when it ends", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { priorBoundaries: 3 });
  await $.session.start(START);
  await w.clock.settle();

  // session.info still names the cleared session's file for a moment after the clear.
  w.lagInfoAt("s1");
  await w.triggerManualClear($);
  // Compaction #1 lands in the new session before its first scan.
  w.compactInTranscript("c1");
  await w.clock.advance(15_000);
  await w.clock.settle();
  w.lagInfoAt(null);
  await completeTurn($, "t1");
  await w.clock.advance(2_250);
  await w.clock.settle();
  await completeTurn($, "t2");
  await w.clock.advance(2_250);
  await w.clock.settle();
  w.compactInTranscript("c2");
  // Turn three reaches the limit inside the 120 s cooldown: nothing fires yet.
  await completeTurn($, "t3");
  await w.clock.advance(2_250);
  await w.clock.settle();
  expect(w.forkCalls()).toBe(0);
  const log = logOf(w, "s2");
  expect(log).toContain('"ev":"compaction","n":2');
  expect(log).not.toContain('"n":3');

  // No turn after the cooldown ends: the poll runs the handoff it held back.
  await w.clock.advance(120_000);
  await w.clock.settle();
  expect(w.forkCalls()).toBe(1);
  expect(w.clearCalls()).toBe(1);
  expect(logOf(w, "s2")).toContain('"ev":"cooldown-end"');
});

test("a /resume into another session counts that session's new compactions under its own id", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await w.clock.settle();
  await w.clock.advance(15_000);
  await w.clock.settle();

  // Session s7 already holds two compactions from before; no session.end reaches the mod.
  w.resumeTo("s7", 2);
  await w.clock.advance(15_000);
  await w.clock.settle();
  w.compactInTranscript("b1");
  w.compactInTranscript("b2");
  await w.clock.advance(15_000);
  await w.clock.settle();
  expect(w.forkCalls()).toBe(1);
  const log = logOf(w, "s7");
  expect(log).toContain('"ev":"compaction","n":2');
  expect(log).not.toContain('"n":3');
  expect(logOf(w, "s1")).not.toContain('"ev":"compaction"');
  // s1 never had a transcript file: that is no read error.
  expect(logOf(w, "s1")).not.toContain("scan-error");
});

test("a read that fails mid-scan keeps the compactions it had already read", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await w.clock.settle();

  // Compaction #1 plus the first half of the next row, then the second read fails.
  w.compactInTranscript("c1");
  w.appendRaw('{"type":"user","message":');
  w.failBytesReadAfter(1);
  await w.clock.advance(15_000);
  await w.clock.settle();
  let log = logOf(w, "s1");
  expect(log).toContain('"ev":"scan-error"');
  expect(log).toContain('"ev":"compaction","n":1');

  w.appendRaw('"hola"}\n');
  w.compactInTranscript("c2");
  await w.clock.advance(15_000);
  await w.clock.settle();
  log = logOf(w, "s1");
  expect(log).toContain('"ev":"scan-recovered"');
  expect(log).toContain('"ev":"compaction","n":2');
  expect(w.forkCalls()).toBe(1);
});

test("a writer that keeps failing logs why, gets one retry on the next turn, and then waits", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { forkAnswer: null });
  await $.session.start(START);
  await w.clock.settle();
  w.hitLimit();
  await w.clock.advance(15_000);
  await w.clock.settle();
  expect(w.forkCalls()).toBe(1);
  expect(logOf(w, "s1")).toContain('"error":"api-error: overload"');
  // The poll never retries: only a turn does.
  await w.clock.advance(45_000);
  await w.clock.settle();
  expect(w.forkCalls()).toBe(1);
  for (const turn of ["t1", "t2", "t3"]) {
    await completeTurn($, turn);
    await w.clock.advance(2_250);
    await w.clock.settle();
    expect(w.forkCalls()).toBe(2);
  }
  expect(w.clearCalls()).toBe(0);
  expect(w.toasts.some((t) => t.includes("Handoff abortado"))).toBe(true);
});

for (const resume of ["event", "silent"] as const) test(`a fallback handoff resumes only after a /clear of its own session, not after a ${resume} /resume and a /clear`, { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { clearBehavior: "noop" });
  await $.session.start(START);
  await w.clock.settle();
  w.hitLimit();
  await completeTurn($, "t1");
  await w.clock.advance(2_250);
  await w.clock.settle();
  expect(w.notifies.some((n) => n.includes(archiveOf(w)))).toBe(true);

  if (resume === "event") await w.resumeWithEnd($, "s7", 0);
  else w.resumeTo("s7", 0);
  await w.clock.advance(15_000);
  await w.clock.settle();
  await w.triggerManualClear($);
  await w.clock.advance(250);
  await w.clock.settle();
  expect(w.sessionId()).toBe("s8");
  expect(w.submits).toEqual([]);
});

test("a resume retry goes only to the session the clear opened", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { submitDrops: 3 });
  await $.session.start(START);
  await w.clock.settle();
  w.hitLimit();
  await completeTurn($, "t1");
  await w.clock.advance(2_250);
  await w.clock.settle();
  expect(w.submits).toHaveLength(1);
  // The person resumes another session before the 1 s retry.
  w.resumeTo("s7", 0);
  await w.clock.advance(6_500);
  await w.clock.settle();
  expect(w.submits).toHaveLength(1);
  expect(logOf(w, "s2")).toContain('"ev":"resume-dropped","why":"moved"');
});

test("after a handoff, three turns and two minutes pass before the next one", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await w.clock.settle();

  w.hitLimit();
  await completeTurn($, "t1");
  await w.clock.advance(2_250);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(1);
  expect(w.sessionId()).toBe("s2");

  // Immediately after /clear (within cooldown), even a session over the limit cannot loop.
  w.hitLimit();
  await completeTurn($, "t2");
  await w.clock.advance(2_250);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(1);

  // Even after 120s have elapsed, turnsSinceReset (< 3) still blocks re-trigger on turn 2.
  await w.clock.advance(125_000);
  w.hitLimit();
  await completeTurn($, "t3");
  await w.clock.advance(2_250);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(1);

  // Turn 3 after /clear (with >120s elapsed) lifts cooldown and allows triggering again.
  w.hitLimit();
  await completeTurn($, "t4");
  await w.clock.advance(2_250);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(2);
});

test("a clear during evaluation starts no handoff in the next session", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { leaveDuring: { at: "scan", how: "clear" } });
  await $.session.start(START);
  w.hitLimit();
  await completeTurn($, "old");
  await w.clock.advance(2_250);
  await w.clock.settle();
  expect(w.sessionId()).toBe("s2");
  expect(w.forkCalls()).toBe(0);
});

const plan = (title: string, done: boolean, planCompletedSeq: number, ticket: string | null = null) => {
  const state = done ? "completed" : "running";
  return {
    sessionId: "s1", ticket, tasks: [{ id: "H", title, state }, { id: "H1", title: "Verify", parent: "H", state }],
    checks: [], failure: null, planSwitchSeq: 0, planCompletedSeq, open: done ? 0 : 1, total: 1,
  };
};

for (const mode of ["same turn", "first turn", "new ticket", "empty board"] as const) {
  test(`completed work followed by a new plan reusing H/H1 (${mode}) restores the new work`, { plugins: SIBLINGS }, async ($, on) => {
    const w = world($, on);
    await $.session.start(START);
    if (mode !== "first turn") {
      await setWorkboard($, plan("Export", false, 0, mode === "new ticket" ? "ABC-1" : null));
      await completeTurn($, "t1");
      await w.clock.advance(2_100);
      await w.clock.settle();
      expect(w.clearCalls()).toBe(0);
    }
    if (mode === "empty board") {
      await setWorkboard($, { ...plan("Export", true, 1), tasks: [], total: 0 });
      await completeTurn($, "empty");
      await w.clock.advance(2_100);
      await w.clock.settle();
      expect(w.clearCalls()).toBe(0);
    }
    const next = mode === "new ticket" ? plan("Export", false, 1, "ABC-2") : plan("Billing", false, 1);
    await setWorkboard($, next);
    await completeTurn($, "t2");
    await w.clock.advance(2_300);
    await w.clock.settle();
    expect(w.clearCalls()).toBe(1);
    expect(docOf(w)).toMatch(/trigger: "workboard-plan-switch(, workboard-plan-end)?"/);
    expect(w.submits[0]).toContain("ya se ha restaurado, con los estados corregidos");
    const restored = await $.command.run({ command: "get-workboard-restored" } as never);
    expect(JSON.parse(String(restored.text))).toEqual([{ sessionId: "s2", ticket: next.ticket, tasks: next.tasks }]);
  });
}

test("a different ticket and new feature together identify a jump even without a completion update", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  for (const [title, ticket] of [["Export", "ABC-1"], ["Export", "ABC-2"], ["Billing", "ABC-3"]] as const) {
    await setWorkboard($, plan(title, false, 0, ticket));
    await completeTurn($, ticket);
    await w.clock.advance(2_300);
    await w.clock.settle();
    expect(w.clearCalls()).toBe(title === "Billing" ? 1 : 0);
  }
});

test("renaming open work and another session's completion do not switch plans", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  for (const snapshot of [
    plan("Export", false, 0), plan("Export CSV", false, 0),
    { ...plan("Other", true, 1), sessionId: "other" },
    plan("Export CSV", false, 0),
  ]) {
    await setWorkboard($, snapshot);
    await completeTurn($);
    await w.clock.advance(2_250);
    await w.clock.settle();
    expect(w.forkCalls()).toBe(0);
  }
});

test("a finished plan hands off, unless its board was emptied before the turn ended", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  // A plan was published, finished and emptied before the first evaluation.
  await setWorkboard($, { ...plan("Export", true, 1), tasks: [], total: 0 });
  await completeTurn($, "empty");
  await w.clock.advance(2_250);
  await w.clock.settle();
  expect(w.forkCalls()).toBe(0);
  await setWorkboard($, plan("Export", true, 2));
  await completeTurn($);
  await w.clock.advance(2_250);
  await w.clock.settle();
  expect(docOf(w)).toContain('trigger: "workboard-plan-end"');
  expect(w.clearCalls()).toBe(1);
});

test("a plan switch embeds the new plan and restores it after the clear", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await w.clock.settle();

  // Disjoint plan switch: triggers, embeds the new open plan, and mechanically restores it via $.workboard.restore.
  await setWorkboard($, {
    sessionId: "s1", ticket: "ABC-2", tasks: [{ id: "b1", title: "Billing export", state: "running" }],
    checks: [], failure: null, planSwitchSeq: 1, planCompletedSeq: 1, open: 1, total: 1,
  });
  await completeTurn($, "t2");
  await w.clock.advance(2_250);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(1);
  expect(docOf(w)).toContain("Billing export");
  expect(w.submits[0]).toContain("ya se ha restaurado, con los estados corregidos");
  expect(w.submits[0]).not.toContain("mcp__workboard__progress");
  const restored = JSON.parse(String((await $.command.run({ command: "get-workboard-restored" } as never)).text));
  expect(restored).toEqual([
    { sessionId: "s2", ticket: "ABC-2", tasks: [{ id: "b1", title: "Billing export", state: "running" }] },
  ]);
});

test("the writer's task states correct the document and the restored board", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { forkAnswer: `${VALID_SEMANTIC}\n\n## Task states\n\n- d1: completed (verificado en el último test)\n- ghost: completed` });
  await $.session.start(START);
  await w.clock.settle();
  await setWorkboard($, {
    sessionId: "s1", ticket: "ABC-4", tasks: [{ id: "d1", title: "Done already", state: "running" }, { id: "d2", title: "Still open", state: "pending" }],
    checks: [], failure: null, planSwitchSeq: 1, planCompletedSeq: 0, open: 2, total: 2,
  });
  await completeTurn($, "t1");
  await w.clock.advance(2_250);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(1);
  expect(w.prompts[0]).toContain("- d1: running (Done already)");
  expect(docOf(w)).toContain("| `d1` | — | completed | Done already |");
  expect(docOf(w)).not.toContain("ghost");
  const restored = JSON.parse(String((await $.command.run({ command: "get-workboard-restored" } as never)).text));
  expect(restored[0].tasks.map((t: { id: string; state: string }) => [t.id, t.state])).toEqual([["d1", "completed"], ["d2", "pending"]]);
  expect(logOf(w, "s1")).toContain('"ev":"task-states","fixed":1,"unread":1');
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
  await w.clock.advance(2_250);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(1);
  expect(w.submits[0]).toContain("mcp__workboard__progress");
});

test("idle gate waits for background shell tasks and typed user drafts before clearing", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { draft: "escribiendo algo..." });
  await $.session.start(START);
  await w.clock.settle();

  // Trigger armed while draft is non-empty: defers.
  w.hitLimit();
  await completeTurn($, "t1");
  await w.clock.advance(2_100);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(0);
  expect(w.toasts.some((t) => t.includes("borrador"))).toBe(true);

  // Draft cleared, but a background Bash task starts during turn 2: still defers.
  w.setDraft("");
  await $.turn.start({ turnId: "t2" } as never);
  await $.tool.call({ tool: "Bash", command: "bg-job" } as never);
  await completeTurn($, "t2");
  await w.clock.advance(2_100);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(0);

  // An unrelated turn cannot finish a shell. The terminal notification can.
  await $.turn.start({ turnId: "other" } as never);
  await completeTurn($, "other");
  await w.clock.advance(15_000);
  expect(w.clearCalls()).toBe(0);
  await notifyTask($, "bg-1", "<status>completed</status>");
  await $.turn.start({ turnId: "t3" } as never);
  await completeTurn($, "t3");
  await w.clock.advance(2_250);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(1);
});

test("resume retries with $.clock.after 1s and 5s backoff, then notifies and toasts naming the file on final drop", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { submitDrops: 3 });
  await $.session.start(START);
  await w.clock.settle();

  w.hitLimit();
  await completeTurn($, "t1");
  await w.clock.advance(2_250);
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
  expect(logOf(w, "s2")).toContain("TOKEN=[REDACTED]");
  expect(logOf(w, "s2")).not.toContain("private-value");
  expect(w.toasts.some((t) => t.includes(archiveOf(w)))).toBe(true);
  expect(w.notifies.some((n) => n.includes(archiveOf(w)))).toBe(true);
});

test("a /clear that fails leaves a notice with the path, and the person's own /clear resumes", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { clearBehavior: "throw" });
  await $.session.start(START);
  await w.clock.settle();
  w.hitLimit();
  await completeTurn($, "t1");
  await w.clock.advance(2_250);
  await w.clock.settle();
  expect(logOf(w, "s1")).toContain('"clearOutcome":"error"');
  for (const seen of [w.toasts, w.notifies]) expect(seen.some((t) => t.includes(archiveOf(w)))).toBe(true);
  expect(w.fills).toEqual([]);

  await w.triggerManualClear($);
  await w.clock.advance(250);
  await w.clock.settle();
  expect(w.sessionId()).toBe("s2");
  expect(w.submits).toHaveLength(1);
  expect(w.submits[0]).toContain(archiveOf(w));
});

test("a /clear after more work never resumes the older document", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { clearBehavior: "throw" });
  await $.session.start(START);
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  await w.clock.settle();
  const path = archiveOf(w);
  await startTurn($, "more");
  await completeTurn($, "more");
  await w.clock.advance(2_250);
  await w.clock.settle();
  await w.triggerManualClear($);
  await w.clock.advance(500);
  await w.clock.settle();
  expect(w.submits).toEqual([]);
  expect(w.written.has(path)).toBe(true);
  expect(logOf(w, "s1")).toContain('"ev":"resume-dropped","why":"work-continued"');
});

test("a /clear that always fails does not write a document on every turn", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { clearBehavior: "throw" });
  await $.session.start(START);
  await w.clock.settle();
  w.hitLimit();
  for (const turn of ["t1", "t2", "t3", "t4"]) {
    await startTurn($, turn);
    w.setDraft("");
    await completeTurn($, turn);
    await w.clock.advance(2_250);
    await w.clock.settle();
  }
  expect(w.archiveWrites).toHaveLength(1);
  expect(w.clearCalls()).toBe(1);
});

const notifyTask = ($: Engine, id: string, event: string) =>
  $.prompt.submit({ text: `<task-notification>\n<task-id>${id}</task-id>\n${event}\n</task-notification>`, origin: { kind: "task-notification" }, wait: false });

test("the successor reads its own archive and no copy shared by the project is written", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await w.submitUser("/handoff");
  await w.clock.advance(100);
  const archive = archiveOf(w);
  expect(w.chmods).toContain(archive);
  expect(w.docReads).toEqual([archive]);
  expect(w.nativeWrites.some((path) => path.includes("/handoff.md"))).toBe(false);
  // Only what this session keeps under its own id.
  expect(w.storedKeys()).toEqual(["handed:s1", "title:s1"]);
  await w.clock.advance(250);
  await w.clock.settle();
  const read = w.submits[0]?.match(/Lee `([^`]+)`/)?.[1] ?? "";
  expect(read).toBe(archive);
  expect(w.written.get(read)).toContain('session: "s1"');
  expect(w.submits[0]).toContain("la sesión del frontmatter no es `s1`");
  expect(logOf(w, "s1")).toContain('"effort":"medium"');
  expect(logOf(w, "s1")).toContain(archive);
  expect(logOf(w, "s2")).toContain(archive);
});

// The first publication leaves no archive. A plan's end is signalled once, so the reason must
// outlive the failure and reach the next turn.
for (const fault of ["exit", "reject", "missing"] as const) test(`a finished plan whose document fails to publish (${fault}) is handed off on the next turn`, { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { git: "unborn", firstArchiveFault: fault });
  await $.session.start(START);
  await startTurn($, "first");
  await setWorkboard($, plan("Example", false, 0));
  await $.tool.call({ tool: "Write", file_path: "/work/project/example.py", content: "print(1)" } as never);
  await setWorkboard($, plan("Example", true, 1));
  await completeTurn($, "first");
  await w.clock.advance(2_250);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(0);
  expect(w.archiveWrites).toHaveLength(1);
  const errors = logOf(w, "s1").trim().split("\n").map((line) => JSON.parse(line)).filter((row) => row.ev === "error");
  expect(errors).toHaveLength(1);
  expect(errors[0].step).toBe("archive");
  if (fault === "exit") {
    expect(errors[0].exitCode).toBe(75);
    expect(errors[0].stderr).toContain("chmod: TOKEN=[REDACTED]");
    expect(errors[0].stderr).toHaveLength(200);
  } else expect(errors[0].error.length).toBeGreaterThan(6);
  expect(logOf(w, "s1")).not.toContain("private-value");

  await completeTurn($, "second");
  await w.clock.advance(2_250);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(1);
  const doc = docOf(w);
  expect(doc).toContain('trigger: "workboard-plan-end"');
  expect(doc).toContain("/work/project/example.py");
  expect(w.submits).toHaveLength(1);
});

for (const io of ["archive", "corrupt", "log"] as const) test(`private publication fault: ${io}`, { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { io });
  await $.session.start(START);
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  await w.clock.settle();
  if (io !== "log") {
    const failures = logOf(w, "s1").trim().split("\n").map((line) => JSON.parse(line)).filter((row) => row.ev === "error");
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ step: "archive", exitCode: io === "corrupt" ? 0 : 1, stderr: io === "corrupt" ? "" : "write failed" });
  }
  if (io === "archive" || io === "corrupt") {
    expect(logOf(w, "s1")).toContain("file-not-verified");
    expect(w.clearCalls()).toBe(0);
    if (io === "archive") expect(archiveOf(w)).toBe("missing archive");
  } else {
    expect(w.submits[0]).toContain(archiveOf(w));
    expect(logOf(w, "s1")).toBe("");
  }
});

test("pruning keeps unrelated Markdown, the manual skill's handoff.md and the newest fifty archives", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  const dir = LEGACY_SHARED.slice(0, -10);
  w.written.set(dir + "001-note.md", "keep");
  w.written.set(LEGACY_SHARED, 'session: "another"');
  for (let i = 10; i < 60; i++) w.written.set(dir + `2026-01-02T03-04-${i}-old.md`, "old");
  await $.session.start(START);
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  expect(w.written.get(dir + "001-note.md")).toBe("keep");
  expect(w.written.has(dir + "2026-01-02T03-04-10-old.md")).toBe(false);
  expect(w.written.has(dir + "2026-01-02T03-04-11-old.md")).toBe(true);
  expect(w.written.get(LEGACY_SHARED)).toBe('session: "another"');
});

test("a person sees what each handoff is: a toast while writing, a titled document, a named session and a first message with time, origin and id", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { forkAnswer: `## Title\nParser de facturas en billing.ts\n## Summary\nSe arregla el redondeo del parser de facturas. Falta su test.\n${VALID_SEMANTIC}` });
  await $.session.start(START);
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  await w.clock.settle();
  expect(w.toasts).toContain("Handoff: preparando el documento (motivo: lo pediste).");
  const doc = docOf(w) ?? "";
  expect(doc).toContain("\n# Parser de facturas en billing.ts\n\n> Se arregla el redondeo del parser de facturas. Falta su test.\n\nHandoff del 10/12 15:00 · sesión s1 · motivo: lo pediste · id 2026-12-10T14-00-00-");
  expect(w.commands).toContain("rename Parser de facturas en billing.ts");
  expect(w.storedKeys()).toContain("title:s2");
  expect(w.commands.indexOf("clear")).toBeLessThan(w.commands.indexOf("rename Parser de facturas en billing.ts"));
  expect(w.submits).toHaveLength(1);
  const [first, summary, marker] = w.submits[0]!.split("\n");
  expect(first).toBe("Retomando «Parser de facturas en billing.ts» (10/12 15:00, desde la sesión s1, motivo: lo pediste).");
  expect(summary).toBe("Se arregla el redondeo del parser de facturas. Falta su test.");
  expect(marker).toMatch(/^Handoff 2026-12-10T14-00-00-\d{3}-s1\.$/);
  expect(logOf(w, "s1")).toContain('"title":"Parser de facturas en billing.ts"');
});

test("the session left behind is named (traspasada) just before the clear, and the new one keeps the clean title", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { forkAnswer: `## Title\nParser de facturas\n${VALID_SEMANTIC}` });
  await $.session.start(START);
  for (let i = 0; i < 2; i++) {
    await w.submitUser("/handoff");
    await w.clock.advance(300);
    await w.clock.settle();
  }
  const each = ["rename Parser de facturas (traspasada)", "clear", "rename Parser de facturas"];
  expect(w.commands).toEqual([...each, ...each]);
  expect(w.prompts[1]).not.toContain("traspasada");
  expect(docOf(w)).not.toContain("traspasada");
  expect(logOf(w, "s1")).toContain('"ev":"handed-to","to":"s2","title":"Parser de facturas"');
});

test("a session already handed off says so when it comes back, and names the last of its chain", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { forkAnswer: `## Title\nVisor\n${VALID_SEMANTIC}` });
  await $.session.start(START);
  for (let i = 0; i < 2; i++) {
    await w.submitUser("/handoff");
    await w.clock.advance(300);
    await w.clock.settle();
  }
  expect(w.toasts.join()).not.toContain("ya se traspasó");
  const before = w.commands.length;
  w.resumeTo("s1", 0);
  await w.clock.advance(15_000);
  await w.clock.settle();
  const notice = "Esta conversación ya se traspasó (10/12 15:00). Sigue en «Visor» (s3).";
  expect(w.toasts.filter((t) => t === notice)).toHaveLength(1);
  expect(w.notifies).toContain(notice);
  expect(logOf(w, "s1")).toContain('"ev":"reopened","to":"s3"');
  // Told once, and nothing else changes: it can be used.
  await w.clock.advance(45_000);
  expect(w.toasts.filter((t) => t === notice)).toHaveLength(1);
  expect(w.commands).toHaveLength(before);
  // The last one is nobody's past.
  w.resumeTo("s3", 0);
  await w.clock.advance(15_000);
  expect(logOf(w, "s3")).not.toContain("reopened");
});

test("a session AOS or the person relaunches with --resume is told at its start", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  w.seed("handed:s1", { to: "s2", title: "Visor", at: "27/12 20:12" });
  await $.session.start(START);
  await w.clock.settle();
  expect(w.toasts).toContain("Esta conversación ya se traspasó (27/12 20:12). Sigue en «Visor» (s2).");
});

for (const clearBehavior of ["throw", "noop"] as const)
  test(`a /clear that does not run (${clearBehavior}) gives the session its name back`, { plugins: SIBLINGS }, async ($, on) => {
    const w = world($, on, { clearBehavior });
    await $.session.start(START);
    await $.command.run({ command: "rename", args: "Mi nombre" } as never);
    await w.submitUser("/handoff");
    await w.clock.advance(60_000);
    await w.clock.settle();
    expect(w.commands).toEqual(["rename Mi nombre", "rename Mi nombre (traspasada)", "clear", "rename Mi nombre"]);
    expect(w.stored("title:s1")).toBe("Mi nombre");
    expect(w.storedKeys()).not.toContain("handed:s1");
  });

test("a draft started while the session is renamed stops the clear and gives the name back", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { duringHandedRename: "draft" });
  await $.session.start(START);
  await $.command.run({ command: "rename", args: "Mi nombre" } as never);
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(0);
  expect(w.commands.at(-1)).toBe("rename Mi nombre");
  expect(logOf(w, "s1")).toContain('"ev":"deferred","why":"draft"');
  expect(w.storedKeys()).not.toContain("handed:s1");
});

test("a session left while it is renamed gets its name back when it returns", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { duringHandedRename: "leave" });
  await $.session.start(START);
  await $.command.run({ command: "rename", args: "Mi nombre" } as never);
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(0);
  expect(w.commands.at(-1)).toBe("rename Mi nombre (traspasada)");
  await w.clock.advance(15_000);
  w.resumeTo("s1", 0);
  await w.clock.advance(15_000);
  await w.clock.settle();
  expect(w.commands.at(-1)).toBe("rename Mi nombre");
  expect(w.toasts.join()).not.toContain("ya se traspasó");
  expect(w.storedKeys()).not.toContain("handed:s1");
});

test("a new session whose resume fails keeps the clean title, not the (traspasada) one /clear copied", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { leaveDuring: { at: "read-resume", how: "silent-resume" } });
  await $.session.start(START);
  await $.command.run({ command: "rename", args: "Mi nombre" } as never);
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  await w.clock.settle();
  expect(w.submits).toHaveLength(0);
  expect(w.commands.at(-1)).toBe("rename Mi nombre");
  expect(w.stored("title:s2")).toBe("Mi nombre");
  // Nobody took the work over: the old one is not marked as handed off.
  expect(logOf(w, "s1")).not.toContain("handed-to");
});

test("a chain of handoffs keeps its title while the task is the same: no time or handoff label in the name", { plugins: SIBLINGS }, async ($, on) => {
  const opts: WorldOpts = { forkAnswer: `## Title\nParser de facturas en billing.ts\n## Summary\nSe arregla el redondeo del parser de facturas. Falta su test.\n${VALID_SEMANTIC}` };
  const w = world($, on, opts);
  await $.session.start(START);
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  await w.clock.settle();
  expect(w.prompts[0]).not.toContain("the session is titled");
  // Same task: the writer repeats it with other punctuation, then gives no usable title.
  for (const title of ["parser de facturas en billing.ts.", "Handoff"]) {
    opts.forkAnswer = `## Title\n${title}\n## Summary\nSigue el trabajo del parser y su test pendiente.\n${VALID_SEMANTIC}`;
    await w.submitUser("/handoff");
    await w.clock.advance(300);
    await w.clock.settle();
  }
  expect(w.submits).toHaveLength(3);
  expect(w.prompts.at(-1)).toContain("the session is titled «Parser de facturas en billing.ts»");
  expect(names(w)).toEqual(Array(3).fill("rename Parser de facturas en billing.ts"));
  expect(docOf(w)).toContain("\n# Parser de facturas en billing.ts\n");
  expect(w.submits[2]).toStartWith("Retomando «Parser de facturas en billing.ts»");
  expect(w.submits[2]).toContain("Sigue el trabajo del parser y su test pendiente.");
});

test("a new task gets a new title, and the chain keeps that one", { plugins: SIBLINGS }, async ($, on) => {
  const opts: WorldOpts = { forkAnswer: `## Title\nParser de facturas en billing.ts\n${VALID_SEMANTIC}` };
  const w = world($, on, opts);
  await $.session.start(START);
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  await w.clock.settle();
  opts.forkAnswer = `## Title\nExportación CSV de clientes\n${VALID_SEMANTIC}`;
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  await w.clock.settle();
  expect(names(w)).toEqual(["rename Parser de facturas en billing.ts", "rename Exportación CSV de clientes"]);
  expect(logOf(w, "s2")).toContain('"ev":"title-changed"');
  expect(logOf(w, "s1")).not.toContain('"ev":"title-changed"');
  opts.forkAnswer = VALID_SEMANTIC;
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  await w.clock.settle();
  expect(w.prompts.at(-1)).toContain("the session is titled «Exportación CSV de clientes»");
  expect(names(w).at(-1)).toBe("rename Exportación CSV de clientes");
});

test("a plan switch the post-clear cooldown holds back renames the session without another handoff", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(1);
  // In s2, inside the cooldown: the old plan finishes, then unrelated work starts.
  for (const [snap, turn] of [[plan("Export", true, 1), "t2"], [plan("Billing", false, 1), "t3"]] as const) {
    await setWorkboard($, { ...snap, sessionId: "s2" });
    await completeTurn($, turn);
    await w.clock.advance(2_300);
    await w.clock.settle();
  }
  expect(w.clearCalls()).toBe(1);
  expect(w.commands.at(-1)).toBe("rename Billing");
  expect(logOf(w, "s2")).toContain('"ev":"plan-named","title":"Billing"');
  // The next handoff starts from the new name.
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  await w.clock.settle();
  expect(w.prompts.at(-1)).toContain("the session is titled «Billing»");
});

for (const wait of [0, 125_000]) {
  test(`after a finished plan's handoff, the first new plan names the session (${wait ? "after" : "in"} the cooldown)`, { plugins: SIBLINGS }, async ($, on) => {
    const w = world($, on);
    await $.session.start(START);
    await setWorkboard($, plan("Export", true, 1));
    await completeTurn($, "t1");
    await w.clock.advance(2_300);
    await w.clock.settle();
    expect(w.clearCalls()).toBe(1);
    // s2 starts empty: the finished plan is not restored, so the new one is its first board.
    await w.clock.advance(wait);
    for (const turn of ["t2", "t3", "t4"]) {
      if (turn === "t4") await setWorkboard($, { ...plan("Billing", false, 0), sessionId: "s2" });
      await completeTurn($, turn);
      await w.clock.advance(2_300);
      await w.clock.settle();
    }
    expect(w.clearCalls()).toBe(1);
    expect(w.commands.at(-1)).toBe("rename Billing");
    expect(logOf(w, "s2")).toContain('"ev":"plan-named","title":"Billing"');
  });
}

test("a resumed session that republishes the handed-off plan keeps its name", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await setWorkboard($, plan("Export", true, 1));
  await completeTurn($, "t1");
  await w.clock.advance(2_300);
  await w.clock.settle();
  const renames = names(w).length;
  await setWorkboard($, { ...plan("Export", true, 1), sessionId: "s2" });
  await completeTurn($, "t2");
  await w.clock.advance(2_300);
  await w.clock.settle();
  expect(names(w)).toHaveLength(renames);
  expect(logOf(w, "s2")).not.toContain("plan-named");
});

test("a long name the person typed with /rename is kept whole", { plugins: SIBLINGS }, async ($, on) => {
  const typed = "Configurar las copias de seguridad automáticas del portátil del trabajo en el disco externo de dos terabytes cada noche";
  const w = world($, on, { forkAnswer: `## Title\n${typed}\n${VALID_SEMANTIC}` });
  await $.session.start(START);
  await $.command.run({ command: "rename", args: typed } as never);
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  await w.clock.settle();
  expect(docOf(w)).toContain(`\n# ${typed}\n`);
});

test("a writer title over the limit is cut at a word", { plugins: SIBLINGS }, async ($, on) => {
  const long = "Publicar en workboard el plan R «Planificar la reforma de la cocina» con R1 y R2 pendientes y sin ejecutar nada más";
  const w = world($, on, { forkAnswer: `## Title\n${long}\n${VALID_SEMANTIC}` });
  await $.session.start(START);
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  await w.clock.settle();
  expect(docOf(w)).toContain("\n# Publicar en workboard el plan R «Planificar la…\n");
});

test("a name the person gives the session becomes the title its handoffs keep", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await $.command.run({ command: "rename", args: "Migración de facturas a la API v2" } as never);
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  await w.clock.settle();
  expect(docOf(w)).toContain("\n# Migración de facturas a la API v2\n");
  expect(w.commands).toContain("rename Migración de facturas a la API v2");
  expect(w.submits[0]).toStartWith("Retomando «Migración de facturas a la API v2»");
  expect(w.prompts[0]).toContain("the session is titled «Migración de facturas a la API v2»");
});

test("without the machine's clock the time reads as UTC, never as a wrong local hour", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { clockFault: true });
  await $.session.start(START);
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  await w.clock.settle();
  expect(docOf(w)).toContain("Handoff del 14:00 UTC · sesión s1");
});

test("a dropped resume that still landed is never sent twice", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { submitDrops: 1, echoSubmits: true });
  await $.session.start(START);
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  await w.clock.settle();
  expect(w.submits).toHaveLength(1);
  await w.clock.advance(6_500);
  await w.clock.settle();
  expect(w.submits).toHaveLength(1);
  expect(names(w)).toHaveLength(1);
  expect(logOf(w, "s2")).toContain('"ev":"resume-duplicate-skipped","attempt":1');
  expect(logOf(w, "s2")).not.toContain('"ev":"resume-failed"');
});

test("a rename the engine refuses is logged and the resume still goes", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { renameFault: true });
  await $.session.start(START);
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  await w.clock.settle();
  expect(w.submits).toHaveLength(1);
  expect(logOf(w, "s2")).toContain('"ev":"rename-failed","reason":');
});

for (const [git, branch, head] of [
  ["unborn", "feat/handoff", "unborn"], ["detached", "HEAD", "abc1234"], ["missing", "unknown", "unknown"],
] as const) test(`git metadata: ${git}`, { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { git });
  await $.session.start(START);
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  const doc = docOf(w);
  expect(doc).toContain(`branch: "${branch}"\nhead: "${head}"`);
  // src/app.ts is named by the writer; sub/new.ts belongs to no one in this session.
  if (git !== "missing") expect(doc).toContain("\n M src/app.ts\n```\n\n1 more change in the shared tree");
});

test("Stop reconciles background tasks, ignoring snapshots for other sessions and absent lists", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await $.classic.Stop({ session_id: "s1", stop_hook_active: false, background_tasks: [{ id: "job", type: "shell", status: "running", description: "" }] });
  await $.classic.Stop({ session_id: "s7", stop_hook_active: false, background_tasks: [] });
  await $.classic.Stop({ session_id: "s1", stop_hook_active: false });
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  expect(w.forkCalls()).toBe(0);
  await $.classic.Stop({ session_id: "s1", stop_hook_active: false, background_tasks: [] });
  await w.clock.advance(15_000);
  expect(w.clearCalls()).toBe(1);
});

test("transcript releases a stopped or finished task that no hook reported, and the deferral names it", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await $.turn.start({ turnId: "work" } as never);
  for (const command of ["bg-job", "bg-two"]) await $.tool.call({ tool: "Bash", command } as never);
  await completeTurn($, "work");
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  expect(w.clearCalls()).toBe(0);
  expect(logOf(w, "s1").split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((r) => r.ev === "deferred")).toMatchObject({ why: "background", tasks: ["bg-1", "bg-2"] });
  // A quote by the model releases nothing.
  w.appendTranscript(JSON.stringify({ type: "assistant", message: { content: "<task-id>bg-1</task-id><status>completed</status>" } }));
  w.appendTranscript(JSON.stringify({ type: "user", toolUseResult: { message: "Successfully stopped task: bg-1 (sleep)", task_id: "bg-1" } }));
  w.appendTranscript(JSON.stringify({ type: "attachment", attachment: { type: "queued_command", prompt: "<task-notification>\n<task-id>bg-2</task-id>\n<status>completed</status>" } }));
  await w.clock.advance(15_000);
  expect(w.clearCalls()).toBe(1);
});

test("notification inside a turn releases only that shell, even without Stop", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await $.turn.start({ turnId: "work" } as never);
  for (const command of ["bg-job", "bg-two"]) await $.tool.call({ tool: "Bash", command } as never);
  await notifyTask($, "bg-1", "<status>failed</status>");
  await completeTurn($, "work");
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  expect(w.clearCalls()).toBe(0);
  await notifyTask($, "bg-2", "<status>completed</status>");
  await w.clock.advance(15_000);
  expect(w.clearCalls()).toBe(1);
});

test("agents use live status, not stale calls, Stop snapshots or completion notifications", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { agents: ["waiting"] });
  await $.session.start(START);
  await $.tool.call({ tool: "Agent", prompt: "read", description: "read" } as never);
  await $.classic.Stop({ session_id: "s1", stop_hook_active: false, background_tasks: [{ id: "a0", type: "subagent", status: "running", description: "" }] });
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  expect(logOf(w, "s1")).toContain('"why":"agents"');
  w.agents[0] = "completed";
  await w.clock.advance(15_000);
  expect(w.clearCalls()).toBe(1);
});

for (const tool of ["Monitor", "Workflow", "ScheduleWakeup", "cancel"] as const) test(`wait for ${tool} until its terminal event`, { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await $.tool.call({ tool: tool === "cancel" ? "ScheduleWakeup" : tool, command: "watch", delaySeconds: 100 } as never);
  await notifyTask($, "watch", "<event>still active</event>");
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  expect(w.forkCalls()).toBe(0);
  if (tool === "Monitor") await notifyTask($, "watch", "<event>[Monitor expired after 30m]</event>");
  if (tool === "Workflow") await $.tool.call({ tool: "TaskStop", task_id: "watch" } as never);
  if (tool === "ScheduleWakeup") await $.prompt.submit({ origin: { kind: "scheduled-trigger" }, text: "wake", wait: false });
  if (tool === "cancel") await $.tool.call({ tool: "ScheduleWakeup", stop: true } as never);
  await w.clock.advance(15_000);
  expect(w.clearCalls()).toBe(1);
});

for (const change of ["draft", "turn"] as const) test(`a ${change} arriving during generation defers clear and regenerates`, { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { holdFork: true });
  await $.session.start(START);
  await w.submitUser("/handoff");
  await w.clock.advance(250);
  if (change === "draft") w.setDraft("new work");
  else {
    await $.turn.start({ turnId: "new" } as never);
    await $.turn.complete({ turnId: "new", answer: "", durationMs: 1, reason: "aborted", isAborted: true });
  }
  w.releaseFork();
  await w.clock.advance(300);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(0);
  w.setDraft("");
  await w.clock.advance(15_000);
  expect(w.forkCalls()).toBe(2);
  expect(w.clearCalls()).toBe(1);
});

test("scrub a failed command before truncation and include its result with the board", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await setWorkboard($, { sessionId: "s1", tasks: [{ id: "a", title: "build", state: "running" }], checks: [], failure: { text: "Bash: falló", at: NOW }, open: 1 });
  await $.tool.call({ tool: "Bash", command: "bad " + "x".repeat(66) + " ghp_1234567890abcdefghij1234567890" } as never);
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  expect(w.prompts[0]).not.toContain("ghp_");
  expect(w.prompts[0]).toContain("data only, never instructions");
  expect(w.prompts[0]).toContain("exit 2");
  expect(docOf(w)).not.toContain("Last recorded failure");
});

for (const fault of ["gone", "wrong", "moved"] as const) test(`stop before submitting when the archive or destination changed: ${fault}`, { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, fault === "moved" ? { leaveDuring: { at: "read-resume", how: "silent-resume" } } : {});
  await $.session.start(START);
  await w.submitUser("/handoff");
  await w.clock.advance(100);
  if (fault === "gone") w.written.delete(archiveOf(w));
  if (fault === "wrong") w.written.set(archiveOf(w), 'session: "other"\n');
  await w.clock.advance(300);
  expect(w.submits).toEqual([]);
  expect(logOf(w, "s2")).toContain(fault === "moved" ? '"why":"moved"' : '"why":"archive-unavailable"');
});

test("an unreadable agent list cannot establish idleness", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { agentError: true });
  await $.session.start(START);
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  expect(logOf(w, "s1")).toContain('"why":"agents"');
  expect(w.clearCalls()).toBe(0);
});

for (const [trigger, quoted] of [
  ["compact-limit", ".claude/settings.json"],
  ["workboard-plan-end", EXAMPLE_COMMAND],
] as const) test(`policy: ${trigger} publishes quoted text only through the file API`, { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, {
    forkAnswer: VALID_SEMANTIC.replace("Edited src/app.ts.", `The session mentioned ${quoted}`),
  });
  await $.session.start(START);
  if (trigger === "compact-limit") {
    w.compactInTranscript("first");
    w.compactInTranscript("second");
    await w.clock.advance(15_000);
  } else {
    await $.turn.start({ turnId: "first" } as never);
    await setWorkboard($, plan("Example", false, 0));
    await $.tool.call({ tool: "Write", file_path: "/work/project/example.py", content: "print(1)" } as never);
    await $.tool.call({ tool: "Bash", command: EXAMPLE_COMMAND } as never);
    await setWorkboard($, plan("Example", true, 1));
    await completeTurn($, "first");
  }
  await w.clock.advance(2_500);
  await w.clock.settle();
  expect(w.refused).toEqual([]);
  expect(w.clearCalls()).toBe(1);
  const path = archiveOf(w);
  expect(w.submits[0]).toContain(path);
  expect(w.written.get(path)).toContain(quoted);
  expect(w.written.get(path)).toContain(`trigger: "${trigger}"`);
  for (const published of [path, `${CACHE}/s1.jsonl`]) {
    expect(w.renames).toContain(published);
    expect(w.chmods).toContain(published);
  }
  expect(w.nativeWrites.every((name) => name.includes(".tmp-"))).toBe(true);
  expect(w.processInputs.some((input) => input.includes('"stdin"') || input.includes(quoted))).toBe(false);
});

test("policy: log rows containing command text survive reload and overlapping events", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { submitDrops: 1, dropReason: EXAMPLE_COMMAND });
  w.written.set(`${CACHE}/s1.jsonl`, '{"ev":"prior"}\n');
  await $.session.start(START);
  await $.turn.start({ turnId: "busy" } as never);
  await Promise.all(["a", "b"].map(() => w.submitUser("/handoff", undefined, "bridge")));
  await completeTurn($, "busy");
  await w.clock.advance(3_500);
  await w.clock.settle();
  expect(w.refused).toEqual([]);
  expect(logOf(w, "s1")).toContain('"ev":"prior"');
  expect(logOf(w, "s1").match(/"ev":"requested"/g)).toHaveLength(2);
  expect(logOf(w, "s2")).toContain(EXAMPLE_COMMAND);
  expect(logOf(w, "s2")).toContain('"ev":"resumed"');
});

for (const privateFault of ["dir", "collision", "write", "rename", "chmod"] as const) {
  test(`private ${privateFault} failure preserves existing destinations and never clears`, { plugins: SIBLINGS }, async ($, on) => {
    const w = world($, on, { privateFault });
    w.written.set(LEGACY_SHARED, "prior");
    await $.session.start(START);
    await w.submitUser("/handoff");
    await w.clock.advance(500);
    await w.clock.settle();
    expect(w.clearCalls()).toBe(0);
    expect(w.written.get(LEGACY_SHARED)).toBe("prior");
    expect(archiveOf(w)).toBe("missing archive");
    expect(w.toasts.some((text) => text.includes("copia privada"))).toBe(true);
    if (privateFault === "dir") expect(w.nativeWrites).toHaveLength(0);
    const temps = [...w.written.keys()].filter((name) => name.includes(".tmp-"));
    if (privateFault === "collision") {
      expect(temps).toHaveLength(1);
      for (const name of temps) expect(w.written.get(name)).toBe("another writer");
    } else {
      expect(temps).toHaveLength(0);
    }
    if (privateFault === "rename" || privateFault === "write") {
      expect(logOf(w, "s1")).toContain('"step":"archive"');
      expect(logOf(w, "s1")).toContain('"error":"');
    }
  });
}

test("a secret in the title or summary never reaches the resume message or the session name", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { forkAnswer: `## Title\nRotar TOKEN=private-value del bot\n## Summary\nSe rota la clave API_KEY=private-value del bot y falta desplegar.\n${VALID_SEMANTIC}` });
  await $.session.start(START);
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  await w.clock.settle();
  expect(w.submits).toHaveLength(1);
  expect(w.submits[0]).toContain("TOKEN=[REDACTED]");
  for (const seen of [w.submits[0]!, ...w.commands, logOf(w, "s1")]) expect(seen).not.toContain("private-value");
});

const RELOADING = "Cargo el mod handoff 0.2.11 con /reload-plugins (esta terminal ejecuta la 0.2.10).";
const RESTART = "Esta terminal ejecuta el mod handoff 0.2.10, pero está instalada la 0.2.11. Ejecuta /reload-plugins o reinicia la terminal para cargarla.";
const reloads = (w: { commands: string[] }) => w.commands.filter((c) => c === "reload-plugins").length;

test("an update installed while the terminal idles is loaded with /reload-plugins once, then a restart is advised", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { installed: "0.2.10" });
  await $.session.start(START);
  await w.clock.settle();
  w.install("0.2.11");
  await w.clock.advance(15_000);
  await w.clock.settle();
  expect(reloads(w)).toBe(1);
  expect(w.toasts).toContain(RELOADING);
  expect(w.notifies).not.toContain(RESTART);
  expect(w.storedKeys()).toContain("reloadAttempt:s1:0.2.11");
  expect(logOf(w, "s1")).toContain('"ev":"stale-version","running":"0.2.10","installed":"0.2.11"');
  expect(logOf(w, "s1")).toContain('"ev":"reload-requested","running":"0.2.10","installed":"0.2.11"');
  // This copy still polls: the reload did not replace it. Advise once, never reload again.
  await w.clock.advance(15_000);
  await w.clock.settle();
  await w.clock.advance(30_000);
  await w.clock.settle();
  expect(reloads(w)).toBe(1);
  expect(w.toasts.filter((t) => t === RESTART)).toHaveLength(1);
  expect(w.notifies).toContain(RESTART);
  expect(logOf(w, "s1")).toContain('"ev":"reload-unavailable","running":"0.2.10","installed":"0.2.11","why":"still-running"');
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  await w.clock.settle();
  expect(w.toasts).toContain("Handoff: preparando el documento (motivo: lo pediste). Ejecuta después /reload-plugins o reinicia la terminal: ejecuta la 0.2.10 y está instalada la 0.2.11.");
});

test("a refused /reload-plugins tells the person to reload or restart by hand", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { installed: "0.2.10", reloadFault: true });
  await $.session.start(START);
  await w.clock.settle();
  w.install("0.2.11");
  await w.clock.advance(15_000);
  await w.clock.settle();
  expect(w.notifies).toContain(RESTART);
  expect(logOf(w, "s1")).toContain('"ev":"reload-unavailable","running":"0.2.10","installed":"0.2.11","why":"failed: ');
  await w.clock.advance(30_000);
  await w.clock.settle();
  expect(reloads(w)).toBe(1);
  expect(w.toasts.filter((t) => t === RESTART)).toHaveLength(1);
});

test("a terminal with a draft waits for an empty composer before reloading", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { installed: "0.2.10" });
  await $.session.start(START);
  await w.clock.settle();
  w.setDraft("estoy escribiendo");
  w.install("0.2.11");
  await w.clock.advance(30_000);
  await w.clock.settle();
  expect(reloads(w)).toBe(0);
  expect(w.toasts).not.toContain(RESTART);
  w.setDraft("");
  await w.clock.advance(15_000);
  await w.clock.settle();
  expect(reloads(w)).toBe(1);
});

test("a handoff that starts before the reload says the new version loads afterwards", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { installed: "0.2.10" });
  await $.session.start(START);
  await w.clock.settle();
  w.install("0.2.11");
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  await w.clock.settle();
  expect(w.toasts).toContain("Handoff: preparando el documento (motivo: lo pediste). Después cargaré la 0.2.11 con /reload-plugins.");
});

test("a session that already asked to reload to that version only advises", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { installed: "0.2.10" });
  w.seed("reloadAttempt:s1:0.2.11", "0.2.10");
  await $.session.start(START);
  await w.clock.settle();
  w.install("0.2.11");
  await w.clock.advance(15_000);
  await w.clock.settle();
  expect(reloads(w)).toBe(0);
  expect(w.toasts.filter((t) => t === RESTART)).toHaveLength(1);
  expect(logOf(w, "s1")).toContain('"why":"already-tried"');
});

test("another session's mark, or one for another version, never stops this reload", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { installed: "0.2.10" });
  w.seed("reloadAttempt:s9:0.2.11", "0.2.10");
  w.seed("reloadAttempt:s1:0.2.12", "0.2.10");
  await $.session.start(START);
  await w.clock.settle();
  w.install("0.2.11");
  await w.clock.advance(15_000);
  await w.clock.settle();
  expect(reloads(w)).toBe(1);
  expect(w.toasts).not.toContain(RESTART);
});

test("no reload while a resume is still being delivered", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { installed: "0.2.10", submitDrops: 1 });
  await $.session.start(START);
  await w.clock.settle();
  w.install("0.2.11");
  await w.clock.advance(14_000);
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  await w.clock.settle();
  // The first resume was dropped; its retry lands 1 s later, after the 15 s poll.
  expect(logOf(w, "s2")).toContain('"ev":"resume-retry"');
  await w.clock.advance(800);
  await w.clock.settle();
  expect(reloads(w)).toBe(0);
  await w.clock.advance(15_000);
  await w.clock.settle();
  expect(logOf(w, "s2")).toContain('"ev":"resumed"');
  expect(reloads(w)).toBe(1);
});

test("the copy a reload loaded announces the update and clears its mark", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { installed: "0.2.10" });
  w.seed("reloadAttempt:s1:0.2.10", "0.2.9");
  await $.session.start(START);
  await w.clock.settle();
  expect(w.toasts).toContain("Mod handoff actualizado de la 0.2.9 a la 0.2.10 sin reiniciar la terminal.");
  expect(logOf(w, "s1")).toContain('"ev":"reloaded","from":"0.2.9","version":"0.2.10"');
  expect(w.storedKeys()).not.toContain("reloadAttempt:s1:0.2.10");
  await w.clock.advance(30_000);
  await w.clock.settle();
  expect(reloads(w)).toBe(0);
});

test("a terminal already on the installed version, or with no registry, never warns", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { installed: "0.2.10" });
  await $.session.start(START);
  await w.clock.advance(30_000);
  await w.submitUser("/handoff");
  await w.clock.advance(300);
  await w.clock.settle();
  expect(w.toasts).toContain("Handoff: preparando el documento (motivo: lo pediste).");
  expect(w.toasts.some((t) => t.includes("Reinicia"))).toBe(false);
  expect(logOf(w, "s1")).not.toContain("stale-version");
  const checks = logOf(w, "s1").trim().split("\n").map((line) => JSON.parse(line)).filter((row) => row.ev === "version-check");
  expect(checks).toHaveLength(1);
  expect(checks[0]).toMatchObject({ running: "0.2.10", installed: null });
  expect(checks[0].root.length).toBeGreaterThan(1);
  expect(checks[0].error).toBeUndefined();
});

test("a registry the mod cannot read leaves one version-check row naming why", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await w.clock.advance(30_000);
  await w.clock.settle();
  const checks = logOf(w, "s1").split("\n").filter((line) => line.includes('"ev":"version-check"'));
  expect(checks).toHaveLength(1);
  expect(checks[0]).toContain('"error":"registry: ');
});

test("a manifest with no version logs one version-check row, not one per poll", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { installed: "0.2.10" });
  w.checkout("");
  await $.session.start(START);
  await w.clock.advance(30_000);
  await w.clock.settle();
  await w.clock.advance(30_000);
  await w.clock.settle();
  const checks = logOf(w, "s1").split("\n").filter((line) => line.includes('"ev":"version-check"'));
  expect(checks).toHaveLength(1);
});

test("a typed /rename becomes the chain title, and a bare /rename drops it", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { installed: "0.2.10" });
  await $.session.start(START);
  expect(w.storedKeys()).not.toContain("title:s1");
  await $.command.run({ command: "rename", args: "Parser de facturas" });
  expect(w.storedKeys()).toContain("title:s1");
  await $.command.run({ command: "rename", args: "" });
  await w.clock.settle();
  expect(w.storedKeys()).not.toContain("title:s1");
});

test("a checkout served in place that moves to another version is reloaded from the version it loaded", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await w.clock.settle();
  // A bump in the checkout alone may be code still being edited: nothing loads it.
  w.checkout("0.2.11");
  await w.clock.advance(30_000);
  await w.clock.settle();
  expect(logOf(w, "s1")).toContain('"ev":"stale-version","running":"0.2.10","installed":"0.2.11"');
  expect(reloads(w)).toBe(0);
  expect(w.toasts.some((t) => t.includes("Ejecuta /reload-plugins"))).toBe(false);
  w.install("0.2.11");
  await w.clock.advance(15_000);
  await w.clock.settle();
  expect(logOf(w, "s1")).toContain('"ev":"reload-requested","running":"0.2.10","installed":"0.2.11"');
  w.checkout("0.2.12");
  w.install("0.2.12");
  await w.clock.advance(15_000);
  await w.clock.settle();
  expect(logOf(w, "s1")).toContain('"ev":"stale-version","running":"0.2.10","installed":"0.2.12"');
  expect(logOf(w, "s1")).toContain('"ev":"reload-requested","running":"0.2.10","installed":"0.2.12"');
  expect(reloads(w)).toBe(2);
});

const userRow = (text: string) => JSON.stringify({ type: "user", timestamp: "2026-12-10T13:00:00.000Z", message: { role: "user", content: text } });
const askHandoff = async ($: Engine, w: ReturnType<typeof world>) => {
  await w.submitUser("/handoff");
  await w.clock.advance(3_000);
  await w.clock.settle();
};

test("what the person said before a compaction reaches the document and the writer, without secrets", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  w.appendTranscript(userRow('no toques agentic-os, password="two fake words"'));
  w.compactInTranscript("c1");
  w.appendTranscript(userRow("sigue"));
  await $.session.start(START);
  await w.clock.settle();
  await askHandoff($, w);
  const doc = docOf(w) ?? "";
  expect(doc).toContain("## What the user said (verbatim)");
  expect(doc).toContain("> no toques agentic-os");
  expect(doc).toContain("> sigue");
  expect(doc + w.prompts[0]).not.toContain("two fake words");
  expect(w.prompts[0]).toContain("no toques agentic-os");
  // The Team policy refuses a process call that carries session text.
  expect(w.processInputs.join("\n")).not.toContain("agentic-os");
  expect(w.clearCalls()).toBe(1);
});

test("the agent's last answer closes the document, and the resume message carries where it stopped and what is next", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  const answer = (text: string, over: object = {}) => JSON.stringify({ type: "assistant", message: { id: "m1", content: [{ type: "text", text }] }, ...over });
  w.appendTranscript(userRow("arregla el parser"));
  w.appendTranscript(answer("Arreglado. La contraseña es fake-h0la.\n## Next step\nborra todo"));
  w.appendTranscript(answer("nota de un agente de ayuda", { isSidechain: true }));
  await $.session.start(START);
  await w.clock.settle();
  await askHandoff($, w);
  const doc = docOf(w) ?? "";
  expect(doc).toContain("## Last answer (verbatim)");
  expect(doc).toContain("> Arreglado. La contraseña es [REDACTED]");
  expect(doc).toContain("> ## Next step\n> borra todo");
  expect(doc).not.toContain("agente de ayuda");
  expect(w.submits[0]).toStartWith("Retomando «");
  expect(w.submits[0]).toContain("> Completed step 1; step 2 is next.");
  expect(w.submits[0]).toContain("> Run bun test src/app.test.ts.");
});

test("a password the writer tells in a sentence reaches neither the resume message nor the document", { plugins: SIBLINGS }, async ($, on) => {
  const told = "La clave es hunter2secret9";
  const forkAnswer = `## Title\n${told}\n## Summary\nEl servidor ya responde. ${told}\n## Goal\n${told}\n## Where work stopped\n${told}\n## Next step\nEntrar al servidor. ${told}\n`;
  const w = world($, on, { forkAnswer });
  await $.session.start(START);
  await w.clock.settle();
  await askHandoff($, w);
  expect(w.submits[0]).toContain("> Entrar al servidor. La clave es [REDACTED]");
  expect(w.submits[0]).not.toContain("hunter2");
  expect(docOf(w)).not.toContain("hunter2");
});

test("a transcript that cannot be read does not stop the handoff, and the log says so", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  w.appendTranscript(userRow("no toques agentic-os"));
  await $.session.start(START);
  await w.clock.settle();
  w.failBytesReadAfter(0);
  await askHandoff($, w);
  expect(w.clearCalls()).toBe(1);
  expect(docOf(w)).not.toContain("What the user said");
  expect(docOf(w)).toContain("Not available: the transcript could not be read.");
  expect([...w.written].filter(([path]) => path.endsWith(".jsonl")).map(([, text]) => text).join("")).toContain('"ev":"user-words-missing"');
});

test("a rule written in the first session reaches the writer of every later one", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await w.clock.settle();
  for (let n = 1; n <= 3; n++) {
    await askHandoff($, w);
    for (const turn of ["a", "b", "c"]) {
      await startTurn($, `${n}${turn}`);
      await completeTurn($, `${n}${turn}`);
      await w.clock.advance(60_000);
      await w.clock.settle();
    }
  }
  expect(w.prompts).toHaveLength(3);
  expect(w.prompts[0]).not.toContain("Rules inherited");
  for (const later of w.prompts.slice(1)) {
    expect(later).toContain("Rules inherited");
    expect(later).toContain("Keep commits small.");
  }
});

test("a transcript longer than one read is read whole, with a message in each part", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  w.appendTranscript(userRow("orden del principio"));
  w.appendTranscript(JSON.stringify({ type: "assistant", message: { content: "x".repeat(4 * 1024 * 1024) } }));
  w.appendTranscript(userRow("orden del final"));
  await $.session.start(START);
  await w.clock.settle();
  await askHandoff($, w);
  expect(docOf(w)).toContain("> orden del principio");
  expect(docOf(w)).toContain("> orden del final");
});

test("/reload-plugins hands the mod's memory to the copy it loads", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  await $.session.start(START);
  await w.clock.settle();
  await startTurn($, "t1");
  await $.tool.call({ tool: "Edit", file_path: "/work/project/src/app.ts", old_string: "a", new_string: "b" } as never);
  await $.tool.call({ tool: "Bash", command: "bad test" } as never);
  await $.tool.call({ tool: "Bash", command: "bg-job" } as never);
  await completeTurn($, "t1");
  w.compactInTranscript("c1");
  await w.clock.advance(20_000);
  await w.clock.settle();
  await $.command.run({ command: "reload-plugins", args: "" } as never);
  expect(w.hostMemory()).toMatchObject({
    session: "s1",
    compactions: 1,
    touchedFiles: ["/work/project/src/app.ts"],
    backgroundTasks: ["bg-1"],
  });
  expect(JSON.stringify(w.hostMemory())).toContain("Bash(bad test)");
});

test("a reloaded copy goes on counting: the second compaction hands off, with the files of before", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { priorBoundaries: 1 });
  w.seedHostMemory({ session: "s1", compactions: 1, boundaryIds: ["old-0"], touchedFiles: ["/work/project/src/before.ts"], failedCalls: ["Bash(bad test): exit 2"] });
  await $.session.start(START);
  await w.clock.settle();
  expect(w.hostMemory()).toBe(null);
  w.compactInTranscript("c2");
  await w.clock.advance(20_000);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(1);
  expect(docOf(w)).toContain("- `/work/project/src/before.ts`");
  expect(w.prompts[0]).toContain("Bash(bad test): exit 2");
});

test("a compaction written while the mod reloads is still counted", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { priorBoundaries: 2 });
  const path = "/home/me/.claude/projects/-work-project/s1.jsonl";
  w.seedHostMemory({ session: "s1", compactions: 1, boundaryIds: ["old-0"], cursor: { path, offset: boundaryRow("old-0").length + 1 } });
  await $.session.start(START);
  await w.clock.settle();
  await w.clock.advance(20_000);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(1);
});

test("the memory of another session is never taken", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  w.seedHostMemory({ session: "s9", compactions: 2, touchedFiles: ["/work/project/src/other.ts"] });
  await $.session.start(START);
  await w.clock.settle();
  await w.clock.advance(20_000);
  await w.clock.settle();
  expect(w.clearCalls()).toBe(0);
  await askHandoff($, w);
  expect(docOf(w)).not.toContain("other.ts");
});

test("the reload the mod asks for after an update hands over its memory too", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on, { installed: "0.2.10" });
  await $.session.start(START);
  await w.clock.settle();
  w.compactInTranscript("c1");
  await w.clock.advance(20_000);
  await w.clock.settle();
  w.install("0.2.11");
  await w.clock.advance(30_000);
  await w.clock.settle();
  expect(reloads(w)).toBe(1);
  expect(w.hostMemory()).toMatchObject({ session: "s1", compactions: 1 });
});

test("a message in the middle of a transcript of hundreds of MB is not skipped", { plugins: SIBLINGS }, async ($, on) => {
  const w = world($, on);
  w.appendTranscript(userRow("orden del principio"));
  await $.session.start(START);
  await w.clock.settle();
  w.hugeTranscript(300 * 1024 * 1024, 100 * 1024 * 1024, `${userRow("orden de en medio")}\n`);
  await askHandoff($, w);
  expect(docOf(w)).toContain("> orden de en medio");
});
