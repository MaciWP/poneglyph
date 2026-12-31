import { expect, mock, test } from "claude-code/testing";
import type { On } from "claude-code";

const COURIER = { kind: "plugin", name: "courier" };
const message = (from: string) => `[Agentic OS message m1 from ${from}]\nhello\nsecond line\n\nReply only if the message asks for one: aos message reply m1`;

// Agentic OS's log; `failures` answers 500 that many times first, and `hold` keeps each read open
// until the test calls `w.release()`.
function world(on: On, { failures = 0, hold = false, url = "http://localhost:4317" } = {}) {
  const clock = mock.clock(on, { now: Date.parse("2026-12-29T10:00:00Z") });
  mock.env(on, { AOS_URL: url, AOS_AGENT_ID: "agent-1" });
  let open = () => {};
  const w = { clock, reads: [] as string[], release: () => open() };
  on("http.fetch", async (_, e) => {
    w.reads.push(e.url);
    if (hold) await new Promise<void>((r) => (open = r));
    const failed = failures-- > 0;
    const people = [{ id: "agent-codex-1", harness: "codex", title: "Mod courier" }];
    return { value: { status: failed ? 500 : 200, ok: !failed, headers: {}, text: JSON.stringify({ people }) } };
  });
  // The engine's own drawing of a prompt row: its text.
  on("ui.render", ($, e) => $.ui.resolve(e).Text({ children: `ROW:${(e.props as { text: string }).text}` }));
  return w;
}

let rows = 0;
const row = (text: string, origin: object = COURIER, isExpanded = false) =>
  ({ plugin: "courier-voice", surface: "terminal" as const, component: "UserMessage" as const, requestId: `u-${++rows}`, viewport: { columns: 100, rows: 40, isFullscreen: true }, props: { text, origin, isExpanded, onScreen: null } }) as never;

test("folded, the sender and the first line; expanded, the whole message as markdown", async ($, on) => {
  const w = world(on);
  const folded = await $.ui.mount(row(message("user")));
  expect(await folded.find({ text: "Agentic OS · tú" })).toBeDefined();
  expect(await folded.find({ type: "Text", text: "hello" })).toBeDefined();
  expect(await folded.find({ text: "second line" })).toBeUndefined();
  const open = await $.ui.mount(row(message("user"), COURIER, true));
  expect(await open.find({ type: "Markdown", text: "hello\nsecond line" })).toBeDefined();
  await w.clock.settle();
  expect(w.reads).toEqual([]);
});

test("a row of any other origin keeps the engine's drawing, whatever its text says", async ($, on) => {
  const w = world(on);
  for (const origin of [{ kind: "composer" }, { kind: "task-notification" }, { kind: "plugin", name: "other" }]) {
    const other = await $.ui.mount(row(message("agent-codex-1"), origin));
    expect(await other.find({ text: `ROW:${message("agent-codex-1")}` })).toBeDefined();
  }
  await w.clock.settle();
  expect(w.reads).toEqual([]);
});

test("senders drawn while a read is open share it; a titled one gets its title, the other keeps its id", async ($, on) => {
  const w = world(on, { hold: true });
  const before = await $.ui.mount(row(message("agent-codex-1")));
  expect(await before.find({ text: "Agentic OS · agent-co" })).toBeDefined();
  await $.ui.mount(row(message("untitled-agent")));
  await w.clock.settle();
  w.release();
  await w.clock.settle();
  const after = await $.ui.mount(row(message("agent-codex-1")));
  expect(await after.find({ text: "Agentic OS · Mod courier" })).toBeDefined();
  const untitled = await $.ui.mount(row(message("untitled-agent")));
  expect(await untitled.find({ text: "Agentic OS · untitled" })).toBeDefined();
  await w.clock.settle();
  expect(w.reads).toEqual(["http://localhost:4317/api/coordination/log?day=2026-12-29"]);
});

test("a failed read keeps the id and is tried again by a row drawn 30 s later", async ($, on) => {
  const w = world(on, { failures: 1 });
  for (const reads of [1, 1]) {
    const failed = await $.ui.mount(row(message("agent-codex-1")));
    expect(await failed.find({ text: "Agentic OS · agent-co" })).toBeDefined();
    await w.clock.settle();
    expect(w.reads.length).toBe(reads);
  }
  await w.clock.advance(30_000);
  await $.ui.mount(row(message("agent-codex-1")));
  await w.clock.settle();
  expect(w.reads.length).toBe(2);
  const after = await $.ui.mount(row(message("agent-codex-1")));
  expect(await after.find({ text: "Agentic OS · Mod courier" })).toBeDefined();
});

test("an address that is not this machine is never asked", async ($, on) => {
  const w = world(on, { url: "http://example.com" });
  await $.ui.mount(row(message("agent-codex-1")));
  await w.clock.settle();
  expect(w.reads).toEqual([]);
});
