import { test, expect, mock } from "claude-code/testing";
import type { On } from "claude-code";
import { initialState, publish, type State } from "../hooks/core.ts";

const start = { cwd: "/work/project", surface: "terminal" as const, isInteractive: true };
const data = {
  version: 1,
  cwd: start.cwd,
  ticket: "TEST-1",
  at: 1,
  repos: [
    {
      cwd: start.cwd,
      files: [{ path: "a.ts", lines: [1], kind: "changed", staged: true, unstaged: false }],
      branch: "TEST-1",
      pr: { state: "none" },
      coverage: { state: "missing" },
    },
  ],
  allRepos: [],
  bridge: { state: "offline", sessions: [], published: [] },
};
const TOOL = "mcp__workboard__progress";
function world(
  on: On,
  stored?: unknown,
  snap: unknown = data,
  env: Record<string, string> = {},
  // A store the test reads back; the engine's in-memory one otherwise.
  store?: Map<string, unknown>,
  // Characters of compact JSON the store refuses to pass, as Claude Code's does.
  limit = Number.POSITIVE_INFINITY,
) {
  const clock = mock.clock(on);
  if (!store) mock.store(on, stored ? { "session:s1": stored } : {});
  else {
    if (stored) store.set("session:s1", stored);
    on("store.get", (_, e) => ({ value: store.get(e.key) }));
    on("store.set", (_, e) => {
      const size = JSON.stringify(Object.fromEntries([...store, [e.key, e.value]])).length;
      if (size > limit) throw Error(`$.store.set: the store would be ${size} characters, over the ${limit} limit`);
      store.set(e.key, e.value);
      return { value: undefined };
    });
    on("store.delete", (_, e) => (store.delete(e.key), { value: undefined }));
    on("store.keys", () => ({ value: [...store.keys()] }));
  }
  mock.env(on, env);
  const opens: unknown[] = [];
  const commands: string[] = [];
  const tools: string[] = [];
  const toasts: string[] = [];
  const notes: string[] = [];
  let notifying = true;
  const agents: unknown[] = [];
  let bashError = false;
  on("session.start", (_, e) => ({ cwd: e.cwd }));
  on("session.attach", (_, e) => ({ clientId: e.clientId }));
  on("session.cwd", () => ({ value: "/work/project" }));
  let sessionId = "s1";
  on("session.id", () => ({ value: sessionId }));
  on("command.register", (_, e) => {
    commands.push(e.name);
    return { value: { command: e.name } };
  });
  on("tool.register", (_, e) => {
    tools.push(e.name);
    return { value: { tool: TOOL } };
  });
  on("ui.open", (_, e) => {
    opens.push(e);
    return { value: undefined };
  });
  on("agent.list", () => ({ value: agents as never }));
  on("ui.toast", (_, e) => {
    toasts.push(e.text);
    return { value: undefined };
  });
  on("ui.notify", (_, e) => {
    notes.push(e.text);
    return {
      value: notifying
        ? { isSent: true as const, channel: "iterm2" as const }
        : { isSent: false as const, reason: "no-channel" as const },
    };
  });
  let snapshots = 0;
  let snapshotError = false;
  // The temp files the script shares a snapshot through, as `--share <path>` writes them.
  const files = new Map<string, string>();
  let shared = "";
  // Stamps each snapshot with the time it ends, as the script does, instead of `snap.at`: a
  // real one takes about 3 s.
  let stamped = false;
  on("fs.read", (_, e) => (files.has(e.path) ? { value: files.get(e.path)! } : { deny: "ENOENT" }) as never);
  on("process.run", async (_, e) => {
    if (e.argv.includes("snapshot")) snapshots++;
    if (e.argv.includes("snapshot") && snapshotError)
      return { value: { exitCode: 1, stdout: "", stderr: "Agentic OS down" } };
    const out = JSON.stringify(stamped ? { ...(snap as object), at: (await clock.now()) + 3000 } : snap);
    const share = e.argv.indexOf("--share");
    if (share >= 0) files.set((shared = e.argv[share + 1] ?? ""), out);
    return { value: { exitCode: 0, stdout: out, stderr: "" } };
  });
  on("turn.complete", (_, e) => ({ text: e.answer }));
  on("turn.start", (_, e) => ({ turnId: e.turnId }));
  // Every AskUserQuestion ends as an error here, as a question the user closed does.
  on("tool.call", (_, e) =>
    (e.tool === "Bash" && bashError) || e.tool === "AskUserQuestion"
      ? { isError: true as const, result: "Exit code 1", text: "Exit code 1" }
      : { result: "ok" },
  );
  on("ui.render", ($, e) => {
    const { Text } = $.ui.resolve(e);
    return Text({ children: "Native row" });
  });
  on("prompt.submit", (_, e) => ({ text: e.text, context: e.context }));
  return {
    // A resume or a /clear: the process goes on under another id, with no session.start.
    resume: (id: string) => {
      sessionId = id;
    },
    clock,
    snapshots: () => snapshots,
    files,
    // The path the last snapshot was shared at; the key takes the ticket the first one found.
    shared: () => shared,
    stamp: () => {
      stamped = true;
    },
    opens,
    commands,
    tools,
    toasts,
    notes,
    noChannel: () => {
      notifying = false;
    },
    agents,
    bashFails: (value: boolean) => {
      bashError = value;
    },
    snapshotFails: (value: boolean) => {
      snapshotError = value;
    },
  };
}
const saved = (store: Map<string, unknown>) => store.get("session:s1") as State;
const use = (id: string, update: object, state: object = {}, columns = 100, surface: "terminal" | "desktop" = "terminal") =>
  ({
    plugin: "workboard",
    surface,
    component: "ToolUse" as const,
    requestId: id,
    viewport: { columns, rows: 40, isFullscreen: true },
    props: { tool_use_id: id, tool: TOOL, input: { update }, isRunning: false, isErrored: false, isInterrupted: false, output: '{"accepted":true}', onScreen: null, ...state },
  }) as never;
const result = (id: string, surface: "terminal" | "desktop" = "terminal", output = '{"accepted":true}') =>
  ({
    plugin: "workboard",
    surface,
    component: "ToolResult" as const,
    requestId: `r-${id}`,
    props: { tool_use_id: id, tool: TOOL, isErrored: false, output },
  }) as never;

test("the mod opens no pane and registers no /workboard: the plan lives in the chat", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await w.clock.settle();
  expect(w.opens).toHaveLength(0);
  expect(w.commands).toEqual(["workboard-config"]);
  expect(w.tools).toEqual(["progress"]);
});

test("a board saved by an older build loads its plan and drops what the pane kept", async ($, on) => {
  const s = {
    ...publish(initialState("s1", start.cwd), { tasks: [{ id: "now", title: "Still working", state: "running" }] }),
    decisions: [{ id: "choice", question: "Choose", options: ["A"], blocking: true, revision: 1, state: "queued", response: "A" }],
    links: [{ id: "l", at: 1, kind: "sent", peer: "p", source: "native" }],
    observed: ["a.ts"],
    initial: ["b.ts"],
    notice: "viejo",
    turn: { at: 1, ms: 2, edits: 3, commands: 4 },
  };
  const store = new Map<string, unknown>();
  const w = world(on, s, data, {}, store);
  await $.session.start(start);
  await w.clock.settle();
  const now = saved(store);
  expect(now.tasks.map((t) => t.title)).toEqual(["Still working"]);
  expect(Object.keys(now).sort()).toEqual(["agents", "changedAt", "checks", "cwd", "failure", "savedAt", "sessionId", "tasks", "ticket", "version", "working"]);
});

test("the session start prunes the oldest boards to the byte budget, dating old boards by their last turn", async ($, on) => {
  // The store as 0.3.10 left it: no savedAt, 120 boards of ~40 KB (4.8 MB), oldest first.
  const store = new Map<string, unknown>();
  for (let i = 0; i < 120; i++) store.set(`session:old${i}`, { turn: { at: 1000 + i }, initial: ["x".repeat(40_000)] });
  const w = world(on, initialState("s1", start.cwd), data, {}, store);
  await $.session.start(start);
  await w.clock.settle();
  const keys = [...store.keys()];
  expect(keys).toContain("session:s1");
  expect(keys).toContain("session:old119");
  expect(keys).not.toContain("session:old0");
  expect(keys.length).toBeGreaterThan(60);
  expect(JSON.stringify([...store.values()]).length).toBeLessThanOrEqual(3 * 1024 * 1024);
  expect(typeof store.get("prune:at")).toBe("number");
});

test("a prune already run today leaves the boards alone", async ($, on) => {
  const store = new Map<string, unknown>();
  for (let i = 0; i < 120; i++) store.set(`session:old${i}`, { turn: { at: 1000 + i }, initial: ["x".repeat(40_000)] });
  const w = world(on, initialState("s1", start.cwd), data, {}, store);
  store.set("prune:at", await w.clock.now());
  await $.session.start(start);
  await w.clock.settle();
  expect(store.has("session:old0")).toBe(true);
});

test("a full store, already pruned today, prunes on the first failed save", async ($, on) => {
  const store = new Map<string, unknown>();
  for (let i = 0; i < 120; i++) store.set(`session:old${i}`, { turn: { at: 1000 + i }, initial: ["x".repeat(40_000)] });
  const w = world(on, undefined, data, {}, store, 4_194_304);
  store.set("prune:at", await w.clock.now());
  await $.session.start(start);
  await w.clock.settle();
  expect(store.has("session:old0")).toBe(false);
  expect(store.has("session:s1")).toBe(true);
});

test("the progress tool stays in the prompt instead of behind ToolSearch", async ($, on) => {
  on("tool.describe", (_, e) => ({ description: e.description, isDeferred: true }));
  const described = await $.tool.describe({
    tool: "mcp__workboard__progress",
    description: "Publish the plan",
    isDeferred: true,
    provider: { plugin: "workboard", tier: "user" },
  });
  expect(described).toEqual({ description: "Publish the plan", isDeferred: false });
  const other = await $.tool.describe({
    tool: "mcp__other__tool",
    description: "Something else",
    isDeferred: true,
    provider: { plugin: "other", tier: "user" },
  });
  expect(other).toEqual({ description: "Something else", isDeferred: true });
});

test("the plan draws boxed when it starts and when a feature closes, as one rail line in between, and boxed in amber or red when a task blocks or fails", async ($, on) => {
  world(on);
  await $.session.start(start);
  const call = (tool_use_id: string, update: object) => $.tool.call({ tool: TOOL, tool_use_id, update } as never);
  const plan = {
    replace: true,
    tasks: [
      { id: "f", title: "Rutas", state: "running" },
      { id: "f1", parent: "f", title: "Leer las rutas", state: "running" },
      { id: "f2", parent: "f", title: "Probar", state: "pending" },
      { id: "g", title: "Docs", state: "pending" },
    ],
  };
  await call("u1", plan);
  await call("u2", { tasks: [{ id: "f1", state: "completed" }] });
  await call("u3", { tasks: [{ id: "f2", state: "blocked" }] });
  await call("u4", { tasks: [{ id: "f2", state: "completed" }, { id: "f", state: "completed" }] });
  await call("u5", { tasks: [{ id: "g", state: "failed" }] });
  type Mounted = Awaited<ReturnType<typeof $.ui.mount>>;
  const frames = async (m: Mounted) =>
    (await m.findAll({ type: "Box" })).map((b) => b.props as Record<string, unknown>).filter((b) => b.borderStyle === "round").map((b) => b.borderColor);
  const widths = async (m: Mounted) =>
    (await m.findAll({ type: "Box" })).map((b) => b.props as Record<string, unknown>).filter((b) => b.borderStyle === "round").map((b) => b.width);
  const texts = async (m: Mounted) => (await m.findAll({ type: "Text" })).map((t) => String(t.text));
  // The new plan: the whole plan by feature, only the one in progress unfolded.
  const first = await $.ui.mount(use("u1", plan));
  expect(await frames(first)).toEqual(["#4ade80"]);
  // The box keeps a reading width on a wide terminal, takes a narrow one whole, and leaves the
  // desktop to size it.
  expect(await widths(first)).toEqual([64]);
  const again = (columns: number, surface: "terminal" | "desktop") =>
    $.ui.mount({ ...(use("u1", plan, {}, columns, surface) as object), requestId: `u1-${surface}-${columns}` } as never);
  expect(await widths(await again(28, "terminal"))).toEqual([28]);
  expect(await widths(await again(100, "desktop"))).toEqual([undefined]);
  expect((await first.find({ type: "Text", text: "PLAN" }))?.props).toMatchObject({ weight: "semibold", color: "#4ade80" });
  expect(await first.find({ text: "feature 1 de 2" })).toBeDefined();
  expect(await first.find({ type: "Text", text: " 0/3" })).toBeDefined();
  expect(await first.find({ type: "Text", text: "0/2" })).toBeDefined();
  expect(await first.find({ type: "Text", text: "Leer las rutas" })).toBeDefined();
  expect(await first.find({ type: "Text", text: "Docs" })).toBeDefined();
  // A step in between: one line with what closed, the meter and what comes next.
  const step = await $.ui.mount(use("u2", { tasks: [{ id: "f1", state: "completed" }] }));
  expect(await frames(step)).toEqual([]);
  expect((await step.find({ type: "Text", text: "▎" }))?.props.color).toBe("#4ade80");
  expect(await step.find({ type: "Text", text: "Leer las rutas" })).toBeDefined();
  expect(await step.find({ type: "Text", text: " 1/3" })).toBeDefined();
  expect(await step.find({ type: "Text", text: "→ Probar" })).toBeDefined();
  // A blocked task is what the person must see: its own box, in amber.
  const blocked = await $.ui.mount(use("u3", { tasks: [{ id: "f2", state: "blocked" }] }));
  expect(await frames(blocked)).toEqual(["#fbbf24"]);
  expect(await blocked.find({ text: "1 bloqueada" })).toBeDefined();
  expect((await blocked.find({ type: "Text", text: "Probar" }))?.props.weight).toBe("semibold");
  // A feature closing brings the whole plan back, now on the next feature.
  const closed = await $.ui.mount(use("u4", {}));
  expect(await frames(closed)).toEqual(["#4ade80"]);
  expect(await closed.find({ text: "feature 2 de 2" })).toBeDefined();
  expect(await closed.find({ type: "Text", text: " 2/3" })).toBeDefined();
  expect(await texts(closed)).not.toContain("Leer las rutas");
  const failed = await $.ui.mount(use("u5", {}));
  expect(await frames(failed)).toEqual(["#f87171"]);
  expect(await failed.find({ text: "1 fallida" })).toBeDefined();
  // A later plan that reuses the id never rewrites the old row: it was frozen when it ran.
  await call("u6", { replace: true, tasks: [{ id: "f1", title: "Escribir tests", state: "running" }] });
  await step.redraw();
  expect(await step.find({ type: "Text", text: "Leer las rutas" })).toBeDefined();
  expect(await step.find({ type: "Text", text: "Escribir tests" })).toBeUndefined();
  // A refused or running call keeps the engine's row. The engine hands a mod tool's refusal
  // with `isErrored` false and the error as its output (seen on 2.1.331), so the output decides.
  for (const [i, state] of [{ isErrored: true }, { isRunning: true }, { isInterrupted: true }, { output: "Error: Invalid id" }, { output: undefined }].entries()) {
    const native = await $.ui.mount(use(`n-${i}`, { tasks: [{ id: "x", state: "completed" }] }, state));
    expect(await native.find({ text: "Native row" })).toBeDefined();
  }
  expect(await (await $.ui.mount(result("n-3", "terminal", "Error: Invalid id"))).find({ text: "Native row" })).toBeDefined();
  // The result row says the board changed under a box, and takes no line under a rail.
  expect((await (await $.ui.mount(result("u1"))).find({ type: "Text", text: "  ⎿ tablero actualizado" }))?.props).toMatchObject({ dimColor: true });
  expect(await (await $.ui.mount(result("u1", "desktop"))).find({ type: "Text", text: /^tablero actualizado$/ })).toBeDefined();
  expect(await texts(await $.ui.mount(result("u2")))).toEqual([]);
});

test("a call from before this process is drawn from its input: a new plan boxed, a step as a rail without meter that takes its title from the saved board", async ($, on) => {
  world(on);
  await $.session.start(start);
  const emptied = await $.ui.mount(use("old1", { replace: true, tasks: [], ticket: null }));
  expect(await emptied.find({ type: "Text", text: "vaciado" })).toBeDefined();
  expect(await emptied.find({ type: "Text", text: "ticket quitado" })).toBeDefined();
  const plan = await $.ui.mount(use("old2", { replace: true, tasks: [{ id: "f", title: "Rutas", state: "running" }, { id: "f1", parent: "f", title: "Leer", state: "pending" }] }));
  expect(await plan.find({ type: "Text", text: "Leer" })).toBeDefined();
  const step = await $.ui.mount(use("old3", { tasks: [{ id: "f1", state: "completed" }] }));
  expect(await step.find({ type: "Text", text: "f1" })).toBeDefined();
  expect((await step.findAll({ type: "Text" })).some((t) => /\d\/\d/.test(String(t.text)))).toBe(false);
  // Its result follows the rail drawn above it; one whose call never drew keeps the dim line.
  expect(await (await $.ui.mount(result("old3"))).findAll({ type: "Text" })).toEqual([]);
  expect(await (await $.ui.mount(result("old4"))).find({ text: "  ⎿ tablero actualizado" })).toBeDefined();
  // With a board saved, the step reads by its title instead of its id.
  await $.tool.call({ tool: TOOL, tool_use_id: "now", update: { replace: true, tasks: [{ id: "f", title: "Rutas", state: "running" }, { id: "f1", parent: "f", title: "Leer las rutas", state: "pending" }] } } as never);
  expect(await (await $.ui.mount(use("old5", { tasks: [{ id: "f1", state: "completed" }] }))).find({ type: "Text", text: "Leer las rutas" })).toBeDefined();
});

// The kit draws the engine's row as "Native row" and shows nothing of the props handed to it: the
// label itself is covered in core.spec.ts.
test("the agent row stays the engine's own: the mod draws no tree in its place", async ($, on) => {
  world(on);
  await $.session.start(start);
  const row = await $.ui.mount({
    plugin: "workboard",
    surface: "terminal",
    component: "AgentRow",
    requestId: "row",
    props: { id: "a1", description: "Leer", type: "Explore", status: "running", label: "Leer las rutas", model: "claude-haiku-5-5", tokenCount: 19488 },
  } as never);
  expect((await row.findAll({ type: "Text" })).map((t) => t.text)).toEqual(["Native row"]);
});

test("a plan of more than eight features shows the eight nearest the current one", async ($, on) => {
  world(on);
  await $.session.start(start);
  const tasks = Array.from({ length: 11 }, (_, i) => ({ id: `t${i}`, title: `Feature ${i}`, state: i < 6 ? "completed" : i === 6 ? "running" : "pending" }));
  await $.tool.call({ tool: TOOL, tool_use_id: "big", update: { replace: true, tasks } } as never);
  const m = await $.ui.mount(use("big", {}));
  expect(await m.find({ text: "feature 7 de 11" })).toBeDefined();
  expect(await m.find({ type: "Text", text: "Feature 6" })).toBeDefined();
  expect(await m.find({ type: "Text", text: "Feature 0" })).toBeUndefined();
  expect(await m.find({ text: "… y 3 más" })).toBeDefined();
});

// The desktop app starts the session as -p does (no surface, not interactive) and joins it
// afterwards: only then does the board come up, once however many clients join.
test("the desktop gets the tool once it joins; a headless session gets none", async ($, on) => {
  const w = world(on);
  await $.session.start({ cwd: "/work/project", surface: null, isInteractive: false });
  await w.clock.settle();
  expect(w.tools).toHaveLength(0);
  expect(w.snapshots()).toBe(0);
  await $.session.attach({ surface: "desktop", clientId: "desktop:default" });
  await $.session.attach({ surface: "desktop", clientId: "desktop:2" });
  await w.clock.settle();
  expect(w.tools).toHaveLength(1);
  expect(w.opens).toHaveLength(0);
});

test("the progress tool answers with text the host accepts", async ($, on) => {
  const store = new Map<string, unknown>();
  const w = world(on, undefined, data, {}, store);
  await $.session.start(start);
  await w.clock.settle();
  const r = await $.tool.call({ tool: TOOL, update: { tasks: [{ id: "read", title: "Read the routes", state: "running" }] } });
  expect(typeof r.result).toBe("string");
  expect(JSON.parse(r.result as string)).toMatchObject({ accepted: true });
  // A partial update keeps the title; decisions are refused toward the native dialog.
  const update = await $.tool.call({ tool: TOOL, update: { tasks: [{ id: "read", state: "blocked" }] } });
  expect(JSON.parse(update.result as string)).toEqual({ accepted: true });
  const refused = await $.tool.call({ tool: TOOL, update: { decisions: [{ id: "d", question: "Which?", options: ["A"], blocking: true }] } });
  expect(refused.isError).toBe(true);
  expect(refused.result).toContain("AskUserQuestion");
  await w.clock.settle();
  expect(saved(store).tasks).toEqual([{ id: "read", title: "Read the routes", state: "blocked", dependsOn: [] }]);
});

test("a resume moves the board to the resumed session's saved plan", async ($, on) => {
  const s = publish(initialState("s1", start.cwd), { tasks: [{ id: "a", title: "Resumed plan", state: "running" }] });
  const w = world(on, s);
  w.resume("fresh");
  await $.session.start(start);
  await w.clock.settle();
  // The fresh session has no task "a": an {id, state} update for it is refused.
  expect((await $.tool.call({ tool: TOOL, update: { tasks: [{ id: "a", state: "completed" }] } })).isError).toBe(true);
  w.resume("s1");
  await w.clock.advance(15000);
  await w.clock.settle();
  expect((await $.tool.call({ tool: TOOL, update: { tasks: [{ id: "a", state: "completed" }] } })).isError).toBeUndefined();
});

test("a plan published right after a /clear is saved in the new session, not over the old one", async ($, on) => {
  const store = new Map<string, unknown>();
  const s = publish(initialState("s1", start.cwd), { tasks: [{ id: "a", title: "Old plan", state: "running" }] });
  const w = world(on, s, data, {}, store);
  await $.session.start(start);
  await w.clock.settle();
  w.resume("s2");
  // No tick in between: the call itself follows the id.
  await $.tool.call({ tool: TOOL, update: { tasks: [{ id: "b", title: "New plan", state: "running" }] } });
  await w.clock.settle();
  expect(saved(store).tasks.map((t) => t.id)).toEqual(["a"]);
  expect((store.get("session:s2") as State).tasks.map((t) => t.id)).toEqual(["b"]);
});

test("an idle session snapshots every 5 minutes; a turn in progress every 15 s", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await w.clock.settle();
  const first = w.snapshots();
  expect(first).toBe(1);
  await w.clock.advance(60000);
  await w.clock.settle();
  expect(w.snapshots()).toBe(first);
  await w.clock.advance(240000);
  await w.clock.settle();
  expect(w.snapshots()).toBe(first + 1);
  await $.turn.start({ text: "Work", turnId: "t1" });
  await w.clock.advance(15000);
  await w.clock.settle();
  expect(w.snapshots()).toBe(first + 2);
});

test("an agent running between turns keeps the 15 s snapshot; its end refreshes once, then the idle pace", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await w.clock.settle();
  w.agents.push({ id: "a1", description: "Find the routes", type: "Explore", status: "running" });
  await w.clock.advance(15000);
  await w.clock.settle();
  expect(w.snapshots()).toBe(2);
  (w.agents[0] as { status: string }).status = "completed";
  await $.turn.complete({ answer: "done", durationMs: 1, isAborted: false, turnId: "ta1", reason: "answer", agentId: "a1" });
  await w.clock.advance(15000);
  await w.clock.settle();
  expect(w.snapshots()).toBe(3);
  await w.clock.advance(60000);
  await w.clock.settle();
  expect(w.snapshots()).toBe(3);
});

test("a busy tick reuses another session's snapshot under 15 s old; its own, an older one and the turn's end spawn", async ($, on) => {
  const w = world(on);
  w.stamp();
  await $.session.start(start);
  await w.clock.settle();
  await $.turn.start({ text: "Work", turnId: "t1" });
  // The first snapshot found the ticket, so the key changes once.
  await w.clock.advance(15000);
  await w.clock.settle();
  expect(w.snapshots()).toBe(2);
  const path = w.shared();
  expect(path).toMatch(/^\/tmp\/workboard-[0-9a-f]{16}\.json$/);
  // Alone, a session never reuses its own copy, 12 s old at the next tick: the 15 s pace holds.
  await w.clock.advance(15000);
  await w.clock.settle();
  expect(w.snapshots()).toBe(3);
  // Another session on the same key wrote a copy 1 s before the tick.
  await w.clock.advance(14000);
  w.files.set(path, JSON.stringify({ ...data, at: await w.clock.now(), ticket: "OTHER-2" }));
  await w.clock.advance(1000);
  await w.clock.settle();
  expect(w.snapshots()).toBe(3);
  // That copy is now 16 s old.
  await w.clock.advance(15000);
  await w.clock.settle();
  expect(w.snapshots()).toBe(4);
  // A fresh copy does not hold back the turn's end: it spawns and rewrites the file.
  w.files.set(path, JSON.stringify({ ...data, at: await w.clock.now() }));
  await $.turn.complete({ answer: "done", durationMs: 1, isAborted: false, turnId: "t1", reason: "answer" });
  await w.clock.settle();
  expect(w.snapshots()).toBe(5);
  expect(JSON.parse(w.files.get(path)!).at).toBe((await w.clock.now()) + 3000);
  // A copy newer than the one held but minutes old by the idle refresh is not reused.
  w.files.set(path, JSON.stringify({ ...data, at: (await w.clock.now()) + 4000 }));
  await w.clock.advance(300000);
  await w.clock.settle();
  expect(w.snapshots()).toBe(6);
});

test("a malformed shared file is a miss: the tick spawns", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await w.clock.settle();
  await $.turn.start({ text: "Work", turnId: "t1" });
  await w.clock.advance(15000);
  await w.clock.settle();
  const path = w.shared();
  await w.clock.advance(14000);
  w.files.set(path, "{not json");
  await w.clock.advance(1000);
  await w.clock.settle();
  expect(w.snapshots()).toBe(3);
  await w.clock.advance(14000);
  w.files.set(path, JSON.stringify({ version: 1, at: await w.clock.now(), repos: "nope" }));
  await w.clock.advance(1000);
  await w.clock.settle();
  expect(w.snapshots()).toBe(4);
});

test("an idle session whose snapshot failed retries on the next 15 s tick", async ($, on) => {
  const w = world(on);
  w.snapshotFails(true);
  await $.session.start(start);
  await w.clock.settle();
  expect(w.snapshots()).toBe(1);
  w.snapshotFails(false);
  await w.clock.advance(15000);
  await w.clock.settle();
  expect(w.snapshots()).toBe(2);
  await w.clock.advance(60000);
  await w.clock.settle();
  expect(w.snapshots()).toBe(2);
});

test("local checks say whether they passed or failed; other commands are not checks", async ($, on) => {
  const store = new Map<string, unknown>();
  const w = world(on, undefined, data, {}, store);
  await $.session.start(start);
  await w.clock.settle();
  await $.tool.call({ tool: "Bash", command: "bun test", description: "Run unit tests", tool_use_id: "c1" });
  await $.tool.call({ tool: "Bash", command: "grep -n test src", description: "Find tests", tool_use_id: "c2" });
  w.bashFails(true);
  await $.tool.call({ tool: "Bash", command: "npm run lint", description: "Lint", tool_use_id: "c3" });
  // tail decides this exit status, so the check claims nothing.
  w.bashFails(false);
  await $.tool.call({ tool: "Bash", command: "bun test 2>&1 | tail -5", description: "Piped tests", tool_use_id: "c4" });
  await w.clock.settle();
  expect(saved(store).checks.map((c) => [c.title, c.state])).toEqual([
    ["Run unit tests", "passed"],
    ["Lint", "failed"],
    ["Piped tests", "unknown"],
  ]);
});


test("the bridge receives only the session fields Agentic OS accepts", async ($, on) => {
  const posts: { url: string; body: Record<string, unknown> }[] = [];
  on("http.fetch", (_, e) => {
    posts.push({ url: e.url, body: JSON.parse(String(e.init?.body ?? "{}")) });
    return { value: { status: 200, ok: true, headers: {}, text: "{}" } };
  });
  const s = publish(initialState("s1", start.cwd), {
    tasks: [
      { id: "f", title: "Feature", state: "running" },
      { id: "f1", title: "Step", state: "running", parent: "f" },
    ],
  });
  const w = world(
    on,
    s,
    { ...data, bridge: { ...data.bridge, state: "connected" } },
    {
      AOS_AGENT_ID: "agent-1",
    },
  );
  await $.session.start(start);
  await w.clock.settle();
  const body = posts.find((p) => p.url.endsWith("/api/workboard/session"))?.body;
  expect(body).toBeDefined();
  expect(Object.keys(body!).sort()).toEqual([
    "agents",
    "checks",
    "cwd",
    "decisions",
    "failure",
    "robin",
    "sessionId",
    "tasks",
    "ticket",
    "version",
    "working",
  ]);
  expect(body!.tasks).toEqual([
    { id: "f", title: "Feature", state: "running", dependsOn: [] },
    { id: "f1", title: "Step", state: "running", dependsOn: [] },
  ]);
  // Agentic OS still requires the array; it stays empty.
  expect(body!.decisions).toEqual([]);
});

test("closing a question is the user's move, not a failure", async ($, on) => {
  const store = new Map<string, unknown>();
  const w = world(on, undefined, data, {}, store);
  await $.session.start(start);
  await w.clock.settle();
  await $.tool.call({ tool: "AskUserQuestion", questions: [], tool_use_id: "q1" } as never);
  await w.clock.settle();
  expect(saved(store).failure).toBeNull();
  w.bashFails(true);
  await $.tool.call({ tool: "Bash", command: "false", tool_use_id: "b1" });
  await w.clock.settle();
  expect(saved(store).failure?.text).toBe("Bash: falló");
});


test("notifications: a failed task, the finished plan, a question, a plan to approve, a long turn", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await w.clock.settle();
  const progress = (tasks: unknown[]) => $.tool.call({ tool: "mcp__workboard__progress", update: { tasks } });
  await progress([{ id: "a", title: "Esquema", state: "running" }]);
  expect(w.notes).toEqual([]);
  await progress([{ id: "a", state: "failed" }]);
  await progress([{ id: "a", state: "failed" }]);
  expect(w.notes).toEqual(["Tarea fallida: Esquema"]);
  await progress([{ id: "a", state: "completed" }]);
  expect(w.notes.at(-1)).toBe("Plan completado: 1 tarea");
  await $.tool.call({ tool: "AskUserQuestion", questions: [] } as never);
  expect(w.notes.at(-1)).toBe("Esperando tu respuesta");
  await $.tool.call({ tool: "ExitPlanMode" } as never);
  expect(w.notes.at(-1)).toBe("Plan listo para aprobar");
  const before = w.notes.length;
  const turn = (durationMs: number, turnId: string) =>
    $.turn.complete({ answer: "Hecho.", durationMs, isAborted: false, turnId, reason: "answer" });
  // A long turn the person answered 40 s ago stays quiet; so does a short one.
  await w.clock.advance(40_000);
  await turn(200_000, "t1");
  expect(w.notes.length).toBe(before);
  await w.clock.advance(121_000);
  await turn(5_000, "t2");
  expect(w.notes.length).toBe(before);
  // Unattended for two minutes and more: the move is the person's.
  await turn(200_000, "t3");
  expect(w.notes.at(-1)).toBe("Claude ha terminado; te toca");
  // No channel to notify through: a toast carries it instead.
  w.noChannel();
  await $.tool.call({ tool: "AskUserQuestion", questions: [] } as never);
  await w.clock.settle();
  expect(w.toasts).toContain("Esperando tu respuesta");
});

test(
  "$.workboard.plan exposes tasks, detects disjoint non-empty plan switches and completions, and follows session id",
  {
    plugins: [
      {
        name: "handoff",
        register(on) {
          on("command.run", { command: "probe-plan" }, async ($, e) => {
            const plan = await $.workboard.plan(e.args ? { sessionId: e.args } : undefined);
            return { text: JSON.stringify(plan) };
          });
        },
      },
    ],
  },
  async ($, on) => {
    const w = world(on);
    await $.session.start(start);
    await w.clock.settle();
    const readPlan = async (args = "") => JSON.parse(String((await $.command.run({ command: "probe-plan", args } as never)).text));
    const call = (update: object) => $.tool.call({ tool: TOOL, update } as never);

    // First plan: planSwitchSeq stays 0.
    await call({
      replace: true,
      ticket: "ABC-1",
      tasks: [
        { id: "a1", title: "Auth backend", state: "running" },
        { id: "a2", title: "Auth tests", state: "pending" },
      ],
    });
    expect(await readPlan("s1")).toMatchObject({
      sessionId: "s1",
      ticket: "ABC-1",
      planSwitchSeq: 0,
      planCompletedSeq: 0,
      open: 2,
      total: 2,
    });

    // Same-ID replace refresh: planSwitchSeq stays 0.
    await call({
      replace: true,
      tasks: [
        { id: "a1", title: "Auth backend", state: "completed" },
        { id: "a2", title: "Auth tests", state: "completed" },
      ],
    });
    expect(await readPlan("s1")).toMatchObject({ planSwitchSeq: 0, planCompletedSeq: 1, open: 0, total: 2 });

    // Switch to a completely different non-empty plan: planSwitchSeq increments to 1.
    await call({
      replace: true,
      tasks: [{ id: "b1", title: "Billing invoice export", state: "running" }],
    });
    expect(await readPlan("s1")).toMatchObject({
      planSwitchSeq: 1,
      planCompletedSeq: 1,
      open: 1,
      total: 1,
      tasks: [{ id: "b1", title: "Billing invoice export", state: "running", dependsOn: [] }],
    });

    // Emptying the board (`replace: true, tasks: []`) is NOT a plan switch.
    await call({ replace: true, tasks: [] });
    expect(await readPlan("s1")).toMatchObject({ planSwitchSeq: 1, open: 0, total: 0, tasks: [] });

    // Querying with a new session id right after /clear returns an empty plan.
    expect(await readPlan("s2")).toMatchObject({
      sessionId: "s2",
      ticket: null,
      tasks: [],
      planSwitchSeq: 0,
      planCompletedSeq: 0,
      open: 0,
      total: 0,
    });
  },
);

test(
  "$.workboard.restore repopulates tasks into a new session without bumping planSwitchSeq, persists on next prompt, and rejects invalid payloads",
  {
    plugins: [
      {
        name: "handoff",
        register(on) {
          on("command.run", { command: "probe-restore" }, async ($, e) => {
            const payload = JSON.parse(String(e.args || "{}"));
            const result = await $.workboard.restore(payload);
            const plan = await $.workboard.plan({ sessionId: payload.sessionId });
            return { text: JSON.stringify({ result, plan }) };
          });
        },
      },
    ],
  },
  async ($, on) => {
    const store = new Map<string, unknown>();
    const w = world(on, undefined, data, {}, store);
    await $.session.start(start);
    await w.clock.settle();
    const runRestore = async (payload: object) =>
      JSON.parse(String((await $.command.run({ command: "probe-restore", args: JSON.stringify(payload) } as never)).text));

    // Rejects empty tasks and cyclic DAGs.
    const empty = await runRestore({ sessionId: "s2", tasks: [] });
    expect(empty.result).toMatchObject({ restored: false, count: 0 });
    const cyclic = await runRestore({
      sessionId: "s2",
      tasks: [
        { id: "a", title: "A", state: "pending", dependsOn: ["b"] },
        { id: "b", title: "B", state: "pending", dependsOn: ["a"] },
      ],
    });
    expect(cyclic.result.restored).toBe(false);

    // Simulates /clear to s2 followed by mechanical restore before tick runs.
    w.resume("s2");
    const ok = await runRestore({
      sessionId: "s2",
      ticket: "PROJ-9",
      tasks: [
        { id: "t1", title: "Migrate API", state: "completed" },
        { id: "t2", title: "Add integration test", state: "running", dependsOn: ["t1"] },
      ],
    });
    expect(ok.result).toEqual({ restored: true, count: 2 });
    expect(ok.plan).toMatchObject({
      sessionId: "s2",
      ticket: "PROJ-9",
      planSwitchSeq: 0,
      planCompletedSeq: 0,
      open: 1,
      total: 2,
    });

    // Submitting the resume prompt flushes persistence to $.store without wiping tasks via adopt().
    await $.prompt.submit({ text: "Session resumed", origin: { kind: "composer" } } as never);
    await w.clock.settle();
    expect(store.get("session:s2")).toMatchObject({
      sessionId: "s2",
      ticket: "PROJ-9",
      tasks: [
        { id: "t1", title: "Migrate API", state: "completed", dependsOn: [] },
        { id: "t2", title: "Add integration test", state: "running", dependsOn: ["t1"] },
      ],
    });
  },
);
