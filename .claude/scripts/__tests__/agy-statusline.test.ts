import { describe, expect, it } from "bun:test";
import { statusLine } from "../agy-statusline";

describe("agy status line", () => {
  it("shows the cost and the work in progress, in Spanish", () => {
    expect(statusLine({ cost: { total_usd: 1.234, estimated: true }, subagents: [{ status: "running" }, { status: "completed" }, { status: "running" }], task_count: 1 })).toBe("coste $1,23 · 2 agentes · 1 tarea");
    expect(statusLine({ cost: { total_usd: 0.001 }, subagents: [{ status: "running" }], task_count: 2 })).toBe("coste <$0,01 · 1 agente · 2 tareas");
  });
  it("prints nothing when there is nothing to say, or the payload is not what it expects", () => {
    for (const payload of [{}, null, "x", { cost: null, subagents: null }, { cost: { total_usd: 0 }, task_count: 0 }]) expect(statusLine(payload)).toBe("");
  });
});
