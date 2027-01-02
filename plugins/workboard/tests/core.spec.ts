import { readFileSync } from "node:fs";
import { expect, test } from "bun:test";
import {
  initialState,
  isPlanCompleted,
  isPlanSwitch,
  publish,
  bridgeSession,
  checkExit,
  checkName,
  checkDir,
  recordCheck,
  promptLine,
  CHECK_FRESH_MS,
  planAlerts,
  planSummary,
  drawProgress,
  workSummary,
  shortModel,
  tokens,
  agentLabel,
  staleBoards,
  pruneDue,
  PRUNE_EVERY_MS,
  KEEP_MS,
  STALE_PLAN_MS,
} from "../hooks/core.ts";

test("the bridge sends every key Agentic OS requires and nothing but the plan in them", () => {
  const s = publish(initialState("s", "/repo"), { ticket: "ABC-1", tasks: [{ id: "f", title: "F", state: "running" }, { id: "t", title: "T", parent: "f" }] });
  expect(bridgeSession(s, true)).toEqual({
    version: 1,
    sessionId: "s",
    cwd: "/repo",
    ticket: "ABC-1",
    tasks: [{ id: "f", title: "F", state: "running" }, { id: "t", title: "T", state: "pending" }],
    decisions: [],
    checks: [],
    agents: [],
    working: true,
    robin: null,
    failure: null,
  });
});
test("a plan is not refused for what it can do without: a state, a ticket in another form, a field of an older build", () => {
  const s = { ...initialState("s", "/repo"), ticket: "ABC-1" };
  const next = publish(s, {
    ticket: "limpieza de mods",
    decisions: [{ id: "d" }],
    tasks: [{ id: "a", title: "A" }, { id: "b", title: "B", state: "running", dependsOn: ["nope"] }],
  });
  expect(next.ticket).toBe("ABC-1");
  expect(next.tasks).toEqual([{ id: "a", title: "A", state: "pending" }, { id: "b", title: "B", state: "running" }]);
  expect(publish(s, { ticket: null }).ticket).toBeNull();
  // Agentic OS refuses an id with a dot, and with it the whole plan.
  expect(() => publish(s, { tasks: [{ id: "f1.1", title: "A" }] })).toThrow("Invalid id");
});
test("subtasks name an existing feature, one level deep", () => {
  const s = publish(initialState("s", "/repo"), {
    tasks: [
      { id: "f", title: "Feature", state: "running" },
      { id: "t", title: "Subtask", state: "pending", parent: "f" },
    ],
  });
  expect(s.tasks[1]!.parent).toBe("f");
  expect(() =>
    publish(s, { tasks: [{ id: "t", title: "Orphan", state: "pending", parent: "nope" }] }),
  ).toThrow("Unknown parent task");
  expect(() =>
    publish(s, {
      tasks: [
        { id: "f", title: "Feature", state: "running" },
        { id: "t", title: "Sub", state: "pending", parent: "f" },
        { id: "u", title: "Subsub", state: "pending", parent: "t" },
      ],
    }),
  ).toThrow("Subtasks cannot have subtasks");
});
test("tasks merge by id, new tasks need a title and replace starts a new plan", () => {
  let s = publish(initialState("s", "/repo"), {
    tasks: [
      { id: "f", title: "Feature", state: "running" },
      { id: "t", title: "Subtask", state: "running", parent: "f" },
    ],
  });
  s = publish(s, { tasks: [{ id: "t", state: "completed" }] });
  expect(s.tasks).toEqual([
    { id: "f", title: "Feature", state: "running" },
    { id: "t", title: "Subtask", state: "completed", parent: "f" },
  ]);
  s = publish(s, { tasks: [{ id: "u", title: "Another", state: "pending", parent: "f" }] });
  expect(s.tasks.map((t) => t.id)).toEqual(["f", "t", "u"]);
  expect(() => publish(s, { tasks: [{ id: "v", state: "pending" }] })).toThrow(
    "New task v needs a title",
  );
  expect(() => publish(s, { tasks: [{ id: "t", state: "done" }] })).toThrow("Invalid task state");
  expect(() =>
    publish(s, {
      tasks: [
        { id: "t", state: "running" },
        { id: "t", state: "failed" },
      ],
    }),
  ).toThrow("Duplicate task id");
  const many = Array.from({ length: 98 }, (_, i) => ({
    id: `n${i}`,
    title: "N",
    state: "pending",
  }));
  expect(() => publish(s, { tasks: many })).toThrow("At most 100 tasks");
  const fresh = publish(s, {
    replace: true,
    tasks: [{ id: "g", title: "New plan", state: "pending" }],
  });
  expect(fresh.tasks.map((t) => t.id)).toEqual(["g"]);
  expect(publish(s, { replace: true }).tasks).toEqual([]);
  expect(() => publish(s, { replace: true, tasks: [{ id: "t", state: "running" }] })).toThrow(
    "New task t needs a title",
  );
});
test("a local check runs a test, type or lint tool, never a word inside another command", () => {
  for (const command of [
    "bun test plugins/workboard",
    "npm run lint",
    "cd app && uv run pytest -q",
    ".venv/bin/pytest",
    "bunx tsc --noEmit",
    "CI=1 npx vitest run",
    "claude plugin test plugins/workboard",
  ])
    expect(checkExit(command)).toBe("own");
  for (const command of [
    "grep -n test src",
    "git diff --check",
    "test -f x && echo ok",
    "cat src/check.ts",
    "ls tests/",
  ])
    expect(checkExit(command)).toBeNull();
  // Without pipefail the last command of a pipe, `||` or `;` decides the exit status.
  for (const command of [
    "bun test 2>&1 | tail -5",
    "bun test || true",
    "bun test; echo done",
    "bun test &",
  ])
    expect(checkExit(command)).toBe("hidden");
  expect(checkExit("set -o pipefail; cd a && bun test 2>&1 | tail -5")).toBe("own");
  expect(checkExit("bun test 2>&1 && echo ok")).toBe("own");
});
test("a verdict replaces the tool's earlier one; a run that hides its status clears it", () => {
  const run = (checks: Parameters<typeof recordCheck>[0], command: string, isError = false, isUnknown = false) =>
    recordCheck(checks, command, { title: command, isError, isUnknown, at: 1 });
  const passed = run([], "bun test a.spec.ts");
  expect(passed).toMatchObject([{ title: "bun test a.spec.ts", state: "passed", tool: "bun test", at: 1 }]);
  expect(run(passed, "bun test a.spec.ts", true).map((c) => c.state)).toEqual(["failed"]);
  // A pass on one file leaves another file's failure; a run over both, or over everything, settles it.
  const failed = run([], "bun test a.spec.ts", true);
  expect(run(failed, "bun test b.spec.ts").map((c) => c.state)).toEqual(["failed", "passed"]);
  expect(run(failed, "bun test a.spec.ts -t one").map((c) => c.state)).toEqual(["failed", "passed"]);
  expect(run(failed, "bun test b.spec.ts a.spec.ts 2>&1").map((c) => c.state)).toEqual(["passed"]);
  expect(run(failed, "bun test").map((c) => c.state)).toEqual(["passed"]);
  expect(run([], "cd x && bun run e2e:isolated e2e/a.e2e.ts --project main", true)).toMatchObject([{ state: "failed", tool: "bun run e2e", scope: { files: ["e2e/a.e2e.ts"], filter: "--project main", script: ":isolated" } }]);
  // Narrower or other runs never settle a failure over everything; one that only prints otherwise does.
  for (const [red, green] of [["npx vitest run", "npx vitest run src/a.test.ts"], ["ruff check", "ruff check a.py"], ["bun run test", "bun run test:unit"], ["npx jest", "npx jest --shard=1/3"], ["pytest", "pytest -kfoo"], ["bun test", "bun test a.spec.ts | tail"], ["go test ./...", "go test ."], ["pytest", "pytest --lf"],
    ["pytest", "pytest --deselect=x"], ["pytest", "pytest --ignore-glob=*slow*"], ["npx jest", "npx jest -o"], ["npx jest", "npx jest --changedSince=main"], ["cargo test", "cargo test --doc"], ["cargo test", "cargo test -- --ignored"], ["npm test", "npm test -w a"], ["go test ./...", "go test ./... -run TestA"], ["go test ./...", "go test -short ./..."], ["ruff check .", "ruff check --select E ."], ["npm test", "npm test --workspace=a"], ["go test ./...", "go test"], ["bun run test:e2e", "bun run test"]] as const)
    expect([green, run(run([], red, true), green)[0]?.state]).toEqual([green, "failed"]);
  for (const [red, green] of [["npx vitest run", "npx vitest run --reporter=dot"], ["pytest", "pytest -q"], ["ruff check", "ruff check . --fix"], ["pytest", "pytest --cov -x -n auto"], ["npx jest", "npx jest --ci"], ["npx vitest run", "npx vitest run --reporter dot --coverage"], ["tsc", "tsc --noEmit"],
    ["pytest", "pytest --maxfail 1 --tb short -W error"], ["bun test", "bun test # all of them"], ["go test ./a", "go test ./..."], ["go test ./...", "go test -count 1 ./..."], ["pytest", "pytest -v"], ["npm test", "npm test --workspaces"]] as const)
    expect([green, run(run([], red, true), green).map((c) => c.state)]).toEqual([green, ["passed"]]);
  // Printing what there is to run checks nothing.
  for (const command of ["pytest --collect-only", "pytest --version", "tsc --help", "npx tsc -v", "pytest -h", "pytest -V", "pytest --fixtures", "ruff check --show-settings", "npx jest --clearCache"]) expect(run(failed, command)).toBe(failed);
  // `bun test | tail` may have failed: the green before it says nothing any more.
  expect(run(passed, "bun test 2>&1 | tail -5")).toEqual([]);
  expect(run(passed, "bun test", false, true)).toEqual([]);
  expect(run(passed, "npm run lint 2>&1 | tail")).toEqual(passed);
  expect(run(passed, "grep test src")).toBe(passed);
});
// A plugin installs alone, so each of these loopback checks carries its own copy of the
// allowlist; they must stay the same set.
test("the loopback allowlists of hud, workboard, courier and courier-voice match", () => {
  const files = ["../../hud/hooks/register.ts", "../hooks/register.ts", "../../courier/hooks/register.ts", "../../courier-voice/hooks/register.ts"];
  const sets = files.map((f) => {
    const src = readFileSync(new URL(f, import.meta.url), "utf8");
    const list = /\[((?:\s*"[^"]+",?)+\s*)\]\.includes\(\s*u(?:rl)?\.hostname/.exec(src)?.[1];
    expect(list, f).toBeDefined();
    return [...(list as string).matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
  });
  expect(sets[0]).toEqual(["127.0.0.1", "[::1]", "agentic-os.localhost", "localhost"]);
  for (const s of sets) expect(s).toEqual(sets[0]);
});
test("a check belongs to the folder its command opens with, or to the session's", () => {
  expect(["bun test", "cd /b && bun test", 'cd "/b c" && bun test', "cd sub; bun test", "cd . && bun test", "cd /a/ && bun test", "cd ../b && bun test"].map((c) => checkDir(c, "/a"))).toEqual(["/a", "/b", "/b c", "/a/sub", "/a", "/a", "/b"]);
  for (const c of ["(cd sub && bun test)", "export A=1 && cd sub && pytest", "cd x && cd y && bun test", 'cd "$D" && bun test', "cd ~/x && bun test"]) expect([c, checkDir(c, "/a").startsWith("/")]).toEqual([c, false]);
});
test("plan alerts fire on a new failure, block or finish, never on a resent state", () => {
  const plan = publish(initialState("s", "/repo"), {
    tasks: [
      { id: "a", title: "Esquema", state: "running" },
      { id: "b", title: "Backfill", state: "pending" },
    ],
  });
  const failed = publish(plan, { tasks: [{ id: "a", state: "failed" }, { id: "b", state: "blocked" }] });
  expect(planAlerts(plan.tasks, failed.tasks)).toEqual(["Tarea fallida: Esquema", "Tarea bloqueada: Backfill"]);
  expect(planAlerts(failed.tasks, publish(failed, { tasks: [{ id: "a", state: "failed" }] }).tasks)).toEqual([]);
  const done = publish(failed, { tasks: [{ id: "a", state: "completed" }, { id: "b", state: "completed" }] });
  expect(planAlerts(failed.tasks, done.tasks)).toEqual(["Plan completado: 2 tareas"]);
  expect(planAlerts(done.tasks, done.tasks)).toEqual([]);
  expect(planAlerts([], [])).toEqual([]);
});

test("staleBoards drops the empty and the old, and half of the rest when the store is full; never the current one", () => {
  const now = 100 * PRUNE_EVERY_MS;
  const b = (key: string, age: number, tasks = 1) => ({ key, at: now - age, tasks });
  const boards = [b("old", KEEP_MS + 1), b("edge", KEEP_MS), b("empty", 0, 0), b("a", 30), b("c", 10), b("d", 20), b("me", KEEP_MS * 2, 0)];
  expect(staleBoards(boards, "me", now)).toEqual(["old", "empty"]);
  expect(staleBoards(boards, "me", now, true)).toEqual(["old", "empty", "edge", "a"]);
  expect(staleBoards([], "me", now, true)).toEqual([]);
});

test("pruneDue runs once a day, and again when the mark is missing or from the future", () => {
  const day = PRUNE_EVERY_MS;
  expect(pruneDue(undefined, 5 * day)).toBe(true);
  expect(pruneDue("x", 5 * day)).toBe(true);
  expect(pruneDue(5 * day, 5 * day + day - 1)).toBe(false);
  expect(pruneDue(5 * day, 6 * day)).toBe(true);
  expect(pruneDue(6 * day, 5 * day)).toBe(true);
});

const board = (tasks: object[]) => publish(initialState("s", "/repo"), { replace: true, tasks }).tasks;
const PLAN = [
  { id: "f", title: "Rutas", state: "running" },
  { id: "f1", parent: "f", title: "Leer", state: "completed" },
  { id: "f2", parent: "f", title: "Probar", state: "running" },
  { id: "g", title: "Docs", state: "pending" },
  { id: "h", title: "Cierre", state: "pending" },
  { id: "h1", parent: "h", title: "README", state: "pending" },
];

test("the plan counts leaves, a feature counts its subtasks, and the current one is the one running", () => {
  const p = planSummary(board(PLAN));
  expect([p.done, p.total, p.open, p.current]).toEqual([1, 4, 3, 0]);
  expect(p.features.map((f) => [f.title, f.done, f.total])).toEqual([["Rutas", 1, 2], ["Docs", 0, 0], ["Cierre", 0, 1]]);
  // Nothing running: the first feature not finished. Nothing left: none.
  const idle = board([{ id: "a", title: "A", state: "completed" }, { id: "b", title: "B", state: "pending" }]);
  expect(planSummary(idle).current).toBe(1);
  expect(planSummary(board([{ id: "a", title: "A", state: "completed" }])).current).toBe(-1);
  expect(planSummary([])).toMatchObject({ features: [], done: 0, total: 0, current: -1 });
});

test("a progress call draws a box for a new plan or a closed feature, an alert for a new failure or block, a rail for the rest", () => {
  const first = board(PLAN);
  const draw = (update: { replace?: boolean; tasks?: object[] }, previous: typeof first) => {
    const next = publish({ ...initialState("s", "/repo"), tasks: previous }, update).tasks;
    return { next, drawn: drawProgress(update, previous, next) };
  };
  expect(drawProgress({ replace: true, tasks: PLAN }, [], first)).toMatchObject({ kind: "box", position: "feature 1 de 3", current: 0, done: 1, total: 4, more: 0 });
  // The first plan of a session is a box without `replace` too.
  expect(drawProgress({ tasks: PLAN }, [], first).kind).toBe("box");
  const step = draw({ tasks: [{ id: "f2", state: "completed" }, { id: "g", state: "running" }] }, first);
  expect(step.drawn).toEqual({ kind: "rail", ticket: null, done: 2, total: 4, task: { title: "Probar", state: "completed" }, more: 1, next: "Docs" });
  // A task that starts names no next one: it is the next one.
  expect(draw({ tasks: [{ id: "h1", state: "running" }] }, step.next).drawn).toMatchObject({ kind: "rail", task: { title: "README", state: "running" }, next: null });
  const closed = draw({ tasks: [{ id: "f", state: "completed" }] }, step.next);
  expect(closed.drawn).toMatchObject({ kind: "box", position: "feature 2 de 3", current: 1 });
  // A subtask blocking is an alert; sending the same state again is a rail, not a second alert.
  const blocked = draw({ tasks: [{ id: "h1", state: "blocked" }] }, closed.next);
  expect(blocked.drawn).toMatchObject({ kind: "alert", isFailure: false, note: "1 bloqueada", rows: [{ title: "README", state: "blocked" }] });
  expect(draw({ tasks: [{ id: "h1", state: "blocked" }] }, blocked.next).drawn.kind).toBe("rail");
  const mixed = draw({ tasks: [{ id: "g", state: "failed" }, { id: "h", state: "blocked" }] }, closed.next);
  expect(mixed.drawn).toMatchObject({ kind: "alert", isFailure: true, note: "2 avisos" });
  expect(draw({ tasks: [{ id: "g", state: "failed" }, { id: "h", state: "failed" }] }, closed.next).drawn).toMatchObject({ note: "2 fallidas" });
  // An alert wins over the box a closed feature would draw.
  expect(draw({ tasks: [{ id: "g", state: "completed" }, { id: "h1", state: "failed" }] }, closed.next).drawn.kind).toBe("alert");
  expect(draw({ replace: true, tasks: [] }, first).drawn).toMatchObject({ kind: "box", total: 0, features: [], position: null });
});

test("without a board the call draws from its own input, and a malformed one draws an empty rail", () => {
  expect(drawProgress({ replace: true, tasks: PLAN, ticket: "ABC-1" }, null, null)).toMatchObject({ kind: "box", total: 4, done: 1, ticket: "ticket ABC-1" });
  expect(drawProgress({ tasks: [{ id: "f2", state: "completed" }] }, null, null)).toEqual({ kind: "rail", ticket: null, done: 0, total: 0, task: { title: "f2", state: "completed" }, more: 0, next: null });
  expect(drawProgress({ tasks: [{ id: "f2", state: "completed" }] }, null, null, [{ id: "f2", title: "Probar", state: "pending" }])).toMatchObject({ kind: "rail", total: 0, task: { title: "Probar", state: "completed" } });
  expect(drawProgress({ ticket: null }, null, null)).toMatchObject({ kind: "rail", task: null, ticket: "ticket quitado" });
  for (const bad of [undefined, null, "x", [], { tasks: "no" }, { tasks: [null, 3] }])
    expect(drawProgress(bad, null, null)).toMatchObject({ kind: "rail", task: null, total: 0 });
});

test("the box of a long plan holds the eight features nearest the current one", () => {
  const tasks = Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, title: `F${i}`, state: i < 10 ? "completed" : i === 10 ? "running" : "pending" }));
  const late = drawProgress({ replace: true }, [], board(tasks));
  expect(late).toMatchObject({ kind: "box", more: 4, current: 6, position: "feature 11 de 12" });
  expect(late.kind === "box" && late.features.map((f) => f.title)).toEqual(["F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11"]);
  const early = drawProgress({ replace: true }, [], board(tasks.map((t, i) => ({ ...t, state: i ? "pending" : "running" }))));
  expect(early).toMatchObject({ current: 0, more: 4 });
});

test("the summary for the hud counts the plan and the local checks, and carries the signals as they are", () => {
  const now = 100 * 60000;
  const s = { ...initialState("s", "/repo"), tasks: board(PLAN), changedAt: now - STALE_PLAN_MS + 60000 };
  const sum = (state: typeof s, working = false) => workSummary(state, working, [], {}, now);
  expect(sum(initialState("s", "/repo"))).toEqual({});
  expect(sum(s)).toEqual({ plan: { done: 1, total: 4, open: 3, isStale: false } });
  // Left behind: open tasks, no turn running, nothing published for over ten minutes.
  const old = { ...s, changedAt: now - STALE_PLAN_MS - 60000 };
  expect(sum(old).plan?.isStale).toBe(true);
  expect(sum(old, true).plan?.isStale).toBe(false);
  // A finished plan stays while it is fresh, then leaves.
  const done = { ...s, tasks: board([{ id: "a", title: "A", state: "completed" }]) };
  expect(sum(done).plan).toEqual({ done: 1, total: 1, open: 0, isStale: false });
  expect(sum({ ...done, changedAt: old.changedAt }).plan).toBeUndefined();
  const signals = { ci: { passed: 1, total: 2, failed: 0, isDoubtful: true }, coverage: { percent: 82, isDoubtful: false }, isGithubDown: true };
  expect(workSummary(initialState("s", "/repo"), false, [], signals, now)).toEqual(signals);
  const check = (state: "passed" | "failed", tool = "bun test", at = now) => ({ title: tool, state, tool, at });
  const local = (...checks: ReturnType<typeof check>[]) => workSummary(s, false, checks, {}, now).local;
  expect(local(check("passed"))).toBe("passed");
  expect(local(check("passed"), check("failed", "npm run lint"))).toBe("failed");
  // A pass on other code than the one on disk is not a pass; a failure still is one.
  const on = (state: "passed" | "failed", tree: string) => workSummary(s, false, [{ ...check(state), dir: "/repo", tree }], {}, now, new Map([["/repo", "new"]])).local;
  expect([on("passed", "new"), on("passed", "old"), on("failed", "old")]).toEqual(["passed", "stale", "failed"]);
  // A verdict older than an hour says nothing of the code as it is.
  expect(local(check("failed", "bun test", now - CHECK_FRESH_MS))).toBeUndefined();
  expect(checkName("cd x && FOO=1 bun test a.spec.ts 2>&1")).toBe("bun test");
  expect([checkName(".venv/bin/pytest -q"), checkName("npm run lint"), checkName("grep test src")]).toEqual([".venv/bin/pytest", "npm run lint", undefined]);
});

test("a prompt carries how to publish without an open plan, nothing while one moves, and its open tasks once it stalls", () => {
  const now = 100 * 60000;
  const s = { ...initialState("s", "/repo"), tasks: board(PLAN), changedAt: now - STALE_PLAN_MS };
  expect(promptLine(initialState("s", "/repo"), now, 0)?.text).toContain("mcp__workboard__progress");
  expect(promptLine({ ...s, tasks: board([{ id: "a", title: "A", state: "completed" }]) }, now, 0)?.isNudge).toBe(false);
  expect(promptLine(s, now, 0)).toBeNull();
  expect(promptLine(initialState("s", "/repo"), now, 0, true)).toBeNull();
  const stalled = { ...s, changedAt: now - STALE_PLAN_MS - 1 };
  expect(promptLine(stalled, now, 0)).toEqual({ text: "Workboard: the plan still has 3 open tasks (f2, g, h1); update or close them if they changed.", isNudge: true });
  // Said once every ten minutes, not in every prompt.
  expect(promptLine(stalled, now, now - 1000)).toBeNull();
  const many = Array.from({ length: 10 }, (_, i) => ({ id: `t${i}`, title: "T" }));
  expect(promptLine({ ...stalled, tasks: board(many) }, now, 0)?.text).toContain("10 open tasks (t0, t1, t2, t3, t4, t5, t6, t7…)");
});

test("an agent's model, tokens and time read short", () => {
  expect(shortModel("claude-haiku-5-5")).toBe("haiku 5.5");
  expect(shortModel("claude-sonnet-5-5-20260101")).toBe("sonnet 5.5");
  expect(shortModel("claude-opus-5")).toBe("opus 5");
  expect(shortModel("sonnet")).toBe("sonnet");
  expect([tokens(900), tokens(1499), tokens(41500)]).toEqual(["900 tok", "1K tok", "42K tok"]);
  expect(agentLabel("Leer las rutas", "claude-haiku-5-5", 19488)).toBe("haiku 5.5 · 19K tok · Leer las rutas");
  expect(agentLabel("Leer las rutas", undefined, 0)).toBe("Leer las rutas");
});

test("isPlanSwitch detects a disjoint non-empty replace:true plan and rejects refreshes, renumbered copies and board clears", () => {
  const planA = board([
    { id: "a1", title: "Tareas abiertas con IA", state: "running" },
    { id: "a2", title: "Interfaz y skill", state: "pending" },
  ]);
  const planB = board([
    { id: "b1", title: "Integración con la Trimestres real", state: "running" },
    { id: "b2", title: "Plantillas y UI", state: "pending" },
  ]);
  // First plan: not a switch.
  expect(isPlanSwitch([], planA, true)).toBe(false);
  // Board emptied (`replace: true, tasks: []`): not a switch.
  expect(isPlanSwitch(planA, [], true)).toBe(false);
  // Incremental update (`replace: false`): not a switch.
  expect(isPlanSwitch(planA, planB, false)).toBe(false);
  // Same IDs resent with `replace: true`: refresh, not a switch.
  expect(isPlanSwitch(planA, planA, true)).toBe(false);
  // Renumbered IDs with identical titles: not a switch.
  const renumbered = board([
    { id: "x1", title: "Tareas abiertas con IA", state: "completed" },
    { id: "x2", title: "Interfaz y skill", state: "running" },
  ]);
  expect(isPlanSwitch(planA, renumbered, true)).toBe(false);
  // Completely different plan (disjoint IDs and titles): switch.
  expect(isPlanSwitch(planA, planB, true)).toBe(true);
});

test("isPlanCompleted fires only on the transition into all-completed for a non-empty plan", () => {
  const open = board([{ id: "a", title: "A", state: "running" }]);
  const done = board([{ id: "a", title: "A", state: "completed" }]);
  expect(isPlanCompleted(open, done)).toBe(true);
  expect(isPlanCompleted(done, done)).toBe(false);
  expect(isPlanCompleted([], [])).toBe(false);
  expect(isPlanCompleted([], done)).toBe(true);
});
