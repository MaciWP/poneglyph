import type { Workboard, WorkboardPlan, WorkboardRestoreInput, WorkboardRestoreResult } from "../types/index.d.ts";
import type { EngineInterface, Register } from "claude-code";
import {
  agentLabel,
  bridgeSession,
  CHECK_FRESH_MS,
  checkDir,
  checkName,
  drawProgress,
  initialState,
  isPlanCompleted,
  isPlanSwitch,
  planAlerts,
  planSummary,
  promptLine,
  pruneDue,
  publish,
  recordCheck,
  staleBoards,
  workSummary,
  type Check,
  type Drawn,
  type State,
} from "./core.ts";
import { emptyReading, isCiDue, readAll, readGit, readPr, signalsOf } from "./signals.ts";
import { BOX_WIDTH, progressView } from "./view.ts";

const TOOL = "mcp__workboard__progress";
const clean = (v: unknown, max = 500) =>
  String(v ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, " ")
    .slice(0, max);

// Only the plan is saved. Everything below it lives with the process.
let state = initialState("pending", "");
let checks: Check[] = [];
let planSwitchSeq = 0;
let planCompletedSeq = 0;
let pendingRestoreSave = false;
let active = false;
let working = false;
let turnEndedAt = 0;
let nudgedAt = 0;
let isTold = false;
// The code of each folder a check ran in, as the last turn left it, to tell a check of this code
// from one of an older one.
const trees = new Map<string, string>();
const unreadable = new Set<string>();
// What each progress call drew, frozen when the call runs: a later plan that reuses an id never
// rewrites an old row in the chat.
const calls = new Map<string, Drawn>();
// What the tool answers; a mod tool answers with text or content blocks, core rejects a plain
// object. The engine does not flag a mod tool's refusal as an error on its rows, so a row is
// the mod's to draw only when the call ran here or its output is this text.
const ACCEPTED = JSON.stringify({ accepted: true });
const isAccepted = (id: string, output: unknown) => calls.has(id) || output === ACCEPTED;

// Saves and prunes run one after another, so none undoes the other.
let saved: Promise<unknown> = Promise.resolve();
async function prune($: EngineInterface, isFull: boolean) {
  const now = await $.clock.now();
  if (!isFull && !pruneDue(await $.store.get("prune:at"), now)) return;
  // Claimed before the walk, so a session starting meanwhile does not repeat it. A full store
  // refuses even this, and that is when the walk matters most: go on without it.
  await $.store.set("prune:at", now).catch(() => undefined);
  const keys = (await $.store.keys()).filter((k) => k.startsWith("session:"));
  const boards = await Promise.all(
    keys.map(async (key) => {
      const v = (await $.store.get(key)) as { savedAt?: unknown; tasks?: unknown } | undefined;
      return { key, at: typeof v?.savedAt === "number" ? v.savedAt : 0, tasks: Array.isArray(v?.tasks) ? v.tasks.length : 0 };
    }),
  );
  for (const key of staleBoards(boards, `session:${state.sessionId}`, now, isFull)) await $.store.delete(key);
}
// Never rejects: the plan works without its copy. An emptied plan leaves the store, or a resume
// would bring the old one back.
const save = ($: EngineInterface) => {
  const key = `session:${state.sessionId}`;
  const board = state.tasks.length ? { ...state, savedAt: Date.now() } : null;
  const write = async () => {
    if (board) await $.store.set(key, board);
    else await $.store.delete(key);
  };
  saved = saved.then(() =>
    write()
      .catch(async () => {
        await prune($, true);
        await write();
      })
      .catch(() => $.ui.toast("Workboard: el plan no se ha podido guardar; se perderá al cerrar la sesión")),
  );
  return saved;
};

// Agentic OS hears the plan when it changes and at the end of each turn. A post that fails (it is
// off, or its terminal has not caught up with a /clear) goes again on the next 15 s tick, always
// with the plan as it is then.
let aos = "http://127.0.0.1:4317";
let actor: string | undefined;
let isPostDue = false;
let isPosting = false;
async function post($: EngineInterface) {
  if (!actor || !isPostDue || isPosting) return;
  isPosting = true;
  isPostDue = false;
  const { sessionId } = state;
  let isDelivered = true;
  try {
    const r = await $.http.fetch(`${aos}/api/workboard/session`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: aos, "x-aos-agent-id": actor },
      body: JSON.stringify(bridgeSession(state, working)),
      timeoutMs: 8000,
    });
    // A plan its schema refuses would be refused again.
    isDelivered = r.ok || r.status === 400 || r.status === 413;
  } catch {
    isDelivered = false;
  }
  isPosting = false;
  if (!isDelivered) isPostDue ||= state.sessionId === sessionId;
  // The plan changed while this one travelled.
  else if (isPostDue) await post($);
}

// One reading at a time: a tick skips its turn, the end of a turn waits for it.
const reading = emptyReading();
let read: Promise<unknown> | null = null;
const readSignals = ($: EngineInterface, isWhole: boolean) => {
  if (read && !isWhole) return;
  const run = (read ?? Promise.resolve())
    .then(async () => {
      const now = await $.clock.now();
      if (isWhole) return readAll($, reading, state.cwd, now);
      if (working) await readGit($, reading, state.cwd);
      if (isCiDue(reading, now, working ? now : turnEndedAt)) await readPr($, reading, now);
    })
    // Git or gh missing, or a report that cannot be read: the bar goes without that figure.
    .catch(() => undefined)
    .finally(() => {
      if (read === run) read = null;
    });
  read = run;
};

// A native notification for whoever is away from the terminal, a toast when no channel takes
// it. Never throws: a notification must not fail the tool that raised it.
const alert = async ($: EngineInterface, text: string) => {
  try {
    const sent = await $.ui.notify(text, { title: "Workboard" });
    if (!sent.isSent) $.ui.toast(text);
  } catch {
    // A Notification hook's deny or a failed write: the chat still shows the state.
  }
};

// The prompts a person writes: in the terminal, on the phone, or through the app or `claude -p`.
const TYPED = new Set<string>(["composer", "bridge", "sdk"]);

// One id for the content on disk, the same before and after committing it: the tree Git would
// commit, written with an index and objects of its own, so the repository stays as it is (a clean
// filter, such as Git LFS, may still write its own). Nothing where there is no Git or no shell: then
// a check says only how it ended. A folder that failed once, mostly by taking too long on huge files,
// is not read again: each try holds the command or the end of the turn.
const TREE = `cd "$(git rev-parse --show-toplevel)" && T=$(mktemp -d) && trap 'rm -rf "$T"' EXIT && mkdir "$T/o" &&
export GIT_ALTERNATE_OBJECT_DIRECTORIES="$(git rev-parse --path-format=absolute --git-path objects)" &&
{ cp -p "$(git rev-parse --git-path index)" "$T/i" 2>/dev/null || true; } &&
export GIT_INDEX_FILE="$T/i" GIT_OBJECT_DIRECTORY="$T/o" && git add -A && git write-tree`;
async function treeNow($: EngineInterface, cwd: string): Promise<string | undefined> {
  if (unreadable.has(cwd)) return undefined;
  const r = await $.process.run(["/bin/sh", "-c", TREE], { cwd, timeoutMs: 5_000 }).catch(() => null);
  const tree = r?.exitCode === 0 ? r.stdout.trim() : "";
  if (!tree) unreadable.add(cwd);
  return tree || undefined;
}

// This session's saved plan, or a fresh one.
const adopt = async ($: EngineInterface, sessionId: string, cwd: string) => {
  const s = (await $.store.get(`session:${sessionId}`)) as Partial<State> | undefined;
  // The tick and a tool call may both be here: the second would undo what the first published.
  if (state.sessionId === sessionId) return;
  state = initialState(sessionId, cwd);
  checks = [];
  planSwitchSeq = 0;
  planCompletedSeq = 0;
  nudgedAt = 0;
  isTold = false;
  trees.clear();
  unreadable.clear();
  if (s?.version !== 1 || s.sessionId !== sessionId || s.cwd !== cwd || !Array.isArray(s.tasks)) return;
  // An older build saved more per board and per task; only the plan is taken.
  state.tasks = s.tasks.map(({ id, title, state, parent }) => ({ id, title, state, ...(parent ? { parent } : {}) }));
  state.ticket = s.ticket ?? null;
  state.changedAt = typeof s.changedAt === "number" ? s.changedAt : 0;
  isPostDue = state.tasks.length > 0;
};
// A resume or a /clear moves the process to another session id without a session.start: follow
// it, or the plan shows and saves over the old conversation, and Agentic OS refuses its id. A
// plan handoff restored is saved first, or the new id would load an empty one over it.
const follow = async ($: EngineInterface) => {
  if (pendingRestoreSave) {
    pendingRestoreSave = false;
    await save($);
    isPostDue = true;
  }
  if (!active) return;
  const id = await $.session.id();
  if (id !== state.sessionId) await adopt($, id, state.cwd);
  void post($);
};
// The board draws on the terminal and on the desktop app, which starts the session with no
// surface (`isInteractive` false, as -p) and joins it later. Once per process: a desktop joining a
// terminal session keeps its board and its timer.
async function activate($: EngineInterface, cwd: string) {
  if (active) return;
  active = true;
  await adopt($, await $.session.id(), cwd);
  saved = saved.then(() => prune($, false)).catch(() => undefined);
  actor = (await $.env.get("AOS_AGENT_ID")) || undefined;
  const configured = await $.env.get("AOS_URL");
  // A malformed or non-loopback AOS_URL leaves the default origin instead of aborting the
  // start, as hud leaves Agentic OS out: the tool and the board still come up.
  if (configured) {
    try {
      const u = new URL(configured);
      if (
        u.protocol !== "http:" ||
        ![
          "127.0.0.1",
          "localhost",
          "agentic-os.localhost",
          "[::1]",
        ].includes(u.hostname) ||
        u.username ||
        u.password ||
        u.pathname !== "/" ||
        u.search ||
        u.hash
      )
        throw Error("AOS_URL must be a loopback HTTP origin");
      aos = u.origin;
    } catch {
      $.ui.toast("AOS_URL no es un origen HTTP local; se usa el predeterminado");
    }
  }
  await $.tool.register({
    name: "progress",
    description:
      "Publish the explicit work plan to the user's workboard. Shape the plan as 2-6 features (tasks without parent), each with 2-6 subtasks (parent: the feature id) that end in something checkable. Publish it once you know the steps of work that edits files in several steps; questions, reads, reviews and one-file edits need none. Update it when a feature closes or something blocks or fails, and close everything at the end. Tasks merge by id: send only the ones that change, as {id, state}; replace: true starts a new plan. Tasks are declarations, never proof of passing tests.",
    inputSchema: {
      type: "object",
      properties: {
        update: {
          type: "object",
          properties: {
            ticket: { type: ["string", "null"] },
            replace: { type: "boolean" },
            tasks: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  id: { type: "string", pattern: "^[A-Za-z0-9_-]+$" },
                  title: { type: "string" },
                  state: { enum: ["pending", "running", "blocked", "completed", "failed"] },
                  parent: { type: "string" },
                },
                required: ["id"],
              },
            },
          },
        },
      },
      required: ["update"],
    },
  });
  void post($);
  readSignals($, true);
  $.clock.every(15000, () => {
    void follow($)
      .then(() => readSignals($, false))
      // The next tick tries again.
      .catch(() => undefined);
  });
}

function planOf(requestedSessionId?: string): WorkboardPlan {
  if (requestedSessionId && requestedSessionId !== state.sessionId)
    return { sessionId: requestedSessionId, ticket: null, tasks: [], checks: [], failure: null, planSwitchSeq: 0, planCompletedSeq: 0, open: 0, total: 0 };
  const { open, total } = planSummary(state.tasks);
  return {
    sessionId: state.sessionId,
    ticket: state.ticket,
    tasks: state.tasks.map((t) => ({ ...t })),
    checks: checks.map(({ title, state, tool, at }) => ({ title, state, tool, at })),
    failure: null,
    planSwitchSeq,
    planCompletedSeq,
    open,
    total,
  };
}

function restorePlan(input: WorkboardRestoreInput): WorkboardRestoreResult {
  const id = typeof input?.sessionId === "string" ? input.sessionId.trim() : "";
  if (!id) return { restored: false, count: 0, reason: "missing sessionId" };
  if (!Array.isArray(input.tasks) || input.tasks.length === 0) return { restored: false, count: 0, reason: "empty tasks" };
  try {
    const next = publish(initialState(id, state.cwd), { replace: true, ticket: input.ticket, tasks: input.tasks });
    state = { ...next, changedAt: Date.now() };
    checks = [];
    planSwitchSeq = 0;
    planCompletedSeq = 0;
    pendingRestoreSave = true;
    return { restored: true, count: state.tasks.length };
  } catch (err) {
    return { restored: false, count: 0, reason: clean(err, 200) };
  }
}

export const register: Register = (on) => {
  // What the hud's row and handoff read.
  on("engine.create", async (_, e, next) => ({
    ...(await next(e)),
    workboard: {
      summary: async ({ now }: { now: number }) => workSummary(state, working, checks, signalsOf(reading), now, trees),
      plan: async (input?: { sessionId?: string }) => planOf(input?.sessionId),
      restore: async (input: WorkboardRestoreInput) => restorePlan(input),
    } satisfies Workboard,
  }));
  on("session.start", async ($, e, next) => {
    const result = await next(e);
    if (e.isInteractive && e.surface === "terminal") await activate($, e.cwd);
    return result;
  });
  on("session.attach", { surface: "desktop" }, async ($, e, next) => {
    const result = await next(e);
    await activate($, await $.session.cwd());
    return result;
  });
  on("tool.call", { tool: TOOL }, async ($, e) => {
    try {
      // Before the next tick sees the new id, its plan would land in the previous session.
      await follow($);
      const previous = state.tasks;
      const call = e as unknown as { update: unknown; tool_use_id?: string };
      const replace = Boolean((call.update as { replace?: unknown } | null)?.replace === true);
      state = { ...publish(state, call.update), changedAt: await $.clock.now() };
      if (isPlanSwitch(previous, state.tasks, replace)) planSwitchSeq++;
      if (isPlanCompleted(previous, state.tasks)) planCompletedSeq++;
      if (call.tool_use_id) calls.set(call.tool_use_id, drawProgress(call.update, previous, state.tasks));
      const alerts = planAlerts(previous, state.tasks);
      if (alerts.length) void alert($, alerts.join(" · "));
      await save($);
      isPostDue = true;
      void post($);
      return { result: ACCEPTED };
    } catch (err) {
      return { result: clean(err), isError: true };
    }
  });
  // Claude Code defers a mod's mcp__ tool behind ToolSearch, where the model never sees it
  // unless it searches by name. Keep its schema in the prompt; the answer is stable, so the
  // prompt cache holds. Only this tool is touched, and only while the mod is loaded.
  on("tool.describe", { tool: TOOL }, async ($, e, next) => ({
    ...(await next(e)),
    isDeferred: false,
  }));
  on("prompt.submit", async ($, e, next) => {
    await follow($);
    // A finished task or another mod's message opens turns too: only the person's prompts carry a line.
    if (!active || !TYPED.has(e.origin.kind)) return next(e);
    const now = await $.clock.now();
    const line = promptLine(state, now, nudgedAt, isTold);
    if (!line) return next(e);
    if (line.isNudge) nudgedAt = now;
    const r = await next({ ...e, context: [...(e.context ?? []), line.text] });
    if (!line.isNudge && !r?.drop) isTold = true;
    return r;
  });
  on("turn.start", async ($, e, next) => {
    await follow($);
    working = true;
    return next(e);
  });
  on("turn.complete", async ($, e, next) => {
    const r = await next(e);
    // A subagent's run ends here too; the turn goes on.
    if (!active || e.agentId) return r;
    working = false;
    turnEndedAt = await $.clock.now();
    for (const dir of new Set(checks.flatMap((c) => (c.tree && c.dir && turnEndedAt - c.at < CHECK_FRESH_MS ? c.dir : [])))) {
      const tree = await treeNow($, dir);
      if (tree) trees.set(dir, tree);
      else trees.delete(dir);
    }
    if (state.tasks.length) isPostDue = true;
    void post($);
    readSignals($, true);
    return r;
  });
  on("tool.call", { tool: "Bash" }, async ($, e, next) => {
    // Read before the run: an edit made while it runs leaves the verdict on the older code.
    // An earlier `cd` of the session may have moved its shell.
    const dir = checkDir(e.command, await $.session.cwd().catch(() => state.cwd));
    const ranOn = active && checkName(e.command) ? await treeNow($, dir) : undefined;
    const r = await next(e);
    if (ranOn) trees.set(dir, ranOn);
    // A denied command did not run; one sent to the background has not finished.
    if (active && !r.deny)
      checks = recordCheck(checks, e.command, {
        title: clean(e.description || e.command, 200),
        isError: r.isError === true,
        isUnknown: Boolean((r.result as { backgroundTaskId?: string } | undefined)?.backgroundTaskId),
        at: await $.clock.now(),
        dir,
        tree: ranOn,
      });
    return r;
  });
  // The progress call draws in the chat as the other mods draw theirs, from what was frozen when
  // it ran; a call from before this process (a resume) is drawn from its input. A refused call
  // keeps the engine's rows, which show why.
  on("ui.render", { component: "ToolUse" }, async ($, e, next) => {
    const p = e.props;
    if (p.tool !== TOOL || p.isRunning || p.isErrored || p.isInterrupted || !isAccepted(p.tool_use_id, p.output)) return next(e);
    let drawn = calls.get(p.tool_use_id);
    if (!drawn) {
      // A call from before this process: drawn from its input, and kept so its result row
      // follows the same form.
      drawn = drawProgress((p.input as { update?: unknown } | undefined)?.update, null, null, state.tasks);
      if (p.tool_use_id) calls.set(p.tool_use_id, drawn);
    }
    return progressView($.ui.resolve(e), drawn, e.surface === "terminal" ? Math.min(BOX_WIDTH, e.viewport?.columns ?? BOX_WIDTH) : undefined);
  });

  // The native list of agents keeps its row; its label gains the model and the tokens.
  on("ui.render", { component: "AgentRow" }, ($, e, next) =>
    next({ ...e, props: { ...e.props, label: agentLabel(e.props.label, e.props.model, e.props.tokenCount) } }),
  );

  // `{"accepted":true}` is for the model; the person already sees the box. Under a rail the
  // result takes no line, so a step in between costs one. A refusal stays native.
  on("ui.render", { component: "ToolResult" }, async ($, e, next) => {
    if (e.props.tool !== TOOL || e.props.isErrored || !isAccepted(e.props.tool_use_id, e.props.output)) return next(e);
    const { Box, Text } = $.ui.resolve(e);
    if (calls.get(e.props.tool_use_id)?.kind === "rail") return Box({});
    return Text({ dimColor: true, children: e.surface === "terminal" ? "  ⎿ tablero actualizado" : "tablero actualizado" });
  });
};
