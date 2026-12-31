import { test, expect, mock } from "claude-code/testing";
import type { On } from "claude-code";

const NOW = Date.parse("2026-10-11T10:00:00Z");
const MIN = 60_000;
const start = { cwd: "/work/project", surface: "terminal" as const, isInteractive: true };
const band = {
  plugin: "hud",
  surface: "terminal" as const,
  component: "AbovePrompt" as const,
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 160, scroll: { offset: 0, bodyRows: 10 }, view: {} },
};
const limits = [
  { kind: "five_hour", percentUsed: 31, resetsAt: new Date(NOW + 130 * MIN).toISOString() },
  { kind: "seven_day", percentUsed: 12, resetsAt: new Date(NOW + 3 * 1440 * MIN).toISOString() },
];

// Any bytes do: the mod sends a paste as it is.
const PNG = "iVBORw0KGgo=";
const AOS = { AOS_URL: "http://127.0.0.1:4317/", AOS_AGENT_ID: "t7" };
type Reading = { context: { window: number; tokens?: number; percent?: number }; rateLimits: typeof limits; cost: { usd: number } };

function world(on: On, { draft = "", context = 48, env = {} as Record<string, string>, agents = [] as string[], compactWindow = 0, tokens = undefined as number | undefined, categories = [] as { name: string; tokens: number; kind: string }[] } = {}) {
  const clock = mock.clock(on, { now: NOW });
  mock.env(on, { HOME: "/home/me", CLAUDE_CODE_TMPDIR: "/tmp/cc", ...env });
  const writes: Record<string, string> = {};
  const reads: string[] = [];
  let polls = 0;
  let prompt = draft;
  let session = "s1";
  let model = "claude-opus-5-5";
  // What the engine measured last, as `$.session.usage()` answers it.
  let last: Partial<Reading> = {};
  let cacheAt: number | undefined = NOW + 60 * MIN;
  on("session.start", (_, e) => ({ cwd: e.cwd }));
  on("session.attach", (_, e) => ({ clientId: e.clientId }));
  on("session.id", () => ({ value: session }));
  on("agent.list", () => ({ value: agents.map((status, i) => ({ id: `a${i}`, description: "x", status })) as never }));
  on("session.model", () => ({ value: model }));
  let failBreakdown = false;
  let failUsage = false;
  on("session.usage", (_, e) => {
    if (failUsage || (failBreakdown && e.breakdown)) throw new Error("no usage");
    const breakdown = compactWindow && e.breakdown ? ({ rawMaxTokens: compactWindow, categories } as never) : undefined;
    // With `tokens`, a 1M model whose engine compacts at `compactWindow`.
    const window = last.context ?? (tokens === undefined ? { window: 200_000, percent: context } : { window: 1_000_000, tokens, percent: tokens / 10_000 });
    const promptCache = cacheAt === undefined ? undefined : { isWarm: true, expiresAt: cacheAt, ttl: "1h" as const };
    return { value: { startedAt: NOW, context: { ...window, breakdown }, rateLimits: last.rateLimits ?? [], cost: last.cost ?? { usd: 0.5 }, promptCache } };
  });
  on("session.measure", (_, e) => {
    last = e as Partial<Reading>;
    return { changed: e.changed };
  });
  on("turn.step", async function* () {
    yield* [];
    return { answer: "ok", toolUses: [] } as never;
  });
  on("classic.SessionStart", () => ({}));
  on("turn.complete", (_, e) => ({ text: e.answer }));
  on("prompt.read", () => {
    polls++;
    return { value: { text: prompt, cursor: 0 } };
  });
  on("fs.list", () => ({ value: [{ name: "proj", kind: "dir", size: 0, mtimeMs: 0, isLink: false }] }));
  on("fs.exists", () => ({ value: true }));
  on("fs.read", (_, e) => {
    reads.push(e.path);
    return { value: { base64: PNG } };
  });
  on("fs.write", (_, e) => {
    writes[e.path] = e.text;
    return { value: undefined };
  });
  on("ui.render", ($, e) => {
    const { Text } = $.ui.resolve(e);
    return Text({ children: [e.component === "PromptHint" ? "? for shortcuts" : "Existing band"] });
  });
  return {
    clock, writes, reads, agents,
    polls: () => polls,
    type: (t: string) => (prompt = t),
    // What another conversation, or a compaction, leaves in the engine.
    become: (next: { session?: string; model?: string; usage?: Partial<Reading>; cacheAt?: number }) => {
      session = next.session ?? session;
      model = next.model ?? model;
      last = next.usage ?? last;
      cacheAt = next.cacheAt;
    },
    renewCache: (at: number) => (cacheAt = at),
    failUsage: () => (failUsage = true),
    setCompactWindow: (n: number) => (compactWindow = n),
    failBreakdown: () => (failBreakdown = true),
  };
}

const answer = { answer: "ok", durationMs: 1, isAborted: false, turnId: "t1", reason: "answer" as const };

test("the bar sits above the prompt, labelled, and the plan limits reach the file Agentic OS reads", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await w.clock.settle();
  await $.session.measure({ context: { window: 200_000, percent: 48 }, rateLimits: limits, cost: { usd: 1.84 }, changed: ["rateLimits", "cost", "context"] });
  await $.turn.complete(answer);
  const above = await $.ui.mount(band);
  expect(await above.find({ text: "Existing band" })).toBeDefined();
  expect(await above.find({ text: " Opus 5.5 " })).toBeDefined();
  expect(await above.find({ text: "CONTEXTO " })).toBeDefined();
  // The whole frame, across the band: each gauge fills to an eighth of a cell over its blank track.
  const top = (await above.find({ type: "Text", text: "╭─ SESIÓN" }))?.text ?? "";
  const row = (await above.find({ type: "Text", text: "│  Opus 5.5" }))?.text ?? "";
  expect(top).toMatch(/^╭─ SESIÓN ─+┬─ CONTEXTO ─+┬─ LÍMITES ─+╮$/);
  expect(row).toMatch(/^│  Opus 5\.5    caché caduca en 1 h 00   gasto \$1,84 │ ████▊      48 % de 200k +│ 5 h █▉     31 % · renueva en 2 h 10   semana ▊      12 % │$/);
  expect((await above.find({ type: "Text", text: "╰─" }))?.text).toMatch(/^╰─+┴─+┴─+╯$/);
  expect([top.length, row.length]).toEqual([160, 160]);
  expect((await above.find({ type: "Text", text: /^╭─ $/ }))?.props.color).toBe("suggestion");
  expect(await above.find({ text: "48 %" })).toBeDefined();
  expect(await above.find({ text: "renueva en 2 h 10" })).toBeDefined();
  expect(await above.find({ text: "semana " })).toBeDefined();
  expect(await above.find({ text: "$1,84" })).toBeDefined();
  expect(await above.find({ text: "1 h 00" })).toBeDefined();
  expect(JSON.parse(w.writes["/home/me/.cache/poneglyph/usage.json"] ?? "null")).toEqual({
    sessionUsage: 31,
    sessionResetAt: limits[0]?.resetsAt,
    weeklyUsage: 12,
    weeklyResetAt: limits[1]?.resetsAt,
  });
  // A reading that moved nothing still refreshes the file's date.
  delete w.writes["/home/me/.cache/poneglyph/usage.json"];
  await $.session.measure({ context: { window: 200_000, percent: 49 }, rateLimits: limits, promptCache: { isWarm: true, expiresAt: NOW + 60 * MIN, ttl: "1h" }, changed: ["context"] } as never);
  expect(w.writes["/home/me/.cache/poneglyph/usage.json"]).toBeDefined();
  // The minutes that pass reach the bar through the tick, without a manual redraw.
  await w.clock.advance(2 * MIN);
  expect(await above.find({ text: "58 min" })).toBeDefined();
});

// The desktop app starts the session as -p does (no surface, not interactive) and joins it
// afterwards: the bar comes up then, and the terminal's pasted-image polling does not.
test("the desktop gets the bar once it joins, without polling a terminal draft", async ($, on) => {
  const w = world(on, { draft: "[Image #1]", env: AOS });
  await $.session.start({ cwd: "/work/project", surface: null, isInteractive: false });
  const before = await $.ui.mount({ ...band, surface: "desktop" });
  expect(await before.find({ text: " Opus 5.5 " })).toBeUndefined();
  await $.session.attach({ surface: "desktop", clientId: "desktop:default" });
  await $.session.measure({ context: { window: 200_000, percent: 26 }, rateLimits: limits, changed: ["rateLimits", "context"] });
  await $.turn.complete(answer);
  await w.clock.advance(1000);
  const above = await $.ui.mount({ ...band, surface: "desktop" });
  expect(await above.find({ text: " Opus 5.5 " })).toBeDefined();
  expect(w.polls()).toBe(0);
  // Every figure the terminal's frame has, each in a box of its own so a narrow pane wraps
  // between figures; no character drawing, which needs a cell grid.
  for (const text of ["contexto", "26 %", "5 h", "31 %", "semana", "12 %", "1 h 00", "$0,50"]) expect(await above.find({ text })).toBeDefined();
  expect(await above.find({ text: /[█╭│]/ })).toBeUndefined();
  expect((await above.findAll({ type: "Box" })).filter((b) => b.props.flexWrap === "wrap").length).toBe(1);
});

test("the desktop shows the effort, the agents at work and each gauge as a share of its box", async ($, on) => {
  const w = world(on, { agents: ["running", "completed"] });
  await $.session.start({ cwd: "/work/project", surface: null, isInteractive: false });
  await $.session.attach({ surface: "desktop", clientId: "desktop:default" });
  await $.session.measure({ context: { window: 200_000, percent: 26 }, rateLimits: limits, changed: ["rateLimits", "context"] });
  for await (const _ of $.turn.step({ model: "claude-opus-5-5", effort: "high" } as never)) void _;
  await $.turn.complete(answer);
  await w.clock.advance(1000);
  const above = await $.ui.mount({ ...band, surface: "desktop" });
  expect(await above.find({ text: "Opus 5.5 · alto" })).toBeDefined();
  expect(await above.find({ text: "1 agente" })).toBeDefined();
  const fills = (await above.findAll({ type: "Box" })).map((b) => b.props).filter((p) => typeof p.width === "string" && p.width !== "0%");
  expect(fills.map((p) => [p.width, p.backgroundColor])).toEqual([["26%", "success"], ["31%", "ide"], ["12%", "autoAccept"]]);
});

test("the footer is left alone, a narrow band gets the short bar, and a survey hides it", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await $.session.measure({ context: { window: 200_000, percent: 26 }, rateLimits: limits, changed: ["rateLimits", "context"] });
  await $.turn.complete(answer);
  await w.clock.settle();
  const footer = await $.ui.mount({
    plugin: "hud",
    surface: "terminal",
    component: "PromptHint",
    props: { isDraft: false, isWorking: false, hint: "? for shortcuts" },
    viewport: { columns: 160, rows: 40, isFullscreen: false },
  });
  expect(await footer.find({ text: "? for shortcuts" })).toBeDefined();
  expect(await footer.find({ text: " Opus 5.5 " })).toBeUndefined();
  const narrow = await $.ui.mount({ ...band, props: { ...band.props, bodyColumns: 30 } });
  expect(await narrow.find({ text: "ctx " })).toBeDefined();
  expect(await narrow.find({ text: "CONTEXTO " })).toBeUndefined();
  const survey = await $.ui.mount({ ...band, props: { ...band.props, hasSurvey: true } });
  expect(await survey.find({ text: "Existing band" })).toBeDefined();
  expect(await survey.find({ text: "ctx " })).toBeUndefined();
  expect(await survey.find({ text: "CONTEXTO " })).toBeUndefined();
});

test("on a 1M model it measures against the compaction window", async ($, on) => {
  const w = world(on, { compactWindow: 300_000, tokens: 200_000 });
  await $.session.start(start);
  await $.session.measure({ context: { window: 1_000_000, tokens: 200_000, percent: 20 }, rateLimits: limits, changed: ["rateLimits", "context"] });
  await $.turn.complete(answer);
  await w.clock.settle();
  const above = await $.ui.mount(band);
  expect((await above.find({ type: "Text", text: "│  Opus 5.5" }))?.text).toMatch(/67 % de 300k/);
});

test("after an answer it reads the compaction window again, as after /autocompact", async ($, on) => {
  const w = world(on, { compactWindow: 200_000, tokens: 160_000 });
  await $.session.start(start);
  await $.session.measure({ context: { window: 1_000_000, tokens: 160_000, percent: 16 }, rateLimits: limits, changed: ["rateLimits", "context"] });
  await w.clock.settle();
  const above = await $.ui.mount(band);
  expect((await above.find({ type: "Text", text: "│  Opus 5.5" }))?.text).toMatch(/80 % de 200k/);
  w.setCompactWindow(400_000);
  await $.turn.complete(answer);
  await above.redraw();
  expect((await above.find({ type: "Text", text: "│  Opus 5.5" }))?.text).toMatch(/40 % de 400k/);
});

test("without the breakdown it falls back to the model's window, not an earlier one", async ($, on) => {
  const w = world(on, { compactWindow: 200_000, tokens: 250_000 });
  await $.session.start(start);
  await $.session.measure({ context: { window: 1_000_000, tokens: 250_000, percent: 25 }, rateLimits: limits, changed: ["rateLimits", "context"] });
  w.failBreakdown();
  await $.turn.complete(answer);
  await w.clock.settle();
  const above = await $.ui.mount(band);
  expect((await above.find({ type: "Text", text: "│  Opus 5.5" }))?.text).toMatch(/25 % de 1M/);
});

test("a turn's requests each renew the cache countdown, with no measurement in between", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  const above = await $.ui.mount(band);
  const step = async (agentId?: string) => {
    for await (const _ of $.turn.step({ model: "claude-opus-5-5", effort: "high", agentId } as never)) void _;
    await above.redraw();
  };
  await w.clock.advance(2 * MIN);
  w.renewCache(NOW + 62 * MIN);
  await step();
  expect(await above.find({ text: "1 h 00" })).toBeDefined();
  await w.clock.advance(3 * MIN);
  w.renewCache(NOW + 65 * MIN);
  // A subagent has a cache of its own.
  await step("a1");
  expect(await above.find({ text: "57 min" })).toBeDefined();
  await step();
  expect(await above.find({ text: "1 h 00" })).toBeDefined();
});

for (const source of ["clear", "resume", "fork", "compact"] as const)
  test(`after ${source} the bar shows what the engine says now, not the figures it had`, async ($, on) => {
    const w = world(on);
    await $.session.start(start);
    await $.session.measure({ context: { window: 200_000, percent: 81 }, rateLimits: limits, cost: { usd: 1.84 }, changed: ["rateLimits", "cost", "context"] });
    await $.turn.complete(answer);
    const above = await $.ui.mount(band);
    expect(await above.find({ text: "81 %" })).toBeDefined();
    w.become({ model: "claude-haiku-5-5", usage: { context: { window: 200_000 }, rateLimits: limits, cost: { usd: 0.25 } } });
    await $.classic.SessionStart({ source } as never);
    await above.redraw();
    const row = (await above.find({ type: "Text", text: "│  Haiku 5.5" }))?.text ?? "";
    expect(row).toContain("gasto $0,25");
    expect(row).toContain("5 h ");
    expect(row).not.toMatch(/81 %|de 200k|caché/);
  });

test("a compaction announced before its summary is in place leaves no old context", async ($, on) => {
  const w = world(on);
  const old = { context: { window: 200_000, percent: 81 }, rateLimits: limits, cost: { usd: 1.84 } };
  await $.session.start(start);
  await $.session.measure({ ...old, changed: ["rateLimits", "cost", "context"] });
  await $.classic.SessionStart({ source: "compact" } as never);
  // The engine's own order: one more measurement with the old figures, then the summary.
  await $.session.measure({ ...old, changed: ["rateLimits"] });
  w.become({ usage: { ...old, context: { window: 200_000 } } });
  await w.clock.advance(1000);
  await w.clock.settle();
  expect(await (await $.ui.mount(band)).find({ text: "81 %" })).toBeUndefined();
});

test("a reading that fails keeps the figures", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await $.session.measure({ context: { window: 200_000, percent: 48 }, rateLimits: limits, cost: { usd: 1.84 }, changed: ["rateLimits", "cost", "context"] });
  w.failUsage();
  await $.turn.complete(answer);
  const row = (await (await $.ui.mount(band)).find({ type: "Text", text: "│  Opus 5.5" }))?.text ?? "";
  expect(row).toMatch(/gasto \$1,84 │.*48 % de 200k/);
});

test("before the first answer the frame is already there", async ($, on) => {
  const w = world(on);
  w.become({ usage: { context: { window: 200_000 }, rateLimits: [], cost: { usd: 0 } } });
  await $.session.start(start);
  const above = await $.ui.mount(band);
  expect((await above.find({ type: "Text", text: "╭─ SESIÓN" }))?.text).toMatch(/^╭─ SESIÓN ─+╮$/);
});

test("the pace of a window that has reset does not reach the next one", async ($, on) => {
  const w = world(on);
  const read = (percentUsed: number, end: number) =>
    $.session.measure({ context: { window: 200_000, percent: 48 }, rateLimits: [{ kind: "five_hour", percentUsed, resetsAt: new Date(end).toISOString() }], changed: ["rateLimits"] });
  await $.session.start(start);
  await read(10, NOW + 20 * MIN);
  // The next window, already fuller than the old one was.
  await w.clock.advance(25 * MIN);
  await read(60, NOW + 320 * MIN);
  expect(await (await $.ui.mount(band)).find({ text: /se llena/ })).toBeUndefined();
});

type Post = { url: string; headers: Record<string, string>; images: { n: number; image: { mime: string; data: string } }[] };
function agenticOs(on: On) {
  const posts: Post[] = [];
  const state = { ok: true };
  on("http.fetch", (_, e) => {
    posts.push({ url: e.url, headers: (e.init?.headers ?? {}) as Record<string, string>, images: JSON.parse(String(e.init?.body ?? "{}")).images });
    return { value: { status: state.ok ? 200 : 400, ok: state.ok, headers: {}, text: "{}" } };
  });
  return { posts, state };
}

test("inside Agentic OS the draft's images go there as bytes and the band names them", async ($, on) => {
  const { posts } = agenticOs(on);
  const w = world(on, { draft: "mira [Image #1] y [Image #2]", env: AOS });
  await $.session.start(start);
  await w.clock.advance(450);
  await w.clock.settle();
  expect(posts).toHaveLength(1);
  expect(posts[0]?.url).toBe("http://127.0.0.1:4317/api/terminals/t7/drafts");
  expect(posts[0]?.headers).toMatchObject({ origin: "http://127.0.0.1:4317", "x-aos-agent-id": "t7", "content-type": "application/json" });
  expect(posts[0]?.images).toEqual([1, 2].map((n) => ({ n, image: { mime: "image/png", data: PNG } })));
  const above = await $.ui.mount(band);
  expect(await above.find({ text: "▣ #1 #2 · a resolución completa en Agentic OS" })).toBeDefined();
  // A sent prompt clears the draft there too.
  w.type("");
  await w.clock.advance(250);
  await w.clock.settle();
  expect(posts.at(-1)?.images).toEqual([]);
  await above.redraw();
  expect(await above.find({ text: /▣/ })).toBeUndefined();
});

test("another session's image with the same number is sent, from its own folder", async ($, on) => {
  const { posts } = agenticOs(on);
  const w = world(on, { draft: "[Image #1]", env: AOS });
  await $.session.start(start);
  await w.clock.advance(250);
  await w.clock.settle();
  w.become({ session: "s2" });
  await w.clock.advance(250);
  await w.clock.settle();
  expect(posts).toHaveLength(2);
  expect(w.reads).toEqual(["/tmp/cc/proj/s1/images/1.png", "/tmp/cc/proj/s2/images/1.png"]);
});

test("an image Agentic OS refuses is retried, then said, and emptying the draft still clears the one it held", async ($, on) => {
  const { posts, state } = agenticOs(on);
  const w = world(on, { draft: "[Image #1]", env: AOS });
  await $.session.start(start);
  await w.clock.advance(250);
  await w.clock.settle();
  state.ok = false;
  w.type("[Image #2]");
  for (let i = 0; i < 10; i++) {
    await w.clock.advance(200);
    await w.clock.settle();
  }
  // Five tries and no more.
  expect(posts.slice(1).map((p) => p.images.map((i) => i.n))).toEqual([[2], [2], [2], [2], [2]]);
  const above = await $.ui.mount(band);
  expect(await above.find({ text: "▣ #2 · no ha llegado a Agentic OS" })).toBeDefined();
  // The clear is refused once, and tried again.
  const before = posts.length;
  w.type("");
  await w.clock.advance(200);
  await w.clock.settle();
  state.ok = true;
  await w.clock.advance(600);
  await w.clock.settle();
  expect(posts.slice(before).map((p) => p.images)).toEqual([[], []]);
  await above.redraw();
  expect(await above.find({ text: /▣/ })).toBeUndefined();
});

test("on Agentic OS's local model it reads the last answer's speed a moment after each answer", async ($, on) => {
  const asked: string[] = [];
  let text = JSON.stringify({ state: "ready", speed: { last: { genTps: 224.6 }, session: null } });
  on("http.fetch", (_, e) => {
    asked.push(e.url);
    return { value: { status: 200, ok: true, headers: {}, text } };
  });
  const w = world(on, { env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:4317/api/machines/win/ai" } });
  await $.session.start(start);
  await $.session.measure({ context: { window: 200_000, percent: 26 }, rateLimits: limits, changed: ["rateLimits", "context"] });
  expect(asked).toEqual([]);
  await $.turn.complete(answer);
  await w.clock.advance(1000);
  await w.clock.settle();
  expect(asked).toEqual(["http://127.0.0.1:4317/api/machines/win/ai"]);
  const above = await $.ui.mount(band);
  expect(await above.find({ text: /225 tok\/s/ })).toBeDefined();
  // Claude Code's estimate for a model that costs nothing is not shown.
  expect(await above.find({ text: /gasto|\$0,50/ })).toBeUndefined();
  // An answer the relay cannot measure leaves no figure, not the old one.
  text = "not json";
  await $.turn.complete(answer);
  await w.clock.advance(1000);
  await w.clock.settle();
  await above.redraw();
  expect(await above.find({ text: /tok\/s/ })).toBeUndefined();
});

test("two answers close together: the later read sets the speed, even when the earlier one lands last", async ($, on) => {
  const speed = (genTps: number) => JSON.stringify({ state: "ready", speed: { last: { genTps }, session: null } });
  let release: (text: string) => void = () => {};
  let calls = 0;
  on("http.fetch", async () => {
    calls++;
    const text = calls === 1 ? await new Promise<string>((r) => (release = r)) : speed(99);
    return { value: { status: 200, ok: true, headers: {}, text } };
  });
  const w = world(on, { env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:4317/api/machines/win/ai" } });
  await $.session.start(start);
  await $.turn.complete(answer);
  await w.clock.advance(1000); // the first read starts and hangs
  await $.turn.complete(answer);
  await w.clock.advance(1000); // the second read answers 99
  await w.clock.settle();
  release(speed(10)); // the first read lands after it, inside its own time limit
  await w.clock.settle();
  expect(calls).toBe(2);
  const above = await $.ui.mount(band);
  expect(await above.find({ text: /99 tok\/s/ })).toBeDefined();
  expect(await above.find({ text: /\b10 tok\/s/ })).toBeUndefined();
});

test("a cloud base URL is never asked for a speed", async ($, on) => {
  let calls = 0;
  on("http.fetch", () => {
    calls++;
    return { value: { status: 200, ok: true, headers: {}, text: "{}" } };
  });
  const w = world(on, { env: { ANTHROPIC_BASE_URL: "https://api.anthropic.com" } });
  await $.session.start(start);
  await $.turn.complete(answer);
  await w.clock.advance(1000);
  await w.clock.settle();
  expect(calls).toBe(0);
  expect(await (await $.ui.mount(band)).find({ text: /gasto \$0,50/ })).toBeDefined();
});

test("an AOS_URL that is not a loopback origin sends nothing", async ($, on) => {
  let calls = 0;
  on("http.fetch", () => {
    calls++;
    return { value: { status: 200, ok: true, headers: {}, text: "{}" } };
  });
  const w = world(on, { draft: "[Image #1]", env: { AOS_URL: "http://evil.example/", AOS_AGENT_ID: "t7" } });
  await $.session.start(start);
  await w.clock.advance(250);
  await w.clock.settle();
  expect(calls).toBe(0);
  expect(w.polls()).toBe(0);
});

test("the agents running now are counted on the bar, and leave it when they stop", async ($, on) => {
  const w = world(on, { agents: ["running", "completed", "waiting", "failed", "idle"] });
  await $.session.start(start);
  await $.session.measure({ context: { window: 200_000, percent: 26 }, rateLimits: limits, changed: ["rateLimits", "context"] });
  await $.turn.complete(answer);
  await w.clock.settle();
  const above = await $.ui.mount(band);
  // Without the workboard mod there is no plan or quality signal: the agents alone join the row.
  expect((await above.find({ type: "Text", text: "│  Opus 5.5" }))?.text).toMatch(/ │ 2 agentes +│ ██▋        26 % de 200k │ 5 h /);
  expect((await above.find({ type: "Text", text: /^2 agentes$/ }))?.props.color).toBe("autoAccept");
  w.agents.splice(0);
  await w.clock.advance(1000);
  await w.clock.settle();
  expect(await above.find({ text: /agente/ })).toBeUndefined();
});

test("the context names the fixed part of the session by letter, read with the window after each answer", async ($, on) => {
  const categories = [
    { name: "System prompt", tokens: 5_000, kind: "used" },
    { name: "System tools", tokens: 20_000, kind: "used" },
    { name: "Memory files", tokens: 6_000, kind: "used" },
    { name: "Messages", tokens: 119_000, kind: "used" },
    { name: "Free space", tokens: 150_000, kind: "free" },
  ];
  const w = world(on, { compactWindow: 300_000, tokens: 150_000, categories });
  await $.session.start(start);
  await $.session.measure({ context: { window: 1_000_000, tokens: 150_000, percent: 15 }, rateLimits: limits, changed: ["rateLimits", "context"] });
  await $.turn.complete(answer);
  await w.clock.settle();
  const above = await $.ui.mount(band);
  expect((await above.find({ type: "Text", text: "│  Opus 5.5" }))?.text).toMatch(/50 % de 300k · S 5k H 20k M 6k /);
  // 31k of 300k is one cell of the ten, drawn grey before the conversation's four.
  expect((await above.find({ type: "Text", text: /^█$/ }))?.props.color).toBe("inactive");
  expect((await above.find({ type: "Text", text: /^████$/ }))?.props.color).toBe("warning");
  // A breakdown that fails takes the letters with it.
  w.failBreakdown();
  await $.turn.complete(answer);
  await w.clock.settle();
  expect((await (await $.ui.mount(band)).find({ type: "Text", text: "│  Opus 5.5" }))?.text).not.toContain("S 5k");
});
