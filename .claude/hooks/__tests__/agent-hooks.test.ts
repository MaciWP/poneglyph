import { describe, expect, test, setDefaultTimeout } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentTask, bakedSkills, capFromEnv, RETRY_REASON, routerTaskInput, SUBAGENT_LINE, subagentCap } from "../router/agent-hooks";
import { ignoreLearned } from "./learned-fixture";
import { SPAWN_TEST_TIMEOUT_MS } from "./spawn-timeout";

setDefaultTimeout(SPAWN_TEST_TIMEOUT_MS);

const HOOK = join(import.meta.dir, "..", "router", "agent-hooks.ts");
const memory = [{ at: 1, prompt: "revisa la pr de esta rama y deja comentarios", skills: ["pr-review", "gone"] }];

// A project with two skills, an empty config dir, and a Lead transcript where `b` is loaded.
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "agent-hooks-"));
  const project = ignoreLearned(join(root, "project"));
  const config = join(root, "config");
  for (const name of ["a", "b"]) {
    mkdirSync(join(project, ".claude", "skills", name), { recursive: true });
    writeFileSync(join(project, ".claude", "skills", name, "SKILL.md"), `---\nname: ${name}\ndescription: ${name} does things\n---\n`);
  }
  mkdirSync(join(config, "agents"), { recursive: true });
  const agentFile = join(config, "agents", "prompt-router.md");
  writeFileSync(agentFile, "---\nname: prompt-router\n---\n\nRoute.\n\nGlossary (term: heard variants):\n- Term: heard\n\nCatalog (name: description):\n- a: a does things\n- plugin:x: x does things\n");
  const lead = join(root, "lead.jsonl");
  writeFileSync(lead, [
    { type: "user", message: { content: "implementa la parte b del plan" } },
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: "b" } }] } },
  ].map((o) => JSON.stringify(o)).join("\n") + "\n");
  const agent = join(root, "agent.jsonl");
  writeFileSync(agent, JSON.stringify({ type: "user", timestamp: "2026-10-09T06:26:38.903Z", message: { content: "<prompt>\nimplementa a\n</prompt>\n<past>\n- \"x\" → a\n</past>" } }) + "\n");
  const run = (payload: Record<string, unknown>) => {
    const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ session_id: "sess-123456789", cwd: project, transcript_path: lead, ...payload }), env: { ...process.env, CLAUDE_CONFIG_DIR: config, CLAUDE_PROJECT_DIR: project }, encoding: "utf8" });
    return r.stdout;
  };
  const logFile = join(project, ".claude", "learned", "prompt-router.log");
  return { run, lead, agent, logFile, agentFile };
}

describe("router subagent hooks", () => {
  test("only the router agent's input is rewritten, with the skills the agent file lacks", () => {
    const catalog = [{ name: "a", description: "does a" }, { name: "b", description: "does b" }, { name: "pr-review", description: "reviews" }];
    expect(routerTaskInput({ subagent_type: "Explore", prompt: "find x" }, catalog, new Set(), [])).toBeNull();
    expect(routerTaskInput(undefined, catalog, new Set(), [])).toBeNull();
    const out = routerTaskInput({ subagent_type: "prompt-router", description: "route", prompt: "revisa la pr de esta rama" }, catalog, new Set(["a", "pr-review"]), memory)!;
    expect(out).toMatchObject({ subagent_type: "prompt-router", description: "route" });
    expect(out.prompt).toBe("More catalog skills for this project (name: description):\n- b: does b\n\n<prompt>\nrevisa la pr de esta rama\n</prompt>\n<past>\n- \"revisa la pr de esta rama y deja comentarios\" → pr-review\n</past>");
    const covered = routerTaskInput({ subagent_type: "prompt-router", prompt: "hola mundo" }, catalog, new Set(["a", "b", "pr-review"]), [])!;
    expect(covered.prompt).toBe("<prompt>\nhola mundo\n</prompt>");
  });

  test("a task already in <prompt> is not wrapped twice", () => {
    const out = routerTaskInput({ subagent_type: "prompt-router", prompt: "<prompt>\nhola mundo\n</prompt>" }, [], new Set(), [])!;
    expect(out.prompt).toBe("<prompt>\nhola mundo\n</prompt>");
  });

  test("the baked skill names are read from the agent file's catalog block only", () => {
    const { agentFile } = fixture();
    expect([...bakedSkills(agentFile)]).toEqual(["a", "plugin:x"]);
    expect(bakedSkills("/nonexistent").size).toBe(0);
  });

  test("the task and start time come from the agent's first user message", () => {
    const { agent } = fixture();
    expect(agentTask(agent)).toEqual({ text: "<prompt>\nimplementa a\n</prompt>\n<past>\n- \"x\" → a\n</past>", at: Date.parse("2026-10-09T06:26:38.903Z") });
    expect(agentTask(undefined)).toEqual({ text: "", at: null });
  });

  test("PreToolUse gives the router only the skills its file lacks", () => {
    const { run } = fixture();
    const out = JSON.parse(run({ hook_event_name: "PreToolUse", tool_name: "Agent", tool_input: { subagent_type: "prompt-router", description: "d", prompt: "implementa a" } }));
    expect(out.hookSpecificOutput.updatedInput).toMatchObject({ subagent_type: "prompt-router", description: "d" });
    const prompt = out.hookSpecificOutput.updatedInput.prompt;
    expect(prompt).toStartWith("More catalog skills for this project (name: description):\n- b: b does things\n\n<prompt>\nimplementa a\n</prompt>");
    expect(run({ hook_event_name: "SubagentStart", agent_id: "a2", agent_type: "prompt-router" })).toBe("");
  });

  test("PreToolUse appends the subagent line once, after the router's rewrite, and leaves a fork alone", () => {
    const { run } = fixture();
    const task = (input: Record<string, unknown>) => {
      const out = run({ hook_event_name: "PreToolUse", tool_name: "Agent", tool_input: input });
      return out ? JSON.parse(out).hookSpecificOutput : null;
    };
    expect(task({ subagent_type: "Explore", model: "haiku", prompt: "find x" })).toEqual({
      hookEventName: "PreToolUse", permissionDecision: "allow",
      updatedInput: { subagent_type: "Explore", model: "haiku", prompt: `find x\n\n${SUBAGENT_LINE}` },
    });
    expect(task({ subagent_type: "Explore", model: "haiku", prompt: `find x\n\n${SUBAGENT_LINE}` })).toBeNull();
    expect(task({ subagent_type: "fork", model: "haiku", prompt: "find x" })).toBeNull();
    expect(task({ subagent_type: "general-purpose", model: "opus", prompt: "write x" })).toBeNull();
    expect(task({ subagent_type: "prompt-router", model: "haiku", prompt: "implementa a" }).updatedInput.prompt).not.toContain(SUBAGENT_LINE);
  });

  test("SubagentStop sends an unreadable answer back once, then logs", () => {
    const { run, agent, logFile } = fixture();
    const stop = { hook_event_name: "SubagentStop", agent_type: "prompt-router", agent_transcript_path: agent, last_assistant_message: "I think you need a." };
    expect(JSON.parse(run(stop))).toEqual({ decision: "block", reason: RETRY_REASON });
    expect(existsSync(logFile)).toBe(false);
    expect(run({ ...stop, stop_hook_active: true })).toBe("");
    expect(readFileSync(logFile, "utf8")).toMatch(/host=claude via=agent session=sess-123 outcome=bad-output ms=\d+ skills=- fixes=0 effort=- past=1\n$/);
  });

  test("SubagentStop logs a valid answer and drops loaded or unknown skills", () => {
    const { run, agent, logFile } = fixture();
    const answer = '```json\n{"fixes": [], "skills": [{"why": "implement a", "name": "a"}, {"why": "x", "name": "b"}, {"why": "y", "name": "zz"}]}\n```';
    expect(run({ hook_event_name: "SubagentStop", agent_type: "prompt-router", agent_transcript_path: agent, last_assistant_message: answer })).toBe("");
    expect(readFileSync(logFile, "utf8")).toMatch(/via=agent session=sess-123 outcome=ok ms=\d+ skills=a fixes=0 effort=- past=1\n$/);
  });
});

describe("subagentCap", () => {
  const J = (o: unknown) => JSON.stringify(o);
  const spawn = (id: string, type = "Explore") => J({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Agent", input: { subagent_type: type, prompt: "x" } }] } });
  const denied = (id: string) => J({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: true, content: "PreToolUse:Agent hook error: This session may start 3 subagents" }] } });
  const setup = (lines: string[]) => {
    const root = mkdtempSync(join(tmpdir(), "subagent-cap-"));
    const transcript = join(root, "t.jsonl");
    writeFileSync(transcript, lines.join("\n") + "\n");
    return { transcript, dir: join(root, "state") };
  };
  const explore = { subagent_type: "Explore", prompt: "x" };

  test("parallel calls none of which reached the transcript: the fourth is denied", () => {
    const { transcript, dir } = setup([J({ type: "user", message: { content: "do it" } })]);
    for (const id of ["a", "b", "c"]) expect(subagentCap(explore, 3, "s1", transcript, id, dir)).toBeNull();
    expect(subagentCap(explore, 3, "s1", transcript, "d", dir)).toContain("may start 3 subagents per turn");
    // The same call asked again is not counted twice.
    expect(subagentCap(explore, 3, "s1", transcript, "c", dir)).toBeNull();
  });

  test("a room message opens a new turn", () => {
    const lines = [J({ type: "user", message: { content: "do it" } }), spawn("a"), spawn("b"), spawn("c")];
    const { transcript, dir } = setup(lines);
    expect(subagentCap(explore, 3, "s1", transcript, "d", dir)).not.toBeNull();
    writeFileSync(transcript, [...lines, J({ type: "user", message: { content: "<room>@ia go</room>" }, origin: { kind: "peer" } })].join("\n") + "\n");
    expect(subagentCap(explore, 3, "s1", transcript, "d", dir)).toBeNull();
  });

  test("a spawn a hook denied and the router are not counted", () => {
    const { transcript, dir } = setup([J({ type: "user", message: { content: "do it" } }), spawn("a"), spawn("b"), spawn("x"), denied("x"), spawn("r", "prompt-router")]);
    expect(subagentCap(explore, 3, "s1", transcript, "c", dir)).toBeNull();
    expect(subagentCap(explore, 3, "s1", transcript, "d", dir)).not.toBeNull();
    expect(subagentCap({ subagent_type: "prompt-router" }, 3, "s1", transcript, "e", dir)).toBeNull();
  });

  test("a spawn the cap allowed and a later hook denied stops counting", () => {
    const lines = [J({ type: "user", message: { content: "do it" } })];
    const { transcript, dir } = setup(lines);
    for (const id of ["a", "b", "c"]) expect(subagentCap(explore, 3, "s1", transcript, id, dir)).toBeNull();
    writeFileSync(transcript, [...lines, spawn("c"), denied("c")].join("\n") + "\n");
    expect(subagentCap(explore, 3, "s1", transcript, "d", dir)).toBeNull();
  });

  test("a session's first spawn removes cap files untouched for a day", () => {
    const { transcript, dir } = setup([J({ type: "user", message: { content: "do it" } })]);
    mkdirSync(dir, { recursive: true });
    const stale = join(dir, "old.json");
    const fresh = join(dir, "recent.json");
    for (const f of [stale, fresh]) writeFileSync(f, "{}");
    const twoDaysAgo = (Date.now() - 2 * 24 * 60 * 60 * 1000) / 1000;
    utimesSync(stale, twoDaysAgo, twoDaysAgo);
    expect(subagentCap(explore, 3, "s1", transcript, "a", dir)).toBeNull();
    expect([existsSync(stale), existsSync(fresh)]).toEqual([false, true]);
  });

  test("capFromEnv takes a positive integer only", () => {
    expect([capFromEnv("3"), capFromEnv(undefined), capFromEnv(""), capFromEnv("0"), capFromEnv("2.5"), capFromEnv("x")]).toEqual([3, null, null, null, null, null]);
  });

  test("the hook denies past the cap only when PONEGLYPH_SUBAGENT_CAP is set", () => {
    const { transcript, dir } = setup([J({ type: "user", message: { content: "do it" } }), spawn("a"), spawn("b")]);
    const session = `cap-${Date.now()}`;
    const run = (cap: string | undefined) => spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Agent", tool_use_id: "z", session_id: session, transcript_path: transcript, tool_input: { ...explore, model: "haiku" } }),
      // The cap file goes under the test's own temp root, not the machine's.
      env: { ...process.env, TMPDIR: dir, PONEGLYPH_SUBAGENT_CAP: cap ?? "" }, encoding: "utf8",
    }).stdout;
    expect(run(undefined)).not.toContain("deny");
    expect(JSON.parse(run("2")).hookSpecificOutput).toMatchObject({ permissionDecision: "deny" });
  });
});
