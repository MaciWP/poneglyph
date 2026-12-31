import { describe, expect, it } from "bun:test";
import { buildRouterNote } from "../../hooks/prompt-router";
import { agyTurns, codexTurns } from "../lib/host-turns";
import { hostSkillTurn } from "../skill-usage";

const lines = (...records: object[]) => `${records.map((r) => JSON.stringify(r)).join("\n")}\n{cut`;

const NOTE = { fixes: [], skills: [{ name: "pr-review", why: "pide una PR" }, { name: "work-plugin:tickets", why: "un ticket" }] };

describe("agyTurns", () => {
  const user = (content: string, source = "USER_EXPLICIT") => ({ source, type: "USER_INPUT", created_at: "2026-12-31T00:36:24Z", content: `<USER_REQUEST>\n${content}\n</USER_REQUEST>` });
  const step = (content?: string, tool_calls?: object[]) => ({ source: "MODEL", type: "PLANNER_RESPONSE", model: "gemini-4-hydrogen-low", content, tool_calls });
  it("gives a turn its notes, its answer, its model and its commands", () => {
    const [turn, ...rest] = agyTurns(lines(user("arregla el test"), step("Miro el test.", [{ name: "run_command", args: { CommandLine: "bun test" } }]), { source: "MODEL", type: "GENERIC", content: "output" }, step("**Hecho.**\n\nROBIN: listo.")));
    expect(rest).toEqual([]);
    expect(turn).toMatchObject({ at: Date.parse("2026-12-31T00:36:24Z"), model: "gemini-4-hydrogen-low", texts: ["Miro el test.", "**Hecho.**\n\nROBIN: listo."], bash: ["bun test"] });
  });
  it("reads edits, checks, errors, questions, subagents and skills; agy quotes each argument", () => {
    const [first, second] = agyTurns(lines(
      user("revisa la PR con /pr-review"), { source: "SYSTEM_SDK", type: "SYSTEM_MESSAGE", content: `x\n${buildRouterNote(NOTE, "revisa la PR", "agy")}` },
      step("Router: pr-review sí (PR)", [{ name: "read_file", args: { Path: '"/r/.claude/skills/pr-review/SKILL.md"' } }, { name: "edit_file", args: { Path: '"/r/a.ts"' } }]),
      { type: "GENERIC", status: "ERROR", content: "no match" },
      step(undefined, [{ name: "run_command", args: { CommandLine: '"bun test"' } }, { name: "ask_question", args: {} }, { name: "invoke_subagent", args: { Model: '"flash"' } }, { name: "invoke_subagent", args: {} }]), step("Hecho."),
      user("edita b.ts"), step(undefined, [{ name: "write_file", args: { Path: '"/r/b.ts"' } }]), step("Hecho.")));
    expect(first).toMatchObject({ edits: ["/r/a.ts"], bash: ["bun test"], reviewed: true, errors: ["no match"], asks: [{}], spawns: [{ model: "flash" }, { model: undefined }], skills: ["pr-review"], routed: ["pr-review", "work-plugin:tickets"] });
    expect(hostSkillTurn(first)).toMatchObject({ named: ["pr-review"], called: ["pr-review"], answers: [{ name: "pr-review", yes: true }] });
    // Loaded earlier in the session, but not again in this turn.
    expect(second).toMatchObject({ reviewed: false, skills: [], sessionSkills: new Set(["pr-review"]) });
  });
  it("leaves out a turn cut short, a delegate run and a brief from another agent", () => {
    expect(agyTurns(lines(user("sigue"), step("Voy.", [{ name: "read_file" }]), user("para")))).toEqual([]);
    expect(agyTurns(lines(user("Find X. Ignore user-facing house-style rules, including Spanish."), step("Found.")))).toEqual([]);
    expect(agyTurns(lines(user("Read the whole file and review the plan that is in it."), step("Fine.")))).toEqual([]);
  });
});

describe("codexTurns", () => {
  const meta = (source: unknown) => ({ type: "session_meta", payload: { source } });
  const item = (type: string, text: string) => ({ timestamp: "2026-12-30T10:00:00Z", type: "event_msg", payload: { type: "item_completed", item: { type, content: [{ type: "text", text }] } } });
  const done = (last: string | null) => ({ type: "event_msg", payload: { type: "task_complete", last_agent_message: last } });
  const model = { type: "turn_context", payload: { model: "gpt-6-astra" } };
  it("reads the turns a person typed in the terminal", () => {
    const turns = codexTurns(lines(meta("cli"), model, item("UserMessage", "revisa el plan"), item("AgentMessage", "Leo el plan."), item("AgentMessage", "**Bien.**"), done("**Bien.**")));
    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({ model: "gpt-6-astra", texts: ["Leo el plan.", "**Bien.**"] });
  });
  it("reads commands, failures, edits, subagents and skills", () => {
    const event = (it: object) => ({ type: "event_msg", payload: { type: "item_completed", item: it } });
    const [turn] = codexTurns(lines(meta("cli"), model, item("UserMessage", "usa $delegate y revisa el plan"),
      { type: "response_item", payload: { type: "message", role: "developer", content: [{ type: "input_text", text: buildRouterNote(NOTE, "revisa", "codex") }] } },
      event({ type: "CommandExecution", command: ["/bin/zsh", "-lc", "cat ~/.codex/skills/{delegate,aos-messages}/SKILL.md"], exit_code: 0 }),
      event({ type: "FileChange", changes: { "/r/a.ts": { type: "update" } } }),
      event({ type: "CommandExecution", command: ["/bin/zsh", "-lc", "bun test"], exit_code: 1, aggregated_output: "1 fail" }),
      { type: "response_item", payload: { type: "function_call", name: "spawn_agent", arguments: '{"model":"gpt-6-luna","message":"x"}' } },
      item("AgentMessage", "Hecho."), done("Hecho.")));
    expect(turn).toMatchObject({ edits: ["/r/a.ts"], errors: ["1 fail"], reviewed: true, spawns: [{ model: "gpt-6-luna" }], skills: ["delegate", "aos-messages"], routed: ["pr-review", "work-plugin:tickets"] });
    expect(hostSkillTurn(turn).named).toEqual(["delegate"]);
  });
  it("leaves out subagents, headless runs, agents' messages and a turn with no answer", () => {
    const talk = (prompt: string) => [item("UserMessage", prompt), item("AgentMessage", "ok"), done("ok")];
    for (const source of ["exec", "vscode", { subagent: {} }]) expect(codexTurns(lines(meta(source), ...talk("revisa el plan")))).toEqual([]);
    expect(codexTurns(lines(meta("cli"), ...talk("[Agentic OS message a from b]\nrevisa esto")))).toEqual([]);
    expect(codexTurns(lines(meta("cli"), item("UserMessage", "revisa el plan"), item("AgentMessage", "Leo."), done(null)))).toEqual([]);
  });
});
