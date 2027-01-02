import { expect, test } from "bun:test";
import {
  addSample,
  aiBase,
  asWork,
  bar,
  contextTone,
  effectiveContext,
  figures,
  fixedParts,
  fullAt,
  imageNumbers,
  lastSpeed,
  speedText,
  framed,
  left,
  live,
  meter,
  modelName,
  row,
  usageFile,
  type Limit,
  type Run,
  type Work,
} from "../hooks/core.ts";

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
const busy = { model: "claude-opus-5-5", effort: "high", context: 26, limits, costUsd: 12.456, cacheExpiresAt: NOW + 54 * MIN };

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
  expect(text(framed(bar(local, NOW), 200)?.[1] ?? [])).toContain("responde a 225 tok/s");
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

test("the one row says model, context, 5 hours and cache in the words Agentic OS reads", () => {
  expect(text(row(bar(busy, NOW)))).toBe(" Opus 5.5  ctx 26% · 5h 31% · caché 54 min");
  const filling = row(bar({ ...busy, fullAt: NOW + 60 * MIN }, NOW));
  expect(text(filling)).toMatch(/5h 31% → lleno \d\d:\d\d · caché 54 min$/);
  expect(filling.find((r) => r.text.includes("lleno"))?.tone).toBe("warning");
  expect(filling[0]).toEqual({ text: " Opus 5.5 ", style: "pill" });
  expect(filling.find((r) => r.text === "ctx ")?.style).toBe("label");
  expect(filling.find((r) => r.text === "26%")).toEqual({ text: "26%", tone: "success", style: "value" });
  expect(row([])).toEqual([]);
});

test("off the terminal every figure is told apart, in the frame's order, its gauge as shares", () => {
  const all = figures(bar({ ...busy, contextWindow: 200_000, contextFixed: { system: 20_000, tools: 0, memory: 0, skills: 0, other: 0 }, work, agents: 2, fullAt: NOW + 60 * MIN }, NOW));
  const said = all.map((f) => `${text(f.label)}|${text(f.value)}`);
  expect(said.map((s) => s.replace(/\d\d:\d\d/, "HH:MM"))).toEqual([
    "| ◆ Opus 5.5 · alto ",
    "|caché 54 min",
    "|gasto $12,46",
    "|plan ▰▰▰▱▱▱▱▱ 4 de 12",
    "|CI 7/7",
    "|cobertura 82 %",
    "|tests ✓",
    "|2 agentes",
    "contexto|26 % de 200k",
    "5 h|31 % ↻ 2 h 10 · se llena a las HH:MM",
    "semana|13 %",
  ]);
  const gauge = (id: string) => all.find((f) => f.id === id)?.gauge;
  // A tenth of the window is fixed: grey, inside the 26 used and not on top of them.
  expect(gauge("context")).toEqual({ base: 10, used: 16, tone: "success" });
  expect(gauge("five")).toEqual({ base: 0, used: 31, tone: "ide" });
  expect(gauge("cost")).toBeUndefined();
  // Whole shares: the engine refuses the whole tree over a width such as "26.4%".
  const uneven = bar({ ...busy, context: 26.4, contextWindow: 200_000, contextFixed: { system: 20_700, tools: 0, memory: 0, skills: 0, other: 0 } }, NOW);
  expect(figures(uneven).find((f) => f.id === "context")?.gauge).toEqual({ base: 10, used: 16, tone: "success" });
  // Never past the box, whatever the reading.
  expect(figures(bar({ limits: [], context: 130 }, NOW))[0]?.gauge).toEqual({ base: 0, used: 100, tone: "error" });
  expect(figures([])).toEqual([]);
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
  expect(seg({ local: "stale" }, "tests")).toMatchObject({ mark: "◌", value: "antes del cambio", tone: "warning" });
  expect(asWork({ local: "stale" })?.local).toBe("stale");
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

test("on the one row the signals are marks beside the plan's count, each in its verdict's tone", () => {
  expect(text(row(bar({ ...busy, work, agents: 2 }, NOW)))).toBe(" Opus 5.5  ctx 26% · 4/12 ●●● · 5h 31% · caché 54 min");
  const bad: Work = { plan: { done: 4, total: 12, open: 8, isStale: true }, ci: { passed: 5, total: 7, failed: 2, isDoubtful: false }, coverage: { percent: 82, isDoubtful: true }, local: "failed", isGithubDown: true };
  const runs = row(bar({ ...busy, work: bad }, NOW));
  expect(text(runs)).toBe(" Opus 5.5  ctx 26% · 8 sin cerrar ✗◌✗✗ · 5h 31% · caché 54 min");
  expect(runs.filter((r) => /[✗◌]/.test(r.text)).map((r) => r.tone)).toEqual(["error", "warning", "error", "error"]);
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
  expect(rows(filling, 96)?.[1]).toMatch(/caché 54 min  \$12,46 │.*5 h 31 % · se llena a las \d\d:\d\d  semana 13 % │/);
  // Those words go before the session's cache and cost, and the week stays.
  expect(rows(filling, 90)?.[1]).toMatch(/caché 54 min  \$12,46 │.*5 h 31 % → \d\d:\d\d  semana 13 % │/);
  // Nothing to draw, or a band narrower than the shortest form: the caller draws the one row.
  expect(rows({ limits: [] }, 160)).toBeUndefined();
  // From the start, with the model alone, so the bar does not jump from one row to three.
  expect(rows({ model: "claude-opus-5-5", limits: [] }, 30)).toEqual(["╭─ SESIÓN ───────────────────╮", "│  Opus 5.5                  │", "╰────────────────────────────╯"]);
  expect(rows({ model: "claude-opus-5-5", effort: "xhigh", context: 26, limits: [] }, 20)).toBeUndefined();
  // The work keeps its words at 120 cells with a failure, a plan left open or the fill time, the
  // limits giving up the week first.
  expect(rows({ ...full, fullAt: NOW + 40 * MIN }, 120)?.[1]).toMatch(/2 agentes +│ ██▋ +26 % │ 5 h 31 % → \d\d:\d\d │$/);
  // With room for one more thing the week comes back, before the session's cache and cost.
  expect(rows({ ...full, fullAt: NOW + 40 * MIN }, 140)?.[1]).toMatch(/^│  Opus 5.5  │ plan ▰▰▰▱▱▱▱▱ 4 de 12  CI 7\/7  cobertura 82 %  tests ✓  2 agentes │ ██▋ {8}26 % de 200k │ 5 h 31 % → \d\d:\d\d  semana 13 % │$/);
  expect(rows({ ...full, work: { ...work, ci: bad.ci } }, 120)?.[1]).toContain("plan ▰▰▰▱▱▱▱▱ 4 de 12  CI 2 fallos  cobertura 82 %  tests ✓  2 agentes");
  expect(rows({ ...full, work: { ...work, plan: bad.plan } }, 120)?.[1]).toContain("plan ▱▱▱▱▱▱▱▱ 8 sin cerrar  CI 7/7  cobertura 82 %  tests ✓  2 agentes");
  // With every signal failing at once the words do not fit there: the failures keep theirs.
  expect(rows({ ...busy, work: bad, agents: 2 }, 120)?.[1]).toContain("plan ▱▱▱▱ 8 sin cerrar  CI 2 fallos  ◌  tests ✗  GitHub ✗  ◔ 2");
  expect(rows({ model: "claude-opus-5-5", limits, agents: 2 }, 40)?.[1]).toBe("│  Opus 5.5  │ 2 agentes    │ 5 h 31 % │");
  expect(rows({ model: "claude-opus-5-5", limits, agents: 2 }, 36)?.[1]).toBe("│  Opus 5.5  │ ◔ 2      │ 5 h 31 % │");
  expect(rows({ model: "claude-opus-5-5", limits, agents: 2 }, 24)).toBeUndefined();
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

test("before the first answer there is no cost, effort or context to show", () => {
  expect(bar({ limits: [], costUsd: 0.003 }, NOW).map((s) => s.value)).toEqual(["<$0,01"]);
  expect(bar({ model: "claude-haiku-5-5", limits, costUsd: 0 }, NOW).map((s) => s.id)).toEqual(["model", "five", "week"]);
  expect(bar({ limits: [], context: 90, cacheExpiresAt: NOW + 3 * MIN }, NOW).map((s) => [s.value, s.tone])).toEqual([
    ["90 %", "error"],
    ["3:00", "warning"],
  ]);
});

test("the cache counts down to the engine's expiry: a clock at the end, cold once past, nothing without one", () => {
  const cache = (ms?: number) => bar({ limits: [], cacheExpiresAt: ms === undefined ? undefined : NOW + ms }, NOW).map((s) => [s.value, s.tone]);
  expect(cache(54 * MIN)).toEqual([["54 min", "planMode"]]);
  expect(cache(0)).toEqual([["fría", "error"]]);
  expect(cache(-90 * MIN)).toEqual([["fría", "error"]]);
  expect(cache()).toEqual([]);
});

test("a window that has reset leaves the bar and the usage file; one with no reset time stays", () => {
  const after = NOW + 142 * MIN; // the 5 hours reset twelve minutes ago, the week has not
  expect(live(limits, NOW)).toEqual(limits);
  expect(bar({ limits }, after).map((s) => s.id)).toEqual(["week"]);
  expect(usageFile(live(limits, after))).toMatchObject({ sessionUsage: null, sessionResetAt: null, weeklyUsage: 12.5 });
  expect(live([{ kind: "five_hour", percentUsed: 5 }], after)).toHaveLength(1);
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
  // An idle session keeps its samples: once the projected time is past, it says nothing.
  const steep = [{ at: NOW, percent: 70 }, { at: NOW + 10 * MIN, percent: 90 }];
  expect(fullAt(steep, five, NOW + 12 * MIN)).toBe(NOW + 15 * MIN);
  expect(fullAt(steep, five, NOW + 20 * MIN)).toBeUndefined();
  expect(fullAt([{ at: NOW - 5 * MIN, percent: 10 }, { at: NOW, percent: 31 }], five, NOW)).toBeUndefined();
});

test("samples restart when the window resets and skip repeats", () => {
  let s = addSample([], { at: NOW, percent: 20 });
  s = addSample(s, { at: NOW + MIN, percent: 20 });
  expect(s).toHaveLength(1);
  s = addSample(s, { at: NOW + 2 * MIN, percent: 3 });
  expect(s).toEqual([{ at: NOW + 2 * MIN, percent: 3 }]);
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
