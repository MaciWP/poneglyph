import { describe, expect, it } from "bun:test";
import { hookDenied, is, parseTurnEvents, turnStarts } from "../lib/turn-events";

// Record shapes copied from real Claude Code 2.1.319-2.1.322 transcripts, content trimmed.
const J = (o: unknown) => JSON.stringify(o);
const spawn = (id: string, type = "Explore") => J({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Agent", input: { subagent_type: type, prompt: "x" } }] } });
const asyncLaunch = (id: string, agentId: string) =>
  J({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text: "Async agent launched" }] }] }, toolUseResult: { isAsync: true, status: "async_launched", agentId } });
const notification = (id: string, result: string, status = "completed") =>
  J({ type: "attachment", attachment: { type: "queued_command", commandMode: "task-notification", prompt: `<task-notification>\n<tool-use-id>${id}</tool-use-id>\n<status>${status}</status>\n<result>${result}</result>\n</task-notification>` } });
const handback = (id: string, agentId: string, report: string) =>
  J({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text: "delivered as a message" }] }] }, toolUseResult: { status: "completed", agentId, handbackReport: { text: report } } });

describe("parseTurnEvents", () => {
  it("records human prompts, idle or queued mid-turn, but not tool results, meta records or sidechains", () => {
    const ev = parseTurnEvents([
      J({ type: "user", message: { role: "user", content: "sigue" } }),
      J({ type: "attachment", attachment: { type: "queued_command", commandMode: "prompt", prompt: "y esto también", origin: { kind: "human" } } }),
      J({ type: "user", isMeta: true, message: { role: "user", content: "<system-reminder>x</system-reminder>" } }),
      J({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "x", content: "ok" }] } }),
      J({ type: "assistant", isSidechain: true, message: { content: [{ type: "tool_use", id: "z", name: "Agent", input: {} }] } }),
      "not json",
      "",
    ]);
    expect(ev).toEqual([{ kind: "prompt", idx: 1, text: "sigue" }, { kind: "prompt", idx: 2, text: "y esto también", queued: true }]);
    // A queued prompt lands mid-turn: it does not open one.
    expect(turnStarts(ev)).toEqual([1]);
  });

  it("a peer or plugin message delivered while idle opens a turn", () => {
    const ev = parseTurnEvents([J({ type: "user", message: { content: "do it" } }), spawn("a"), J({ type: "user", message: { content: "<room>@ia go</room>" }, origin: { kind: "peer" } })]);
    expect(turnStarts(ev)).toEqual([1, 3]);
    // A lead's message is no subagent's reply: it opens the worker's next turn.
    const lead = parseTurnEvents([J({ type: "user", message: { content: "do it" } }), spawn("a"), J({ type: "user", message: { content: '<agent-message from="lead">next</agent-message>' }, origin: { kind: "peer" } })]);
    expect(turnStarts(lead)).toEqual([1, 3]);
  });

  it("reads spawns and their results: background notification, idle delivery and hand-back", () => {
    const idle = J({ type: "user", message: { role: "user", content: "<task-notification>\n<tool-use-id>t2</tool-use-id>\n<status>completed</status>\n<result>R2</result>\n</task-notification>" } });
    const ev = parseTurnEvents([spawn("t1"), asyncLaunch("t1", "a1"), notification("t1", "R1"), spawn("t2"), asyncLaunch("t2", "a2"), idle, spawn("t3", "Plan"), handback("t3", "a3", "R3")]);
    expect(ev.filter(is("spawn")).map((e) => [e.id, e.type])).toEqual([["t1", "Explore"], ["t2", "Explore"], ["t3", "Plan"]]);
    expect(ev.filter(is("result")).map((e) => [e.id, e.text])).toEqual([["t1", "R1"], ["t2", "R2"], ["t3", "R3"]]);
  });

  it("ignores a task-notification for a background shell command", () => {
    expect(parseTurnEvents([notification("toolu_bash", "")])).toEqual([]);
  });

  it("names the spawns a PreToolUse hook refused", () => {
    const denied = (id: string, text: string) => J({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: true, content: text }] } });
    const ev = parseTurnEvents([spawn("a"), denied("a", "PreToolUse:Agent hook error: cap reached"), spawn("b"), denied("b", "Agent crashed")]);
    expect([...hookDenied(ev)]).toEqual(["a"]);
  });
});
