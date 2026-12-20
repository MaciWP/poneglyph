import { expect, test } from "bun:test";
import {
  addSample,
  aiBase,
  asWork,
  bar,
  cacheLeft,
  contextTone,
  effectiveContext,
  fixedParts,
  fullAt,
  imageNumbers,
  lastSpeed,
  speedText,
  layout,
  framed,
  left,
  meter,
  modelName,
  PROPOSE_AT,
  shouldPropose,
  usageFile,
  type Limit,
  type Run,
  type Work,
} from "../hooks/core.ts";
import { bmpCells, quadCell, thumbSize } from "../hooks/raster.ts";

const NOW = Date.parse("2026-10-11T10:00:00Z");
const MIN = 60_000;
const limits: Limit[] = [
  { kind: "five_hour", percentUsed: 31, resetsAt: new Date(NOW + 130 * MIN).toISOString() },
  { kind: "seven_day", percentUsed: 12.5, resetsAt: new Date(NOW + 3 * 1440 * MIN).toISOString() },
];

test("model ids read as their family and version", () => {
  expect(modelName("claude-opus-5-5")).toBe("Opus 5.5");
  expect(modelName("claude-haiku-5-5[1m]")).toBe("Haiku 5.5");
  expect(modelName("gpt-x")).toBe("gpt-x");
});

test("time left switches from a clock to hours and days", () => {
  expect(left(41 * MIN, true)).toBe("41:00");
  expect(left(130 * MIN)).toBe("2 h 10");
  expect(left(3 * 1440 * MIN)).toBe("3 d");
  expect(left(-5)).toBe("0 min");
});

test("meter fills to an eighth of a cell and clamps", () => {
  expect(meter(50)).toEqual({ fill: "████", track: "    " });
  expect(meter(37, 10)).toEqual({ fill: "███▊", track: "      " });
  expect(meter(140)).toEqual({ fill: "████████", track: "" });
  expect(meter(0)).toEqual({ fill: "", track: "        " });
});

test("context runs a traffic light; the windows keep their hue until near the limit", () => {
  expect([10, 50, 70, 85].map(contextTone)).toEqual(["success", "warning", "claude", "error"]);
  const hues = (five: number, week: number) =>
    bar({ limits: [{ kind: "five_hour", percentUsed: five }, { kind: "seven_day", percentUsed: week }] }, NOW).map((s) => s.tone);
  expect(hues(31, 12)).toEqual(["ide", "autoAccept"]);
  expect(hues(90, 85)).toEqual(["error", "error"]);
});

const text = (runs: Run[]) => runs.map((r) => r.text).join("");
const busy = { model: "claude-opus-5-5", effort: "high", context: 26, limits, costUsd: 12.456, cacheLeftMs: 54 * MIN };

test("the bar names each figure in reading order, each with its tone", () => {
  const segs = bar({ ...busy, context: 48 }, NOW);
  expect(segs.map((s) => [s.id, s.label, s.value, s.trail])).toEqual([
    ["model", "", "Opus 5.5", "alto"],
    ["context", "CONTEXTO", "48 %", undefined],
    ["five", "5 HORAS", "31 %", "↻ 2 h 10"],
    ["week", "SEMANA", "13 %", undefined],
    ["cache", "CACHÉ", "54 min", undefined],
    ["cost", "GASTO", "$12,46", undefined],
  ]);
  expect(segs[1]).toMatchObject({ gauge: 48, tone: "success" });
  expect(segs[4]).toMatchObject({ tone: "planMode" });
  expect(segs[5]).toMatchObject({ dim: true });
  expect(bar({ ...busy, effort: 2048 }, NOW)[0]?.trail).toBe("2048");
});

test("the session shows the last answer's speed after the cache", () => {
  const local = { ...busy, model: "local", costUsd: undefined, tokensPerSecond: 224.6 };
  expect(bar(local, NOW).map((s) => [s.id, s.value])).toEqual([
    ["model", "local"],
    ["context", "26 %"],
    ["five", "31 %"],
    ["week", "13 %"],
    ["cache", "54 min"],
    ["speed", "225 tok/s"],
  ]);
  expect(bar({ ...busy, tokensPerSecond: 50 }, NOW).map((s) => s.id).slice(-2)).toEqual(["speed", "cost"]);
  expect(text(layout(bar(local, NOW), 200))).toContain("225 tok/s");
});

test("a speed under 1 tok/s keeps one decimal and never reads as 0", () => {
  expect(speedText(224.6)).toBe("225");
  expect(speedText(1)).toBe("1");
  expect(speedText(0.3)).toBe("0,3");
});

test("the speed is read only from Agentic OS's relay on loopback, and only a real figure is kept", () => {
  expect(aiBase("http://127.0.0.1:4317/api/machines/win/ai")).toBe("http://127.0.0.1:4317/api/machines/win/ai");
  expect(aiBase("http://127.0.0.1:4317/api/ai")).toBe("http://127.0.0.1:4317/api/ai");
  for (const bad of [undefined, "", "https://api.anthropic.com", "http://evil.example/api/ai", "http://127.0.0.1:4317/api/ai?x=1", "http://u:p@127.0.0.1/api/ai", "http://127.0.0.1:4317/api/terminals", "not a url"])
    expect(aiBase(bad)).toBeUndefined();
  expect(lastSpeed({ state: "ready", speed: { last: { genTps: 224.6 }, session: null } })).toBe(224.6);
  for (const none of [null, {}, { speed: { last: null } }, { speed: { last: { genTps: "fast" } } }, { speed: { last: { genTps: 0 } } }])
    expect(lastSpeed(none)).toBeUndefined();
});

test("the layout keeps the widest level that fits: full, mid, compact or minimal", () => {
  const segs = bar(busy, NOW);
  expect(text(layout(segs, 160))).toBe(
    " ◆ Opus 5.5 · alto   CONTEXTO ██▋        26 %  5 HORAS █▉     31 % ↻ 2 h 10  SEMANA ▊      13 %  CACHÉ 54 min  GASTO $12,46",
  );
  // The edges are exact: the full row is 123 cells, mid 96 and compact 89.
  const gauges = (columns: number) => layout(segs, columns).filter((r) => r.style === "gauge").length;
  expect([123, 122, 96, 95].map(gauges)).toEqual([3, 1, 1, 0]);
  expect(text(layout(segs, 100))).toBe(" ◆ Opus 5.5 · alto   CONTEXTO █▌     26 %  5 HORAS 31 %  SEMANA 13 %  CACHÉ 54 min  GASTO $12,46");
  expect(text(layout(segs, 95))).toBe(" ◆ Opus 5.5 · alto   CONTEXTO 26 %  5 HORAS 31 %  SEMANA 13 %  CACHÉ 54 min  GASTO $12,46");
  expect(text(layout(segs, 60))).toBe(" Opus 5.5  ctx 26% · 5h 31% · caché 54 min");
  // The fill warning survives every width: it is the one figure that warns ahead.
  const filling = bar({ ...busy, fullAt: NOW + 60 * MIN }, NOW);
  expect(text(layout(filling, 60))).toContain("5h 31% → lleno ");
  expect(layout(filling, 160).find((r) => r.text.includes("lleno"))?.tone).toBe("warning");
});

const work: Work = { plan: { done: 4, total: 12, open: 8, isStale: false }, ci: { passed: 7, total: 7, failed: 0, isDoubtful: false }, coverage: { percent: 82, isDoubtful: false }, local: "passed" };

test("the work in hand follows the context: the plan, each quality signal with its verdict, the agents", () => {
  const ids = (w: Work | undefined, agents?: number) => bar({ ...busy, work: w, agents }, NOW).map((s) => s.id);
  expect(ids(work, 2)).toEqual(["model", "context", "plan", "ci", "coverage", "tests", "agents", "five", "week", "cache", "cost"]);
  // Nothing to say, nothing drawn: no plan, no signal, no agent running.
  expect(ids(undefined, 0)).toEqual(ids(undefined));
  expect(ids({}, 0)).toEqual(["model", "context", "five", "week", "cache", "cost"]);
  const seg = (w: Work, id: string) => bar({ limits: [], work: w }, NOW).find((s) => s.id === id);
  expect(seg(work, "plan")).toMatchObject({ label: "PLAN", value: "4/12", pips: 4 / 12, tone: "success" });
  expect(seg(work, "ci")).toMatchObject({ label: "CI", mark: "●", value: "7/7", tone: "success", strong: false });
  expect(seg(work, "coverage")).toMatchObject({ label: "COBERTURA", mark: "●", value: "82 %", tone: "success" });
  expect(seg(work, "tests")).toMatchObject({ label: "TESTS", mark: "●", value: "✓", tone: "success" });
  // A plan left open shows how many tasks, never a position.
  expect(seg({ plan: { done: 4, total: 12, open: 8, isStale: true } }, "plan")).toMatchObject({ value: "8 sin cerrar", pips: 0, tone: "warning" });
  expect(seg({ ci: { passed: 5, total: 7, failed: 2, isDoubtful: false } }, "ci")).toMatchObject({ label: "CI", mark: "✗", value: "2 fallos", tone: "error", strong: true });
  expect(seg({ ci: { passed: 6, total: 7, failed: 1, isDoubtful: false } }, "ci")?.value).toBe("1 fallo");
  // Checks still running are not a verdict, and checks of a head that is not the local one settle
  // nothing: neither is drawn. A failure still shows.
  expect(seg({ ci: { passed: 5, total: 7, failed: 0, isDoubtful: false } }, "ci")).toBeUndefined();
  expect(seg({ ci: { passed: 7, total: 7, failed: 0, isDoubtful: true } }, "ci")).toBeUndefined();
  expect(seg({ ci: { passed: 5, total: 7, failed: 0, isDoubtful: true } }, "ci")).toBeUndefined();
  expect(seg({ ci: { passed: 5, total: 7, failed: 2, isDoubtful: true } }, "ci")).toMatchObject({ mark: "✗", value: "2 fallos" });
  expect(seg({ coverage: { percent: 82, isDoubtful: true } }, "coverage")).toMatchObject({ mark: "◌", tone: "warning", strong: false });
  expect(seg({ local: "failed" }, "tests")).toMatchObject({ mark: "✗", tone: "error", strong: true });
  expect(seg({ isGithubDown: true }, "github")).toMatchObject({ label: "GITHUB", mark: "✗", value: "✗", tone: "error", strong: true });
  expect(bar({ limits: [], agents: 3 }, NOW)).toEqual([{ id: "agents", label: "", short: "", value: "3", mark: "◔", tone: "autoAccept" }]);
});

test("the bar loses its gauges, then the work its words, then its pips", () => {
  const segs = bar({ ...busy, work, agents: 2 }, NOW);
  const at = (columns: number) => text(layout(segs, columns));
  expect(at(181)).toBe(
    " ◆ Opus 5.5 · alto   CONTEXTO ██▋        26 %  PLAN ▰▰▰▱▱▱▱▱ 4/12  CI 7/7  COBERTURA 82 %  TESTS ✓  ◔ 2  5 HORAS █▉     31 % ↻ 2 h 10  SEMANA ▊      13 %  CACHÉ 54 min  GASTO $12,46",
  );
  expect(at(180)).toBe(" ◆ Opus 5.5 · alto   CONTEXTO █▌     26 %  PLAN ▰▰▰▱▱▱▱▱ 4/12  CI 7/7  COBERTURA 82 %  TESTS ✓  ◔ 2  5 HORAS 31 %  SEMANA 13 %  CACHÉ 54 min  GASTO $12,46");
  expect(at(153)).toBe(" ◆ Opus 5.5 · alto   CONTEXTO 26 %  PLAN ▰▰▰▱▱▱▱▱ 4/12  CI 7/7  COBERTURA 82 %  TESTS ✓  ◔ 2  5 HORAS 31 %  SEMANA 13 %  CACHÉ 54 min  GASTO $12,46");
  // Short: half the pips and the signals as bare marks, the agents keeping their count.
  expect(at(146)).toBe(" ◆ Opus 5.5 · alto   CONTEXTO █▌     26 %  PLAN ▰▱▱▱ 4/12  ●●●  ◔ 2  5 HORAS 31 %  SEMANA 13 %  CACHÉ 54 min  GASTO $12,46");
  expect(at(121)).toBe(" ◆ Opus 5.5 · alto   CONTEXTO 26 %  PLAN ▰▱▱▱ 4/12  ●●●  ◔ 2  5 HORAS 31 %  SEMANA 13 %  CACHÉ 54 min  GASTO $12,46");
  // Tiny: the count and the marks, no agents.
  expect(at(114)).toBe(" ◆ Opus 5.5 · alto   CONTEXTO █▌     26 %  4/12 ●●●  5 HORAS 31 %  SEMANA 13 %  CACHÉ 54 min  GASTO $12,46");
  expect(at(105)).toBe(" ◆ Opus 5.5 · alto   CONTEXTO 26 %  4/12 ●●●  5 HORAS 31 %  SEMANA 13 %  CACHÉ 54 min  GASTO $12,46");
  expect(at(98)).toBe(" Opus 5.5  ctx 26% · 4/12 ●●● · 5h 31% · caché 54 min");
  expect(at(60)).toBe(at(98));
  // The edges are exact, as the bar's own.
  expect([181, 154, 147, 122, 115, 106, 99].map((c) => [at(c).length, at(c - 1).length < at(c).length])).toEqual([181, 154, 147, 122, 115, 106, 99].map((c) => [c, true]));
  // The plan's pips and count in green over a grey track; each signal a grey label and a value in its verdict's tone.
  const runs = layout(segs, 181);
  expect(runs.find((r) => r.text === "▰▰▰")).toEqual({ text: "▰▰▰", tone: "success" });
  expect(runs.find((r) => r.text === "▱▱▱▱▱")).toEqual({ text: "▱▱▱▱▱", style: "label" });
  expect(runs.find((r) => r.text === "4/12")).toEqual({ text: "4/12", tone: "success", style: "value" });
  expect(runs.find((r) => r.text === "COBERTURA ")).toEqual({ text: "COBERTURA ", style: "label" });
  expect(runs.find((r) => r.text === "82 %")).toEqual({ text: "82 %", tone: "success", style: undefined });
  expect(runs.find((r) => r.text === "◔")?.tone).toBe("autoAccept");
  expect(layout(segs, 146).filter((r) => r.text === "●").map((r) => r.tone)).toEqual(["success", "success", "success"]);
});

test("a failure keeps its words when the other signals shrink to their marks", () => {
  const bad: Work = { plan: { done: 4, total: 12, open: 8, isStale: true }, ci: { passed: 5, total: 7, failed: 2, isDoubtful: false }, coverage: { percent: 82, isDoubtful: true }, local: "failed", isGithubDown: true };
  const segs = bar({ ...busy, work: bad }, NOW);
  expect(text(layout(segs, 200))).toContain("  PLAN ▱▱▱▱▱▱▱▱ 8 sin cerrar  CI 2 fallos  COBERTURA 82 %  TESTS ✗  GITHUB ✗  ");
  expect(text(layout(segs, 164))).toContain("  PLAN ▱▱▱▱ 8 sin cerrar  CI 2 fallos  ◌  TESTS ✗  GITHUB ✗  ");
  expect(text(layout(segs, 120))).toContain("  8 sin cerrar ✗◌✗✗  ");
  expect(text(layout(segs, 60))).toBe(" Opus 5.5  ctx 26% · 8 sin cerrar ✗◌✗✗ · 5h 31% · caché 54 min");
  const runs = layout(segs, 200);
  expect(runs.find((r) => r.text === "2 fallos")).toEqual({ text: "2 fallos", tone: "error", style: "value" });
  expect(runs.find((r) => r.text === "8 sin cerrar")?.tone).toBe("warning");
  expect(runs.find((r) => r.text === "82 %")?.tone).toBe("warning");
});

test("on a terminal the bar is a frame across the band: each section under its title, between rules that cross it", () => {
  const rows = (s: Parameters<typeof bar>[0], columns: number) => framed(bar(s, NOW), columns)?.map(text);
  const full = { ...busy, contextWindow: 200_000, work, agents: 2 };
  const squeeze = (r: string[] | undefined) => r?.[1]?.replace(/ {3,}/g, " ~ ");
  // Long: every figure with the words that explain it; the room left over goes to the work.
  expect(squeeze(rows(full, 240))).toBe(
    "│  ◆ Opus 5.5 · alto ~ caché caduca en 54 min ~ gasto $12,46 │ plan ▰▰▰▱▱▱▱▱ 4 de 12 ~ CI 7/7 ~ cobertura 82 % ~ tests ✓ ~ 2 agentes ~ │ ██▋ ~ 26 % de 200k │ 5 h █▉ ~ 31 % · renueva en 2 h 10 ~ semana ▊ ~ 13 % │",
  );
  // Then the words that explain go, then the gauges, then the session's cache and cost, and
  // only then the words of the work.
  expect(squeeze(rows(full, 177))).toBe("│  ◆ Opus 5.5 · alto ~ caché 54 min  $12,46 │ plan ▰▰▰▱▱▱▱▱ 4 de 12  CI 7/7  cobertura 82 %  tests ✓  2 agentes ~ │ ██▋ ~ 26 % de 200k │ 5 h 31 % ↻ 2 h 10  semana 13 % │");
  expect(squeeze(rows(full, 139))).toBe("│  Opus 5.5  │ plan ▰▰▰▱▱▱▱▱ 4 de 12  CI 7/7  cobertura 82 %  tests ✓  2 agentes ~ │ ██▋ ~ 26 % │ 5 h 31 % ↻ 2 h 10  semana 13 % │");
  // At 120 cells, a terminal of 125, the work still has its words.
  expect(rows(full, 120)?.[1]).toBe("│  Opus 5.5  │ plan ▰▰▰▱▱▱▱▱ 4 de 12  CI 7/7  cobertura 82 %  tests ✓  2 agentes │ █▌     26 % │ 5 h 31 %  semana 13 % │");
  // Then the limits give up the week, and only then the work its words; cache and cost come back beside the short work.
  expect(squeeze(rows(full, 117))).toBe("│  Opus 5.5  │ plan ▰▰▰▱▱▱▱▱ 4 de 12  CI 7/7  cobertura 82 %  tests ✓  2 agentes ~ │ ██▋ ~ 26 % │ 5 h 31 % │");
  expect(squeeze(rows(full, 104))).toBe("│  Opus 5.5 ~ caché 54 min  $12,46 │ plan ▰▱▱▱ 4/12  ●●●  ◔ 2 ~ │ █▌ ~ 26 % │ 5 h 31 %  semana 13 % │");
  expect(squeeze(rows(full, 98))).toBe("│  Opus 5.5  │ plan ▰▱▱▱ 4/12  ●●●  ◔ 2 ~ │ ██▋ ~ 26 % │ 5 h 31 % ↻ 2 h 10  semana 13 % │");
  expect(squeeze(rows(full, 61))).toBe("│  Opus 5.5  │ 4/12 ●●● │ 26 % ~ │ 5 h 31 %  semana 13 % │");
  expect(squeeze(rows(full, 48))).toBe("│  Opus 5.5  │ 4/12 ●●● │ 26 % ~ │ 5 h 31 % │");
  // A plan and a test run, the usual work, keep cache and cost beside their words at 120 cells.
  const usual = { ...busy, contextWindow: 200_000, work: { plan: work.plan, local: work.local } };
  expect(rows(usual, 120)).toEqual([
    "╭─ SESIÓN ─────────────────────────┬─ TRABAJO ──────────────────────┬─ CONTEXTO ──────┬─ LÍMITES ──────────────────────╮",
    "│  Opus 5.5   caché 54 min  $12,46 │ plan ▰▰▰▱▱▱▱▱ 4 de 12  tests ✓ │ ██▋        26 % │ 5 h 31 % ↻ 2 h 10  semana 13 % │",
    "╰──────────────────────────────────┴────────────────────────────────┴─────────────────┴────────────────────────────────╯",
  ]);
  // Without work the section leaves and the context takes the room; without the window's size it says "usado".
  expect(rows({ ...busy, contextWindow: 200_000 }, 120)).toEqual([
    "╭─ SESIÓN ──────────────────────────────────┬─ CONTEXTO ────────────────┬─ LÍMITES ────────────────────────────────────╮",
    "│  ◆ Opus 5.5 · alto   caché 54 min  $12,46 │ ██▋        26 % de 200k   │ 5 h █▉     31 % ↻ 2 h 10  semana ▊      13 % │",
    "╰───────────────────────────────────────────┴───────────────────────────┴──────────────────────────────────────────────╯",
  ]);
  expect(rows(busy, 240)?.[1]).toContain("26 % usado");
  // From the narrowest width that takes a frame up, each row is exactly the band; the rules of the
  // three rows meet, and the edges carry titles and no figure.
  for (const [snap, least] of [[full, 48], [usual, 48], [busy, 37], [{ ...full, fullAt: NOW + 40 * MIN }, 56]] as const) {
    expect(rows(snap, least - 1)).toBeUndefined();
    for (let columns = least; columns <= 240; columns++) {
      const [top = "", mid = "", bottom = ""] = rows(snap, columns) ?? [];
      expect([top.length, mid.length, bottom.length]).toEqual([columns, columns, columns]);
      const at = (row: string, marks: string) => [...row].flatMap((c, i) => (marks.includes(c) ? [i] : []));
      expect(at(top, "╭┬╮")).toEqual(at(mid, "│"));
      expect(at(bottom, "╰┴╯")).toEqual(at(mid, "│"));
      expect(top).not.toMatch(/[0-9%$]/);
      expect(bottom).toMatch(/^╰[─┴]+╯$/);
    }
  }
  // A failure keeps its words one step longer than the signals that passed.
  const bad: Work = { plan: { done: 4, total: 12, open: 8, isStale: true }, ci: { passed: 5, total: 7, failed: 2, isDoubtful: false }, coverage: { percent: 82, isDoubtful: true }, local: "failed", isGithubDown: true };
  expect(squeeze(rows({ ...busy, work: bad }, 110))).toBe("│  Opus 5.5  │ plan ▱▱▱▱ 8 sin cerrar  CI 2 fallos  ◌  tests ✗  GitHub ✗ │ 26 % ~ │ 5 h 31 %  semana 13 % │");
  // The fill time is said in words, at every width.
  const filling = { ...busy, fullAt: NOW + 40 * MIN };
  expect(rows(filling, 240)?.[1]).toMatch(/renueva en 2 h 10 · se llena a las \d\d:\d\d/);
  expect(rows(filling, 90)?.[1]).toMatch(/5 h 31 % ↻ 2 h 10 · se llena a las \d\d:\d\d/);
  // Neither context nor work, or a band narrower than the shortest form: the caller draws the one row.
  expect(rows({ limits: [], costUsd: 3 }, 160)).toBeUndefined();
  expect(rows({ model: "claude-opus-5-5", effort: "xhigh", context: 26, limits: [] }, 20)).toBeUndefined();
  // The work keeps its words at 120 cells with a failure, a plan left open or the fill time, the
  // limits giving up the week first; and a frame is never left with neither context nor work.
  expect(rows({ ...full, fullAt: NOW + 40 * MIN }, 120)?.[1]).toMatch(/2 agentes +│ ██▋ +26 % │ 5 h 31 % → \d\d:\d\d │$/);
  // With room for one more thing the week comes back, before the session's cache and cost.
  expect(rows({ ...full, fullAt: NOW + 40 * MIN }, 140)?.[1]).toMatch(/^│  Opus 5.5  │ plan ▰▰▰▱▱▱▱▱ 4 de 12  CI 7\/7  cobertura 82 %  tests ✓  2 agentes │ ██▋ {8}26 % de 200k │ 5 h 31 % → \d\d:\d\d  semana 13 % │$/);
  expect(rows({ ...full, work: { ...work, ci: bad.ci } }, 120)?.[1]).toContain("plan ▰▰▰▱▱▱▱▱ 4 de 12  CI 2 fallos  cobertura 82 %  tests ✓  2 agentes");
  expect(rows({ ...full, work: { ...work, plan: bad.plan } }, 120)?.[1]).toContain("plan ▱▱▱▱▱▱▱▱ 8 sin cerrar  CI 7/7  cobertura 82 %  tests ✓  2 agentes");
  // With every signal failing at once the words do not fit there: the failures keep theirs.
  expect(rows({ ...busy, work: bad, agents: 2 }, 120)?.[1]).toContain("plan ▱▱▱▱ 8 sin cerrar  CI 2 fallos  ◌  tests ✗  GitHub ✗  ◔ 2");
  expect(rows({ model: "claude-opus-5-5", limits, agents: 2 }, 40)?.[1]).toBe("│  Opus 5.5  │ 2 agentes    │ 5 h 31 % │");
  expect(rows({ model: "claude-opus-5-5", limits, agents: 2 }, 36)).toBeUndefined();
  expect(rows({ ...busy, contextWindow: 1_000_000 }, 240)?.[1]).toContain("26 % de 1M");
  expect(rows({ limits: [], agents: 2 }, 30)).toEqual(["╭─ TRABAJO ──────────────────╮", "│ 2 agentes                  │", "╰────────────────────────────╯"]);
  // The frame and its rules in one style, the titles in the labels' grey, the model in its pill.
  const top = framed(bar(busy, NOW), 160)?.[0] ?? [];
  expect(top.slice(0, 2)).toEqual([{ text: "╭─ ", style: "border" }, { text: "SESIÓN", style: "label" }]);
  expect(framed(bar(busy, NOW), 160)?.[1]?.[1]).toEqual({ text: " ◆ Opus 5.5 · alto ", style: "pill" });
});

test("another mod's summary is taken field by field, and anything else is dropped", () => {
  expect(asWork(work)).toEqual(work);
  expect(asWork({ ...work, extra: 1, plan: { ...work.plan, more: "x" } })).toEqual(work);
  for (const none of [undefined, null, "x", 3, [], {}, { plan: null }, { plan: { done: 1, total: 0, open: 0 } }, { plan: { done: "1", total: 2, open: 1 } }, { ci: { passed: 1 } }, { coverage: { percent: Number.NaN } }, { local: "maybe" }, { isGithubDown: "yes" }])
    expect(asWork(none)).toBeUndefined();
  expect(asWork({ plan: { done: 1, total: 2, open: 1 }, coverage: { percent: 81.6 } })).toEqual({ plan: { done: 1, total: 2, open: 1, isStale: false }, coverage: { percent: 82, isDoubtful: false } });
});

test("the layout styles labels, values and the model pill apart", () => {
  const runs = layout(bar({ ...busy, context: 90 }, NOW), 160);
  expect(runs[0]).toEqual({ text: " ◆ Opus 5.5 · alto ", style: "pill" });
  expect(runs.find((r) => r.text === "CONTEXTO ")?.style).toBe("label");
  expect(runs.find((r) => r.text === "90 %")).toEqual({ text: "90 %", tone: "error", style: "value" });
  expect(runs.find((r) => r.style === "gauge")).toEqual({ text: "█████████", tone: "error", style: "gauge" });
  expect(runs.find((r) => r.style === "track")).toEqual({ text: " ", style: "track" });
  expect(runs.find((r) => r.text === "54 min")).toEqual({ text: "54 min", tone: "planMode", style: "value" });
  expect(runs.find((r) => r.text === "$12,46")?.style).toBe("dim");
});

test("before the first answer there is no cost, effort or context to show", () => {
  expect(text(layout(bar({ limits: [], costUsd: 0.003 }, NOW), 160))).toBe("GASTO <$0,01");
  expect(text(layout(bar({ model: "claude-haiku-5-5", limits, costUsd: 0 }, NOW), 160))).toBe(
    " Haiku 5.5   5 HORAS █▉     31 % ↻ 2 h 10  SEMANA ▊      13 %",
  );
  expect(bar({ limits: [], context: 90, cacheLeftMs: 3 * MIN }, NOW).map((s) => [s.value, s.tone])).toEqual([
    ["90 %", "error"],
    ["3:00", "warning"],
  ]);
  expect(layout([], 60)).toEqual([]);
});

test("a cold cache says so in red", () => {
  const seg = bar({ limits: [], cacheLeftMs: 0 }, NOW)[0];
  expect(seg).toMatchObject({ value: "fría", tone: "error" });
  expect(cacheLeft(NOW, NOW - 2 * 3600_000, 3600_000)).toBe(0);
  expect(cacheLeft(NOW, undefined, 3600_000)).toBeUndefined();
});

test("pace projects the fill time only when it beats the reset", () => {
  const five = limits[0];
  const rising = [
    { at: NOW - 30 * MIN, percent: 10 },
    { at: NOW, percent: 31 },
  ];
  const at = fullAt(rising, five, NOW);
  expect(at).toBeDefined();
  expect(Math.round(((at as number) - NOW) / MIN)).toBe(99);
  expect(fullAt([{ at: NOW - 30 * MIN, percent: 30 }, { at: NOW, percent: 31 }], five, NOW)).toBeUndefined();
  expect(fullAt([{ at: NOW - 5 * MIN, percent: 10 }, { at: NOW, percent: 31 }], five, NOW)).toBeUndefined();
});

test("samples restart when the window resets and skip repeats", () => {
  let s = addSample([], { at: NOW, percent: 20 });
  s = addSample(s, { at: NOW + MIN, percent: 20 });
  expect(s).toHaveLength(1);
  s = addSample(s, { at: NOW + 2 * MIN, percent: 3 });
  expect(s).toEqual([{ at: NOW + 2 * MIN, percent: 3 }]);
});

test("a compaction is proposed near a cold cache over a half-full window, or near a full one", () => {
  expect(shouldPropose(4 * MIN, 55)).toBe(true);
  expect(shouldPropose(4 * MIN, 30)).toBe(false);
  expect(shouldPropose(20 * MIN, 82)).toBe(true);
  expect(shouldPropose(0, 60)).toBe(false);
  expect(shouldPropose(4 * MIN, undefined)).toBe(false);
  // ~200k of a 300k compaction window.
  expect(shouldPropose(20 * MIN, PROPOSE_AT)).toBe(true);
  expect(shouldPropose(20 * MIN, PROPOSE_AT - 1)).toBe(false);
  // 65.6 % shows as 66 % on the gauge, so it proposes too.
  expect(shouldPropose(20 * MIN, 65.6)).toBe(true);
});

test("the context is a share of the compaction window when it is smaller than the model's", () => {
  expect(effectiveContext({ tokens: 250_000, percent: 25, window: 1_000_000 }, 400_000)).toEqual({ percent: (250_000 / 400_000) * 100, window: 400_000 });
  // Past the window after one large step: the gauge stops at full.
  expect(effectiveContext({ tokens: 500_000, percent: 50, window: 1_000_000 }, 400_000).percent).toBe(100);
  // No compaction window, none smaller, or no token count: the status line's figures.
  expect(effectiveContext({ tokens: 50_000, percent: 25, window: 200_000 })).toEqual({ percent: 25, window: 200_000 });
  expect(effectiveContext({ tokens: 50_000, percent: 25, window: 200_000 }, 200_000)).toEqual({ percent: 25, window: 200_000 });
  expect(effectiveContext({ percent: 25, window: 1_000_000 }, 400_000)).toEqual({ percent: 25, window: 1_000_000 });
});

test("the usage file keeps ccstatusline's shape", () => {
  expect(usageFile(limits)).toEqual({
    sessionUsage: 31,
    sessionResetAt: limits[0]?.resetsAt,
    weeklyUsage: 12.5,
    weeklyResetAt: limits[1]?.resetsAt,
  });
  expect(usageFile([])).toBeUndefined();
});

test("image numbers come out in order, once each", () => {
  expect(imageNumbers("mira [Image #2] y [Image #1] otra vez [Image #2]")).toEqual([2, 1]);
  expect(imageNumbers("nada")).toEqual([]);
});

test("thumbnails keep the aspect ratio inside the box", () => {
  expect(thumbSize(1734, 1040, 24, 8)).toEqual({ columns: 24, rows: 7 });
  expect(thumbSize(400, 1600, 24, 8)).toEqual({ columns: 4, rows: 8 });
});

// A 2×3 top-down 32-bit BI_BITFIELDS BMP, the shape sips writes, built by hand.
function bmp(pixels: number[][], { topDown = true, alpha = true } = {}) {
  const w = pixels[0]?.length ?? 0;
  const h = pixels.length;
  const offset = 14 + 56;
  const buf = new DataView(new ArrayBuffer(offset + w * h * 4));
  buf.setUint16(0, 0x424d);
  buf.setUint32(10, offset, true);
  buf.setUint32(14, 56, true);
  buf.setInt32(18, w, true);
  buf.setInt32(22, topDown ? -h : h, true);
  buf.setUint16(28, 32, true);
  buf.setUint32(30, 3, true);
  buf.setUint32(54, 0xff0000, true);
  buf.setUint32(58, 0xff00, true);
  buf.setUint32(62, 0xff, true);
  buf.setUint32(66, alpha ? 0xff000000 : 0, true);
  pixels.forEach((row, y) =>
    row.forEach((p, x) => buf.setUint32(offset + ((topDown ? y : h - 1 - y) * w + x) * 4, p >>> 0, true)),
  );
  return new Uint8Array(buf.buffer);
}

const decode = (cells: string) => [...new Uint32Array(Uint8Array.fromBase64(cells).buffer)];

test("a cell splits its four pixels into the two groups that lose least color", () => {
  const [red, blue, white, clear] = [0xff0000, 0x0000ff, 0xffffff, 0x01000000];
  expect(quadCell([red, red, red, red])).toEqual([0x2588, red, red]);
  // Top left over the rest: ▘ in red over blue.
  expect(quadCell([red, blue, blue, blue])).toEqual([0x2598, red, blue]);
  // A diagonal: the bottom-right pixel is always background, so ▞ in blue over red.
  expect(quadCell([red, blue, blue, red])).toEqual([0x259e, blue, red]);
  // Three colors: the two closest share a group, averaged.
  expect(quadCell([white, white, red, 0xfe0000])).toEqual([0x2580, white, 0xff0000]);
  // Transparent pixels stay unlit over the terminal's background.
  expect(quadCell([red, clear, clear, red])).toEqual([0x259a, red, clear]);
  expect(quadCell([clear, clear, clear, clear])).toEqual([0x20, clear, clear]);
});

test("a BMP becomes one quadrant cell per 2×2 pixels, in either row order", () => {
  const red = 0xffff0000;
  const blue = 0xff0000ff;
  const clear = 0x000000ff;
  const pixels = [
    [red, blue, red],
    [blue, blue, clear],
    [red, red, red],
  ];
  const out = bmpCells(bmp(pixels));
  expect(out).toMatchObject({ columns: 2, rows: 2 });
  expect(decode(out.cells)).toEqual([
    0x2598, 0xff0000, 0x0000ff,
    0x2598, 0xff0000, 0x01000000,
    0x2580, 0xff0000, 0x01000000,
    0x2598, 0xff0000, 0x01000000,
  ]);
  expect(bmpCells(bmp(pixels, { topDown: false })).cells).toBe(out.cells);
});

test("anything but an uncompressed BMP is refused", () => {
  expect(() => bmpCells(new Uint8Array([0x89, 0x50, 0x4e, 0x47, ...new Array(60).fill(0)]))).toThrow("not a BMP");
});

test("the context says how much of it is fixed: the gauge draws that share first, and the long form its parts by letter", () => {
  const rows = [
    { name: "System prompt", tokens: 5_245, kind: "used" },
    { name: "System tools", tokens: 19_883, kind: "used" },
    { name: "MCP tools", tokens: 530, kind: "used" },
    { name: "MCP server instructions", tokens: 2_400, kind: "used" },
    { name: "Custom agents", tokens: 435, kind: "used" },
    { name: "Memory files", tokens: 6_000, kind: "used" },
    { name: "Skills", tokens: 497, kind: "used" },
    { name: "Messages", tokens: 13_000, kind: "used" },
    { name: "Free space", tokens: 39_100, kind: "free" },
    { name: "Autocompact buffer", tokens: 33_000, kind: "buffer" },
    { name: "Tool search", tokens: 9_000, kind: "deferred" },
  ];
  const contextFixed = fixedParts(rows);
  expect(contextFixed).toEqual({ system: 5_245, tools: 22_813, memory: 6_000, skills: 932, other: 0 });
  expect(fixedParts([{ name: "Something new", tokens: 700, kind: "used" }])).toEqual({ system: 0, tools: 0, memory: 0, skills: 0, other: 700 });
  expect(fixedParts(undefined)).toBeUndefined();
  expect(fixedParts([{ name: "Messages", tokens: 9, kind: "used" }])).toBeUndefined();
  const snap = { ...busy, context: 40, contextWindow: 120_000, contextFixed };
  // 35k of 120k is fixed: three of the four filled cells, in grey (no tone), before the conversation's.
  const wide = framed(bar(snap, NOW), 240)?.[1] ?? [];
  expect(text(wide)).toContain("│ ████       40 % de 120k · S 5k H 23k M 6k K 1k ");
  expect(wide.filter((r) => r.style === "gauge").slice(0, 2)).toEqual([{ text: "███", style: "gauge" }, { text: "█", tone: "success", style: "gauge" }]);
  expect(wide.find((r) => r.text === "H ")?.style).toBe("label");
  // The letters are bought before the session's words: one cell short of the long form they stay.
  const almost = text(framed(bar({ ...busy, contextWindow: 200_000, work, agents: 2, contextFixed }, NOW), 242)?.[1] ?? []);
  expect(almost).toContain("26 % de 200k · S 5k H 23k M 6k K 1k");
  expect(almost).not.toContain("caduca en");
  // Short of room the letters go; the two tones of the gauge stay while there is a gauge.
  const narrow = framed(bar(snap, NOW), 110)?.[1] ?? [];
  expect(text(narrow)).not.toContain("S 5k");
  expect(narrow.filter((r) => r.style === "gauge")[0]).toEqual({ text: "███", style: "gauge" });
  // A part under 500 tokens is not named, and without the window's size there is no share to draw.
  expect(text(framed(bar({ ...snap, contextFixed: { system: 5_245, tools: 0, memory: 499, skills: 0, other: 0 } }, NOW), 240)?.[1] ?? [])).toMatch(/40 % de 120k · S 5k +│/);
  expect(framed(bar({ ...snap, contextWindow: undefined }, NOW), 240)?.[1]?.filter((r) => r.style === "gauge" && r.text.includes("█") && r.tone === undefined)).toEqual([]);
});
