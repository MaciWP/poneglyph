import type { EngineInterface, Register } from "claude-code";
import {
  addSample,
  aiBase,
  asWork,
  bar,
  effectiveContext,
  figures,
  FIVE_HOUR,
  fixedParts,
  framed,
  fullAt,
  imageNumbers,
  lastSpeed,
  live,
  row,
  usageFile,
  type Fixed,
  type Limit,
  type Run,
  type Sample,
  type Work,
} from "./core.ts";

// Pasting an image raises no prompt.edit (the tag shows up on the next keystroke), so the
// draft is polled, as claude-image-view (MIT, jarrodwatts) found.
const POLL_MS = 200;
const TICK_MS = 1000;
// A stuck Agentic OS never holds the draft poll for longer.
const POST_MS = 8000;
// Agentic OS reads the engine's counters 250 ms after the answer ends; the HUD asks after that.
const SPEED_WAIT_MS = 1000;
const SPEED_MS = 2000;
// How long the engine takes, at most, to install a compaction's summary after announcing it.
const COMPACT_WAIT_MS = 1000;
// A draft Agentic OS does not take (the paste still being written, a refusal) is given up on
// after this many polls.
const MAX_MISSES = 5;

// Inside an Agentic OS terminal: where to send the draft's images and which terminal this is.
type Aos = { origin: string; id: string };

let model: string | undefined;
let effort: string | number | undefined;
let context: number | undefined;
let contextWindow: number | undefined;
let compactWindow: number | undefined;
let contextFixed: Fixed | undefined;
let limits: Limit[] = [];
let costUsd: number | undefined;
let tokensPerSecond: number | undefined;
// Agentic OS's relay to its local engine; there Claude Code prices a model that costs nothing,
// so the bar drops the cost.
let ai: string | undefined;
let samples: Sample[] = [];
// When the 5-hour window the samples belong to resets.
let samplesEnd = 0;
// The work in hand, read each tick: the workboard mod's summary and the agents running now.
let work: Work | undefined;
let agents = 0;
let cacheExpiresAt: number | undefined;
let shownKey = "";
let polling = false;
let tmpDir: string | undefined;
// Interactive session only; the timers are set once, on the first start.
let active = false;
let timers = false;
let aos: Aos | undefined;
// The draft Agentic OS last confirmed, as its session and image numbers ("" for no image);
// undefined when the last send failed, so nobody knows what it holds.
let held: string | undefined = "";
// The draft being sent and how many times it failed.
let sending = "";
let misses = 0;
// The images the band names under the bar, and whether Agentic OS has them.
let draft: { numbers: number[]; isSent: boolean } | undefined;

// AOS_URL and AOS_AGENT_ID are set by Agentic OS for the terminals it runs; only a loopback
// origin is taken, as workboard does.
async function findAos($: EngineInterface): Promise<Aos | undefined> {
  const [url, id] = [await $.env.get("AOS_URL"), await $.env.get("AOS_AGENT_ID")];
  if (!url || !id) return undefined;
  try {
    const u = new URL(url);
    const loopback = ["127.0.0.1", "localhost", "agentic-os.localhost", "[::1]"].includes(u.hostname);
    if (u.protocol !== "http:" || !loopback || u.username || u.password || u.pathname !== "/" || u.search || u.hash) return undefined;
    return { origin: u.origin, id };
  } catch {
    return undefined;
  }
}

// Agentic OS draws the draft's images at full resolution beside the terminal, which Claude Code
// cannot do in xterm.js. The bytes go, never a path. True when it took them.
async function sendDraft($: EngineInterface, target: Aos, dir: string | undefined, numbers: number[]): Promise<boolean> {
  try {
    const images = [];
    for (const n of numbers) {
      const src = `${dir}/${n}.png`;
      if (!dir || !(await $.fs.exists(src))) return false;
      images.push({ n, image: { mime: "image/png", data: (await $.fs.read(src, { as: "bytes" })).base64 } });
    }
    // The host's fetch takes no AbortSignal, so the wait is raced against a timer.
    const response = await Promise.race([
      $.http.fetch(`${target.origin}/api/terminals/${encodeURIComponent(target.id)}/drafts`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: target.origin, "x-aos-agent-id": target.id },
        body: JSON.stringify({ images }),
      }),
      $.clock.sleep(POST_MS).then(() => null),
    ]);
    return !!response?.ok;
  } catch {
    return false;
  }
}

async function snapshot($: EngineInterface) {
  const now = await $.clock.now();
  const five = live(limits, now).find((l) => l.kind === FIVE_HOUR);
  return { now, snap: { model, effort, context, contextWindow, contextFixed, limits, costUsd: ai ? undefined : costUsd, tokensPerSecond, cacheExpiresAt, fullAt: fullAt(samples, five, now), work, agents } };
}

// The local engine's speed after an answer, from Agentic OS. A refusal or no answer in time
// leaves no figure rather than an old one.
// Two answers close together start two reads; only the latest one may set the figure.
let speedRead = 0;
async function readSpeed($: EngineInterface) {
  if (!ai) return;
  const mine = ++speedRead;
  let speed: number | undefined;
  try {
    const response = await Promise.race([
      $.http.fetch(ai, { headers: { origin: new URL(ai).origin } }),
      $.clock.sleep(SPEED_MS).then(() => null),
    ]);
    speed = response?.ok ? lastSpeed(JSON.parse(response.text)) : undefined;
  } catch {
    speed = undefined;
  }
  if (mine === speedRead) tokensPerSecond = speed;
}

// The plan and the quality signals are the workboard mod's, asked in process; without that mod
// `$.workboard` is not there and the bar draws as it always did. The agents are the engine's.
// An agent still at work: one held on its own background command counts, one idle between
// turns or ended does not.
const LIVE = new Set(["pending", "running", "waiting"]);
async function readWork($: EngineInterface) {
  try {
    // @ts-expect-error workboard's noun, typed only where that plugin is a dependency
    work = asWork(await $.workboard.summary({ now: await $.clock.now() }));
  } catch {
    work = undefined;
  }
  agents = await $.agent.list().then(
    (list) => list.filter((a) => LIVE.has(a.status)).length,
    () => 0,
  );
}

// The status line's figures and the compaction window (`rawMaxTokens`), read at start, on a model
// switch, after each answer (`/autocompact` changes it) and after `/clear` and the like. The
// summary breakdown is a local estimate; when it cannot be read the bar falls back to the
// model's window, and when nothing can be read it keeps its figures.
async function refresh($: EngineInterface) {
  const u = await $.session
    .usage({ breakdown: "summary" })
    .catch(() => $.session.usage())
    .catch(() => undefined);
  if (!u) return;
  compactWindow = u.context.breakdown?.rawMaxTokens;
  contextFixed = fixedParts(u.context.breakdown?.categories);
  measure(u);
}

// Redraw only when something the person sees changed.
async function tick($: EngineInterface) {
  await readWork($);
  const { now, snap } = await snapshot($);
  const key = JSON.stringify(bar(snap, now));
  if (key === shownKey) return;
  shownKey = key;
  $.ui.invalidate("ui.render");
}

type Usage = { context: { tokens?: number; percent?: number; window?: number }; rateLimits: Limit[]; cost?: { usd: number }; promptCache?: { expiresAt?: number } };
// Every reading is whole, so a figure it leaves out is gone: the context has none from a
// `/clear` or a compaction to the next answer.
function measure(u: Usage) {
  const c = effectiveContext(u.context, compactWindow);
  [context, contextWindow] = c.percent === undefined ? [] : [c.percent, c.window];
  limits = u.rateLimits;
  costUsd = u.cost?.usd;
  cacheExpiresAt = u.promptCache?.expiresAt;
}

// Claude Code caches each paste as <tmp>/<project>/<session>/images/<n>.png; the project
// folder is named after a directory that may have moved, so find it by the session id.
async function findImages($: EngineInterface, session: string): Promise<string | undefined> {
  tmpDir ??= (await $.env.get("CLAUDE_CODE_TMPDIR")) ?? `/tmp/claude-${(await $.process.run(["id", "-u"])).stdout.trim()}`;
  for (const entry of await $.fs.list(tmpDir).catch(() => [])) {
    const dir = `${tmpDir}/${entry.name}/${session}/images`;
    if (entry.kind === "dir" && (await $.fs.exists(dir))) return dir;
  }
  return undefined;
}

async function poll($: EngineInterface) {
  if (polling || !aos) return;
  polling = true;
  try {
    const numbers = imageNumbers((await $.prompt.read()).text);
    const session = numbers.length ? await $.session.id() : "";
    // Two sessions of one terminal both start at #1, so the numbers alone do not name a draft.
    const key = numbers.length ? `${session} ${numbers.join(",")}` : "";
    if (key === held) return;
    if (key !== sending) [sending, misses] = [key, 0];
    if (misses >= MAX_MISSES) return;
    const isSent = await sendDraft($, aos, numbers.length ? await findImages($, session) : undefined, numbers);
    held = isSent ? key : undefined;
    if (!isSent && ++misses < MAX_MISSES && numbers.length) return;
    draft = numbers.length ? { numbers, isSent } : undefined;
    $.ui.invalidate("ui.render");
  } finally {
    polling = false;
  }
}

async function writeUsage($: EngineInterface) {
  const data = usageFile(live(limits, await $.clock.now()));
  const home = await $.env.get("HOME");
  if (data && home) await $.fs.write(`${home}/.cache/poneglyph/usage.json`, JSON.stringify(data)).catch(() => {});
}

// The bar draws on the terminal and on the desktop app, which starts the session with no surface
// and joins it later. Pasted images are read from the terminal's own draft and go to Agentic OS,
// so only a terminal inside it polls.
let polls = false;
async function activate($: EngineInterface, terminal: boolean) {
  if (!active) {
    active = true;
    [shownKey, held, sending, misses] = ["", "", "", 0];
    [draft, tmpDir] = [undefined, undefined];
    [work, agents] = [undefined, 0];
    model = await $.session.model();
    aos = await findAos($);
    [ai, tokensPerSecond] = [aiBase(await $.env.get("ANTHROPIC_BASE_URL")), undefined];
    [compactWindow, contextFixed] = [undefined, undefined];
    await refresh($);
  }
  if (!timers) {
    timers = true;
    $.clock.every(TICK_MS, () => tick($).catch(() => {}));
  }
  if (terminal && aos && !polls) {
    polls = true;
    $.clock.every(POLL_MS, () => poll($).catch(() => {}));
  }
}

export const register: Register = (on) => {
  on("session.start", async ($, e, next) => {
    const r = await next(e);
    active = false;
    if (e.isInteractive && e.surface === "terminal") await activate($, true);
    return r;
  });

  on("session.attach", { surface: "desktop" }, async ($, e, next) => {
    const r = await next(e);
    await activate($, false);
    return r;
  });

  on("session.measure", async ($, e, next) => {
    const r = await next(e);
    if (!active) return r;
    measure(e);
    // Written on every reading, moved or not: Agentic OS dates the figures by the file's mtime.
    if (e.rateLimits.length) {
      const now = await $.clock.now();
      const five = limits.find((l) => l.kind === FIVE_HOUR);
      // The pace of a window that has reset says nothing of the next one.
      if (samplesEnd <= now) samples = [];
      if (five) {
        samplesEnd = five.resetsAt ? Date.parse(five.resetsAt) : Number.POSITIVE_INFINITY;
        samples = addSample(samples, { at: now, percent: five.percentUsed });
      }
      await writeUsage($);
    }
    await tick($);
    return r;
  });

  on("turn.step", async function* ($, e, next) {
    if (!e.agentId) {
      const switched = model !== undefined && e.model !== model;
      model = e.model;
      effort = e.effort;
      if (switched && active) await refresh($);
    }
    const r = yield* next(e);
    // Each request renews the cache, and `session.measure` only comes when the turn ends.
    if (!e.agentId && active) {
      const u = await $.session.usage().catch(() => undefined);
      if (u) cacheExpiresAt = u.promptCache?.expiresAt;
    }
    return r;
  });

  // `session.start` does not fire on these, and each leaves the figures of another conversation.
  on("classic.SessionStart", { source: ["clear", "resume", "fork", "compact"] }, async ($, e, next) => {
    const r = await next(e);
    if (!active) return r;
    model = await $.session.model();
    tokensPerSecond = undefined;
    await refresh($);
    await tick($);
    // A compaction comes here before its summary is installed, and the engine then measures once
    // more with the old context: read it again when it has settled.
    if (e.source === "compact")
      void $.clock
        .sleep(COMPACT_WAIT_MS)
        .then(() => refresh($))
        .then(() => tick($))
        .catch(() => {});
    return r;
  });

  on("turn.complete", async ($, e, next) => {
    const r = await next(e);
    if (e.agentId || !active) return r;
    await refresh($);
    await tick($);
    // Not awaited: the figure lands a moment later, the turn does not wait for it.
    if (ai)
      void $.clock
        .sleep(SPEED_WAIT_MS)
        .then(() => readSpeed($))
        .then(() => tick($))
        .catch(() => {});
    return r;
  });

  on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
    const theirs = await next(e);
    if (!active || e.props.hasSurvey) return theirs;
    const { now, snap } = await snapshot($);
    const segs = bar(snap, now);
    const isTerminal = e.surface === "terminal";
    const shown = isTerminal ? draft : undefined;
    if (!segs.length && !shown) return theirs;
    const { Box, Text } = $.ui.resolve(e);
    const styled = (r: Run) =>
      r.style === "pill"
        ? Text({ backgroundColor: "suggestion", color: "inverseText", weight: "semibold", children: [r.text] })
        : r.style === "border"
          ? Text({ color: "suggestion", children: [r.text] })
          : r.style === "label"
            ? Text({ color: "inactive", children: [r.text] })
            : r.style === "gauge" || r.style === "track"
              ? Text({ color: r.tone ?? "inactive", backgroundColor: "subtle", children: [r.text] })
              : Text({ color: r.tone, weight: r.style === "value" ? "semibold" : "regular", dimColor: r.style === "dim", children: [r.text] });
    const line = (runs: Run[]) => Text({ wrap: "truncate-end", tabular: true, children: runs.map(styled) });
    const ours = [];
    if (segs.length && isTerminal) ours.push(...(framed(segs, e.props.bodyColumns) ?? [row(segs)]).filter((runs) => runs.length).map(line));
    // Box-drawing needs a cell grid: elsewhere each figure is a box that wraps whole, never cut.
    else if (segs.length) {
      const share = (percent: number, backgroundColor: string) => Box({ width: `${percent}%`, height: 1, backgroundColor });
      ours.push(
        Box({
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          columnGap: 2,
          rowGap: "xs",
          borderStyle: "round",
          borderColor: "subtle",
          paddingX: 1,
          children: figures(segs).map((f) =>
            Box({
              flexDirection: "row",
              alignItems: "center",
              columnGap: 1,
              children: [
                ...(f.label.length ? [line(f.label)] : []),
                ...(f.gauge ? [Box({ flexDirection: "row", width: 8, height: 1, backgroundColor: "subtle", overflow: "hidden", children: [share(f.gauge.base, "inactive"), share(f.gauge.used, f.gauge.tone ?? "inactive")] })] : []),
                line(f.value),
              ],
            }),
          ),
        }),
      );
    }
    if (shown)
      ours.push(
        Text({
          wrap: "truncate-end",
          children: [
            Text({ color: shown.isSent ? "suggestion" : "warning", children: ["▣ "] }),
            Text({ color: shown.isSent ? "suggestion" : "warning", weight: "semibold", children: [shown.numbers.map((n) => `#${n}`).join(" ")] }),
            Text({ dimColor: true, children: [shown.isSent ? " · a resolución completa en Agentic OS" : ` · no ${shown.numbers.length > 1 ? "han" : "ha"} llegado a Agentic OS`] }),
          ],
        }),
      );
    return Box({ flexDirection: "column", children: [theirs, ...ours] });
  });
};
