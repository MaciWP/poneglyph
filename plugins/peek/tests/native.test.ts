import type { On } from "claude-code";
import { type Engine, expect, mock, test } from "claude-code/testing";

const LINK = "[a.ts:3](file:///repo/a.ts#L3)";
const viewport = { columns: 60, rows: 40, isFullscreen: true };
const FILES: Record<string, string> = { "/repo/a.ts": "one\ntwo\nthree", "/repo/.env": "KEY=hunter2", "/repo/k.txt": "-----BEGIN PRIVATE KEY-----", "/repo/a b.txt": "x", "/repo/run.command": "x", "/repo/tool.ts": "x", "/other/b.ts": "x", "/repo/key.odt": "" };

function world(on: On, { env = {} as Record<string, string>, system = "Darwin", stays = false } = {}) {
  const clock = mock.clock(on, { now: 0 });
  mock.env(on, { TMPDIR: "/tmp/", ...env });
  const ran: string[][] = [];
  const windows: Record<string, string>[] = [];
  on("session.start", (_, e) => ({ cwd: e.cwd }));
  on("process.run", (_, e) => {
    ran.push([...e.argv]);
    // tool.ts has the execute bit; key.odt holds a key only textutil can read.
    const exitCode = e.argv[0] === "/bin/test" && !e.argv[2]!.endsWith("tool.ts") ? 1 : 0;
    const said = e.argv[0] === "/usr/bin/textutil" && e.argv.includes("-stdout") ? "-----BEGIN PRIVATE KEY-----" : "";
    return { value: { exitCode, stdout: e.argv[0] === "uname" ? system : said, stderr: "", isStdoutTruncated: false, isStderrTruncated: false } };
  });
  on("process.spawn", async function* (_, e) {
    windows.push({ ...e.env } as Record<string, string>);
    yield { stream: "stdout" as const, text: "shown\n" };
    if (stays) await clock.sleep(60_000);
    return { value: { exitCode: 0, signal: null } } as never;
  });
  on("fs.stat", (_, e) => (e.path in FILES ? { value: { kind: "file" as const, size: 10, mtimeMs: 0, isLink: false, realPath: e.path } } : { deny: "missing" }));
  on("fs.read", (_, e) => ({ value: FILES[e.path] ?? "" }));
  on("ui.render", ($, e) => {
    const { Markdown } = $.ui.resolve(e);
    return Markdown({ text: `ENGINE:${(e.props as { text: string }).text}` });
  });
  return { clock, ran, windows };
}

const start = ($: Engine) => $.session.start({ cwd: "/repo", surface: "terminal", isInteractive: true });
const reply = ($: Engine, text: string, isFullscreen = true, isFirstOfReply = true) =>
  $.ui.mount({ plugin: "peek", surface: "terminal", component: "AssistantMessage", requestId: "m1", props: { text, isFirstOfReply }, viewport: { ...viewport, isFullscreen } });

test("a paragraph and a list with a file link are drawn here; the rest stays Markdown", async ($, on) => {
  world(on);
  await start($);
  const ui = await reply($, `Look at ${LINK} now.\n\n## Title\n\n- one ${LINK}\n- two`);
  const clients = await ui.findAll({ type: "Client" });
  expect(clients).toHaveLength(2);
  expect(await ui.find({ type: "Markdown", text: "## Title" })).toBeDefined();
  expect(await ui.find({ text: "ENGINE:" })).toBeUndefined();
  expect(await ui.find({ text: "⏺" })).toBeDefined();
  // vista indents the pieces after a table itself.
  await ui.unmount();
  expect(await (await reply($, LINK, true, false)).find({ text: "⏺" })).toBeUndefined();
});

for (const [name, options, isFullscreen] of [
  ["inside Agentic OS", { env: { AOS_TERMINAL_RUN: "1" } }, true],
  ["over SSH", { env: { SSH_TTY: "/dev/x" } }, true],
  ["off macOS", { system: "Linux" }, true],
  ["outside fullscreen", {}, false],
] as const)
  test(`${name} the reply is Claude Code's`, async ($, on) => {
    world(on, options);
    await start($);
    expect(await (await reply($, LINK, isFullscreen)).find({ text: "ENGINE:" })).toBeDefined();
  });

const rest = async (ui: Awaited<ReturnType<typeof reply>>, w: ReturnType<typeof world>) => {
  await ui.advance(100);
  await w.clock.advance(100);
};
const keyOf = async (ui: Awaited<ReturnType<typeof reply>>) => (await ui.findAll({ type: "Client" }))[0]!.key!;

test("rested on, a link shows its lines, and does so again once that window is gone", async ($, on) => {
  const w = world(on);
  await start($);
  const ui = await reply($, LINK);
  const key = await keyOf(ui);
  const enter = () => ui.pointer({ type: "enter", x: 0, y: 0, in: key });
  // Passing over it opens nothing.
  await enter();
  await ui.pointer({ type: "leave", x: 1, y: 0, in: key });
  await rest(ui, w);
  expect(w.windows).toHaveLength(0);
  await enter();
  await rest(ui, w);
  expect(w.windows).toHaveLength(1);
  expect(w.windows[0]!.PEEK_FILE).toBe("/repo/a.ts");
  expect(JSON.parse(w.windows[0]!.PEEK_LINES!).mark).toBe(3);
  await enter();
  await rest(ui, w);
  expect(w.windows).toHaveLength(2);
});

test("while its window is up a link hears nothing, so a click is Claude Code's", async ($, on) => {
  const w = world(on, { stays: true });
  await start($);
  const ui = await reply($, LINK);
  const key = await keyOf(ui);
  await ui.pointer({ type: "enter", x: 0, y: 0, in: key });
  await ui.advance(100);
  await ui.pointer({ type: "down", x: 1, y: 0, button: "left", in: key });
  await ui.pointer({ type: "up", x: 1, y: 0, button: "left", in: key });
  expect(w.windows).toHaveLength(1);
  expect(w.ran).toEqual([["uname", "-s"]]);
});

for (const [name, href, args] of [
  ["opens the file", "file:///repo/a%20b.txt", ["/repo/a b.txt"]],
  ["never runs a script", "file:///repo/run.command", ["-R", "/repo/run.command"]],
  ["never runs a file with the execute bit", "file:///repo/tool.ts", ["-R", "/repo/tool.ts"]],
] as const) test(`a click before the rest, which the link never gets, ${name}`, async ($, on) => {
  const w = world(on);
  await start($);
  const ui = await reply($, `[a b](${href})`);
  const key = await keyOf(ui);
  await ui.pointer({ type: "down", x: 1, y: 0, button: "left", in: key });
  await ui.pointer({ type: "up", x: 1, y: 0, button: "left", in: key });
  await w.clock.advance(100);
  expect(w.ran.at(-1)).toEqual(["/usr/bin/open", ...args]);
  expect(w.windows).toHaveLength(0);
});

for (const file of [".env", "k.txt", "key.odt"])
  test(`what ${file} holds never reaches the window`, async ($, on) => {
    const w = world(on);
    await start($);
    const ui = await reply($, `[x](file:///repo/${file})`);
    await ui.pointer({ type: "enter", x: 0, y: 0, in: await keyOf(ui) });
    await rest(ui, w);
    expect(w.windows[0]!.PEEK_PLAIN).toContain("No se muestra");
    expect(w.windows[0]!.PEEK_LINES).toBeUndefined();
  });

for (const [path, hint] of [["/repo/a.ts", "clic: abrir junto al chat"], ["/other/b.ts", undefined]] as const)
  test(`the window says what a click on ${path} does`, async ($, on) => {
    const w = world(on);
    await start($);
    const ui = await reply($, `[x](file://${path})`);
    await ui.pointer({ type: "enter", x: 0, y: 0, in: await keyOf(ui) });
    await rest(ui, w);
    expect(w.windows[0]!.PEEK_HINT).toBe(hint);
  });

test("a list with a code block in an item, and links by reference, stay Claude Code's", async ($, on) => {
  world(on);
  await start($);
  const ui = await reply($, `- one ${LINK}\n  \`\`\`sh\n  ls\n  \`\`\``);
  expect(await ui.find({ text: "ENGINE:" })).toBeDefined();
  await ui.unmount();
  expect(await (await reply($, `See ${LINK} and [b][1].\n\n[1]: https://example.com`)).find({ text: "ENGINE:" })).toBeDefined();
});
