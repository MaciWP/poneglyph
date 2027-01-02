import type { WorkboardSummary } from "../types/index.d.ts";
import type { Signals } from "./signals.ts";
export type Task = {
  id: string;
  title: string;
  state: "pending" | "running" | "blocked" | "completed" | "failed";
  // A subtask names its feature; features have no parent (one level).
  parent?: string;
};
// A test, type or lint run with a verdict. `tool` is the check as its command spells it
// (`bun test`) and `scope` what it was pointed at. `tree` identifies the code in `dir` it ran on.
export type Check = { title: string; state: "passed" | "failed"; tool: string; at: number; scope?: Scope; dir?: string; tree?: string };
export type State = {
  version: 1;
  sessionId: string;
  cwd: string;
  ticket: string | null;
  tasks: Task[];
  // When the plan last changed: a plan left open long after it is no position to show.
  changedAt: number;
};
export const initialState = (sessionId: string, cwd: string): State => ({
  version: 1,
  sessionId,
  cwd,
  ticket: null,
  tasks: [],
  changedAt: 0,
});
// `$.store` holds 4 MiB of JSON for every session on the machine. Pruning reads every board, so
// one session start a day does it for all sessions.
export const PRUNE_EVERY_MS = 24 * 60 * 60 * 1000;
export const KEEP_MS = 14 * PRUNE_EVERY_MS;
/** Whether the store is due a prune, from the time the last one started (`prune:at`). */
export const pruneDue = (last: unknown, now: number) =>
  typeof last !== "number" || now < last || now - last >= PRUNE_EVERY_MS;
/** Store keys of the boards to delete: those with no tasks or unsaved for 14 days and, when the
 *  store is `full`, the oldest half of the rest. `current` always stays. */
export function staleBoards(boards: { key: string; at: number; tasks: number }[], current: string, now: number, full = false): string[] {
  const others = boards.filter((b) => b.key !== current);
  const isStale = (b: { at: number; tasks: number }) => !b.tasks || now - b.at > KEEP_MS;
  const kept = others.filter((b) => !isStale(b)).sort((a, b) => a.at - b.at);
  return [...others.filter(isStale), ...(full ? kept.slice(0, Math.ceil(kept.length / 2)) : [])].map((b) => b.key);
}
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
const SUITE = String.raw`(?:tests?|e2e)`;
const TOOL = String.raw`(?:pytest|vitest|jest|tsc|eslint|ruff|mypy|biome|playwright|lint|check|typecheck|coverage)`;
const CHECK = new RegExp(
  String.raw`(?:^|[;&|(]\s*)(?:[A-Za-z_]\w*=\S*\s+)*(?:${RUNNER}(?:\S*\/)?(?:${SUITE}|${TOOL})|(?:\S*\/)?${TOOL})(?=[\s:;&|)]|$)`,
);
// Whether a command runs a check, and whether its exit status is the check's own: a pipe
// (without pipefail), `||`, `;` or `&` after the check hands the status to another command.
export const checkName = (command: string) =>
  CHECK.exec(command)?.[0].replace(/^[;&|(]?\s*(?:[A-Za-z_]\w*=\S*\s+)*/, "");
export function checkExit(command: string): "own" | "hidden" | null {
  const m = CHECK.exec(command);
  if (!m) return null;
  const rest = command.slice(m.index + m[0].length).replace(/\d*>&\d*-?/g, "");
  if (PRINTS.test(rest) || PRINTS_VERSION.test(m[0].replace(/^[;&|(]/, "") + rest)) return null;
  const hidden =
    /\|\||;|(?:^|[^&])&(?!&)/.test(rest) || (/\|/.test(rest) && !/pipefail/.test(command));
  return hidden ? "hidden" : "own";
}
/** What a check was pointed at: its files (none is everything), the flags that may narrow it and the
 *  rest of its script's name (`:unit` of `test:unit`, which is another script than `test`). */
export type Scope = { files: string[]; filter: string; script: string };
// The flags that narrow what a run covers; any other only changes how it runs or prints.
const NARROWS =
  /^(?:-[tkmgpo]\S*|-(?:run|short|skip|bench)(?:=.*)?|--(?:select|ignored|exact|skip|grep|test-?name-?pattern|testPath(?:Ignore)?Patterns?|(?:selectP|p)rojects?|filter|shard|(?:only-?)?changed|changedSince|lf|last-failed|ff|related|deselect|ignore(?:-glob|-pattern)?|exclude|workspace|package|doc|lib|bins?)(?:=.*)?)$/i;
const TAKES_VALUE =
  /^(?:-[tkmgpcnwj]|-(?:run|skip|bench|count|timeout)|--(?:select|skip|grep|test-?name-?pattern|testPath(?:Ignore)?Patterns?|(?:selectP|p)rojects?|filter|shard|changedSince|deselect|ignore(?:-glob|-pattern)?|exclude|workspace|package|config|reporter|timeout|max-warnings|maxfail|maxWorkers|workers|retries|tb|rootdir|ext|format|path-ignore-patterns|output-format))$/i;
// `npm test -w a`; pytest's -W is about warnings.
const WORKSPACE = /^-w(?:=.*)?$/;
// These only print something: nothing was checked. A -v is the version in two tools and more detail in the rest.
const PRINTS =
  /^[^;&|\n]*\s(?:-[hV]|-list|--(?:version|help|collect-only|co|list|listTests|showConfig|show-config|show-settings|show-files|fixtures|markers|clearCache))(?=[\s=;&|)]|$)/;
const PRINTS_VERSION = /^[^;&|\n]*(?:tsc|jest)\s+-v(?=[\s;&|)]|$)/;
// `vitest run`, `ruff check`: the first word is the tool's own command.
const OWN_COMMAND = /(?:vitest|playwright|ruff|biome)\s+(?:run|test|check)(?=\s|$)/;
function scopeOf(command: string): Scope {
  const m = CHECK.exec(command);
  const after = m ? command.slice(m.index + m[0].length) : "";
  const rest = m && OWN_COMMAND.test(m[0] + after) ? after.replace(/^\s+\S+/, "") : after;
  const script = /^:[^\s;&|)]*/.exec(rest)?.[0] ?? "";
  const words = rest.slice(script.length).split(/[;&|\n]|\s\d*>|\s#/)[0]!.split(/\s+/).filter(Boolean);
  const files: string[] = [];
  const filter: string[] = [];
  for (let i = 0; i < words.length; i++) {
    if (!words[i]!.startsWith("-")) files.push(words[i]!);
    else {
      const flag = TAKES_VALUE.test(words[i]!) ? [words[i]!, words[++i] ?? ""] : [words[i]!];
      if (NARROWS.test(flag[0]!) || WORKSPACE.test(flag[0]!)) filter.push(...flag);
    }
  }
  // In Go a dot, or nothing, is one package; everywhere else it is everything.
  const isGo = /\bgo\s+test$/.test(m?.[0] ?? "");
  const all = isGo ? files.includes("./...") : files.some((f) => /^\.\/?$/.test(f));
  return { files: all ? [] : isGo && !files.length ? ["."] : files, filter: filter.join(" "), script };
}
const EVERYTHING: Scope = { files: [], filter: "", script: "" };
// A run speaks for an earlier one only if it covered at least the same.
const covers = (now: Scope, before: Scope) =>
  now.script === before.script && (!now.filter || now.filter === before.filter) && (!now.files.length || (before.files.length > 0 && before.files.every((f) => now.files.includes(f))));
/** The checks after a shell command ran. A verdict replaces the tool's earlier ones in its folder
 *  over the same files or fewer, so a partial pass never hides another file's failure. A run whose exit status is
 *  not the check's own (`isUnknown`, or a pipe after it) only clears those, since they no longer
 *  speak of the code as it is. */
export function recordCheck(checks: Check[], command: string, run: { title: string; isError: boolean; isUnknown: boolean; at: number; dir?: string; tree?: string }): Check[] {
  const exit = checkExit(command);
  const tool = checkName(command);
  if (!exit || !tool) return checks;
  const scope = scopeOf(command);
  const rest = checks.filter((c) => c.tool !== tool || c.dir !== run.dir || !covers(scope, c.scope ?? EVERYTHING));
  if (exit === "hidden" || run.isUnknown) return rest;
  return [...rest, { title: run.title, state: run.isError ? ("failed" as const) : ("passed" as const), tool, at: run.at, scope, dir: run.dir, ...(run.tree ? { tree: run.tree } : {}) }].slice(-30);
}
/** The folder a command runs its check in: the one of its opening `cd`, or the session's. Another
 *  `cd` or a variable before the check leaves it as written, so it never speaks for a known folder. */
export function checkDir(command: string, cwd: string): string {
  const before = command.slice(0, CHECK.exec(command)?.index ?? 0);
  const m = /^\s*cd\s+(?:"([^"$]+)"|'([^']+)'|([^\s;&|$"'~]+))\s*(?:&&?|;|\n|$)/.exec(before);
  const rest = m ? before.slice(m[0].length) : before;
  if (/\b(?:cd|pushd)\s/.test(rest)) return before.trim();
  const dir = m?.[1] ?? m?.[2] ?? m?.[3] ?? "";
  const out: string[] = [];
  for (const part of (dir.startsWith("/") ? dir : `${cwd}/${dir}`).split("/"))
    if (part === "..") out.pop();
    else if (part && part !== ".") out.push(part);
  return /^[A-Za-z]:/.test(out[0] ?? "") ? out.join("/") : `/${out.join("/")}`;
}
export function publish(state: State, raw: unknown): State {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw Error("Expected update object");
  const input = raw as Record<string, unknown>;
  const next = { ...state };
  // A ticket in another form is not worth refusing the plan for: the one there was stays.
  if (input.ticket === null || (typeof input.ticket === "string" && /^[A-Z][A-Z0-9_]*-\d+$/.test(input.ticket)))
    next.ticket = input.ticket;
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
      const status = t.state === undefined ? (old?.state ?? "pending") : text(t.state, 20);
      if (!["pending", "running", "blocked", "completed", "failed"].includes(status))
        throw Error("Invalid task state");
      const parent = t.parent === undefined ? old?.parent : identifier(t.parent);
      const task: Task = {
        id,
        title: t.title === undefined ? old!.title : text(t.title),
        state: status as Task["state"],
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
  }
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
 *  list means the board was emptied ("vaciado"), never a plan switch. */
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
// What Agentic OS's /session accepts (shared/workboard.ts in agentic-os). It requires every key;
// it draws only the tasks, so the rest goes empty.
export const bridgeSession = (s: State, working: boolean) => ({
  version: s.version,
  sessionId: s.sessionId,
  cwd: s.cwd,
  ticket: s.ticket,
  tasks: s.tasks.map(({ id, title, state }) => ({ id, title, state })),
  decisions: [],
  checks: [],
  agents: [],
  working,
  robin: null,
  failure: null,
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

// A plan with open tasks, no turn running and nothing published for this long was left behind;
// a finished one leaves the summary after the same wait.
export const STALE_PLAN_MS = 10 * 60 * 1000;
// A local verdict older than this says nothing of the code as it is now.
export const CHECK_FRESH_MS = 60 * 60 * 1000;
/** What the hud's row shows of this session, already counted: it draws, it decides nothing. */
export function workSummary(s: State, working: boolean, checks: Check[], signals: Signals, now: number, trees: ReadonlyMap<string, string> = new Map()): WorkboardSummary {
  const out: WorkboardSummary = { ...signals };
  const plan = planSummary(s.tasks);
  const isIdle = !working && now - s.changedAt > STALE_PLAN_MS;
  if (plan.total && (plan.open || !isIdle)) out.plan = { done: plan.done, total: plan.total, open: plan.open, isStale: isIdle };
  const fresh = checks.filter((c) => now - c.at < CHECK_FRESH_MS);
  // A pass on other code than the one on disk proves nothing of it: `stale`, never a tick.
  const isStale = fresh.some((c) => c.tree && trees.has(c.dir ?? "") && c.tree !== trees.get(c.dir ?? ""));
  if (fresh.length) out.local = fresh.some((c) => c.state === "failed") ? "failed" : isStale ? "stale" : "passed";
  return out;
}

const PUBLISH_LINE =
  "Workboard: for multi-step file edits, publish the plan with mcp__workboard__progress (loaded, no ToolSearch) once the steps are known; not for questions, reads, reviews or one-file edits.";
const NAMED = 8;
/** The line a prompt carries: how to publish, once per session (`isTold`) and while no plan is
 *  open, since the tool's own description stays in context; nothing while a plan moves, and the
 *  tasks still open once it has gone ten minutes unchanged, at most every ten minutes. */
export function promptLine(s: State, now: number, nudgedAt: number, isTold = false): { text: string; isNudge: boolean } | null {
  const open = s.tasks.filter((t) => t.state !== "completed" && !s.tasks.some((x) => x.parent === t.id));
  if (!open.length) return isTold ? null : { text: PUBLISH_LINE, isNudge: false };
  if (now - Math.max(s.changedAt, nudgedAt) <= STALE_PLAN_MS) return null;
  const ids = open.slice(0, NAMED).map((t) => t.id).join(", ") + (open.length > NAMED ? "…" : "");
  return { text: `Workboard: the plan still has ${open.length} open tasks (${ids}); update or close them if they changed.`, isNudge: true };
}
