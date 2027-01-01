import { test, expect, mock } from "claude-code/testing";
import type { On } from "claude-code";

const ORIGIN = "http://localhost:4317";
const start = { cwd: "/work/project", surface: "terminal" as const, isInteractive: true };
const complete = { turnId: "t1", answer: "", durationMs: 1, isAborted: false, usage: null } as never;
const reply = (body: unknown, status = 200) => ({ value: { status, ok: status < 400, headers: {}, text: JSON.stringify(body) } });

// Agentic OS: `wait` answers at once when something is pending and it was not told yet, else after
// 25 s; a claim takes the message out of the inbox and a release puts it back.
function world(on: On, opts: { env?: Record<string, string>; claims?: Record<string, number>; drops?: string[]; hold?: boolean; down?: boolean; header?: string } = {}) {
  const clock = mock.clock(on, { now: Date.parse("2026-10-27T10:00:00Z") });
  mock.env(on, opts.env ?? { AOS_URL: ORIGIN, AOS_AGENT_ID: "agent-1" });
  const w = { clock, down: opts.down ?? false, inbox: [] as string[], log: [] as string[], calls: [] as string[], headers: {}, reason: "", submitted: [] as string[], let: () => {} };
  on("session.start", (_, e) => ({ cwd: e.cwd }));
  on("turn.complete", () => ({ text: "" }));
  on("http.fetch", async (_, e) => {
    const path = e.url.replace(`${ORIGIN}/api/coordination/`, "");
    const body = e.init?.body ? JSON.parse(String(e.init.body)) : {};
    w.calls.push(path);
    if (w.down) return reply({}, 503);
    if (path === "wait") {
      if (body.after !== 0 || !w.inbox.length) await clock.sleep(25_000);
      return reply({ revision: 1, heartbeat: true, pending: w.inbox.length });
    }
    if (path === "inbox") return reply({ messages: w.inbox.map((id) => ({ id, prompt: `${opts.header ?? ""}prompt of ${id}` })) });
    w.headers = e.init?.headers ?? {};
    const [, id = "", action = ""] = path.split("/");
    w.log.push(`${action} ${id}`);
    const status = (action === "claim" && opts.claims?.[id]) || 200;
    if (action === "claim" && status !== 500) w.inbox = w.inbox.filter((m) => m !== id);
    if (action === "release") {
      w.inbox.unshift(id);
      w.reason = body.reason;
    }
    return reply({}, status);
  });
  on("prompt.submit", async (_, e) => {
    w.submitted.push(e.text);
    if (opts.hold) await new Promise<void>((resolve) => (w.let = resolve));
    const drop = opts.drops?.shift();
    // A stub that throws is skipped, so the mod's call rejects as it does on a host error.
    if (drop === "throw") throw new Error("host exploded");
    return drop ? { drop } : { text: e.text };
  });
  return w;
}

for (const [name, env, event] of [
  ["outside Agentic OS", {}, start],
  ["with an AOS_URL that is not loopback", { AOS_URL: "http://example.com:4317", AOS_AGENT_ID: "agent-1" }, start],
  ["in a headless run, which inherits the terminal's identity", undefined, { ...start, isInteractive: false }],
] as const)
  test(`no request is made ${name}`, async ($, on) => {
    const w = world(on, { env });
    await $.session.start(event);
    await w.clock.advance(60_000);
    expect(w.calls).toEqual([]);
  });

test("a message is claimed, submitted as the server wrote it and acked", async ($, on) => {
  const w = world(on);
  w.inbox = ["m1"];
  await $.session.start(start);
  await w.clock.settle();
  expect(w.log).toEqual(["claim m1", "ack m1"]);
  expect(w.submitted).toEqual(["prompt of m1"]);
  expect(w.headers).toEqual({ "content-type": "application/json", origin: ORIGIN, "x-aos-agent-id": "agent-1" });
});

for (const [name, header, reminded] of [
  ["another agent's message", "[Agentic OS message m1 from 91ce3a70]\n", true],
  ["the user's own message", "[Agentic OS message m1 from user]\n", false],
  ["a room post", '[Agentic OS room "crew" · post 3 from @lead]\n', false],
] as const)
  test(`${name} ${reminded ? "asks" : "does not ask"} to open with the user's own request`, async ($, on) => {
    const w = world(on, { header });
    w.inbox = ["m1"];
    await $.session.start(start);
    await w.clock.settle();
    const [text = ""] = w.submitted;
    expect(text.startsWith(`${header}prompt of m1`)).toBe(true);
    expect(/how their own latest request stands[^\n]*$/.test(text)).toBe(reminded);
  });

test("a message another taker claimed is skipped", async ($, on) => {
  const w = world(on, { claims: { m1: 409 } });
  w.inbox = ["m1", "m2"];
  await $.session.start(start);
  await w.clock.settle();
  expect(w.log).toEqual(["claim m1", "claim m2", "ack m2"]);
  expect(w.submitted).toEqual(["prompt of m2"]);
});

test("a claim that fails stops there, so the next message never goes first", async ($, on) => {
  const claims: Record<string, number> = { m1: 500 };
  const w = world(on, { claims });
  w.inbox = ["m1", "m2"];
  await $.session.start(start);
  await w.clock.settle();
  expect(w.log).toEqual(["claim m1"]);
  delete claims.m1;
  await w.clock.advance(25_000);
  await w.clock.settle();
  expect(w.submitted).toEqual(["prompt of m1", "prompt of m2"]);
});

for (const [name, drop, reason] of [
  ["dropped", "the prompt was removed from the queue before it ran", "removed from the queue"],
  ["rejected", "throw", "submit failed:"],
] as const)
  test(`a ${name} submit is released with the reason and waits for the end of a turn`, async ($, on) => {
    const w = world(on, { drops: [drop] });
    w.inbox = ["m1", "m2"];
    await $.session.start(start);
    await w.clock.advance(60_000);
    expect(w.log).toEqual(["claim m1", "release m1"]);
    expect(w.reason).toContain(reason);
    await $.turn.complete({ ...(complete as object), agentId: "sub-1" } as never);
    await w.clock.settle();
    expect(w.log).toHaveLength(2);
    await $.turn.complete(complete);
    await w.clock.settle();
    expect(w.log.slice(2)).toEqual(["claim m1", "ack m1", "claim m2", "ack m2"]);
  });

test("a dropped message that no turn follows is tried again after 5 minutes", async ($, on) => {
  const w = world(on, { drops: ["Handoff en curso"] });
  w.inbox = ["m1"];
  await $.session.start(start);
  await w.clock.advance(4 * 60_000);
  expect(w.log).toEqual(["claim m1", "release m1"]);
  for (let i = 0; i < 4; i++) await w.clock.advance(25_000);
  await w.clock.settle();
  expect(w.log.slice(2)).toEqual(["claim m1", "ack m1"]);
});

test("the heartbeat goes on while a submit waits, and nothing else is claimed", async ($, on) => {
  const w = world(on, { hold: true });
  w.inbox = ["m1"];
  await $.session.start(start);
  await w.clock.settle();
  w.inbox = ["m2"];
  await w.clock.advance(25_000);
  await w.clock.advance(25_000);
  expect(w.calls.filter((c) => c === "wait").length).toBeGreaterThanOrEqual(3);
  expect(w.log).toEqual(["claim m1"]);
  w.let();
  await w.clock.settle();
  expect(w.log).toEqual(["claim m1", "ack m1"]);
});

test("an empty wait does not read the inbox", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await w.clock.advance(60_000);
  expect(new Set(w.calls)).toEqual(new Set(["wait"]));
});

test("a server that comes back hears from the session within 5 s", async ($, on) => {
  const w = world(on, { down: true });
  await $.session.start(start);
  await w.clock.settle();
  w.down = false;
  w.inbox = ["m1"];
  await w.clock.advance(5_000);
  await w.clock.settle();
  expect(w.log).toEqual(["claim m1", "ack m1"]);
});
