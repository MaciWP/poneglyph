// Pure logic for the hud mod: what the stats bar says, when to propose a compaction and the
// file Agentic OS reads. register.ts only wires events to it; raster.ts draws thumbnails.

// Theme keys, so every color follows the person's light or dark theme. Each figure has its own
// hue (context runs a traffic light, the 5 hours blue, the week violet, the cache teal); a
// window near its limit turns red whatever its hue.
export type Tone = "success" | "warning" | "claude" | "error" | "ide" | "autoAccept" | "planMode";
export type Limit = { kind: string; percentUsed: number; resetsAt?: string };
export type Sample = { at: number; percent: number };
export type Fixed = { system: number; tools: number; memory: number; skills: number; other: number };
// /context's rows by the part of the session they belong to; a used row it does not know is `other`.
const PART: Record<string, keyof Fixed> = {
  "System prompt": "system",
  "System tools": "tools",
  "MCP tools": "tools",
  "MCP server instructions": "tools",
  "Memory files": "memory",
  Skills: "skills",
  "Custom agents": "skills",
  "Slash commands": "skills",
};
export function fixedParts(rows: { name: string; tokens: number; kind: string }[] | undefined): Fixed | undefined {
  const used = rows?.filter((r) => r.kind === "used" && r.name !== "Messages") ?? [];
  if (!used.length) return undefined;
  const out: Fixed = { system: 0, tools: 0, memory: 0, skills: 0, other: 0 };
  for (const r of used) out[PART[r.name] ?? "other"] += r.tokens;
  return out;
}
const LETTER: [keyof Fixed, string][] = [["system", "S"], ["tools", "H"], ["memory", "M"], ["skills", "K"], ["other", "O"]];

export type Snapshot = {
  model?: string;
  effort?: string | number;
  context?: number;
  // The model's window in tokens, what `context` is a share of.
  contextWindow?: number;
  // The tokens every turn carries before the conversation: what /context lists apart from Messages.
  contextFixed?: Fixed;
  limits: Limit[];
  costUsd?: number;
  // On Agentic OS's local model: how fast its last answer was written, in tokens per second.
  tokensPerSecond?: number;
  cacheLeftMs?: number;
  fullAt?: number;
  work?: Work;
  agents?: number;
};
// What the workboard mod answers for this session (`$.workboard.summary`): its plan and its
// quality signals, already counted. Absent without that mod; a field is absent with no data.
export type Work = {
  plan?: { done: number; total: number; open: number; isStale: boolean };
  ci?: { passed: number; total: number; failed: number; isDoubtful: boolean };
  coverage?: { percent: number; isDoubtful: boolean };
  local?: "passed" | "failed";
  isGithubDown?: boolean;
};
// One figure of the bar, before layout picks how much of it fits: `label` names it at full and
// compact width, `short` at minimal width (empty: dropped there), `trail` is the reset or the
// effort, shown only when there is room, and `alert` is shown at every width. The plan draws
// `pips` (done over total) and a signal a `mark` before its `value`; `strong` is a failure,
// which keeps its words when the other signals shrink to their marks.
export type Segment = {
  id: "model" | "context" | "plan" | "ci" | "coverage" | "tests" | "github" | "agents" | "five" | "week" | "cache" | "speed" | "cost";
  label: string;
  short: string;
  value: string;
  gauge?: number;
  tone?: Tone;
  dim?: boolean;
  trail?: string;
  alert?: string;
  // What the framed bar adds to the value where it has room: what the figure is a share of, or
  // when it resets.
  help?: string;
  // The context's fixed share of the window, drawn first in the gauge, and its parts by letter.
  base?: number;
  parts?: [string, string][];
  pips?: number;
  mark?: string;
  strong?: boolean;
};
// A run of text with one style; register.ts maps `style` to the theme.
// A gauge is two runs: `gauge` (the fill, in the figure's hue over the track) and `track`.
export type Run = { text: string; tone?: Tone; style?: "pill" | "label" | "value" | "dim" | "gauge" | "track" | "border" };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
export const FIVE_HOUR = "five_hour";
const SEVEN_DAY = "seven_day";

export const contextTone = (percent: number): Tone =>
  percent < 50 ? "success" : percent < 70 ? "warning" : percent < 85 ? "claude" : "error";
const windowTone = (percent: number, hue: Tone): Tone => (percent < 85 ? hue : "error");

// A gauge to an eighth of a cell: full blocks, one partial block, then the empty track.
const EIGHTHS = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"];
export function meter(percent: number, width = 8) {
  const eighths = Math.round((Math.max(0, Math.min(100, percent)) / 100) * width * 8);
  const fill = "█".repeat(Math.floor(eighths / 8)) + EIGHTHS[eighths % 8];
  return { fill, track: " ".repeat(width - fill.length) };
}

// "claude-opus-5-5" and "claude-opus-5-5[1m]" read as "Opus 5.5"; anything else as given.
export function modelName(id: string): string {
  const [, family, major, minor] = /(opus|sonnet|haiku|fable)-(\d+)-(\d+)/i.exec(id) ?? [];
  return family ? `${family[0]?.toUpperCase()}${family.slice(1).toLowerCase()} ${major}.${minor}` : id;
}

// Time left as the bar shows it: "41:00" under an hour when `clock`, else "2 h 10", "3 d".
export function left(ms: number, clock = false): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (clock && s < 3600) return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  if (m < 48 * 60) return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
  return `${Math.round(m / 1440)} d`;
}

const clockTime = (at: number) => {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

export const cacheLeft = (now: number, lastAnswerAt: number | undefined, ttlMs: number) =>
  lastAnswerAt === undefined ? undefined : Math.max(0, lastAnswerAt + ttlMs - now);

// When the window fills at the pace of the last hour, if that comes before it resets. Needs at
// least ten minutes of readings and a rising percent; anything else says nothing.
export function fullAt(samples: Sample[], limit: Limit | undefined, now: number): number | undefined {
  if (!limit?.resetsAt) return undefined;
  const recent = samples.filter((s) => now - s.at <= HOUR);
  const first = recent[0];
  const last = recent.at(-1);
  if (!first || !last || last.at - first.at < 10 * MINUTE || last.percent <= first.percent) return undefined;
  const rate = (last.percent - first.percent) / (last.at - first.at);
  const at = last.at + (100 - last.percent) / rate;
  return at < Date.parse(limit.resetsAt) ? at : undefined;
}

// Keep an hour of readings; a lower percent means the window reset, so start over.
export function addSample(samples: Sample[], sample: Sample): Sample[] {
  const last = samples.at(-1);
  if (last && sample.percent < last.percent) return [sample];
  if (last && last.percent === sample.percent) return samples;
  return [...samples.filter((s) => sample.at - s.at <= HOUR), sample];
}

/** Whole tok/s; below 1 one decimal, so a slow answer never reads as 0. */
export const speedText = (n: number) => (n < 1 ? n.toFixed(1).replace(".", ",") : `${Math.round(n)}`);
const tokens = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1000)}k`).replace(".", ",");
const usd = (n: number) => (n < 0.01 ? "<$0,01" : `$${n.toFixed(2).replace(".", ",")}`);

const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined);
// The summary comes from another mod: keep only the fields of the shape this bar draws.
export function asWork(raw: unknown): Work | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as { [K in keyof Work]?: Record<string, unknown> | unknown };
  const part = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
  const [plan, ci, coverage] = [part(r.plan), part(r.ci), part(r.coverage)];
  const work: Work = {};
  const [done, total, open] = [count(plan.done), count(plan.total), count(plan.open)];
  if (done !== undefined && total && open !== undefined) work.plan = { done, total, open, isStale: plan.isStale === true };
  const [passed, checks, failed] = [count(ci.passed), count(ci.total), count(ci.failed)];
  if (passed !== undefined && checks && failed !== undefined) work.ci = { passed, total: checks, failed, isDoubtful: ci.isDoubtful === true };
  const percent = count(coverage.percent);
  if (percent !== undefined) work.coverage = { percent, isDoubtful: coverage.isDoubtful === true };
  if (r.local === "passed" || r.local === "failed") work.local = r.local;
  if (r.isGithubDown === true) work.isGithubDown = true;
  return Object.keys(work).length ? work : undefined;
}

// The plan and the quality signals, after the context: the plan as pips and its count, each
// signal as the bar's other figures are, a grey label and a value in its verdict's tone, then
// the agents running. `mark` is what is left of a signal when the row is short of room. Nothing
// is drawn for a signal without data, nor for CI that is pending or ran on another head.
function workSegments(work: Work | undefined, agents: number | undefined): Segment[] {
  const segs: Segment[] = [];
  const signal = (id: Segment["id"], label: string, value: string, verdict: "ok" | "doubt" | "bad") =>
    segs.push({ id, label, short: "", value, mark: verdict === "ok" ? "●" : verdict === "bad" ? "✗" : "◌", tone: verdict === "ok" ? "success" : verdict === "bad" ? "error" : "warning", strong: verdict === "bad" });
  const p = work?.plan;
  // A plan left open never shows a position: nobody is moving it.
  if (p?.isStale) segs.push({ id: "plan", label: "PLAN", short: "", value: `${p.open} sin cerrar`, pips: 0, tone: "warning" });
  else if (p) segs.push({ id: "plan", label: "PLAN", short: "", value: `${p.done}/${p.total}`, pips: p.done / p.total, tone: "success" });
  const ci = work?.ci;
  if (ci?.failed) signal("ci", "CI", `${ci.failed} ${ci.failed === 1 ? "fallo" : "fallos"}`, "bad");
  else if (ci && !ci.isDoubtful && ci.passed === ci.total) signal("ci", "CI", `${ci.passed}/${ci.total}`, "ok");
  if (work?.coverage) signal("coverage", "COBERTURA", `${work.coverage.percent} %`, work.coverage.isDoubtful ? "doubt" : "ok");
  if (work?.local) signal("tests", "TESTS", work.local === "passed" ? "✓" : "✗", work.local === "passed" ? "ok" : "bad");
  if (work?.isGithubDown) signal("github", "GITHUB", "✗", "bad");
  if (agents) segs.push({ id: "agents", label: "", short: "", value: String(agents), mark: "◔", tone: "autoAccept" });
  return segs;
}

const EFFORT: Record<string, string> = { low: "bajo", medium: "medio", high: "alto", xhigh: "muy alto", max: "máximo" };
export const effortName = (e: string | number) => (typeof e === "number" ? String(e) : (EFFORT[e] ?? e));

// The figures in reading order: model, context, the work in hand (plan, quality, agents), the
// 5-hour window (and when it fills at this pace), week, cache, cost. Words, not glyphs, say what
// each number is.
export function bar(s: Snapshot, now: number): Segment[] {
  const five = s.limits.find((l) => l.kind === FIVE_HOUR);
  const week = s.limits.find((l) => l.kind === SEVEN_DAY);
  const pct = (n: number) => `${Math.round(n)} %`;
  const resets = five?.resetsAt ? left(Date.parse(five.resetsAt) - now) : undefined;
  const segs: Segment[] = [];
  if (s.model)
    segs.push({ id: "model", label: "", short: "", value: modelName(s.model), trail: s.effort === undefined ? undefined : effortName(s.effort) });
  if (s.context !== undefined) {
    const w = s.contextWindow;
    const fixed = w ? s.contextFixed : undefined;
    const parts = fixed && LETTER.flatMap(([key, letter]): [string, string][] => (fixed[key] >= 500 ? [[letter, tokens(fixed[key])]] : []));
    segs.push({
      id: "context",
      label: "CONTEXTO",
      short: "ctx",
      value: pct(s.context),
      gauge: s.context,
      tone: contextTone(s.context),
      help: w ? `de ${tokens(w)}` : "usado",
      base: fixed && w ? (Object.values(fixed).reduce((n, t) => n + t, 0) / w) * 100 : undefined,
      parts: parts?.length ? parts : undefined,
    });
  }
  segs.push(...workSegments(s.work, s.agents));
  if (five)
    segs.push({
      id: "five",
      label: "5 HORAS",
      short: "5h",
      value: pct(five.percentUsed),
      gauge: five.percentUsed,
      tone: windowTone(five.percentUsed, "ide"),
      trail: resets && `↻ ${resets}`,
      help: resets && `renueva en ${resets}`,
      alert: s.fullAt === undefined ? undefined : clockTime(s.fullAt),
    });
  if (week) segs.push({ id: "week", label: "SEMANA", short: "", value: pct(week.percentUsed), gauge: week.percentUsed, tone: windowTone(week.percentUsed, "autoAccept") });
  if (s.cacheLeftMs !== undefined) {
    const cold = s.cacheLeftMs === 0;
    const soon = s.cacheLeftMs < 5 * MINUTE;
    segs.push({
      id: "cache",
      label: "CACHÉ",
      short: "caché",
      // Minutes until the last five, then a clock: one redraw a minute, one a second at the end.
      value: cold ? "fría" : soon ? left(s.cacheLeftMs, true) : left(s.cacheLeftMs),
      tone: cold ? "error" : soon ? "warning" : "planMode",
    });
  }
  if (s.tokensPerSecond !== undefined)
    segs.push({ id: "speed", label: "VELOCIDAD", short: "", value: `${speedText(s.tokensPerSecond)} tok/s` });
  if (s.costUsd) segs.push({ id: "cost", label: "GASTO", short: "", value: usd(s.costUsd), dim: true });
  return segs;
}

// Agentic OS points a local-model terminal's ANTHROPIC_BASE_URL at its relay to the engine:
// /api/ai, or /api/machines/<id>/ai on a hub. Only that, on loopback, is read.
export function aiBase(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    const loopback = ["127.0.0.1", "localhost", "agentic-os.localhost", "[::1]"].includes(u.hostname);
    if (u.protocol !== "http:" || !loopback || u.username || u.password || u.search || u.hash) return undefined;
    return /^\/api\/(machines\/[\w-]+\/)?ai$/.test(u.pathname) ? `${u.origin}${u.pathname}` : undefined;
  } catch {
    return undefined;
  }
}

// The last answer's writing speed in what that relay answers; undefined when it has none.
export function lastSpeed(json: unknown): number | undefined {
  const tps = (json as { speed?: { last?: { genTps?: unknown } | null } } | null)?.speed?.last?.genTps;
  return typeof tps === "number" && Number.isFinite(tps) && tps > 0 ? tps : undefined;
}

// Gauge widths per level: full shows all three; mid keeps only the context's traffic light.
const GAUGES = { full: { context: 10, five: 6, week: 6 }, mid: { context: 6 } } as const;
const PIPS = { long: 8, short: 4 };
type Level = "full" | "mid" | "compact" | "minimal";
// How much of the work in hand is drawn: long (the plan's label, eight pips, each signal with
// its word), short (four pips, the signals as bare marks, a failure keeping its words) and tiny
// (the count and the marks, no agents), which is also how minimal draws it.
type Form = "long" | "short" | "tiny";
// Tried in this order, the first that fits wins, each narrower than the one before: the gauges
// of the bar go before the words of the work, and those before its pips.
const ORDER: [Level, Form][] = [
  ["full", "long"],
  ["mid", "long"],
  ["compact", "long"],
  ["full", "short"],
  ["mid", "short"],
  ["compact", "short"],
  ["mid", "tiny"],
  ["compact", "tiny"],
];
const width = (runs: Run[]) => runs.reduce((n, r) => n + r.text.length, 0);

// The bar at four levels: full (labels, gauges, resets), mid (labels, values and the context
// gauge), compact (labels and values) and minimal (model, context, plan, 5 h and cache in short
// words). Minimal is returned even when it overflows; the Text cuts it at the edge.
// The plan's pips and a figure's gauge, as both the one row and the frame draw them.
const pipRuns = (s: Segment, n: number): Run[] => {
  const on = Math.round(Math.max(0, Math.min(1, s.pips ?? 0)) * n);
  return [{ text: "▰".repeat(on), tone: s.tone }, { text: "▱".repeat(n - on), style: "label" }];
};
const gaugeRuns = (s: Segment, cells: number): Run[] => {
  const { fill, track } = meter(s.gauge ?? 0, cells);
  // The fixed share first, without a tone (the caller draws it grey): whole cells, and never more than the gauge has filled.
  const base = Math.min(fill.length, Math.round(((s.base ?? 0) / 100) * cells));
  return [{ text: fill.slice(0, base), style: "gauge" }, { text: fill.slice(base), tone: s.tone, style: "gauge" }, { text: track, style: "track" }, { text: " " }];
};

function level(segs: Segment[], kind: Level, form: Form = "long"): Run[] {
  const runs: Run[] = [];
  const isTiny = kind === "minimal" || form === "tiny";
  const value = (s: Segment, text = s.value): Run => ({ text, tone: s.tone, style: s.dim ? "dim" : "value" });
  const gap = (): Run =>
    kind === "minimal" ? { text: !runs.length ? "" : runs.at(-1)?.style === "pill" ? " " : " · ", style: "label" } : { text: runs.length ? "  " : "" };
  // The last thing drawn: bare marks sit together, and beside the plan's count when tiny.
  let last: "mark" | "plan" | undefined;
  for (const s of segs) {
    if (s.id === "model") {
      runs.push({ text: kind === "minimal" || !s.trail ? ` ${s.value} ` : ` ◆ ${s.value} · ${s.trail} `, style: "pill" });
      continue;
    }
    if (s.mark) {
      if (isTiny && s.id === "agents") continue;
      const isBare = isTiny || (form === "short" && !s.strong && s.id !== "agents");
      if (!isBare && s.label) runs.push(gap(), { text: `${s.label} `, style: "label" }, { text: s.value, tone: s.tone, style: s.strong ? "value" : undefined });
      else {
        runs.push(isBare && last === "mark" ? { text: "" } : isTiny && last === "plan" ? { text: " " } : gap(), { text: s.mark, tone: s.tone });
        if (!isBare) runs.push({ text: ` ${s.value}` });
      }
      last = isBare ? "mark" : undefined;
      continue;
    }
    last = s.pips === undefined ? undefined : "plan";
    if (s.pips !== undefined) {
      runs.push(gap());
      if (!isTiny) {
        const n = PIPS[form === "short" ? "short" : "long"];
        runs.push({ text: `${s.label} `, style: "label" }, ...pipRuns(s, n), { text: " " });
      }
      runs.push(value(s));
      continue;
    }
    if (kind === "minimal") {
      if (!s.short) continue;
      runs.push(gap(), { text: `${s.short} `, style: "label" }, value(s, s.value.replace(" %", "%")));
    } else {
      runs.push(gap(), { text: `${s.label} `, style: "label" });
      const g = kind === "compact" ? undefined : (GAUGES[kind] as Partial<Record<Segment["id"], number>>)[s.id];
      if (g && s.gauge !== undefined) {
        runs.push(...gaugeRuns(s, g));
      }
      runs.push(value(s));
      if (kind === "full" && s.trail) runs.push({ text: ` ${s.trail}`, style: "dim" });
    }
    if (s.alert) runs.push({ text: ` → lleno ${s.alert}`, tone: "warning" });
  }
  return runs.filter((r) => r.text);
}
export function layout(segs: Segment[], columns: number): Run[] {
  for (const [kind, form] of ORDER) {
    const runs = level(segs, kind, form);
    if (width(runs) <= columns) return runs;
  }
  return level(segs, "minimal");
}

const WORK = new Set<Segment["id"]>(["plan", "ci", "coverage", "tests", "github", "agents"]);
const SECTIONS: [string, (id: Segment["id"]) => boolean][] = [
  ["SESIÓN", (id) => id === "model" || id === "cache" || id === "speed" || id === "cost"],
  ["TRABAJO", (id) => WORK.has(id)],
  ["CONTEXTO", (id) => id === "context"],
  ["LÍMITES", (id) => id === "five" || id === "week"],
];
// How much each section says, 1 the most, as [session, work, context, limits]. Tried in this
// order, the first that fits wins: the words that explain a figure go first, then the gauges,
// then the session's cache and cost and the week, and only then the words of the work. The
// session's cache and cost come back beside the short work when that saves more than they take.
const DETAIL: [number, number, number, number][] = [
  [1, 1, 1, 1],
  [2, 1, 3, 2],
  [2, 1, 4, 3],
  [3, 1, 4, 4],
  [3, 1, 5, 4],
  [4, 1, 5, 4],
  [4, 1, 5, 6],
  [3, 2, 5, 4],
  [4, 2, 5, 4],
  [4, 3, 5, 4],
  [4, 3, 5, 6],
];
// What the room left over buys, as [section, detail], most wanted first: the week and the reset
// time of the limits, all the context can say (its fixed parts last), the gauges and words of
// the limits, then the session and the work.
const RAISE: [number, number][] = [
  [3, 5], [3, 4], [3, 3],
  [2, 4], [2, 3], [2, 2], [2, 1],
  [3, 2], [3, 1],
  [0, 3], [0, 2], [0, 1],
  [1, 2], [1, 1],
];
const SIGNAL: Record<string, string> = { CI: "CI", GITHUB: "GitHub" };

// One figure inside its section at detail `d`; `isBare` marks sit together, without a gap.
function cell(s: Segment, d: number): { runs: Run[]; isBare?: boolean } {
  const label = (text: string): Run => ({ text, style: "label" });
  const value: Run = { text: s.value, tone: s.tone, style: s.dim ? "dim" : "value" };
  const gauge = (cells: number) => gaugeRuns(s, cells);
  switch (s.id) {
    case "model":
      return { runs: [{ text: d <= 2 && s.trail ? ` ◆ ${s.value} · ${s.trail} ` : ` ${s.value} `, style: "pill" }] };
    case "cache":
      return { runs: d === 4 ? [] : [label(d === 1 && s.tone !== "error" ? "caché caduca en " : "caché "), value] };
    case "cost":
      return { runs: d === 4 ? [] : [label(d === 1 ? "gasto " : ""), value] };
    case "speed":
      return { runs: d === 4 ? [] : [label(d === 1 ? "responde a " : ""), value] };
    case "context":
      return {
        runs: [
          ...(d < 5 ? gauge(d < 4 ? 10 : 6) : []),
          value,
          { text: d <= 2 && s.help ? ` ${s.help}` : "", style: "dim" },
          ...(d === 1 && s.parts ? s.parts.flatMap(([letter, n], i): Run[] => [{ text: i ? " " : " · ", style: "dim" }, { text: `${letter} `, style: "label" }, { text: n, style: "dim" }]) : []),
        ],
      };
    case "five":
    case "week":
      if (d === 6 && s.id === "week") return { runs: [] };
      return {
        runs: [
          label(s.id === "five" ? "5 h " : "semana "),
          ...(d <= 2 ? gauge(6) : []),
          value,
          { text: d === 1 && s.help ? ` · ${s.help}` : d < 4 && s.trail ? ` ${s.trail}` : "", style: "dim" },
          { text: !s.alert ? "" : d >= 5 ? ` → ${s.alert}` : ` · se llena a las ${s.alert}`, tone: "warning" },
        ],
      };
    case "plan": {
      if (d === 3) return { runs: [value] };
      const n = PIPS[d === 1 ? "long" : "short"];
      return { runs: [label("plan "), ...pipRuns(s, n), { text: " " }, d === 1 ? { ...value, text: s.value.replace("/", " de ") } : value] };
    }
    case "agents":
      return { runs: d === 1 ? [{ text: `${s.value} ${s.value === "1" ? "agente" : "agentes"}`, tone: s.tone }] : d === 2 ? [{ text: s.mark ?? "", tone: s.tone }, { text: ` ${s.value}` }] : [] };
    default:
      // A quality signal: its words while there is room, and a failure keeps them one step longer.
      if (d === 1 || (d === 2 && s.strong)) return { runs: [label(`${SIGNAL[s.label] ?? s.label.toLowerCase()} `), { text: s.value, tone: s.tone, style: s.strong ? "value" : undefined }] };
      return { runs: [{ text: s.mark ?? "", tone: s.tone }], isBare: true };
  }
}

// The bar as a frame of three rows across the band: each section under its title in the top
// edge, between rules that cross the frame. The room left over goes first to words and gauges
// (the loop below), then as blanks to the work, or to the context without it, so the limits end
// at the right edge. Undefined when not even the shortest form fits `columns`, or with neither context nor work to show: the caller draws the one row.
export function framed(segs: Segment[], columns: number): Run[][] | undefined {
  const rule = (text: string): Run => ({ text, style: "border" });
  const groups = SECTIONS.map(([title, has], at) => ({ title, at, segs: segs.filter((s) => has(s.id)) })).filter((g) => g.segs.length);
  if (!groups.some((g) => g.at === 1 || g.at === 2)) return undefined;
  const fit = (detail: number[]) => {
    const sections = groups
      .map((g) => {
        const d = detail[g.at] ?? 1;
        const runs: Run[] = [];
        let wasBare = false;
        for (const s of g.segs) {
          const c = cell(s, d);
          const drawn = c.runs.filter((r) => r.text);
          if (!drawn.length) continue;
          // Bare marks sit together, and beside the plan's count when that is all the work says;
          // the long form spaces its figures wider.
          if (runs.length) runs.push({ text: c.isBare && wasBare ? "" : c.isBare && g.at === 1 && d === 3 ? " " : detail[0] === 1 ? "   " : "  " });
          runs.push(...drawn);
          wasBare = c.isBare === true;
        }
        return { ...g, runs: runs.filter((r) => r.text) };
      })
      .filter((g) => g.runs.length);
    if (!sections.some((g) => g.at === 1 || g.at === 2)) return undefined;
    const inner = sections.map((g) => Math.max(width(g.runs), g.title.length + 1));
    const total = inner.reduce((n, w) => n + w + 3, 1);
    return total > columns ? undefined : { sections, inner, total };
  };
  for (const rung of DETAIL) {
    let best = fit(rung);
    if (!best) continue;
    // The room the rung leaves goes to words before it goes to blanks, a step at a time in the
    // order of RAISE, each step taken only if the frame still fits.
    const detail: number[] = [...rung];
    for (const [at, d] of RAISE) {
      if (detail[at] !== d + 1) continue;
      detail[at] = d;
      const next = fit(detail);
      if (next) best = next;
      else detail[at] = d + 1;
    }
    const { sections, inner, total } = best;
    const at = (n: number) => sections.findIndex((g) => g.at === n);
    const flex = at(1) >= 0 ? at(1) : Math.max(at(2), 0);
    const widths = inner.map((w, i) => (i === flex ? w + columns - total : w));
    return [
      [...sections.flatMap((g, i): Run[] => [rule(`${i ? "┬" : "╭"}─ `), { text: g.title, style: "label" }, rule(` ${"─".repeat((widths[i] ?? 0) - g.title.length - 1)}`)]), rule("╮")],
      [...sections.flatMap((g, i): Run[] => [rule("│ "), ...g.runs, { text: " ".repeat((widths[i] ?? 0) - width(g.runs) + 1) }]), rule("│")],
      [...sections.flatMap((_, i): Run[] => [rule(`${i ? "┴" : "╰"}${"─".repeat((widths[i] ?? 0) + 2)}`)]), rule("╯")],
    ];
  }
  return undefined;
}

// The share of the window at which the bar proposes a compaction: ~200k of a 300k window, before
// the engine compacts near 270k (and 80k of Haiku's 120k, before its ~87k).
export const PROPOSE_AT = 66;

// The context as a share of the compaction window when the engine compacts below the model's
// window (a 300k `autoCompactWindow` on a 1M model); otherwise the status line's own figures.
export function effectiveContext(c: { tokens?: number; percent?: number; window?: number }, compactWindow?: number) {
  if (compactWindow && c.tokens !== undefined && (!c.window || compactWindow < c.window))
    return { percent: Math.min(100, (c.tokens / compactWindow) * 100), window: compactWindow };
  return { percent: c.percent, window: c.window };
}

// Propose a compaction when the cache is about to go cold over a half-full window, or the
// window is nearly full. The person always decides; one proposal per cache window.
export const shouldPropose = (cacheLeftMs: number | undefined, context: number | undefined) =>
  context !== undefined &&
  // Rounded as the gauge shows it, so the figure on the bar and the proposal agree.
  (Math.round(context) >= PROPOSE_AT || (cacheLeftMs !== undefined && cacheLeftMs > 0 && cacheLeftMs < 5 * MINUTE && context >= 50));

// The shape of ccstatusline's usage cache, so Agentic OS parses both files with one schema.
export function usageFile(limits: Limit[]) {
  const five = limits.find((l) => l.kind === FIVE_HOUR);
  const week = limits.find((l) => l.kind === SEVEN_DAY);
  if (!five && !week) return undefined;
  return {
    sessionUsage: five?.percentUsed ?? null,
    sessionResetAt: five?.resetsAt ?? null,
    weeklyUsage: week?.percentUsed ?? null,
    weeklyResetAt: week?.resetsAt ?? null,
  };
}

// The image numbers a draft holds, in order and once each: "[Image #2] … [Image #1]" → [2, 1].
export const imageNumbers = (draft: string) => [...new Set([...draft.matchAll(/\[Image #(\d+)\]/g)].map((m) => Number(m[1])))];
