import { test, expect, mock } from "claude-code/testing";
import type { On } from "claude-code";

const start = { cwd: "/work/project", surface: "terminal" as const, isInteractive: true };
const viewport = { columns: 100, rows: 40, isFullscreen: true };

// `env` turns the session into a project: its git lists one `judge.ts` and two `spec.md`, and only
// `src/a.ts` exists as written.
function world(on: On, env?: Record<string, string>) {
  const clock = mock.clock(on, { now: Date.parse("2026-10-11T10:00:00Z") });
  mock.env(on, { HOME: "/home/me", ...env });
  on("session.cwd", () => ({ value: "/work/project" }));
  on("session.root", () => ({ value: "/work/project" }));
  const runs: string[][] = [];
  on("session.start", (_, e) => ({ cwd: e.cwd }));
  on("fs.stat", (_, e) => {
    if (env && e.path !== "/work/project/src/a.ts") throw new Error("ENOENT");
    return { value: { kind: "file", size: 1000, mtimeMs: 0, isLink: false } };
  });
  on("process.run", (_, e) => {
    runs.push([...e.argv]);
    const stdout = "deep/judge.ts\0x/spec.md\0y/spec.md\0";
    return { value: { exitCode: 0, stdout, stderr: "", isStdoutTruncated: false, isStderrTruncated: false } };
  });
  on("turn.start", (_, e) => ({ turnId: e.turnId }));
  on("turn.complete", (_, e) => ({ text: e.answer }));
  // The engine's own drawing; for a reply it drops the ROBIN line the way robin does when it
  // boxes it, standing in for any mod after vista.
  on("ui.render", ($, e) => {
    const { Text } = $.ui.resolve(e);
    if (e.component !== "AssistantMessage") return Text({ children: `Original ${e.component}` });
    const text = e.props.text.replace(/\n?ROBIN:.*$/, "");
    return Text({ children: `${e.props.isFirstOfReply ? "⏺ " : ""}MD:${text}` });
  });
  return { clock, runs };
}

function reply(id: string, text: string, extra: object = {}) {
  return {
    plugin: "vista",
    surface: "terminal" as const,
    component: "AssistantMessage" as const,
    requestId: id,
    viewport,
    props: { text, isFirstOfReply: true, onScreen: null, ...extra },
  } as never;
}
const answer = { answer: "ok", durationMs: 1, isAborted: false, turnId: "t1", reason: "answer" as const };
const withTable = "Antes:\n\n| Base | Precio |\n|---|---|\n| SQLite | gratis |\n\nDespués.\nROBIN: hecho";

test("a reply with a table gets vista's table, and the text around it stays the engine's", async ($, on) => {
  world(on);
  await $.session.start(start);
  const plainReply = await $.ui.mount(reply("m0", "Solo texto."));
  expect(await plainReply.find({ type: "Text", text: "⏺ MD:Solo texto." })).toBeDefined();
  const m = await $.ui.mount(reply("m1", withTable));
  // The first piece keeps the bullet; the last one still loses ROBIN downstream.
  expect((await m.find({ type: "Text", text: "⏺ MD:Antes:" }))?.text).toBe("⏺ MD:Antes:");
  expect((await m.find({ type: "Text", text: "Base" }))?.text).toBe("Base");
  expect((await m.find({ type: "Text", text: "SQLite" }))?.text).toBe("SQLite");
  expect((await m.find({ type: "Text", text: "gratis" }))?.text).toBe("gratis");
  expect((await m.find({ type: "Text", text: "MD:Después." }))?.text).toBe("MD:Después.");
  expect(await m.find({ type: "Text", text: "ROBIN: hecho" })).toBeUndefined();
  // The row label is semibold body text, not the faint grey that made it hard to read.
  expect((await m.find({ type: "Text", text: "SQLite" }))?.props).toMatchObject({ weight: "semibold" });
  expect((await m.find({ type: "Text", text: "SQLite" }))?.props.color).toBeUndefined();
});

test("a table of prose becomes a list: an accent bar per row, the label over its text", async ($, on) => {
  world(on);
  await $.session.start(start);
  const long = "Lo que se gana es cuota del plan y paralelismo, no dinero, porque los subagentes son el uno por ciento del gasto total del mes";
  const md = `| Hallazgo | Consecuencia |\n|---|---|\n| Delegar ahora muy poco | ${long} |\n| FILE_ROOTS falla en Windows | Deniega toda lectura |`;
  const m = await $.ui.mount(reply("p1", md));
  // Only the first column's name heads the list; no rule, no "A · B" title.
  expect((await m.find({ type: "Text", text: "Hallazgo" }))?.props).toMatchObject({ weight: "semibold", color: "suggestion" });
  expect(await m.find({ text: "Hallazgo · Consecuencia" })).toBeUndefined();
  expect(await m.find({ text: /^─+$/ })).toBeUndefined();
  expect((await m.find({ type: "Text", text: "Delegar ahora muy poco" }))?.props).toMatchObject({ weight: "semibold" });
  expect((await m.find({ type: "Text", text: long }))?.props).toMatchObject({ wrap: "wrap" });
  // One value needs no name: the row's label says what it is.
  expect(await m.find({ text: "Consecuencia" })).toBeUndefined();
  // The bar runs the whole row: the label's line plus the two lines the long text wraps to.
  const bars = (await m.findAll({ type: "Text", text: /^▌(\n▌)*$/ })).map((t) => t.text.split("\n").length);
  expect(bars).toEqual([3, 2]);
});

test("a cell or label with a link is drawn as markdown so it opens; a long URL makes a list", async ($, on) => {
  world(on);
  await $.session.start(start);
  const md = "| Fuente | Enlace |\n|---|---|\n| [Docs](https://example.com/docs) | **ver** https://example.com |\n| Local | gratis |";
  const grid = await $.ui.mount(reply("l1", md));
  expect(await grid.find({ type: "Markdown", text: "[Docs](https://example.com/docs)" })).toBeDefined();
  expect(await grid.find({ type: "Markdown", text: "**ver** https://example.com" })).toBeDefined();
  // Cells without a link stay as they were: the label semibold, the value plain text, in a grid.
  expect((await grid.find({ type: "Text", text: "Local" }))?.props).toMatchObject({ weight: "semibold" });
  expect(await grid.find({ type: "Text", text: "gratis" })).toBeDefined();
  expect(await grid.find({ type: "Text", text: /^▌/ })).toBeUndefined();
  // Measured in its raw markdown, a short text over a long URL cannot fit one line: a list.
  const url = `https://example.com/${"x".repeat(120)}`;
  const list = await $.ui.mount(reply("l2", `| Fuente | Enlace |\n|---|---|\n| Docs | [aquí](${url}) |`));
  expect(await list.find({ type: "Markdown", text: `[aquí](${url})` })).toBeDefined();
  expect((await list.findAll({ type: "Text", text: /^▌/ })).length).toBe(1);
  // Its bar counts the link's text, as a terminal with hyperlinks draws it: label and value, 2 rows.
  expect((await list.find({ type: "Text", text: /^▌/ }))?.text.split("\n")).toHaveLength(2);
  // A column name with a link stays one row: Markdown wraps, so a one-row box clips it.
  const head = await $.ui.mount(reply("l3", "| Fuente | [Enlace](https://example.com) |\n|---|---|\n| Docs | gratis |"));
  expect(await head.find({ type: "Markdown", text: "[Enlace](https://example.com)" })).toBeDefined();
  const clipped = (await head.findAll({ type: "Box" })).filter((b) => (b.props as { height?: number; overflow?: string }).height === 1 && (b.props as { overflow?: string }).overflow === "hidden");
  expect(clipped).toHaveLength(1);
});

test("with several values each one is named at the same width, and long one-line cells still make a list", async ($, on) => {
  world(on);
  await $.session.start(start);
  const wide = "x ".repeat(75).trim();
  const md = `| Cambio | Qué notarás | Por qué |\n|---|---|---|\n| Imágenes | ${wide} | Nada tapa un terminal |`;
  const m = await $.ui.mount({ ...(reply("p2", md) as object), viewport: { ...viewport, columns: 200 } } as never);
  const keys = await Promise.all(["Qué notarás", "Por qué"].map((text) => m.find({ type: "Text", text })));
  for (const k of keys) expect(k?.props).toMatchObject({ color: "inactive" });
  // Both names sit in boxes as wide as the longest name plus two, so the values line up.
  const named = (await m.findAll({ type: "Box" })).filter((b) => (b.props as { width?: number }).width === "Qué notarás".length + 2);
  expect(named.length).toBe(2);
  // Capped at 100 columns, the 150-character cell wraps, so the table is a list, not a grid.
  expect((await m.findAll({ type: "Text", text: /^▌/ })).length).toBe(1);
});

test("while a turn runs a new reply stays native, and turns into vista's once it ends", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  const old = await $.ui.mount(reply("m1", withTable));
  await $.turn.start({ text: "Otra", turnId: "t1" });
  const live = await $.ui.mount(reply("m2", withTable));
  expect(await live.find({ type: "Text", text: "⏺ MD:Antes:\n\n| Base | Precio |\n|---|---|\n| SQLite | gratis |\n\nDespués." })).toBeDefined();
  // An earlier reply keeps vista's drawing through the new turn.
  await old.redraw();
  expect((await old.find({ type: "Text", text: "Base" }))?.text).toBe("Base");
  await $.turn.complete(answer);
  await w.clock.settle();
  await live.redraw();
  expect((await live.find({ type: "Text", text: "Base" }))?.text).toBe("Base");
});

const judge = "[judge.ts:7](file:///work/project/deep/judge.ts#L7)";

test("paths a reply names become links once found; missing and ambiguous ones stay code", async ($, on) => {
  const w = world(on, { FORCE_HYPERLINK: "1" });
  await $.session.start(start);
  const m = await $.ui.mount(reply("k1", "Mira `src/a.ts:46`, `judge.ts:7`, `spec.md` y `origin/main`."));
  await w.clock.settle();
  await m.redraw();
  expect((await m.find({ type: "Text", text: "MD:Mira" }))?.text).toBe(`⏺ MD:Mira [src/a.ts:46](file:///work/project/src/a.ts#L46), ${judge}, \`spec.md\` y \`origin/main\`.`);
  expect(w.runs).toHaveLength(1);
  expect(w.runs[0]).toContain(":(glob)**/judge.ts");
  // Known answers are not asked again.
  await m.redraw();
  expect(w.runs).toHaveLength(1);
});

test("a resumed conversation, drawn before the session starts, is drawn again with its links", async ($, on) => {
  const w = world(on, { FORCE_HYPERLINK: "1" });
  let asked = 0;
  on("ui.invalidate", () => {
    asked++;
    return { value: undefined };
  });
  const m = await $.ui.mount(reply("r1", "Mira `judge.ts:7`."));
  await $.session.start(start);
  expect(asked).toBe(1);
  await m.redraw();
  await w.clock.settle();
  await m.redraw();
  expect((await m.find({ type: "Text", text: "MD:Mira" }))?.text).toBe(`⏺ MD:Mira ${judge}.`);
});

test("a table with a linked path stays a grid: its long address is not measured", async ($, on) => {
  const w = world(on, { FORCE_HYPERLINK: "1" });
  await $.session.start(start);
  const m = await $.ui.mount(reply("k2", "| Fichero | Estado |\n|---|---|\n| `judge.ts:7` | bien |"));
  await w.clock.settle();
  await m.redraw();
  expect(await m.find({ type: "Markdown", text: judge })).toBeDefined();
  expect(await m.find({ type: "Text", text: /^▌/ })).toBeUndefined();
});

test("a terminal without hyperlinks keeps the reply as written and looks nothing up", async ($, on) => {
  const w = world(on, { TERM_PROGRAM: "Apple_Terminal", TERM: "xterm-256color" });
  await $.session.start(start);
  const m = await $.ui.mount(reply("k3", "Mira `judge.ts:7`."));
  await w.clock.settle();
  await m.redraw();
  expect((await m.find({ type: "Text", text: "MD:Mira" }))?.text).toBe("⏺ MD:Mira `judge.ts:7`.");
  expect(w.runs).toHaveLength(0);
});

test("a reply that opens with a table keeps the bullet; the desktop draws no gutter", async ($, on) => {
  world(on);
  await $.session.start(start);
  const table = "| Base | Precio |\n|---|---|\n| SQLite | gratis |";
  const terminal = await $.ui.mount(reply("o1", table));
  expect((await terminal.find({ type: "Text", text: "⏺" }))?.text).toBe("⏺");
  const desktop = await $.ui.mount({ ...(reply("o2", table) as object), surface: "desktop" } as never);
  expect(await desktop.find({ type: "Text", text: "SQLite" })).toBeDefined();
  expect(await desktop.find({ type: "Text", text: "⏺" })).toBeUndefined();
  const summary = await $.ui.mount(reply("o3", table, { isSummary: true }));
  expect((await summary.find({ type: "Text", text: "⏺ MD:" }))?.text).toBe(`⏺ MD:${table}`);
});
