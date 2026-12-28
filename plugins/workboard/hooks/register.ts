import type { Workboard, WorkboardPlan, WorkboardRestoreInput, WorkboardRestoreResult } from "../types/index.d.ts";
import type { EngineInterface, Register } from "claude-code";
import {
  bridgeSession,
  agentLabel,
  drawProgress,
  initialState,
  isPlanCompleted,
  isPlanSwitch,
  planSummary,
  pruneDue,
  staleBoards,
  checkExit,
  checkName,
  planAlerts,
  publish,
  reconcileAgents,
  workSummary,
  type Drawn,
  type QualityRepo,
  type State,
} from "./core.ts";
import { BOX_WIDTH, progressView } from "./view.ts";

const TOOL = "mcp__workboard__progress";
const clean = (v: unknown, max = 500) =>
  String(v ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, " ")
    .slice(0, max);
type Snapshot = {
  version: 1;
  at: number;
  ticket: string | null;
  repos: QualityRepo[];
  bridge: { state: string; published: unknown[] };};

let state = initialState("pending", "");
let planSwitchSeq = 0;
let planCompletedSeq = 0;
let pendingRestoreSave = false;
let active = false,
  refreshing = false;
// A snapshot costs seconds of CPU and every session ran one each 15 s, idle ones too: between
// turns, with no agent running, the board changes only through others' work, so it waits this
// long; the end of each turn still refreshes at once.
// Busy sessions on one cwd, ticket and Agentic OS origin share one snapshot: the script writes
// it atomically to a temp file, and a tick reuses a copy under 15 s old that is newer than the
// one it holds, so a session alone never reuses its own. Every other refresh spawns.
// ponytail: ticks that land while another session's snapshot runs still spawn their own, and an
// unchanged HEAD and index still cost a snapshot; detect HEAD/index changes, or claim the file
// before spawning, once busy sessions on one cwd still keep the load high.
const IDLE_REFRESH_MS = 300_000;
const SHARE_MS = 15_000;
const isSnapshot = (s: unknown): s is Snapshot => {
  const v = s as Snapshot | null;
  return v?.version === 1 && Array.isArray(v.repos) && !!v.bridge && Array.isArray(v.bridge.published);
};
// The shared file of this session's key, in the user's temp directory.
const sharePath = async ($: EngineInterface) => {
  const key = new TextEncoder().encode(JSON.stringify([state.cwd, state.ticket, aos]));
  const hex = [...new Uint8Array(await crypto.subtle.digest("SHA-256", key)).slice(0, 8)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `${(await $.env.get("TMPDIR")) ?? "/tmp"}/workboard-${hex}.json`.replace("//", "/");
};
let refreshedAt = 0;
let snapshot: Snapshot | null = null;
let aos = "http://127.0.0.1:4317",
  actor: string | undefined;
let saved: Promise<unknown> = Promise.resolve();
// What each progress call drew, frozen when the call runs: a later plan that reuses an id never
// rewrites an old row in the chat.
const calls = new Map<string, Drawn>();
// What the tool answers; a mod tool answers with text or content blocks, core rejects a plain
// object. The engine does not flag a mod tool's refusal as an error on its rows, so a row is
// the mod's to draw only when the call ran here or its output is this text.
const ACCEPTED = JSON.stringify({ accepted: true });
const isAccepted = (id: string, output: unknown) => calls.has(id) || output === ACCEPTED;
// A failed save prunes once per process even if today's prune ran: the store may be full.
let forcedPrune = false;
const save = ($: EngineInterface) => {
  const copy = { ...JSON.parse(JSON.stringify(state)), savedAt: Date.now() };
  saved = saved
    .catch(() => undefined)
    .then(() => $.store.set(`session:${copy.sessionId}`, copy))
    .catch((err: unknown) => {
      if (!forcedPrune) {
        forcedPrune = true;
        prune($, true);
        // Queued after the prune; a second failure does not prune again.
        void save($).catch(() => undefined);
      }
      throw err;
    });
  return saved;
};
// Drops the oldest boards, queued with the saves so none races it; the board works without it.
const prune = ($: EngineInterface, force = false) => {
  saved = saved
    .catch(() => undefined)
    .then(async () => {
      const now = await $.clock.now();
      if (!force && !pruneDue(await $.store.get("prune:at"), now)) return;
      // Claimed before the walk, so a session starting meanwhile does not repeat it. A full store
      // refuses even this small set, and that is when the walk matters most: go on without it.
      await $.store.set("prune:at", now).catch(() => undefined);
      const keys = (await $.store.keys()).filter((k) => k.startsWith("session:"));
      const boards = await Promise.all(
        keys.map(async (key) => {
          // A board saved before `savedAt` existed dates from its last turn.
          const v = (await $.store.get(key)) as { savedAt?: unknown; turn?: { at?: unknown } } | undefined;
          const at = typeof v?.savedAt === "number" ? v.savedAt : v?.turn?.at;
          return { key, at: typeof at === "number" ? at : undefined, size: new TextEncoder().encode(JSON.stringify(v ?? null)).length };
        }),
      );
      for (const key of staleBoards(boards, `session:${state.sessionId}`)) await $.store.delete(key);
    })
    .catch(() => undefined);
};
// A turn this long has likely lost the person's attention, so its end is worth a notification.
const LONG_TURN_MS = 120_000;
let alertedAt = 0;
// When the person last answered a question or a plan: the turn's time before it was attended.
let answeredAt = 0;
// A native notification for whoever is away from the terminal, a toast when no channel takes
// it. Never throws: a notification must not fail the tool or turn that raised it.
const alert = async ($: EngineInterface, text: string) => {
  try {
    alertedAt = await $.clock.now();
    const sent = await $.ui.notify(text, { title: "Workboard" });
    if (!sent.isSent) $.ui.toast(text);
  } catch {
    // A Notification hook's deny or a failed write: the chat still shows the state.
  }
};
// A question or a plan to approve blocks inside `next` until the person answers, so the
// notification goes out first and the answer marks the person present.
const waitFor = async <T>($: EngineInterface, text: string, run: () => Promise<T>): Promise<T> => {
  if (active) void alert($, text);
  const r = await run();
  answeredAt = await $.clock.now();
  return r;
};
const api = async ($: EngineInterface, path: string, body: unknown) => {
  // The host's fetch takes no AbortSignal, so the wait is raced against a timer (8 s, as
  // workboard.mjs); refresh's `refreshing` flag is released by its finally either way.
  const response = await Promise.race([
    $.http.fetch(`${aos}/api/workboard${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: aos,
        ...(actor ? { "x-aos-agent-id": actor } : {}),
      },
      body: JSON.stringify(body),
    }),
    $.clock.sleep(8000).then(() => Promise.reject(Error("Agentic OS: timeout"))),
  ]);
  if (!response.ok) throw Error(`Agentic OS: ${response.status} ${clean(response.text, 200)}`);
};
const helper = async ($: EngineInterface, command: string, extra: string[] = []) => {
  const result = await $.process.run(
    ["node", `${$.plugin.root}/scripts/workboard.mjs`, command, "--cwd", state.cwd, ...extra],
    { timeoutMs: 60000 },
  );
  if (result.exitCode) throw Error(result.stderr.trim() || `Workboard: exit ${result.exitCode}`);
  return JSON.parse(result.stdout);
};
// This session's saved board, or a fresh one.
const adopt = async ($: EngineInterface, sessionId: string, cwd: string) => {
  const stored = await $.store.get(`session:${sessionId}`);
  // The tick and a tool call may both be here: the second would undo what the first published.
  if (state.sessionId === sessionId) return;
  state = initialState(sessionId, cwd);
  planSwitchSeq = 0;
  planCompletedSeq = 0;
  if (
    stored &&
    typeof stored === "object" &&
    (stored as State).version === 1 &&
    (stored as State).sessionId === sessionId &&
    (stored as State).cwd === cwd &&
    Array.isArray((stored as State).tasks)
  ) {
    // State saved before a field existed gets its default; an explicit value stays. Fields an
    // older build kept for its pane are dropped, so they stop counting against the store.
    const s = stored as State;
    state = {
      ...state,
      ticket: s.ticket ?? null,
      tasks: s.tasks,
      agents: Array.isArray(s.agents) ? s.agents : [],
      checks: Array.isArray(s.checks) ? s.checks : [],
      working: s.working === true,
      failure: s.failure ?? null,
      changedAt: typeof s.changedAt === "number" ? s.changedAt : 0,
    };
  }
};
// A resume or a /clear moves the process to another session id without a session.start: follow
// it, or the board shows and saves over the old conversation, and Agentic OS refuses its id.
const follow = async ($: EngineInterface) => {
  const id = await $.session.id();
  if (id !== state.sessionId) await adopt($, id, state.cwd);
};
// True once the snapshot is in, false when it failed, undefined when another refresh runs.
// `reuse`: take another session's fresh shared snapshot instead of spawning (ticks only).
const refresh = async ($: EngineInterface, reuse = false): Promise<boolean | undefined> => {
  if (!active || refreshing) return undefined;
  refreshing = true;
  try {
    refreshedAt = await $.clock.now();
    await follow($);
    const asked = state.sessionId;
    const path = await sharePath($);
    // A missing, unreadable or malformed file is a miss.
    const shared: unknown = reuse
      ? await $.fs.read(path).then((text) => JSON.parse(String(text))).catch(() => undefined)
      : undefined;
    const next = (
      isSnapshot(shared) &&
      typeof shared.at === "number" &&
      shared.at > (snapshot?.at ?? Number.NEGATIVE_INFINITY) &&
      refreshedAt - shared.at < SHARE_MS
        ? shared
        : await helper($, "snapshot", [
            "--aos",
            aos,
            ...(state.ticket ? ["--ticket", state.ticket] : []),
            "--share",
            path,
          ])
    ) as Snapshot;
    if (!isSnapshot(next)) throw Error("Invalid workboard snapshot");
    // A /clear while it was read: its ticket is the old conversation's.
    if (state.sessionId !== asked) throw Error("The session changed");
    snapshot = next;
    if (!state.ticket && next.ticket) state.ticket = next.ticket;
    state.agents = reconcileAgents(state.agents, await $.agent.list());
    if (next.bridge.state === "connected" && actor) await api($, "/session", bridgeSession(state));
    await save($);
    return true;
  } catch {
    // Due again on the next 15 s tick, not in 5 minutes.
    refreshedAt = Number.NEGATIVE_INFINITY;
    return false;
  } finally {
    refreshing = false;
  }
};
// The board draws on the terminal and on the desktop app, which starts the session with no
// surface (`isInteractive` false, as -p) and joins it later. Once per process: a desktop joining a
// terminal session keeps its board and its refresh timer.
async function activate($: EngineInterface, cwd: string) {
  if (active) return;
  active = true;
  aos = "http://127.0.0.1:4317";
  await adopt($, await $.session.id(), cwd);
  prune($);
  actor = (await $.env.get("AOS_AGENT_ID")) || undefined;
  const configured = await $.env.get("AOS_URL");
  // A malformed or non-loopback AOS_URL leaves the default origin instead of aborting the
  // start, as hud and dock leave Agentic OS out: the tool and the board still come up.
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
  await $.command.register({
    name: "workboard-config",
    description: "Configurar cobertura, base y repos vinculados con JSON",
    argumentHint: "<JSON>",
    immediate: true,
  });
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
                  id: { type: "string" },
                  title: { type: "string" },
                  state: { enum: ["pending", "running", "blocked", "completed", "failed"] },
                  dependsOn: { type: "array", items: { type: "string" } },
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
  void refresh($);
  $.clock.every(15000, () => {
    void tick($);
  });
}
async function flushPendingRestore($: EngineInterface) {
  if (!pendingRestoreSave) return;
  pendingRestoreSave = false;
  await save($).catch(() => {});
  if (active) void refresh($);
}

// The host's agent list and session id cost nothing to read: an agent started between turns
// and a resume or a /clear are followed at once.
async function tick($: EngineInterface) {
  await flushPendingRestore($);
  if (
    state.working ||
    (await $.agent.list()).some((a) => a.status === "running") ||
    (await $.session.id()) !== state.sessionId ||
    (await $.clock.now()) - refreshedAt >= IDLE_REFRESH_MS
  )
    await refresh($, true);
}

function planOf(requestedSessionId?: string): WorkboardPlan {
  if (requestedSessionId && requestedSessionId !== state.sessionId) {
    return {
      sessionId: requestedSessionId,
      ticket: null,
      tasks: [],
      checks: [],
      failure: null,
      planSwitchSeq: 0,
      planCompletedSeq: 0,
      open: 0,
      total: 0,
    };
  }
  const summary = planSummary(state.tasks);
  return {
    sessionId: state.sessionId,
    ticket: state.ticket,
    tasks: state.tasks.map((t) => ({
      ...t,
      ...(t.dependsOn ? { dependsOn: [...t.dependsOn] } : {}),
    })),
    checks: state.checks.map(({ title, state: s, tool, at }) => ({
      title,
      state: s,
      ...(tool ? { tool } : {}),
      at,
    })),
    failure: state.failure ? { ...state.failure } : null,
    planSwitchSeq,
    planCompletedSeq,
    open: summary.open,
    total: summary.total,
  };
}

function restorePlan(input: WorkboardRestoreInput): WorkboardRestoreResult {
  const id = typeof input?.sessionId === "string" ? input.sessionId.trim() : "";
  if (!id) return { restored: false, count: 0, reason: "missing sessionId" };
  if (!Array.isArray(input.tasks) || input.tasks.length === 0) {
    return { restored: false, count: 0, reason: "empty tasks" };
  }
  try {
    const base = initialState(id, state.cwd);
    const next = publish(base, {
      replace: true,
      ...(input.ticket !== undefined ? { ticket: input.ticket } : {}),
      tasks: input.tasks,
    });
    state = { ...next, changedAt: Date.now() };
    planSwitchSeq = 0;
    planCompletedSeq = 0;
    pendingRestoreSave = true;
    return { restored: true, count: state.tasks.length };
  } catch (err) {
    return { restored: false, count: 0, reason: clean(err, 200) };
  }
}

export const register: Register = (on) => {
  // What the hud's row and handoff read: `$.workboard.summary({ now })`, `$.workboard.plan()`, and `$.workboard.restore(...)`.
  on("engine.create", async (_, e, next) => ({
    ...(await next(e)),
    workboard: {
      summary: async ({ now }: { now: number }) => workSummary(state, snapshot?.repos ?? [], now),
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
  on("command.run", { command: "workboard-config" }, async ($, e) => {
    if (e.origin.kind !== "composer")
      return { text: "Configura Workboard desde el prompt de Claude." };
    try {
      const config = JSON.parse(e.args);
      await helper($, "configure", ["--json", JSON.stringify(config)]);
      void refresh($);
      return { text: "Configuración de Workboard guardada para este repositorio." };
    } catch (err) {
      return { text: `No se ha configurado: ${clean(err)}` };
    }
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
      void refresh($);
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
    await flushPendingRestore($);
    if (!active) return next(e);
    return next({
      ...e,
      context: [
        ...(e.context ?? []),
        "Workboard: for multi-step file edits, publish the plan with mcp__workboard__progress (loaded, no ToolSearch) once the steps are known; not for questions, reads, reviews or one-file edits.",
      ],
    });
  });
  on("turn.start", async ($, e, next) => {
    await flushPendingRestore($);
    if (active) state.working = true;
    return next(e);
  });
  on("turn.complete", async ($, e, next) => {
    const r = await next(e);
    if (!active) return r;
    // A subagent's run ends here, background ones included: the next tick refreshes, so
    // Agentic OS hears it. Engine forks (compaction, memory) carry ids no agent list names.
    if (e.agentId) {
      if (state.agents.some((a) => a.id === e.agentId)) refreshedAt = Number.NEGATIVE_INFINITY;
      return r;
    }
    state.working = false;
    if (e.reason === "error" || e.reason === "refusal")
      state.failure = {
        text: `Turno ${e.reason === "error" ? "fallido" : "rechazado"}`,
        at: Date.now(),
      };
    // A long turn ending hands the move back, counted from the person's last answer; skipped
    // when a plan alert just went out.
    const now = await $.clock.now();
    if (
      !e.isAborted &&
      Math.min(e.durationMs, now - answeredAt) >= LONG_TURN_MS &&
      now - alertedAt > 30_000
    )
      void alert($, "Claude ha terminado; te toca");
    await save($);
    void refresh($);
    return r;
  });
  on("tool.call", { tool: "AskUserQuestion" }, async ($, e, next) =>
    waitFor($, "Esperando tu respuesta", () => next(e)),
  );
  on("tool.call", { tool: "ExitPlanMode" }, async ($, e, next) =>
    waitFor($, "Plan listo para aprobar", () => next(e)),
  );
  on("tool.call", async ($, e, next) => {
    const r = await next(e);
    if (!active || e.tool === TOOL) return r;
    const input = e as unknown as { command?: string; description?: string };
    const ok = !r.deny && !r.isError;
    // The launched agent joins the board now rather than at the next refresh.
    if (ok && ["Agent", "Task"].includes(e.tool)) state.agents = reconcileAgents(state.agents, await $.agent.list());
    // A question or plan the user closed, cut short or lost to a restart ends as an error too;
    // that is the user's move, not a failure.
    if (r.deny || (r.isError && !["AskUserQuestion", "ExitPlanMode"].includes(e.tool)))
      state.failure = {
        text: `${clean(e.tool)}: ${r.deny ? "denegado" : "falló"}`,
        at: Date.now(),
      };
    if (
      e.tool === "Bash" &&
      typeof input.command === "string" &&
      checkExit(input.command)
    )
      state.checks = [
        ...state.checks,
        {
          id: e.tool_use_id,
          title: clean(input.description || input.command, 200),
          tool: checkName(input.command),
          // A command sent to the background has not finished: no verdict yet.
          // The shell has no pipefail: `bun test | tail` exits with tail's status, not the
          // tests', so such a command gets no verdict.
          state: r.deny
            ? "denied"
            : (r.result as { backgroundTaskId?: string } | undefined)?.backgroundTaskId
              ? "background"
              : checkExit(input.command) === "hidden"
                ? "unknown"
                : r.isError
                  ? "failed"
                  : "passed",
          at: Date.now(),
          source: "tool.call",
        },
      ].slice(-30);
    await save($);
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
