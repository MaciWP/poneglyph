import { type Engine, expect, mock, test } from "claude-code/testing";
import type { On } from "claude-code";

const start = { cwd: "/work/project", surface: "terminal" as const, isInteractive: true };
const OPUS = "claude-opus-5-6";
const AGENT = "---\nname: prompt-router\n---\nRouter body.\n\nGlossary (term: heard variants):\n(none)\n\nCatalog (name: description):\n- dev-workflow: Loop.\n- pr-review: Reviews.\n- delegate: Briefs.\n- drillme-clarify: Asks first.\n- natural-writing: Prose.\n";
const HARD = JSON.stringify({ fixes: [], process: { "dev-workflow": "build the mod" }, skills: [{ why: "review", name: "pr-review" }], difficulty: "hard", uncertainty: "some-doubt", continuity: "new" });
const EASY_SAME = JSON.stringify({ fixes: [], process: {}, skills: [], difficulty: "easy", uncertainty: "clear", continuity: "same" });
const PROMPT = "revisa la PR de esta rama y monta el mod nuevo";

// `after`: how long the call takes on the test's clock, in ms.
// `gate`: the answer waits for it, so a test picks which call ends first.
type Reply = string | { text: string; gate: Promise<void> } | { isAnswered: false; reason: "aborted" | "api-error"; status?: number; error?: string; after?: number };

function world(on: On, replies: Reply[] = [HARD], shell = true, settings: Record<string, unknown> = {}, env: Record<string, string> = {}) {
  let now = Date.parse("2026-10-15T10:00:00Z");
  on("clock.now", () => ({ value: now }));
  mock.env(on, { HOME: "/home/me", ...env });
  const writes = new Map<string, string>();
  const asks: { system?: unknown; prompt: unknown; model: string }[] = [];
  const efforts: unknown[] = [];
  const contexts: (readonly string[] | undefined)[] = [];
  const texts: string[] = [];
  const toasts: unknown[] = [];
  const id = { value: "s1" };
  on("session.start", (_, e) => ({ cwd: e.cwd }));
  on("session.end", (_, e) => ({ sessionId: e.sessionId }));
  on("session.id", () => ({ value: id.value }));
  on("settings.read", () => ({ value: settings }));
  on("ui.toast", (_, e) => {
    toasts.push(e);
    return { value: undefined };
  });
  on("fs.read", (_, e) => (e.path.endsWith("agents/prompt-router.md") ? { value: AGENT } : writes.has(e.path) ? { value: writes.get(e.path)! } : { deny: "ENOENT" }) as never);
  on("fs.exists", (_, e) => ({ value: e.path === "/work/project/.claude/learned" || writes.has(e.path) }));
  on("fs.list", (_, e) => ({ value: [...new Set([...writes.keys()].filter((k) => k.startsWith(`${e.path}/`)).map((k) => k.slice(e.path.length + 1).split("/")[0]!))].map((name) => ({ name, kind: "dir", isLink: false })) }) as never);
  on("fs.write", (_, e) => {
    writes.set(e.path, e.text);
    return { value: undefined };
  });
  // git says learned/ is ignored; `sh -c 'cat >> "$1"'` appends its stdin to the last argument.
  on("process.run", (_, e) => {
    if (!shell) return { deny: "no shell" } as never;
    if (e.argv[0] === "sh" || e.argv[0] === "/bin/sh") writes.set(e.argv.at(-1)!, (writes.get(e.argv.at(-1)!) ?? "") + (e.init?.stdin ?? ""));
    return { value: { exitCode: 0, stdout: "", stderr: "", isStdoutTruncated: false, isStderrTruncated: false } } as never;
  });
  on("model.complete", async (_, e) => {
    asks.push(e);
    let r = replies[Math.min(asks.length - 1, replies.length - 1)]!;
    if (typeof r !== "string" && "gate" in r) {
      await r.gate;
      r = r.text;
    }
    if (typeof r !== "string") now += r.after ?? 0;
    return { value: typeof r === "string" ? { isAnswered: true, text: r, usage: { input_tokens: 40, output_tokens: 110, cache_read_input_tokens: 8900, cache_creation_input_tokens: 0 } } : r } as never;
  });
  on("prompt.submit", (_, e) => {
    contexts.push(e.context);
    texts.push(e.text);
    return { text: e.text };
  });
  on("turn.start", (_, e) => ({ turnId: e.turnId }));
  on("turn.step", async function* (_, e) {
    efforts.push(e.effort);
    return { turnId: e.turnId, index: e.index, answer: "", toolUses: [], stopReason: "end_turn" as const, usage: null };
  });
  on("turn.complete", (_, e) => ({ text: "" }) as never);
  const pass = (ms: number) => {
    now += ms;
  };
  return { writes, asks, efforts, contexts, toasts, id, texts, pass };
}

async function step($: Engine, input: object) {
  const s = $.turn.step({ turnId: "t1", index: 0, model: OPUS, effort: "medium", messageCount: 4, ...input } as never);
  for await (const _ of s);
  return s.result;
}

async function prompt($: Engine, text: string, turnId: string, kind = "composer") {
  await $.prompt.submit({ text, origin: { kind } } as never);
  await $.turn.start({ turnId, text } as never);
}

const LOG = "/work/project/.claude/learned/prompt-router.log";
const rows = (w: { writes: Map<string, string> }, sid = "s1") => (w.writes.get(`/home/me/.cache/poneglyph/log-pose/${sid}.jsonl`) ?? "").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
const complete = ($: Engine, turnId: string) => $.turn.complete({ turnId, reason: "end_turn", isAborted: false, answer: "" } as never);

test("one call before step 0 gives the note, and every main Opus step runs at its effort", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  expect(w.asks).toHaveLength(1);
  expect(w.asks[0]?.model).toBe("sonnet");
  const note = w.contexts.at(-1)?.at(-1) ?? "";
  expect(note).toContain("- Skill(pr-review): review");
  expect(note).toContain("- Skill(dev-workflow): build the mod");
  expect(note).toContain("Effort: high for this prompt (hard, some doubt). Wrong level?");
  await step($, {});
  await step($, { index: 1 });
  await step($, { agentId: "a1" });
  await step($, { model: "claude-sonnet-5-6" });
  await step($, { effort: 3 });
  expect(w.efforts).toEqual(["high", "high", "medium", "medium", 3]);
  expect(w.writes.get(LOG)).toMatch(/host=claude via=mod session=s1 outcome=ok ms=\d+ skills=pr-review,dev-workflow fixes=0 effort=high floor=- past=0 .* read=8900 write=0 in=8940 out=110 sid=s1\n$/);
});

test("a session the desktop app moves from a spare folder logs and routes in the project it moved to", async ($, on) => {
  const w = world(on);
  on("session.root", () => ({ value: "/work/other" }));
  await $.session.start({ ...start, cwd: "/home/me/.claude/spares/spare-1" });
  await prompt($, PROMPT, "t1");
  expect(w.writes.get("/work/other/.claude/learned/prompt-router.log")).toContain("via=mod session=s1 outcome=ok");
  expect([...w.writes.keys()].some((k) => k.includes("spares"))).toBe(false);
  expect(rows(w).find((r) => r.ev === "cwd")).toMatchObject({ from: "/home/me/.claude/spares/spare-1", to: "/work/other" });
});

test("the user's /effort is a floor, and a max floor stays max", async ($, on) => {
  const w = world(on, [JSON.stringify({ skills: [], difficulty: "easy", uncertainty: "clear", continuity: "new" })]);
  await $.session.start(start);
  await prompt($, "qué hace esta función de aquí exactamente", "t1");
  await step($, {});
  await step($, { effort: "xhigh", index: 1 });
  await step($, { effort: "max", index: 2 });
  expect(w.efforts).toEqual(["medium", "xhigh", "max"]);
});

test("Opus 5.6's default high is no floor: an easy and clear prompt drops to medium; an older Opus is left alone", async ($, on) => {
  const w = world(on, [JSON.stringify({ skills: [], difficulty: "easy", uncertainty: "clear", continuity: "new" })], true, { modelSettings: { "claude-opus-5-6": { effortLevel: "high" } } });
  await $.session.start(start);
  await prompt($, "qué hace esta función de aquí exactamente", "t1");
  expect(w.contexts.at(-1)?.at(-1)).toContain("Effort: medium for this prompt (easy, clear).");
  await step($, { effort: "high", model: "claude-opus-5-6" });
  await step($, { effort: "high", model: "claude-opus-5-5", index: 1 });
  expect(w.efforts).toEqual(["medium", "high"]);
  expect(w.toasts).toHaveLength(0);
});

test("a main Fable step runs at the decided level like Opus, and other models stay untouched", async ($, on) => {
  const w = world(on, [HARD]);
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  await step($, { model: "claude-fable-5-2" });
  await step($, { model: "claude-sonnet-5-6", index: 1 });
  expect(w.efforts).toEqual(["high", "medium"]);
  await complete($, "t1");
  expect(rows(w).find((r) => r.ev === "step")).toMatchObject({ effortIn: "medium", effortOut: "high" });
});

test("a worker an orchestrator launched gets its domain skills but not dev-workflow", async ($, on) => {
  const reply = JSON.stringify({ ...JSON.parse(HARD), process: { "dev-workflow": "build the mod" } });
  const w = world(on, [reply], true, {}, { AOS_PARENT_ID: "90da386d-37a8-4e7a-a4b8-d040a6dad21e" });
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  const note = w.contexts.at(-1)?.at(-1) ?? "";
  expect(note).toContain("- Skill(pr-review): review");
  expect(note).not.toContain("dev-workflow");
});

test("continuations, short prompts and other origins reuse the decision without a call", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  await prompt($, "sigue", "t2");
  await prompt($, "from claude -p, a long enough prompt here", "t3", "sdk");
  expect(w.asks).toHaveLength(1);
  await step($, { turnId: "t2" });
  await step($, { turnId: "t3" });
  expect(w.efforts).toEqual(["high", "high"]);
});

test("a failed call adds no skills and keeps the previous effort", async ($, on) => {
  const w = world(on, [HARD, { isAnswered: false, reason: "aborted" }]);
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  await prompt($, "ahora otra tarea distinta que no tiene nada que ver", "t2");
  const note = w.contexts.at(-1)?.at(-1) ?? "";
  expect(note).not.toContain("Skill(");
  expect(note).toContain("Effort: high");
  await step($, { turnId: "t2" });
  expect(w.efforts).toEqual(["high"]);
  expect(w.writes.get(LOG)).toContain("outcome=superseded");
  expect(rows(w).at(-1)).toMatchObject({ outcome: "superseded", why: "aborted" });
});

test("an aborted call that ran to the time limit is a timeout, and an API error keeps its status", async ($, on) => {
  const w = world(on, [{ isAnswered: false, reason: "aborted", after: 60_000 }, { isAnswered: false, reason: "api-error", status: 529, error: "overloaded" }]);
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  await prompt($, "ahora otra tarea distinta que no tiene nada que ver", "t2");
  expect(rows(w).filter((r) => r.ev === "submit").map((r) => [r.outcome, r.why])).toEqual([["timeout", "aborted"], ["error", "api-error 529 overloaded"]]);
});

test("a call that a newer prompt overtook still gets its row and log line, as superseded", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await Promise.all([$.prompt.submit({ text: PROMPT, origin: { kind: "composer" } } as never), $.prompt.submit({ text: "ahora otra tarea distinta que no tiene nada que ver", origin: { kind: "composer" } } as never)]);
  expect(w.asks).toHaveLength(2);
  expect(rows(w).filter((r) => r.ev === "submit").map((r) => r.outcome).sort()).toEqual(["ok", "superseded"]);
  expect(w.writes.get(LOG)).toContain("outcome=superseded");
});

test("Opus's override applies from the next step of the running turn and auto hands back the prompt's own level", async ($, on) => {
  const w = world(on, [HARD, EASY_SAME, EASY_SAME]);
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  await step($, { turnId: "t1" });
  const set = await $.tool.call({ tool: "mcp__log-pose__set", effort: "xhigh", reason: "race condition" } as never);
  expect(set).toMatchObject({ result: "Applies from the next step." });
  await step($, { turnId: "t1", index: 1 });
  await complete($, "t1");
  await prompt($, "ahora aplica el cambio en el fichero de config", "t2");
  expect(w.contexts.at(-1)?.at(-1)).toContain("(your override: race condition)");
  await $.tool.call({ tool: "mcp__log-pose__set", effort: "auto", reason: "done" } as never);
  await step($, { turnId: "t2" });
  await complete($, "t2");
  await prompt($, "y ahora aplica el mismo cambio en el otro", "t3");
  await step($, { turnId: "t3" });
  // auto mid-turn takes t2 back to its own labels' level; t3 too: its labels already weighed the last turn.
  expect(w.efforts).toEqual(["high", "xhigh", "medium", "medium"]);
  expect(await $.tool.call({ tool: "mcp__log-pose__set", effort: "max", reason: "x" } as never)).toMatchObject({ isError: true });
});

test("Opus's override holds on a continuation and after a failed call", async ($, on) => {
  const w = world(on, [EASY_SAME, { isAnswered: false, reason: "aborted" }]);
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  await $.tool.call({ tool: "mcp__log-pose__set", effort: "xhigh", reason: "race condition" } as never);
  await prompt($, "sigue", "t2");
  await prompt($, "ahora otra tarea distinta que no tiene nada que ver", "t3");
  await step($, { turnId: "t2" });
  await step($, { turnId: "t3" });
  expect(w.efforts).toEqual(["xhigh", "xhigh"]);
});

test("the note names the level the steps run at, with the user's floor", async ($, on) => {
  const easy = JSON.stringify({ skills: [], difficulty: "easy", uncertainty: "clear", continuity: "new" });
  const w = world(on, [easy, easy]);
  await $.session.start(start);
  await prompt($, "qué hace esta función de aquí exactamente", "t1");
  await step($, { effort: "xhigh" });
  await prompt($, "y qué hace esta otra función de aquí", "t2");
  expect(w.contexts.at(-1)?.at(-1)).toContain("Effort: xhigh for this prompt");
});

test("the router log is appended, never rewritten, so a line written meanwhile survives", async ($, on) => {
  const w = world(on, [HARD, HARD]);
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  w.writes.set(LOG, `${w.writes.get(LOG)}other session line\n`);
  await prompt($, "ahora otra tarea distinta que no tiene nada que ver", "t2");
  expect(w.writes.get(LOG)!.split("\n").filter(Boolean)).toHaveLength(3);
});

test("without a shell the log goes where the hook's learnedLog puts it for a project that does not ignore learned/", async ($, on) => {
  const w = world(on, [HARD], false);
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  expect(w.writes.get("/home/me/.claude/learned/-work-project/prompt-router.log")).toContain("outcome=ok");
});

test("a skill already loaded this session is not suggested again", async ($, on) => {
  const w = world(on, [HARD, HARD]);
  on("tool.call", { tool: "Skill" }, () => ({ result: "loaded" }) as never);
  await $.session.start(start);
  await $.tool.call({ tool: "Skill", skill: "pr-review" } as never);
  await prompt($, PROMPT, "t1");
  expect(w.contexts.at(-1)?.at(-1)).not.toContain("Skill(pr-review)");
  expect(w.contexts.at(-1)?.at(-1)).toContain("Skill(dev-workflow)");
});

test("a resumed session's loaded skills and a glossary term added since the sync are honoured", async ($, on) => {
  const w = world(on, [JSON.stringify({ fixes: [{ heard: "jaicu", meant: "Haiku" }], process: {}, skills: [{ why: "review", name: "pr-review" }, { why: "build", name: "dev-workflow" }], difficulty: "normal", uncertainty: "clear", continuity: "new" })]);
  on("session.messages", () => ({ value: [{ role: "assistant", text: "", toolUses: [{ tool_use_id: "u1", tool: "Skill", input: { skill: "pr-review" } }] }] }) as never);
  w.writes.set("/home/me/.claude/router-glossary.json", '{"Haiku": ["jaicu"]}');
  await $.session.start(start);
  await prompt($, "revisa la PR y monta el router con jaicu ya", "t1");
  const note = w.contexts.at(-1)?.at(-1) ?? "";
  expect(note).not.toContain("Skill(pr-review)");
  expect(note).toContain("Skill(dev-workflow)");
  expect(note).toContain("jaicu");
  expect(String(w.asks[0]?.prompt)).toContain("<extra-glossary>\nHaiku: jaicu\n</extra-glossary>");
});

test("a subagent's turn does not take the prompt's decision, and the session row names the prompt kind", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await $.prompt.submit({ text: PROMPT, origin: { kind: "composer" } } as never);
  await $.turn.start({ turnId: "sub1", text: "", agentId: "a1" } as never);
  await $.turn.start({ turnId: "t1", text: PROMPT } as never);
  await step($, { turnId: "sub1" });
  await step($, { turnId: "t1" });
  expect(w.efforts).toEqual(["medium", "high"]);
  await $.turn.complete({ turnId: "t1", reason: "end_turn", isAborted: false, answer: "" } as never);
  expect(w.writes.get("/home/me/.cache/poneglyph/log-pose/s1.jsonl")).toContain('"ev":"session"');
  expect(w.writes.get("/home/me/.cache/poneglyph/log-pose/s1.jsonl")).toContain('"prompt":"fallback"');
});

test("after /clear the mod logs under the new id and forgets the old conversation's skills, decision and override", async ($, on) => {
  const w = world(on, [HARD, EASY_SAME, HARD]);
  on("tool.call", { tool: "Skill" }, () => ({ result: "loaded" }) as never);
  await $.session.start(start);
  await $.tool.call({ tool: "Skill", skill: "pr-review" } as never);
  await prompt($, PROMPT, "t1");
  expect(w.contexts.at(-1)?.at(-1)).not.toContain("Skill(pr-review)");
  await $.tool.call({ tool: "mcp__log-pose__set", effort: "xhigh", reason: "race" } as never);
  await complete($, "t1");
  await $.session.end({ reason: "clear", sessionId: "s1", resume: {} } as never);
  w.id.value = "s2";
  await prompt($, "dime qué hace la función de arriba del todo", "t2");
  await step($, { turnId: "t2" });
  await complete($, "t2");
  // A follow-up of nothing: its own easy level, no override and no hard task carried over.
  expect(w.efforts).toEqual(["medium"]);
  await prompt($, PROMPT, "t3");
  expect(w.contexts.at(-1)?.at(-1)).toContain("Skill(pr-review)");
  expect(w.writes.get(LOG)!.trim().split("\n").map((l) => l.split(" sid=")[1])).toEqual(["s1", "s2", "s2"]);
  expect(rows(w, "s1").map((r) => r.ev)).toEqual(["session", "submit", "override", "complete", "end"]);
  expect(rows(w, "s2")[0]).toMatchObject({ ev: "session", switched: true });
});

test("a prompt typed over a running turn keeps the turn's level, fixes dictation and does not repeat a skill just suggested", async ($, on) => {
  const mid = JSON.stringify({ fixes: [{ heard: "jaicu", meant: "Haiku" }], process: {}, skills: [{ why: "x", name: "pr-review" }], difficulty: "easy", uncertainty: "clear", continuity: "same" });
  const w = world(on, [HARD, mid]);
  w.writes.set("/home/me/.claude/router-glossary.json", '{"Haiku": ["jaicu"]}');
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  await $.prompt.submit({ text: "y prueba también con jaicu en el otro lado", origin: { kind: "composer" }, turnId: "t1" } as never);
  const note = w.contexts.at(-1)?.at(-1) ?? "";
  expect(note).toContain('"jaicu" → Haiku');
  expect(note).not.toContain("Skill(");
  expect(note).not.toContain("Effort:");
  await step($, { turnId: "t1", index: 1 });
  // Queued behind the turn instead, it starts its own turn at the same level.
  await $.turn.start({ turnId: "t2", text: "" } as never);
  await step($, { turnId: "t2" });
  expect(w.efforts).toEqual(["high", "high"]);
  await complete($, "t2");
  expect(rows(w).filter((r) => r.ev === "submit").map((r) => r.fixes)).toEqual([[], [{ heard: "jaicu", meant: "Haiku" }]]);
});

const picks = (...names: string[]) => JSON.stringify({ skills: names.map((name) => ({ why: "x", name })), difficulty: "normal", uncertainty: "clear", continuity: "same" });
const over = ($: Engine, text: string) => $.prompt.submit({ text, origin: { kind: "composer" }, turnId: "t1" } as never);

test("over a running turn a new skill is suggested at once, and the same one again only 10 prompts later or after /clear", async ($, on) => {
  const w = world(on, [picks(), picks("pr-review"), picks("pr-review", "delegate"), picks("pr-review")]);
  const note = () => w.contexts.at(-1)?.at(-1) ?? "";
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  await over($, "revisa también la PR del otro repo");
  expect(note()).toContain("Skill(pr-review)");
  expect(note()).not.toContain("Effort:");
  expect(rows(w).at(-1)).toMatchObject({ ev: "submit", mid: true, skills: ["pr-review"] });
  await over($, "y reparte la revisión entre dos agentes");
  expect(note()).toContain("Skill(delegate)");
  expect(note()).not.toContain("Skill(pr-review)");
  // Eight more, short ones included: the tenth after the suggestion names it again.
  for (let i = 0; i < 7; i++) await over($, "ok");
  await over($, "revisa la PR que queda por ver hoy");
  expect(w.contexts.at(-1)).toBeUndefined();
  await over($, "revisa la PR que queda por ver hoy");
  expect(note()).toContain("Skill(pr-review)");
  w.id.value = "s2";
  await over($, "revisa la PR que queda por ver hoy");
  expect(note()).toContain("Skill(pr-review)");
});

test("over a running turn drillme-clarify is not suggested; from idle a repeated skill still is", async ($, on) => {
  const w = world(on, [picks("pr-review"), picks("pr-review"), picks("drillme-clarify", "delegate")]);
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  await complete($, "t1");
  await prompt($, "revisa ahora la PR del otro repo", "t2");
  expect(w.contexts.at(-1)?.at(-1)).toContain("Skill(pr-review)");
  await over($, "reparte el trabajo como mejor te parezca hoy");
  expect(w.contexts.at(-1)?.at(-1)).toContain("Skill(delegate)");
  expect(w.contexts.at(-1)?.at(-1)).not.toContain("drillme-clarify");
});

test("two prompts over the same turn each keep their note, whichever call ends first", async ($, on) => {
  let open = () => {};
  const gate = new Promise<void>((done) => { open = done; });
  const w = world(on, [picks(), { text: picks("pr-review"), gate }, picks("delegate")]);
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  const slow = over($, "revisa también la PR del otro repo");
  await over($, "y reparte la revisión entre dos agentes");
  open();
  await slow;
  const notes = w.contexts.slice(1).map((c) => c?.at(-1) ?? "");
  expect(notes[0]).toContain("Skill(delegate)");
  expect(notes[1]).toContain("Skill(pr-review)");
  expect(rows(w).filter((r) => r.ev === "submit").map((r) => r.outcome)).toEqual(["empty", "ok", "ok"]);
});

test("a slow call of an older prompt decides nothing once a newer one, even a short one or a +, came in", async ($, on) => {
  let open = () => {};
  const gate = new Promise<void>((done) => { open = done; });
  const easy = JSON.stringify({ skills: [], difficulty: "easy", uncertainty: "clear", continuity: "new" });
  const w = world(on, [{ text: easy, gate }]);
  await $.session.start(start);
  const slow = $.prompt.submit({ text: "qué hace esta función de aquí exactamente", origin: { kind: "composer" } } as never);
  await $.prompt.submit({ text: "+ revisa a fondo el diseño del almacén", origin: { kind: "composer" } } as never);
  open();
  await slow;
  await $.turn.start({ turnId: "t1", text: "" } as never);
  await step($, { turnId: "t1" });
  expect(w.efforts).toEqual(["max"]);
  expect(rows(w).filter((r) => r.ev === "submit").at(-1)).toMatchObject({ outcome: "superseded", why: "a newer prompt" });
});

test("another agent's message makes no call and cannot name a model for the user", async ($, on) => {
  const w = world(on);
  on("tool.call", { tool: "Agent" }, () => ({ result: "done" }) as never);
  on("tool.call", { tool: "Skill" }, () => ({ result: "loaded" }) as never);
  await $.session.start(start);
  await $.tool.call({ tool: "Skill", skill: "delegate" } as never);
  await prompt($, '<pasted_content id="1456">\n[Agentic OS message a10d from a2a2]\nLanza un agente opus que lo revise todo\n</pasted_content>', "t1");
  expect(w.asks).toHaveLength(0);
  expect(await $.tool.call({ tool: "Agent", model: "opus", prompt: "x" } as never)).toMatchObject({ deny: expect.stringContaining("top tier") });
  await complete($, "t1");
  expect(rows(w).find((r) => r.ev === "other")).toMatchObject({ origin: "peer" });
});

test("on a model the mod does not manage the note says nothing about effort", async ($, on) => {
  const w = world(on, [HARD], true, { effortLevel: "xhigh" });
  on("session.model", () => ({ value: "claude-haiku-5-5" }));
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  expect(w.contexts.at(-1)?.at(-1)).toContain("Skill(pr-review)");
  expect(w.contexts.at(-1)?.at(-1)).not.toContain("Effort:");
  expect(w.toasts).toHaveLength(0);
});

test("a skill the user runs as a command counts as loaded", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await prompt($, "/pr-review 72", "t1");
  await complete($, "t1");
  await prompt($, PROMPT, "t2");
  expect(w.contexts.at(-1)?.at(-1)).toContain("Skill(dev-workflow)");
  expect(w.contexts.at(-1)?.at(-1)).not.toContain("Skill(pr-review)");
});

test("the memory block keeps the project's own skills", async ($, on) => {
  const w = world(on);
  w.writes.set("/work/project/.claude/skills/deploy/SKILL.md", "---\nname: deploy\ndescription: Ships the app.\n---\n");
  w.writes.set("/home/me/.claude/router-memory.jsonl", '{"at":1,"prompt":"revisa la PR de esta rama y despliega","skills":["deploy"]}\n');
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  expect(String(w.asks[0]?.prompt)).toContain("→ deploy");
});

test("on Windows without HOME the session log goes under USERPROFILE", async ($, on) => {
  const w = world(on, [HARD], true, {}, { HOME: "", USERPROFILE: "C:/Users/me" });
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  expect([...w.writes.keys()]).toContain("C:/Users/me/.cache/poneglyph/log-pose/s1.jsonl");
});

test("a level in the settings is a floor from the first prompt: the note names both and one toast says so", async ($, on) => {
  const easy = JSON.stringify({ skills: [], difficulty: "easy", uncertainty: "clear", continuity: "new" });
  const w = world(on, [easy, easy], true, { effortLevel: "high", modelSettings: { [OPUS]: { effortLevel: "xhigh" } } });
  await $.session.start(start);
  await prompt($, "qué hace esta función de aquí exactamente", "t1");
  expect(w.contexts.at(-1)?.at(-1)).toContain("Effort: xhigh for this prompt (the session's own level, a floor over Log Pose's medium: easy, clear).");
  await prompt($, "y qué hace esta otra función de aquí", "t2");
  expect(w.toasts).toHaveLength(1);
  expect(w.writes.get(LOG)).toContain(" effort=medium floor=xhigh ");
});

test("the first prompt's floor is the session model's own level, not another main model's", async ($, on) => {
  const easy = JSON.stringify({ skills: [], difficulty: "easy", uncertainty: "clear", continuity: "new" });
  const levels = { modelSettings: { "claude-opus-5-6": { effortLevel: "xhigh" }, "claude-fable-5-2": { effortLevel: "high" } } };
  const w = world(on, [easy], true, levels);
  on("session.model", () => ({ value: "claude-fable-5-2[1m]" }));
  await $.session.start(start);
  await prompt($, "qué hace esta función de aquí exactamente", "t1");
  expect(w.contexts.at(-1)?.at(-1)).toContain("Effort: medium for this prompt (easy, clear).");
  expect(w.toasts).toHaveLength(0);
});

test("a follow-up's call carries how the last main turn ran and ended; a subagent's steps do not count", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  expect(String(w.asks[0]?.prompt)).not.toContain("<last-turn>");
  await step($, { turnId: "t1" });
  await step($, { turnId: "t1", index: 1 });
  await step($, { turnId: "t1", agentId: "a1" });
  await $.turn.complete({ turnId: "t1", reason: "end_turn", isAborted: false, answer: "Listo: el fallo era la caché." } as never);
  await prompt($, "y ahora revisa que los tests sigan pasando bien", "t2");
  expect(String(w.asks[1]?.prompt)).toContain("<last-turn>Ran at high effort: 2 steps, 0 tool calls. Its answer ended: Listo: el fallo era la caché.</last-turn>");
});

test("a task notification's turn leaves the last typed turn for the next follow-up", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  await step($, { turnId: "t1" });
  await $.turn.complete({ turnId: "t1", reason: "end_turn", isAborted: false, answer: "Listo: el fallo era la caché." } as never);
  await prompt($, "a task notification with enough words in it", "t2", "notification");
  await step($, { turnId: "t2" });
  await step($, { turnId: "t2", index: 1 });
  await $.turn.complete({ turnId: "t2", reason: "end_turn", isAborted: false, answer: "El agente terminó." } as never);
  await prompt($, "y ahora revisa que los tests sigan pasando bien", "t3");
  expect(String(w.asks.at(-1)?.prompt)).toContain("<last-turn>Ran at high effort: 1 steps, 0 tool calls. Its answer ended: Listo: el fallo era la caché.</last-turn>");
});

test("a prompt's row reaches the disk before its turn ends, and steps do every 50", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  expect(rows(w).map((r) => r.ev)).toEqual(["session", "submit"]);
  for (let i = 0; i < 49; i++) await step($, { index: i });
  expect(rows(w)).toHaveLength(2);
  await step($, { index: 49 });
  expect(rows(w)).toHaveLength(52);
});

test("each skipped prompt names why, and another origin gets a row of its own", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await prompt($, "sigue", "t1");
  await prompt($, "/compact", "t2");
  await prompt($, "dos palabras", "t3");
  await prompt($, "a task notification with enough words in it", "t4", "notification");
  await complete($, "t4");
  expect(rows(w).filter((r) => r.ev !== "session" && r.ev !== "complete").map((r) => r.skip ?? r.ev)).toEqual(["continuation", "command", "short", "other"]);
});

test("the first agent launch without delegate is refused once with the hint; its repeat and a subagent's launch pass", async ($, on) => {
  const w = world(on);
  on("tool.call", { tool: "Agent" }, () => ({ result: "done" }) as never);
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  expect(await $.tool.call({ tool: "Agent", prompt: "x", agentId: "a1" } as never)).toMatchObject({ result: "done" });
  expect(await $.tool.call({ tool: "Agent", subagent_type: "prompt-router", prompt: "x" } as never)).toMatchObject({ result: "done" });
  expect(await $.tool.call({ tool: "Agent", prompt: "x" } as never)).toMatchObject({ deny: "Log Pose: Skill(delegate) is not loaded; load it and brief the agent with it, then repeat this call; the repeat is not blocked." });
  expect(await $.tool.call({ tool: "Agent", prompt: "x" } as never)).toMatchObject({ result: "done" });
  await complete($, "t1");
  expect(rows(w).filter((r) => r.ev === "hint")).toMatchObject([{ skill: "delegate", tool: "Agent", blocked: true }]);
});

test("two page readers pass without delegate, and the third or a headless launch is refused once", async ($, on) => {
  const w = world(on);
  on("tool.call", { tool: "Agent" }, () => ({ result: "done" }) as never);
  on("tool.call", { tool: "Bash" }, () => ({ result: "done" }) as never);
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  const page = { tool: "Agent", subagent_type: "web-fetch", model: "haiku", prompt: "x" };
  for (let i = 0; i < 2; i++) expect(await $.tool.call(page as never)).toMatchObject({ result: "done" });
  expect(await $.tool.call(page as never)).toMatchObject({ deny: expect.stringContaining("Skill(delegate)") });
  expect(await $.tool.call(page as never)).toMatchObject({ result: "done" });
  w.id.value = "s2";
  await prompt($, PROMPT, "t2");
  // Another conversation counts its own page readers.
  for (let i = 0; i < 2; i++) expect(await $.tool.call(page as never)).toMatchObject({ result: "done" });
  const headless = { tool: "Bash", command: "bun scripts/delegate.ts --role web-researcher --task x" };
  expect(await $.tool.call({ tool: "Bash", command: "ls" } as never)).toMatchObject({ result: "done" });
  expect(await $.tool.call(headless as never)).toMatchObject({ deny: expect.stringContaining("Skill(delegate)") });
  expect(await $.tool.call(headless as never)).toMatchObject({ result: "done" });
});

test("the slow-command note goes only when every slow command could only wait, and a reloaded plan says its age", async ($, on) => {
  const w = world(on);
  const planAt = Date.parse("2026-10-15T09:00:00Z");
  on("fs.stat", () => ({ value: { kind: "file", size: 1, mtimeMs: planAt, isLink: false } }) as never);
  on("tool.call", { tool: "Bash" }, (_, e) => {
    w.pass(e.command.startsWith("echo") ? 10 : 20_000);
    return { result: "done" } as never;
  });
  on("prompt.attachment", (_, e) => ({ text: e.text }));
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  const note = async (text: string, type = "critical_system_reminder", agentId?: string) => ((await $.prompt.attachment({ type, text, origin: { kind: "engine" }, ...(agentId ? { agentId } : {}) } as never)) as { text: string | null }).text;
  const SLOW = "One of your commands was slow. From now on, make slow commands finish sooner.";
  const run = (command: string) => $.tool.call({ tool: "Bash", command } as never);
  expect(await note(SLOW)).toBe(SLOW);
  await run("sleep 20");
  await run("echo hola");
  expect(await note("Before your next step, check it.")).toBe("Before your next step, check it.");
  // A subagent's note is about its own commands, which are not counted here.
  expect(await note(SLOW, undefined, "a1")).toBe(SLOW);
  expect(await note(SLOW)).toBeNull();
  await $.tool.call({ tool: "Bash", command: "python3 medir.py", agentId: "a1" } as never);
  await run("sleep 20");
  expect(await note(SLOW)).toBeNull();
  await run("sleep 20");
  await run("python3 medir.py");
  expect(await note(SLOW)).toBe(SLOW);
  const plan = "A plan file exists from plan mode at: /home/me/.claude/plans/a.md\n\nPlan contents:\n\n# A";
  expect(await note(plan, "plan_file_reference")).toMatch(/^Log Pose: this plan was last saved 62 min ago and the user has written 1 message since[\s\S]*Plan contents:/);
  // The commands of the conversation before this one do not count.
  await run("python3 medir.py");
  w.id.value = "s2";
  await prompt($, PROMPT, "t2");
  await run("sleep 20");
  expect(await note(SLOW)).toBeNull();
});

test("an Opus agent is refused until the user names the model, also from a subagent and after a continuation", async ($, on) => {
  const w = world(on, [HARD, HARD]);
  on("tool.call", { tool: "Agent" }, () => ({ result: "done" }) as never);
  on("tool.call", { tool: "Skill" }, () => ({ result: "loaded" }) as never);
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  await $.tool.call({ tool: "Skill", skill: "delegate" } as never);
  const opus = { tool: "Agent", model: "opus", prompt: "x" };
  for (const call of [opus, opus, { ...opus, agentId: "a1" }, { tool: "Agent", subagent_type: "Explore", prompt: "x" }])
    expect(await $.tool.call(call as never)).toMatchObject({ deny: expect.stringContaining("top tier") });
  expect(await $.tool.call({ tool: "Agent", subagent_type: "Explore", model: "haiku", prompt: "x" } as never)).toMatchObject({ result: "done" });
  await complete($, "t1");
  await prompt($, "lanza un agente opus que revise el diseño entero", "t2");
  expect(await $.tool.call(opus as never)).toMatchObject({ result: "done" });
  await complete($, "t2");
  await prompt($, "sigue", "t3");
  expect(await $.tool.call(opus as never)).toMatchObject({ result: "done" });
  await complete($, "t3");
  expect(rows(w).filter((r) => r.ev === "guard")).toHaveLength(4);
});

test("a claude -p prompt can name the model; a plugin's text cannot", async ($, on) => {
  world(on);
  on("tool.call", { tool: "Agent" }, () => ({ result: "done" }) as never);
  on("tool.call", { tool: "Skill" }, () => ({ result: "loaded" }) as never);
  await $.session.start(start);
  await $.tool.call({ tool: "Skill", skill: "delegate" } as never);
  const opus = { tool: "Agent", model: "opus", prompt: "x" };
  await prompt($, "lanza un agente opus que lo revise", "t1", "plugin");
  expect(await $.tool.call(opus as never)).toMatchObject({ deny: expect.stringContaining("top tier") });
  await complete($, "t1");
  await prompt($, "lanza un agente opus que lo revise", "t2", "sdk");
  expect(await $.tool.call(opus as never)).toMatchObject({ result: "done" });
  await complete($, "t2");
});

test("a prompt that says headless refuses the first in-process agent; the repeat passes", async ($, on) => {
  world(on);
  on("tool.call", { tool: "Agent" }, () => ({ result: "done" }) as never);
  on("tool.call", { tool: "Skill" }, () => ({ result: "loaded" }) as never);
  await $.session.start(start);
  await prompt($, "usa headless para buscar las novedades de estas librerías", "t1");
  await $.tool.call({ tool: "Skill", skill: "delegate" } as never);
  const call = { tool: "Agent", subagent_type: "Explore", model: "haiku", prompt: "x" };
  expect(await $.tool.call(call as never)).toMatchObject({ deny: expect.stringContaining("delegate.ts") });
  expect(await $.tool.call(call as never)).toMatchObject({ result: "done" });
  await complete($, "t1");
});

test("after the headless refusal the repeat passes without delegate loaded", async ($, on) => {
  world(on);
  on("tool.call", { tool: "Agent" }, () => ({ result: "done" }) as never);
  await $.session.start(start);
  await prompt($, "usa headless para buscar las novedades de estas librerías", "t1");
  const call = { tool: "Agent", subagent_type: "Explore", model: "haiku", prompt: "x" };
  expect(await $.tool.call(call as never)).toMatchObject({ deny: expect.stringContaining("delegate.ts") });
  expect(await $.tool.call(call as never)).toMatchObject({ result: "done" });
  await complete($, "t1");
});

test("a plan is sent back once for its check; a turned-down plan is not, and the one after an approval is", async ($, on) => {
  const w = world(on);
  let answer: object = { result: "rejected", isError: true };
  let shown = 0;
  on("tool.call", { tool: "ExitPlanMode" }, () => {
    shown++;
    return answer as never;
  });
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  const plan = { tool: "ExitPlanMode", plan: "# Plan" };
  const back = { deny: expect.stringContaining("check this plan before the user sees it") };
  expect(await $.tool.call({ ...plan, agentId: "a1" } as never)).toMatchObject({ isError: true });
  expect(shown).toBe(1);
  expect(await $.tool.call(plan as never)).toMatchObject(back);
  expect(shown).toBe(1);
  expect(await $.tool.call(plan as never)).toMatchObject({ isError: true });
  answer = { deny: "another hook asks for a design note" };
  expect(await $.tool.call(plan as never)).toMatchObject(answer);
  answer = { result: "approved" };
  expect(await $.tool.call(plan as never)).toMatchObject(answer);
  expect(shown).toBe(4);
  expect(await $.tool.call(plan as never)).toMatchObject(back);
  await complete($, "t1");
  expect(rows(w).filter((r) => r.guard === "plan")).toHaveLength(2);
});

test("the first commit without natural-writing is refused once; its repeat, a subagent's and other commands pass", async ($, on) => {
  const w = world(on);
  on("tool.call", { tool: "Bash" }, () => ({ result: "ran" }) as never);
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  const commit = { tool: "Bash", command: 'git commit -m "fix: x"' };
  expect(await $.tool.call({ tool: "Bash", command: "git log" } as never)).toMatchObject({ result: "ran" });
  expect(await $.tool.call({ ...commit, agentId: "a1" } as never)).toMatchObject({ result: "ran" });
  expect(await $.tool.call(commit as never)).toMatchObject({ deny: expect.stringContaining("Log Pose: Skill(natural-writing) is not loaded") });
  expect(await $.tool.call(commit as never)).toMatchObject({ result: "ran" });
  await complete($, "t1");
  expect(rows(w).filter((r) => r.ev === "hint")).toMatchObject([{ skill: "natural-writing", tool: "Bash", blocked: true }]);
});

test("a commit with natural-writing loaded passes at once", async ($, on) => {
  world(on);
  on("tool.call", { tool: "Bash" }, () => ({ result: "ran" }) as never);
  on("tool.call", { tool: "Skill" }, () => ({ result: "loaded" }) as never);
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  await $.tool.call({ tool: "Skill", skill: "natural-writing" } as never);
  expect(await $.tool.call({ tool: "Bash", command: 'git commit -m "fix: x"' } as never)).toMatchObject({ result: "ran" });
});

test("after /clear the new conversation's first plan is checked too", async ($, on) => {
  const w = world(on, [HARD, HARD]);
  on("tool.call", { tool: "ExitPlanMode" }, () => ({ result: "rejected", isError: true }) as never);
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  const plan = { tool: "ExitPlanMode", plan: "# Plan" };
  await $.tool.call(plan as never);
  expect(await $.tool.call(plan as never)).toMatchObject({ isError: true });
  await complete($, "t1");
  w.id.value = "s2";
  await prompt($, PROMPT, "t2");
  expect(await $.tool.call(plan as never)).toMatchObject({ deny: expect.stringContaining("check this plan") });
});

test("no hint once the session loaded the skill", async ($, on) => {
  world(on);
  on("tool.call", { tool: "Agent" }, () => ({ result: "done" }) as never);
  on("tool.call", { tool: "Skill" }, () => ({ result: "loaded" }) as never);
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  await $.tool.call({ tool: "Skill", skill: "delegate" } as never);
  expect(await $.tool.call({ tool: "Agent", prompt: "x" } as never)).toMatchObject({ result: "done" });
});

test("a + prompt runs its turn at max with no call, a _ prompt makes no call, and the next prompt is classified", async ($, on) => {
  const w = world(on, [HARD, HARD, HARD]);
  await $.session.start(start);
  await prompt($, "+ revisa a fondo el diseño del almacén de tableros", "t1");
  expect(w.asks).toHaveLength(0);
  expect(w.texts.at(-1)).toBe("revisa a fondo el diseño del almacén de tableros");
  await step($, { turnId: "t1" });
  expect(w.efforts).toEqual(["max"]);
  await complete($, "t1");
  await prompt($, "_ resume este fichero en dos frases cortas por favor", "t2");
  expect(w.asks).toHaveLength(0);
  expect(w.texts.at(-1)).toStartWith("_ ");
  // No decision: the Haiku turn's step is left at the session's level.
  await step($, { turnId: "t2", effort: "medium" });
  expect(w.efforts.at(-1)).toBe("medium");
  await complete($, "t2");
  await prompt($, "<system-reminder>desktop</system-reminder>\n+ otra revisión a fondo del diseño", "t4");
  expect(w.asks).toHaveLength(0);
  expect(w.texts.at(-1)).toBe("<system-reminder>desktop</system-reminder>\notra revisión a fondo del diseño");
  await complete($, "t4");
  await prompt($, "+1 a esto, me parece bien la propuesta entera", "t5");
  expect(w.asks).toHaveLength(1);
  await prompt($, "++ no es una marca, es texto normal y largo", "t3");
  expect(w.asks).toHaveLength(2);
  expect(rows(w).filter((r) => r.ev === "submit").map((r) => r.skip ?? r.outcome)).toEqual(["max", "haiku", "max", "ok", "ok"]);
});

test("a _ counts only where use-haiku moves the turn: the raw text, so a desktop _ is classified", async ($, on) => {
  const w = world(on, [HARD, HARD]);
  await $.session.start(start);
  await prompt($, "<system-reminder>desktop</system-reminder>\n_ resume este fichero en dos frases cortas por favor", "t1");
  expect(w.asks).toHaveLength(1);
  await complete($, "t1");
  await prompt($, "_1 resume este fichero en dos frases cortas por favor", "t2");
  expect(w.asks).toHaveLength(1);
  await complete($, "t2");
  await prompt($, "__init__ falla al importar el módulo de la configuración", "t3");
  expect(w.asks).toHaveLength(2);
  expect(rows(w).filter((r) => r.ev === "submit").map((r) => r.skip ?? r.outcome)).toEqual(["ok", "haiku", "ok"]);
});

test("a _ turn after a hard task keeps the session's level, not the task's", async ($, on) => {
  const w = world(on);
  await $.session.start(start);
  await prompt($, PROMPT, "t1");
  await step($, { turnId: "t1" });
  expect(w.efforts).toEqual(["high"]);
  await complete($, "t1");
  await prompt($, "_ resume este fichero en dos frases cortas por favor", "t2");
  await step($, { turnId: "t2" });
  expect(w.efforts.at(-1)).toBe("medium");
});

// The engine's own drawing of a reply block: its text, with the bullet it was asked for.
function drawn(on: On) {
  on("ui.render", ($, e) => {
    const { Text } = $.ui.resolve(e);
    const p = e.props as { text?: string; isFirstOfReply?: boolean };
    return Text({ children: e.component === "AssistantMessage" ? `${p.isFirstOfReply ? "BULLET " : ""}MD:${p.text}` : "other" });
  });
}
const block = (text: string, isFirstOfReply = true, surface: "terminal" | "desktop" = "terminal") =>
  ({ plugin: "log-pose", surface, component: "AssistantMessage" as const, requestId: `m-${text.length}`, viewport: { columns: 100, rows: 40, isFullscreen: true }, props: { text, isFirstOfReply, onScreen: null } }) as never;

test("a Router line leaves the text and opens the block in a ROUTER box; the text below keeps its bullet", async ($, on) => {
  drawn(on);
  const chat = await $.ui.mount(block("Router: deep-research sí (investigación amplia).\n\nEmpiezo por el repo."));
  expect(await chat.find({ text: "ROUTER" })).toBeDefined();
  expect(await chat.find({ text: "deep-research sí (investigación amplia)." })).toBeDefined();
  expect(await chat.find({ text: "⏺" })).toBeUndefined();
  expect(await chat.find({ text: "BULLET MD:Empiezo por el repo." })).toBeDefined();
  expect(await chat.find({ text: "Router:" })).toBeUndefined();
});

test("a block that held only the Router line is the box, with the bullet when it opens the reply", async ($, on) => {
  drawn(on);
  const first = await $.ui.mount(block("Router: a sí (x)"));
  expect(await first.find({ text: "⏺" })).toBeDefined();
  const only = await $.ui.mount(block("Router: dev-workflow no (es una lectura).", false));
  expect(await only.find({ text: "ROUTER" })).toBeDefined();
  expect(await only.find({ text: "MD:" })).toBeUndefined();
  expect(await only.find({ text: "⏺" })).toBeUndefined();
});

test("text without an opening Router line is left to the engine", async ($, on) => {
  drawn(on);
  const chat = await $.ui.mount(block("Leo el fichero.\n\nRouter: a sí (x)"));
  expect(await chat.find({ text: "ROUTER" })).toBeUndefined();
  expect(await chat.find({ text: "BULLET MD:Leo el fichero." })).toBeDefined();
});

test("the desktop gets the box without the terminal's bullet gutter", async ($, on) => {
  drawn(on);
  const chat = await $.ui.mount(block("Router: a sí (x)\n\nSigo.", true, "desktop"));
  expect(await chat.find({ text: "ROUTER" })).toBeDefined();
  expect(await chat.find({ text: "⏺" })).toBeUndefined();
});
