import { readFileSync } from "node:fs";
import { expect, test } from "bun:test";
import {
  initialState,
  isPlanCompleted,
  isPlanSwitch,
  publish,
  reconcileAgents,
  bridgeSession,
  checkExit,
  checkName,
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
  STALE_PLAN_MS,
} from "../hooks/core.ts";

test("decisions were removed: the tool refuses them and the bridge gets an empty list", () => {
  const s = initialState("s", "/repo");
  expect(() =>
    publish(s, { decisions: [{ id: "d", question: "Which?", options: ["A"], blocking: true }] }),
  ).toThrow("Decisions were removed: ask the user with AskUserQuestion");
  expect(bridgeSession(s).decisions).toEqual([]);
  expect("decisions" in s).toBe(false);
});
test("a completed task does not pass checks, and the bridge sends no robin line", () => {
  const s = publish(initialState("s", "/repo"), {
    tasks: [{ id: "t", title: "Build", state: "completed" }],
  });
  expect(s.checks).toEqual([]);
  expect(bridgeSession(s).robin).toBeNull();
});
test("missing agent from a snapshot becomes unknown, not completed", () => {
  const s = initialState("s", "/repo");
  s.agents = [{ id: "a", title: "Worker", state: "running" }];
  expect(reconcileAgents(s.agents, [])[0]?.state).toBe("unknown");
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
      { id: "t", title: "Subtask", state: "running", parent: "f", dependsOn: ["f"] },
    ],
  });
  s = publish(s, { tasks: [{ id: "t", state: "completed" }] });
  expect(s.tasks).toEqual([
    { id: "f", title: "Feature", state: "running", dependsOn: [] },
    { id: "t", title: "Subtask", state: "completed", parent: "f", dependsOn: ["f"] },
  ]);
  s = publish(s, { tasks: [{ id: "u", title: "Another", state: "pending", parent: "f" }] });
  expect(s.tasks.map((t) => t.id)).toEqual(["f", "t", "u"]);
  expect(() => publish(s, { tasks: [{ id: "v", state: "pending" }] })).toThrow(
    "New task v needs a title",
  );
  expect(() => publish(s, { tasks: [{ id: "v", title: "No state" }] })).toThrow(
    "New task v needs a state",
  );
  expect(() => publish(s, { tasks: [{ id: "t", state: "done" }] })).toThrow("Invalid task state");
  expect(() => publish(s, { tasks: [{ id: "f", dependsOn: ["t"] }] })).toThrow(
    "Cyclic task dependencies",
  );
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
test("the board's agents follow the host's list with id, title and state; one that vanishes keeps its end or turns unknown", () => {
  const run = { id: "a", description: "Find routes", status: "running", type: "Explore", parentId: "p", name: "scout" };
  expect(reconcileAgents([], [run])).toEqual([{ id: "a", title: "Find routes", state: "running" }]);
  const done = reconcileAgents([], [{ ...run, status: "completed" }]);
  expect(reconcileAgents(done, [])).toEqual([{ id: "a", title: "Find routes", state: "completed" }]);
  expect(reconcileAgents(reconcileAgents([], [run]), [])[0]?.state).toBe("unknown");
  // A board saved by an older build carried how each agent ran; those fields are dropped.
  expect(reconcileAgents([{ id: "b", title: "Old", state: "running", model: "x" } as never], [])).toEqual([{ id: "b", title: "Old", state: "unknown" }]);
});
// A plugin installs alone, so each of these loopback checks carries its own copy of the
// allowlist; they must stay the same set.
test("the loopback allowlists of hud, dock, workboard, courier and courier-voice match", () => {
  const files = ["../../hud/hooks/register.ts", "../../dock/hooks/backends.ts", "../hooks/register.ts", "../scripts/workboard.mjs", "../../courier/hooks/register.ts", "../../courier-voice/hooks/register.ts"];
  const sets = files.map((f) => {
    const src = readFileSync(new URL(f, import.meta.url), "utf8");
    const list = /\[((?:\s*"[^"]+",?)+\s*)\]\.includes\(\s*u(?:rl)?\.hostname/.exec(src)?.[1];
    expect(list, f).toBeDefined();
    return [...(list as string).matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
  });
  expect(sets[0]).toEqual(["127.0.0.1", "[::1]", "agentic-os.localhost", "localhost"]);
  for (const s of sets) expect(s).toEqual(sets[0]);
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

test("staleBoards keeps the newest boards within the byte budget, and the current one", () => {
  const b = (key: string, at: number | undefined, size: number) => ({ key, at, size });
  // Newest first: new (3) fits, mid (2) fits, old (1) passes the budget; legacy has no date.
  const boards = [b("session:old", 1, 40), b("session:legacy", undefined, 10), b("session:new", 3, 40), b("session:mid", 2, 10), b("session:me", undefined, 30)];
  expect(staleBoards(boards, "session:me", 100).sort()).toEqual(["session:legacy", "session:old"]);
  expect(staleBoards(boards, "session:me", 1000)).toEqual([]);
  expect(staleBoards(boards, "session:me", 10).sort()).toEqual(["session:legacy", "session:mid", "session:new", "session:old"]);
  // Undated boards: the later key counts as newer.
  expect(staleBoards([b("session:a", undefined, 10), b("session:b", undefined, 10)], "x", 10)).toEqual(["session:a"]);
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

test("the summary for the hud counts the plan, CI, coverage and local checks, and says what is in doubt", () => {
  const now = 100 * 60000;
  const s = { ...initialState("s", "/repo"), tasks: board(PLAN), changedAt: now - STALE_PLAN_MS + 60000 };
  expect(workSummary(initialState("s", "/repo"), [], now)).toEqual({});
  expect(workSummary(s, [], now)).toEqual({ plan: { done: 1, total: 4, open: 3, isStale: false } });
  // Left behind: open tasks, no turn running, nothing published for over ten minutes.
  const old = { ...s, changedAt: now - STALE_PLAN_MS - 60000 };
  expect(workSummary(old, [], now).plan?.isStale).toBe(true);
  expect(workSummary({ ...old, working: true }, [], now).plan?.isStale).toBe(false);
  // A finished plan stays while it is fresh, then leaves.
  const done = { ...s, tasks: board([{ id: "a", title: "A", state: "completed" }]) };
  expect(workSummary(done, [], now).plan).toEqual({ done: 1, total: 1, open: 0, isStale: false });
  expect(workSummary({ ...done, changedAt: old.changedAt }, [], now).plan).toBeUndefined();
  const pr = (states: string[]) => ({ pr: { state: "loaded", checks: states.map((state) => ({ state })) } });
  expect(workSummary(s, [pr(["SUCCESS", "SKIPPED", "IN_PROGRESS"]), pr(["FAILURE"])], now).ci).toEqual({ passed: 2, total: 4, failed: 1, isDoubtful: false });
  expect(workSummary(s, [pr([])], now).ci).toBeUndefined();
  const cov = (state: string, percent: number | null, knownPercent: number | null) => ({ coverage: { state, coverage: { percent, knownPercent } } });
  expect(workSummary(s, [cov("read", 81.6, 81.6)], now).coverage).toEqual({ percent: 82, isDoubtful: false });
  // A report older than the changes, or one that does not measure them all, is in doubt.
  expect(workSummary(s, [cov("stale", 81.6, 81.6)], now).coverage).toEqual({ percent: 82, isDoubtful: true });
  expect(workSummary(s, [cov("read", null, 70)], now).coverage).toEqual({ percent: 70, isDoubtful: true });
  expect(workSummary(s, [{ coverage: { state: "missing", coverage: null } }, cov("read", 90, 90)], now).coverage?.percent).toBe(90);
  expect(workSummary(s, [cov("read", null, null)], now).coverage).toBeUndefined();
  // The newest verdict of each check: the run that passes after a fix clears the failure,
  // whatever its description; another tool's failure stays.
  const check = (state: "passed" | "failed" | "unknown", i: number, tool = "bun test", at = now - 1000 + i) => ({ id: `c${i}`, title: `run ${i}`, state, at, source: "tool.call", tool });
  const local = (...checks: ReturnType<typeof check>[]) => workSummary({ ...s, checks }, [], now).local;
  expect(local(check("passed", 1), check("unknown", 2))).toBe("passed");
  expect(local(check("failed", 1), check("passed", 2))).toBe("passed");
  expect(local(check("passed", 1), check("failed", 2))).toBe("failed");
  expect(local(check("failed", 1, "npm run lint"), check("passed", 2))).toBe("failed");
  expect(local(check("unknown", 1))).toBeUndefined();
  // A verdict older than an hour says nothing of the code as it is; a check saved by an older
  // build, without its tool, is told apart by its title.
  expect(local(check("failed", 1, "bun test", now - CHECK_FRESH_MS))).toBeUndefined();
  expect(local(check("failed", 1, "bun test", now - CHECK_FRESH_MS + 1))).toBe("failed");
  expect(workSummary({ ...s, checks: [{ id: "o1", title: "Tests", state: "failed", at: now, source: "tool.call" }, { id: "o2", title: "Tests", state: "passed", at: now, source: "tool.call" }] }, [], now).local).toBe("passed");
  expect(checkName("cd x && FOO=1 bun test a.spec.ts 2>&1")).toBe("bun test");
  expect([checkName(".venv/bin/pytest -q"), checkName("npm run lint"), checkName("grep test src")]).toEqual([".venv/bin/pytest", "npm run lint", undefined]);
  // CI of a head that is not the local one is in doubt.
  const head = (appliesToLocal: boolean) => ({ pr: { state: "loaded", appliesToLocal, checks: [{ state: "SUCCESS" }] } });
  expect(workSummary(s, [head(true)], now).ci).toEqual({ passed: 1, total: 1, failed: 0, isDoubtful: false });
  expect(workSummary(s, [head(true), head(false)], now).ci).toEqual({ passed: 2, total: 2, failed: 0, isDoubtful: true });
  // gh failing where it should answer is an outage; a repository that is not on GitHub, or a
  // machine without gh, is no data.
  const down = (error: string) => workSummary(s, [{ pr: { state: "error", error } }, { pr: { state: "none" } }], now).isGithubDown;
  expect([down("authentication required"), down("HTTP 502")]).toEqual([true, true]);
  expect([down("no git remotes found"), down("none of the git remotes configured for this repository point to a known GitHub host"), down("spawn gh ENOENT"), down("could not determine current branch: git: not on any branch")]).toEqual([undefined, undefined, undefined, undefined]);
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
