import { test, expect, mock } from "claude-code/testing";
import type { On } from "claude-code";
import { initialState, publish, type State } from "../hooks/core.ts";

const start = { cwd: "/work/project", surface: "terminal" as const, isInteractive: true };
const TOOL = "mcp__workboard__progress";
function world(
  on: On,
  stored?: unknown,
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
  // Every process the mod starts, by its first two words and how it answers.
  const runs: string[] = [];
  // The folders the code was read in.
  const dirs: string[] = [];
  const answers: Record<string, string> = {
    "git rev-parse": "/work/project\n",
    "git status": "# branch.oid abc\0# branch.head main\0",
    "gh pr": JSON.stringify({ headRefOid: "abc", baseRefName: "main", statusCheckRollup: [{ state: "SUCCESS" }] }),
  };
  on("process.run", (_, e) => {
    const name = e.argv.includes("diff") ? "git diff" : e.argv.slice(0, 2).join(" ");
    runs.push(name);
    if (name === "/bin/sh -c") dirs.push(String((e as { init?: { cwd?: string }; cwd?: string }).init?.cwd ?? (e as { cwd?: string }).cwd));
    const stdout = answers[name];
    return { value: { exitCode: stdout === undefined ? 1 : 0, stdout: stdout ?? "", stderr: "no pull requests found", isStdoutTruncated: false, isStderrTruncated: false } };
  });
  // Files by path, with the time each was written.
  const files = new Map<string, { text: string; mtimeMs: number }>();
  on("fs.stat", (_, e) => {
    const f = files.get(e.path);
    return (f ? { value: { kind: "file", size: f.text.length, mtimeMs: f.mtimeMs, isLink: false } } : { deny: "ENOENT" }) as never;
  });
  on("fs.read", (_, e) => (files.has(e.path) ? { value: files.get(e.path)!.text } : { deny: "ENOENT" }) as never);
  const posts: { url: string; body: Record<string, unknown> }[] = [];
  let postStatus = 200;
  on("http.fetch", (_, e) => {
    posts.push({ url: e.url, body: JSON.parse(String(e.init?.body ?? "{}")) });
    return { value: { status: postStatus, ok: postStatus === 200, headers: {}, text: "{}" } };
  });
  on("turn.complete", (_, e) => ({ text: e.answer }));
  on("turn.start", (_, e) => ({ turnId: e.turnId }));
  on("tool.call", (_, e) =>
    e.tool === "Bash" && bashError
      ? { isError: true as const, result: "Exit code 1", text: "Exit code 1" }
      : { result: "ok" },
  );
  on("ui.render", ($, e) => {
    const { Text } = $.ui.resolve(e);
    return Text({ children: "Native row" });
  });
  on("prompt.submit", (_, e) => ({ text: e.text, context: e.context }));
  return {
    dirs,
    // A resume or a /clear: the process goes on under another id, with no session.start.
    resume: (id: string) => {
      sessionId = id;
    },
    clock,
    runs,
    answers,
    files,
    posts,
    postsFail: (status: number) => {
      postStatus = status;
    },
    opens,
    commands,
    tools,
    toasts,
    notes,
    noChannel: () => {
      notifying = false;
    },
    bashFails: (value: boolean) => {
      bashError = value;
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

test("the mod opens no pane and registers no command: the plan lives in the chat", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await w.clock.settle();
  expect(w.opens).toHaveLength(0);
  expect(w.commands).toEqual([]);
  expect(w.tools).toEqual(["progress"]);
});

test("a board saved by an older build loads its plan, and only the plan is saved again", async ($, on) => {
  const s = {
    ...initialState("s1", start.cwd),
    tasks: [{ id: "now", title: "Still working", state: "running", dependsOn: ["x"] }],
    checks: [{ id: "c", title: "Tests", state: "passed", at: 1 }],
    agents: [],
    observed: ["a.ts"],
    turn: { at: 1 },
  };
  const store = new Map<string, unknown>();
  const w = world(on, s, {}, store);
  await $.session.start(start);
  await $.tool.call({ tool: TOOL, update: { tasks: [{ id: "now", state: "completed" }] } });
  await w.clock.settle();
  expect(saved(store).tasks).toEqual([{ id: "now", title: "Still working", state: "completed" }]);
  expect(Object.keys(saved(store)).sort()).toEqual(["changedAt", "cwd", "savedAt", "sessionId", "tasks", "ticket", "version"]);
});

const task = { id: "a", title: "A", state: "running" };
const day = 24 * 60 * 60 * 1000;
test("the first start of the day drops the empty boards and those of over 14 days, once", async ($, on) => {
  const store = new Map<string, unknown>();
  const w = world(on, undefined, {}, store);
  const now = await w.clock.now();
  const fill = () => {
    store.set("session:old", { savedAt: now - 15 * day, tasks: [task] });
    store.set("session:empty", { savedAt: now, tasks: [] });
    store.set("session:recent", { savedAt: now - day, tasks: [task] });
  };
  fill();
  await $.session.start(start);
  await w.clock.settle();
  expect([...store.keys()].sort()).toEqual(["prune:at", "session:recent"]);
});

test("a prune already run today leaves the boards alone, and a session without a plan saves nothing", async ($, on) => {
  const store = new Map<string, unknown>();
  const w = world(on, undefined, {}, store);
  store.set("session:old", { savedAt: 0, tasks: [task] });
  store.set("prune:at", await w.clock.now());
  await $.session.start(start);
  await $.tool.call({ tool: "Bash", command: "bun test", tool_use_id: "c1" });
  await $.turn.complete({ answer: "done", durationMs: 1, isAborted: false, turnId: "t1", reason: "answer" });
  await w.clock.settle();
  expect([...store.keys()].sort()).toEqual(["prune:at", "session:old"]);
});

test("a full store drops its oldest half and the plan is saved; one that stays full says so and the plan goes on", async ($, on) => {
  const store = new Map<string, unknown>();
  const w = world(on, undefined, {}, store, 45_000);
  const now = await w.clock.now();
  store.set("prune:at", now);
  for (let i = 0; i < 4; i++) store.set(`session:o${i}`, { savedAt: now - day + i, tasks: [{ ...task, title: "x".repeat(12_000) }] });
  await $.session.start(start);
  const publishTask = (title: string) => $.tool.call({ tool: TOOL, update: { tasks: [{ id: "a", title }] } });
  expect((await publishTask("Mine")).isError).toBeUndefined();
  await w.clock.settle();
  expect([...store.keys()].sort()).toEqual(["prune:at", "session:o2", "session:o3", "session:s1"]);
  expect(w.toasts).toEqual([]);
  store.set("other", "x".repeat(46_000));
  expect((await publishTask("Again")).isError).toBeUndefined();
  await w.clock.settle();
  expect(w.toasts[0]).toContain("no se ha podido guardar");
});

test("an emptied plan leaves the store, so a resume does not bring it back", async ($, on) => {
  const store = new Map<string, unknown>();
  const w = world(on, undefined, {}, store);
  await $.session.start(start);
  await $.tool.call({ tool: TOOL, update: { tasks: [task] } });
  await w.clock.settle();
  expect(store.has("session:s1")).toBe(true);
  await $.tool.call({ tool: TOOL, update: { replace: true, tasks: [] } });
  await w.clock.settle();
  expect(store.has("session:s1")).toBe(false);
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
  expect(w.runs).toEqual([]);
  await $.session.attach({ surface: "desktop", clientId: "desktop:default" });
  await $.session.attach({ surface: "desktop", clientId: "desktop:2" });
  await w.clock.settle();
  expect(w.tools).toHaveLength(1);
  expect(w.opens).toHaveLength(0);
});

test("the progress tool answers with text the host accepts", async ($, on) => {
  const store = new Map<string, unknown>();
  const w = world(on, undefined, {}, store);
  await $.session.start(start);
  await w.clock.settle();
  const r = await $.tool.call({ tool: TOOL, update: { tasks: [{ id: "read", title: "Read the routes", state: "running" }] } });
  expect(typeof r.result).toBe("string");
  expect(JSON.parse(r.result as string)).toMatchObject({ accepted: true });
  // A partial update keeps the title.
  const update = await $.tool.call({ tool: TOOL, update: { tasks: [{ id: "read", state: "blocked" }] } });
  expect(JSON.parse(update.result as string)).toEqual({ accepted: true });
  const refused = await $.tool.call({ tool: TOOL, update: { tasks: [{ id: "f1.1", title: "Dot" }] } });
  expect([refused.isError, refused.result]).toEqual([true, "Error: Invalid id"]);
  await w.clock.settle();
  expect(saved(store).tasks).toEqual([{ id: "read", title: "Read the routes", state: "blocked" }]);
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
  const w = world(on, s, {}, store);
  await $.session.start(start);
  await w.clock.settle();
  w.resume("s2");
  // No tick in between: the call itself follows the id.
  await $.tool.call({ tool: TOOL, update: { tasks: [{ id: "b", title: "New plan", state: "running" }] } });
  await w.clock.settle();
  expect(saved(store).tasks.map((t) => t.id)).toEqual(["a"]);
  expect((store.get("session:s2") as State).tasks.map((t) => t.id)).toEqual(["b"]);
});

const turn = { answer: "done", durationMs: 1, isAborted: false, reason: "answer" as const };
const probe = {
  plugins: [
    {
      name: "hud",
      register(on: On) {
        on("command.run", { command: "probe" }, async ($) => ({ text: JSON.stringify(await $.workboard.summary({ now: await $.clock.now() })) }));
      },
    },
  ],
};
test("an idle session with its CI finished starts no process; a turn reads git alone each 15 s", probe, async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await w.clock.settle();
  expect(w.runs).toEqual(["git rev-parse", "git status", "gh pr"]);
  expect(JSON.parse(String((await $.command.run({ command: "probe", args: "" } as never)).text))).toEqual({ ci: { passed: 1, failed: 0, total: 1, isDoubtful: false } });
  w.runs.length = 0;
  await w.clock.advance(600_000);
  await w.clock.settle();
  expect(w.runs).toEqual([]);
  await $.turn.start({ text: "Work", turnId: "t1" });
  await w.clock.advance(15_000);
  await w.clock.settle();
  expect(w.runs).toEqual(["git status"]);
  // Same commit, CI green: the turn's end has nothing to ask GitHub.
  await $.turn.complete({ ...turn, turnId: "t1" });
  await w.clock.settle();
  expect(w.runs).toEqual(["git status", "git status"]);
  w.answers["git status"] = "# branch.oid def\0# branch.head main\0";
  await $.turn.complete({ ...turn, turnId: "t2" });
  await w.clock.settle();
  expect(w.runs.at(-1)).toBe("gh pr");
});

test("CI still running is asked each minute, for fifteen minutes after the turn", async ($, on) => {
  const w = world(on);
  w.answers["gh pr"] = JSON.stringify({ headRefOid: "abc", baseRefName: "main", statusCheckRollup: [{ status: "IN_PROGRESS" }] });
  await $.session.start(start);
  await $.turn.complete({ ...turn, turnId: "t1" });
  await w.clock.settle();
  w.runs.length = 0;
  for (let i = 0; i < 80; i++) {
    await w.clock.advance(15_000);
    await w.clock.settle();
  }
  expect(new Set(w.runs)).toEqual(new Set(["gh pr"]));
  expect(w.runs.length).toBe(14);
});

test("a coverage.xml costs one diff at the end of a turn, and is in doubt once a changed file is newer", probe, async ($, on) => {
  const w = world(on);
  const coverage = async () => JSON.parse(String((await $.command.run({ command: "probe", args: "" } as never)).text)).coverage;
  w.answers["git diff"] = "diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n@@ -1 +1,2 @@\n+x\n+y\n";
  w.files.set("/work/project/a.py", { text: "x", mtimeMs: 1 });
  await $.session.start(start);
  await w.clock.settle();
  expect(w.runs).not.toContain("git diff");
  w.files.set("/work/project/coverage.xml", { text: '<coverage><class filename="a.py"><line number="1" hits="1"/><line number="2" hits="0"/></class></coverage>', mtimeMs: 5 });
  await $.turn.complete({ ...turn, turnId: "t1" });
  await w.clock.settle();
  expect(w.runs.filter((r) => r === "git diff")).toHaveLength(1);
  expect(await coverage()).toEqual({ percent: 50, isDoubtful: false });
  w.files.set("/work/project/a.py", { text: "x", mtimeMs: 9 });
  await $.turn.complete({ ...turn, turnId: "t2" });
  await w.clock.settle();
  expect(await coverage()).toEqual({ percent: 50, isDoubtful: true });
});

test("a piped test run takes back the green before it", probe, async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await w.clock.settle();
  const local = async () => JSON.parse(String((await $.command.run({ command: "probe", args: "" } as never)).text)).local;
  await $.tool.call({ tool: "Bash", command: "bun test", tool_use_id: "c1" });
  expect(await local()).toBe("passed");
  await $.tool.call({ tool: "Bash", command: "bun test 2>&1 | tail -5", tool_use_id: "c2" });
  expect(await local()).toBeUndefined();
  w.bashFails(true);
  await $.tool.call({ tool: "Bash", command: "bun test", tool_use_id: "c3" });
  expect(await local()).toBe("failed");
});

test("a pass from before the last edit is stale once the turn ends, and a new run settles it", probe, async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await w.clock.settle();
  const local = async () => JSON.parse(String((await $.command.run({ command: "probe", args: "" } as never)).text)).local;
  w.answers["/bin/sh -c"] = "one\n";
  await $.tool.call({ tool: "Bash", command: "bun test", tool_use_id: "c1" });
  await $.turn.complete({ ...turn, turnId: "t1" });
  expect(await local()).toBe("passed");
  w.answers["/bin/sh -c"] = "two\n";
  await $.turn.complete({ ...turn, turnId: "t2" });
  expect(await local()).toBe("stale");
  await $.tool.call({ tool: "Bash", command: "bun test", tool_use_id: "c2" });
  expect(await local()).toBe("passed");
  // A check in another copy is compared with the code of that copy.
  await $.tool.call({ tool: "Bash", command: "cd /work/copy && bun test", tool_use_id: "c3" });
  expect(w.dirs.slice(-1)).toEqual(["/work/copy"]);
  await $.turn.complete({ ...turn, turnId: "t3" });
  expect(w.dirs.slice(-2)).toEqual(["/work/project", "/work/copy"]);
  // A run that changed the code of its own copy settles it at once, before the turn ends.
  w.answers["/bin/sh -c"] = "three\n";
  await $.turn.complete({ ...turn, turnId: "t4" });
  expect(await local()).toBe("stale");
  await $.tool.call({ tool: "Bash", command: "cd /work/project && bun test && true", tool_use_id: "c4" });
  await $.tool.call({ tool: "Bash", command: "cd /work/copy && bun test", tool_use_id: "c5" });
  expect(await local()).toBe("passed");
  // After an hour a check says nothing, so its folder is not read again.
  const read = w.dirs.length;
  await w.clock.advance(61 * 60_000);
  await $.turn.complete({ ...turn, turnId: "t5" });
  expect(w.dirs.length).toBe(read);
});

test("a folder whose code could not be read is not tried again", probe, async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await w.clock.settle();
  for (const id of ["c1", "c2"]) await $.tool.call({ tool: "Bash", command: "bun test", tool_use_id: id });
  await $.turn.complete({ ...turn, turnId: "t1" });
  expect(w.dirs).toEqual(["/work/project"]);
});

test("Agentic OS gets the plan when it changes and at the end of a turn, and again until it takes it", async ($, on) => {
  const w = world(on, undefined, { AOS_AGENT_ID: "agent-1" });
  await $.session.start(start);
  await $.turn.complete({ ...turn, turnId: "t0" });
  await w.clock.settle();
  // No plan yet: nothing to tell.
  expect(w.posts).toEqual([]);
  w.postsFail(403);
  await $.tool.call({ tool: TOOL, update: { tasks: [task] } });
  await w.clock.settle();
  expect(w.posts).toHaveLength(1);
  expect(w.posts[0]).toMatchObject({ url: "http://127.0.0.1:4317/api/workboard/session", body: { sessionId: "s1", tasks: [task], decisions: [], checks: [], agents: [] } });
  w.postsFail(200);
  await w.clock.advance(15_000);
  await w.clock.settle();
  await w.clock.advance(60_000);
  await w.clock.settle();
  expect(w.posts).toHaveLength(2);
  await $.turn.complete({ ...turn, turnId: "t1" });
  await w.clock.settle();
  expect(w.posts).toHaveLength(3);
  // A plan its schema refuses is not sent for ever.
  w.postsFail(400);
  await $.tool.call({ tool: TOOL, update: { tasks: [{ id: "a", state: "completed" }] } });
  await w.clock.advance(60_000);
  await w.clock.settle();
  expect(w.posts).toHaveLength(4);
});

test("outside an Agentic OS terminal nothing is posted", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await $.tool.call({ tool: TOOL, update: { tasks: [task] } });
  await w.clock.advance(30_000);
  await w.clock.settle();
  expect(w.posts).toEqual([]);
});

test("the prompt line: how to publish, then nothing while the plan moves, then the tasks left open once", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  const line = async (kind = "composer") => ((await $.prompt.submit({ text: "x", origin: { kind } } as never)) as { context?: string[] }).context ?? [];
  // A finished task or another agent's message is not the person's prompt.
  for (const kind of ["task-notification", "plugin"]) expect(await line(kind)).toEqual([]);
  expect((await line("sdk"))[0]).toContain("publish the plan with mcp__workboard__progress");
  expect(await line()).toEqual([]);
  await $.tool.call({ tool: TOOL, update: { tasks: [task] } });
  expect(await line()).toEqual([]);
  await w.clock.advance(601_000);
  expect((await line())[0]).toContain("still has 1 open tasks (a)");
  expect(await line()).toEqual([]);
});

test("notifications: a failed task and the finished plan; a question and a plan to approve are Claude Code's own", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await w.clock.settle();
  const progress = (tasks: unknown[]) => $.tool.call({ tool: TOOL, update: { tasks } });
  await progress([{ id: "a", title: "Esquema", state: "running" }]);
  expect(w.notes).toEqual([]);
  await progress([{ id: "a", state: "failed" }]);
  await progress([{ id: "a", state: "failed" }]);
  expect(w.notes).toEqual(["Tarea fallida: Esquema"]);
  await $.tool.call({ tool: "AskUserQuestion", questions: [] } as never);
  await $.tool.call({ tool: "ExitPlanMode" } as never);
  await $.turn.complete({ ...turn, durationMs: 600_000, turnId: "t1" });
  expect(w.notes).toHaveLength(1);
  // No channel to notify through: a toast carries it instead.
  w.noChannel();
  await progress([{ id: "a", state: "completed" }]);
  await w.clock.settle();
  expect(w.toasts).toContain("Plan completado: 1 tarea");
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
      tasks: [{ id: "b1", title: "Billing invoice export", state: "running" }],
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
    const w = world(on, undefined, {}, store);
    await $.session.start(start);
    await w.clock.settle();
    const runRestore = async (payload: object) =>
      JSON.parse(String((await $.command.run({ command: "probe-restore", args: JSON.stringify(payload) } as never)).text));

    const empty = await runRestore({ sessionId: "s2", tasks: [] });
    expect(empty.result).toMatchObject({ restored: false, count: 0 });
    const orphan = await runRestore({ sessionId: "s2", tasks: [{ id: "a", title: "A", state: "pending", parent: "b" }] });
    expect(orphan.result.restored).toBe(false);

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
        { id: "t1", title: "Migrate API", state: "completed" },
        { id: "t2", title: "Add integration test", state: "running" },
      ],
    });
  },
);
