import type { WorkboardSummary } from "../types/index.d.ts";
export type Task = {
  id: string;
  title: string;
  state: "pending" | "running" | "blocked" | "completed" | "failed";
  dependsOn?: string[];
  // A subtask names its feature; features have no parent (one level).
  parent?: string;
};
// An agent as Agentic OS hears it; how it ran is the native row's to show.
export type Agent = { id: string; title: string; state: string };
export type Check = {
  id: string;
  title: string;
  state: string;
  at: number;
  source: string;
  revision?: string;
  // The check as its command spells it (`bun test`): two runs of one tool are one check.
  tool?: string;
};
export type State = {
  version: 1;
  sessionId: string;
  cwd: string;
  ticket: string | null;
  tasks: Task[];
  agents: Agent[];
  checks: Check[];
  working: boolean;
  failure: { text: string; at: number } | null;
  // When the plan last changed: a plan left open long after it is no position to show.
  changedAt: number;
  // When the board was last saved: the store prunes the oldest boards by it.
  savedAt?: number;
};
// `$.store` holds 4 MiB of JSON for every session on the machine, and the boards of ~400
// sessions a week filled it, so every save failed. The newest boards stay within this budget;
// the rest of the 4 MiB is room for boards to grow between two session starts.
export const STORE_BUDGET = 3 * 1024 * 1024;
// Pruning reads every board, so one session start a day does it for all sessions.
export const PRUNE_EVERY_MS = 24 * 60 * 60 * 1000;
/** Whether the store is due a prune, from the time the last one started (`prune:at`). */
export const pruneDue = (last: unknown, now: number) =>
  typeof last !== "number" || now < last || now - last >= PRUNE_EVERY_MS;
/** Store keys of the boards to delete: walking from the newest (`at`, then the later key),
 *  every board after the first that would pass `budget`. `current` always stays and counts. */
export function staleBoards(
  boards: { key: string; at?: number; size: number }[],
  current: string,
  budget = STORE_BUDGET,
): string[] {
  let total = boards.find((b) => b.key === current)?.size ?? 0;
  let full = false;
  return boards
    .map((b, i) => ({ ...b, i }))
    .filter((b) => b.key !== current)
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || b.i - a.i)
    .filter((b) => {
      full ||= total + b.size > budget;
      if (!full) total += b.size;
      return full;
    })
    .map((b) => b.key);
}
export const initialState = (sessionId: string, cwd: string): State => ({
  version: 1,
  sessionId,
  cwd,
  ticket: null,
  tasks: [],
  agents: [],
  checks: [],
  working: false,
  failure: null,
  changedAt: 0,
});
export function text(value: unknown, max = 500): string {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > max ||
    /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value)
  )
    throw Error("Invalid text");
  return value.trim();
}
export const identifier = (v: unknown) => {
  const s = text(v, 100);
  if (!/^[A-Za-z0-9_-]+$/.test(s)) throw Error("Invalid id");
  return s;
};
// A check runs a test, type or lint tool as a command (`bun test`, `npm run lint`,
// `.venv/bin/pytest`), never a word inside another one (`grep test`, `git diff --check`).
// A bare `test` is the shell builtin, so it counts only after a runner.
const RUNNER = String.raw`(?:bunx?|npx|pnpm|yarn|npm|uv|poetry|python3?\s+-m|cargo|go|make|claude\s+plugin)\s+(?:run\s+)?`;
const TOOL = String.raw`(?:pytest|vitest|jest|tsc|eslint|ruff|mypy|biome|playwright|lint|check|typecheck|coverage)`;
const CHECK = new RegExp(
  String.raw`(?:^|[;&|(]\s*)(?:[A-Za-z_]\w*=\S*\s+)*(?:${RUNNER}(?:\S*\/)?(?:tests?|${TOOL})|(?:\S*\/)?${TOOL})(?=[\s:;&|)]|$)`,
);
// Whether a command runs a check, and whether its exit status is the check's own: a pipe
// (without pipefail), `||`, `;` or `&` after the check hands the status to another command.
export const checkName = (command: string) =>
  CHECK.exec(command)?.[0].replace(/^[;&|(]?\s*(?:[A-Za-z_]\w*=\S*\s+)*/, "");
export function checkExit(command: string): "own" | "hidden" | null {
  const m = CHECK.exec(command);
  if (!m) return null;
  const rest = command.slice(m.index + m[0].length).replace(/\d*>&\d*-?/g, "");
  const hidden =
    /\|\||;|(?:^|[^&])&(?!&)/.test(rest) || (/\|/.test(rest) && !/pipefail/.test(command));
  return hidden ? "hidden" : "own";
}
export function publish(state: State, raw: unknown): State {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw Error("Expected update object");
  const input = raw as Record<string, unknown>;
  const next = { ...state };
  if (input.ticket !== undefined) {
    if (
      input.ticket !== null &&
      (typeof input.ticket !== "string" || !/^[A-Z][A-Z0-9_]*-\d+$/.test(input.ticket))
    )
      throw Error("Invalid ticket");
    next.ticket = input.ticket as string | null;
  }
  if (input.replace !== undefined && typeof input.replace !== "boolean")
    throw Error("Invalid replace");
  if (input.tasks !== undefined || input.replace === true) {
    const incoming = input.tasks ?? [];
    if (!Array.isArray(incoming) || incoming.length > 100) throw Error("At most 100 tasks");
    // Tasks merge by id, so an update sends only what changed; replace starts a new plan.
    const base = input.replace === true ? [] : state.tasks;
    const seen = new Set<string>();
    next.tasks = [...base];
    for (const t of incoming as Record<string, unknown>[]) {
      const id = identifier(t.id);
      if (seen.has(id)) throw Error("Duplicate task id");
      seen.add(id);
      const old = base.find((x) => x.id === id);
      if (!old && t.title === undefined) throw Error(`New task ${id} needs a title`);
      if (!old && t.state === undefined) throw Error(`New task ${id} needs a state`);
      const status = t.state === undefined ? old!.state : text(t.state, 20);
      if (!["pending", "running", "blocked", "completed", "failed"].includes(status))
        throw Error("Invalid task state");
      const deps = t.dependsOn === undefined ? (old?.dependsOn ?? []) : t.dependsOn;
      if (!Array.isArray(deps) || deps.length > 100) throw Error("Invalid task dependencies");
      const parent = t.parent === undefined ? old?.parent : identifier(t.parent);
      const task: Task = {
        id,
        title: t.title === undefined ? old!.title : text(t.title),
        state: status as Task["state"],
        dependsOn: deps.map(identifier),
        ...(parent === undefined ? {} : { parent }),
      };
      next.tasks = old ? next.tasks.map((x) => (x.id === id ? task : x)) : [...next.tasks, task];
    }
    if (next.tasks.length > 100) throw Error("At most 100 tasks");
    for (const t of next.tasks) {
      if (t.parent === undefined) continue;
      const parent = next.tasks.find((x) => x.id === t.parent);
      if (!parent || parent.id === t.id) throw Error("Unknown parent task");
      if (parent.parent !== undefined) throw Error("Subtasks cannot have subtasks");
    }
    const visited = new Set<string>();
    const visit = (id: string, path: Set<string>) => {
      if (visited.has(id)) return;
      if (path.has(id)) throw Error("Cyclic task dependencies");
      const t = next.tasks.find((t) => t.id === id);
      if (!t) throw Error("Unknown task dependency");
      for (const d of t.dependsOn ?? []) visit(d, new Set([...path, id]));
      visited.add(id);
    };
    for (const t of next.tasks) visit(t.id, new Set());
  }
  // Questions to the user go through the host's native dialog, never through the board.
  if (input.decisions !== undefined)
    throw Error("Decisions were removed: ask the user with AskUserQuestion");
  return next;
}
const allDone = (tasks: Task[]) => tasks.length > 0 && tasks.every((t) => t.state === "completed");
/** True when a non-empty plan transitions from incomplete to every task completed. */
export const isPlanCompleted = (previous: Task[], next: Task[]) => allDone(next) && !allDone(previous);

const titleTokens = (tasks: Task[]): Set<string> => {
  const roots = tasks.filter((t) => t.parent === undefined);
  const source = roots.length ? roots : tasks;
  const out = new Set<string>();
  for (const t of source) {
    const folded = t.title.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    for (const tok of folded.split(/[^\p{L}\p{N}]+/u)) if (tok.length >= 2) out.add(tok);
  }
  return out;
};

/** True when `replace: true` switches an existing non-empty plan to a genuinely different
 *  non-empty plan (zero task-id overlap and low top-level title token overlap). An empty `next`
 *  list means the board was emptied ("vaciado", core.ts:270), never a plan switch. */
export function isPlanSwitch(previous: Task[], next: Task[], replace: boolean): boolean {
  if (!replace || previous.length === 0 || next.length === 0) return false;
  const prevIds = new Set(previous.map((t) => t.id));
  if (next.some((t) => prevIds.has(t.id))) return false;
  const a = titleTokens(previous);
  const b = titleTokens(next);
  const union = new Set([...a, ...b]);
  if (union.size === 0) return false;
  let shared = 0;
  for (const tok of a) if (b.has(tok)) shared++;
  return shared / union.size < 0.25;
}

// What a plan update tells someone away from the terminal: a task failed or got blocked, or the
// whole plan finished. Only changes count, so resending a state raises nothing.
export function planAlerts(previous: Task[], next: Task[]): string[] {
  const alerts: string[] = [];
  for (const t of next) {
    if (t.state !== "failed" && t.state !== "blocked") continue;
    if (previous.find((p) => p.id === t.id)?.state === t.state) continue;
    alerts.push(`Tarea ${t.state === "failed" ? "fallida" : "bloqueada"}: ${t.title}`);
  }
  if (isPlanCompleted(previous, next))
    alerts.push(`Plan completado: ${next.length} ${next.length === 1 ? "tarea" : "tareas"}`);
  return alerts;
}
/** The session's agents after a read of the host's list. One the list no longer names keeps
 *  its final state, or turns `unknown` when it vanished while running. */
export function reconcileAgents(previous: Agent[], current: { id: string; description: string; status: string }[]): Agent[] {
  const byId = new Map<string, Agent>(current.map((a) => [a.id, { id: a.id, title: a.description, state: a.status }]));
  for (const { id, title, state } of previous)
    if (!byId.has(id)) byId.set(id, { id, title, state: ["completed", "failed", "killed"].includes(state) ? state : "unknown" });
  return [...byId.values()].slice(-100);
}
// What Agentic OS's /session accepts (shared/workboard.ts in agentic-os): only its known
// fields, so local-only state never counts against its 64 KB body cap.
export const bridgeSession = (s: State) => ({
  version: s.version,
  sessionId: s.sessionId,
  cwd: s.cwd,
  ticket: s.ticket,
  tasks: s.tasks.map(({ id, title, state, dependsOn }) => ({ id, title, state, dependsOn })),
  // Agentic OS still requires the array; decisions now live in the native dialog.
  decisions: [],
  checks: s.checks.map(({ tool: _, ...check }) => check),
  agents: s.agents.map(({ id, title, state }) => ({ id, title, state })),
  working: s.working,
  // Agentic OS still requires the key; the ROBIN line is the robin mod's now.
  robin: null,
  failure: s.failure,
});
// "claude-haiku-5-5" → "haiku 5.5"; an alias stays as it is.
export const shortModel = (m: string) =>
  m.replace(/^claude-/, "").replace(/-(\d+)-(\d+)(?:-\d{8})?$/, " $1.$2").replace(/-(\d+)$/, " $1");
export const tokens = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}K tok` : `${n} tok`);
// The native agent row says what an agent does and since when. This adds what it runs on and
// how much it holds, ahead of the label: a long summary is cut at the row's edge.
export const agentLabel = (label: string, model?: string, tokenCount?: number) =>
  [model ? shortModel(model) : null, tokenCount ? tokens(tokenCount) : null, label].filter(Boolean).join(" · ");

export type Feature = { id: string; title: string; state: Task["state"]; done: number; total: number; subtasks: Task[] };
// Features are tasks without parent; the plan counts leaves, so a feature with subtasks counts
// through them. `current` is the feature being worked: the first with something running, else
// the first not finished.
export function planSummary(tasks: Task[]) {
  const features: Feature[] = tasks
    .filter((t) => t.parent === undefined)
    .map((f) => {
      const subtasks = tasks.filter((t) => t.parent === f.id);
      return { id: f.id, title: f.title, state: f.state, done: subtasks.filter((t) => t.state === "completed").length, total: subtasks.length, subtasks };
    });
  const leaves = tasks.filter((t) => !tasks.some((x) => x.parent === t.id));
  const done = leaves.filter((t) => t.state === "completed").length;
  const busy = (f: Feature) => f.state === "running" || f.subtasks.some((t) => t.state === "running");
  const current = features.findIndex(busy) >= 0 ? features.findIndex(busy) : features.findIndex((f) => f.state !== "completed");
  return { features, done, total: leaves.length, open: leaves.length - done, current };
}

const STATE_LABEL: Record<string, string> = { failed: "fallida", blocked: "bloqueada" };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export type Drawn = { ticket: string | null; done: number; total: number } & (
  | { kind: "box"; position: string | null; current: number; features: Feature[]; more: number }
  | { kind: "alert"; note: string; isFailure: boolean; rows: { title: string; state: string }[] }
  // `total` 0 means no board was at hand (a resumed session): the rail draws without a gauge.
  | { kind: "rail"; task: { title: string; state: string } | null; more: number; next: string | null }
);
const BOX_FEATURES = 8;
/** What one progress call draws in the chat, frozen when it runs. The whole plan in a box when
 *  it starts (`replace`, or a first plan) or when a feature or the plan closes; a box naming
 *  the task when one fails or blocks; one line for everything else. Without the boards (a call
 *  from before this process) it is drawn from the call alone, and `known`, today's board, only
 *  lends the titles the call left out. */
export function drawProgress(update: unknown, previous: Task[] | null, next: Task[] | null, known: Task[] = []): Drawn {
  const u = (update && typeof update === "object" && !Array.isArray(update) ? update : {}) as { tasks?: unknown; replace?: unknown; ticket?: unknown };
  const sent = (Array.isArray(u.tasks) ? u.tasks : []).filter((t): t is Record<string, unknown> => !!t && typeof t === "object");
  const ticket = typeof u.ticket === "string" ? `ticket ${u.ticket.slice(0, 40)}` : u.ticket === null ? "ticket quitado" : null;
  // The call's own tasks stand in for the board when there is none.
  const alone: Task[] = sent.map((t) => ({
    id: String(t.id ?? ""),
    title: typeof t.title === "string" ? t.title : (known.find((k) => k.id === t.id)?.title ?? String(t.id ?? "")),
    state: (typeof t.state === "string" ? t.state : "pending") as Task["state"],
    ...(typeof t.parent === "string" ? { parent: t.parent } : {}),
  }));
  const board = next ?? (u.replace === true ? alone : []);
  const plan = planSummary(board);
  const base = { ticket, done: plan.done, total: plan.total };
  const was = (id: string) => previous?.find((p) => p.id === id)?.state;
  const hit = (next ?? []).filter((t) => (t.state === "failed" || t.state === "blocked") && was(t.id) !== t.state);
  if (hit.length) {
    const failed = hit.filter((t) => t.state === "failed").length;
    return {
      ...base,
      kind: "alert",
      isFailure: failed > 0,
      note: failed && failed < hit.length ? plural(hit.length, "aviso", "avisos") : `${hit.length} ${STATE_LABEL[hit[0]!.state]}${hit.length === 1 ? "" : "s"}`,
      rows: hit.slice(0, 4).map(({ title, state }) => ({ title, state })),
    };
  }
  const closed = (next ?? []).some((t) => t.parent === undefined && t.state === "completed" && was(t.id) !== "completed");
  if (u.replace === true || (next && !previous?.length) || closed) {
    // The features nearest the current one, when the plan has more than the box holds.
    const from = Math.max(0, Math.min(plan.current - 1, plan.features.length - BOX_FEATURES));
    const features = plan.features.slice(from, from + BOX_FEATURES);
    return {
      ...base,
      kind: "box",
      position: plan.current >= 0 && plan.features.length > 1 ? `feature ${plan.current + 1} de ${plan.features.length}` : null,
      current: plan.current - from,
      features,
      more: plan.features.length - features.length,
    };
  }
  // The task this call moved: one it finished, else the first it sent.
  const named = (t: Record<string, unknown>) => (next ?? alone).find((x) => x.id === t.id);
  const moved = sent.map(named).filter((t): t is Task => !!t);
  const task = moved.find((t) => t.state === "completed") ?? moved[0] ?? null;
  const leaves = board.filter((t) => !board.some((x) => x.parent === t.id) && t.id !== task?.id);
  const upcoming = leaves.find((t) => t.state === "running") ?? leaves.find((t) => t.state === "pending");
  return {
    ...base,
    kind: "rail",
    task: task ? { title: task.title, state: task.state } : null,
    more: Math.max(0, moved.length - 1),
    next: task?.state === "completed" ? (upcoming?.title ?? null) : null,
  };
}

// What the hud's row shows of this session, already counted: it draws, it decides nothing.
export type QualityRepo = {
  pr?: { state: string; error?: string; appliesToLocal?: boolean; checks?: { state: string }[] };
  coverage?: { state: string; coverage?: { percent: number | null; knownPercent: number | null } | null };
};
// A plan with open tasks, no turn running and nothing published for this long was left behind;
// a finished one leaves the summary after the same wait.
export const STALE_PLAN_MS = 10 * 60 * 1000;
// A local verdict older than this says nothing of the code as it is now.
export const CHECK_FRESH_MS = 60 * 60 * 1000;
// gh has nothing to say of this checkout: no remote, a remote that is not GitHub, a detached
// HEAD, or no gh on the machine. A session that is not signed in is a failure the person can fix.
const NOT_GITHUB = /no git remotes|none of the git remotes|known GitHub host|not on any branch|could not determine current branch|ENOENT/i;
const CI_FAILED = ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED"];
const CI_PASSED = ["SUCCESS", "NEUTRAL", "SKIPPED"];
export function workSummary(s: State, repos: QualityRepo[], now: number): WorkboardSummary {
  const out: WorkboardSummary = {};
  const plan = planSummary(s.tasks);
  const isIdle = !s.working && now - s.changedAt > STALE_PLAN_MS;
  if (plan.total && (plan.open || !isIdle)) out.plan = { done: plan.done, total: plan.total, open: plan.open, isStale: isIdle };
  const withChecks = repos.filter((r) => r.pr?.checks?.length);
  const checks = withChecks.flatMap((r) => r.pr?.checks ?? []);
  if (checks.length)
    out.ci = {
      passed: checks.filter((c) => CI_PASSED.includes(c.state)).length,
      total: checks.length,
      failed: checks.filter((c) => CI_FAILED.includes(c.state)).length,
      // The checks ran on the published head: local edits or an unpushed commit are not theirs.
      isDoubtful: withChecks.some((r) => r.pr?.appliesToLocal === false),
    };
  for (const r of repos) {
    const c = r.coverage?.coverage;
    const percent = c?.percent ?? c?.knownPercent;
    if (typeof percent !== "number" || !Number.isFinite(percent)) continue;
    out.coverage = { percent: Math.round(percent), isDoubtful: r.coverage?.state !== "read" || c?.percent == null };
    break;
  }
  // The newest verdict of each check: a run that passes clears the failure before it.
  const latest = new Map<string, string>();
  for (const c of s.checks)
    if ((c.state === "passed" || c.state === "failed") && now - c.at < CHECK_FRESH_MS) latest.set(c.tool ?? c.title, c.state);
  if (latest.size) out.local = [...latest.values()].includes("failed") ? "failed" : "passed";
  if (repos.some((r) => r.pr?.state === "error" && !NOT_GITHUB.test(r.pr.error ?? ""))) out.isGithubDown = true;
  return out;
}
