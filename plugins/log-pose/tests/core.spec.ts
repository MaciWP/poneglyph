import { describe, expect, test } from "bun:test";
import { extractRouter } from "../hooks/core.ts";
import {
  MATRIX, appendCapped, buildNote, classifierPrompt, clipDescription, decide, effortNote, floorOf, fromPeer, isContinuation, isManaged, isVariant,
  extraGlossary, logLine, mergeGlossaries, parseAgentFile, parseMemory, parseReply, pastFor, isSlowNote, onlyWaits, phaseHint, planPath, prose, purposeOf, tierBlock, headlessBlock, routable, settingsEffort, typedText, skillFrontmatter, skillsInHistory, soundsLike, stalePlanNote,
} from "../hooks/core.ts";

const AGENT = `---
name: prompt-router
model: haiku
---
You read one prompt.

Glossary (term: heard variants):
Agentic OS: agentic os, isentic | Codex: codes

Catalog (name: description):
- dev-workflow: The development loop.
- pr-review: Reviews a PR.
- poneglyph-work:commit-message: Writes commits.
`;

const reply = (o: object) => `Here you go:\n\`\`\`json\n${JSON.stringify(o)}\n\`\`\``;
const LABELS = { difficulty: "hard", uncertainty: "some-doubt", continuity: "new" };

describe("decide", () => {
  test("only an easy and clear prompt drops to medium; every other one runs at high", () => {
    for (const continuity of ["new", "same"] as const) for (const [difficulty, row] of Object.entries(MATRIX)) for (const uncertainty of Object.keys(row)) {
      const labels = { difficulty, uncertainty, continuity } as Parameters<typeof decide>[0];
      expect(decide(labels, null, null).effort).toBe(difficulty === "easy" && uncertainty === "clear" ? "medium" : "high");
    }
  });

  test("no cell gives xhigh: only a same-task follow-up of a turn that ran high or xhigh escalates", () => {
    for (const row of Object.values(MATRIX)) for (const cell of Object.values(row)) expect(cell).not.toBe("xhigh");
    const hard = { difficulty: "hard", uncertainty: "unclear" } as const;
    expect(decide({ ...hard, continuity: "same" }, null, null, "high").effort).toBe("xhigh");
    expect(decide({ ...hard, continuity: "same" }, null, null, "xhigh").effort).toBe("xhigh");
    expect(decide({ ...hard, continuity: "same" }, null, null, "medium").effort).toBe("high");
    expect(decide({ ...hard, continuity: "new" }, null, null, "xhigh").effort).toBe("high");
    expect(decide({ difficulty: "hard", uncertainty: "some-doubt", continuity: "same" }, null, null, "xhigh").effort).not.toBe("xhigh");
  });

  test("the mod never goes past xhigh, but a max floor stays max", () => {
    for (const row of Object.values(MATRIX)) for (const cell of Object.values(row)) expect(cell).not.toBe("max");
    expect(decide({ difficulty: "hard", uncertainty: "unclear", continuity: "new" }, null, "max").effort).toBe("max");
    expect(decide({ difficulty: "easy", uncertainty: "clear", continuity: "new" }, null, "high").effort).toBe("high");
  });

  test("an override holds on the same task and clears on a new one", () => {
    expect(decide({ difficulty: "easy", uncertainty: "clear", continuity: "same" }, "high", null)).toMatchObject({ effort: "high", override: "high" });
    expect(decide({ difficulty: "easy", uncertainty: "clear", continuity: "new" }, "high", null)).toMatchObject({ effort: "medium", override: null });
  });

  test("a model's default and medium are not a floor; any other level is", () => {
    expect(floorOf("medium", "claude-fable-5-2")).toBeNull();
    expect(floorOf("high", "claude-fable-5-2")).toBeNull();
    expect(floorOf("low", "claude-fable-5-2")).toBe("low");
    expect(floorOf("high", "claude-opus-5-6")).toBeNull();
    expect(floorOf("medium", "claude-opus-5-6")).toBeNull();
    expect(floorOf("xhigh", "claude-opus-5-6")).toBe("xhigh");
    expect(floorOf(3, "claude-opus-5-6")).toBeNull();
  });

  test("a follow-up's level comes from its own labels, which the classifier gives with the last turn in view", () => {
    expect(decide({ difficulty: "easy", uncertainty: "clear", continuity: "same" }, null, null)).toMatchObject({ effort: "medium", task: "medium" });
    expect(decide({ difficulty: "hard", uncertainty: "unclear", continuity: "same" }, null, null)).toMatchObject({ effort: "high", task: "high" });
  });

  test("before a step names it, the session's level comes from the model's settings, then the global one", () => {
    expect(settingsEffort({ effortLevel: "high", modelSettings: { "claude-fable-5-2": { effortLevel: "xhigh" } } }, "claude-fable-5-2")).toBe("xhigh");
    expect(settingsEffort({ effortLevel: "high", modelSettings: { "claude-haiku-5-5": { effortLevel: "low" } } }, "claude-fable-5-2")).toBe("high");
    expect(settingsEffort({}, "claude-fable-5-2")).toBeNull();
  });
});

describe("prompts", () => {
  test("continuations and short prompts skip the call", () => {
    for (const t of ["sigue", "Continúa.", "ok", "dale!", "Sí", "go on"]) expect(isContinuation(t)).toBe(true);
    expect(isContinuation("sigue con el plan del mod")).toBe(false);
    expect(routable("arregla el typo")).toBeNull();
    expect(routable("/clear")).toBeNull();
    expect(routable("/goal revisa la PR de esta rama y deja comentarios")).toBe("revisa la PR de esta rama y deja comentarios");
  });

  test("the desktop app's reminder ahead of the typed prompt is left out, however long", () => {
    const reminder = `<system-reminder>\nThe user started this session without choosing a project folder. ${"x ".repeat(2200)}\n</system-reminder>\n\n`;
    const q = "Que crees que deberia hacer como programador para prepararme de cara a la IA?";
    expect(routable(reminder + q)).toBe(q);
    expect(routable(reminder)).toBeNull();
    expect(routable(`${reminder}sigue`)).toBeNull();
    expect(isContinuation(typedText(`${reminder}sigue`))).toBe(true);
  });

  test("the classifier prompt carries the previous request", () => {
    expect(classifierPrompt("x y", "", "", "")).toContain("<previous>(none)</previous>");
    expect(classifierPrompt("x y", "a".repeat(400), "<past>\n</past>", "")).toContain(`<previous>${"a".repeat(300)}</previous>`);
    const last = { level: "xhigh", steps: 152, tools: 140, aborted: false, answer: `${"b".repeat(400)} hecho, tests en verde.` };
    expect(classifierPrompt("x y", "", "", "", last)).not.toContain("<last-turn>");
    const block = classifierPrompt("x y", "arregla el login", "", "", last).split("\n\n").at(-1)!;
    expect(block).toStartWith("<last-turn>Ran at xhigh effort: 152 steps, 140 tool calls. Its answer ended: …");
    expect(block).toEndWith("hecho, tests en verde.</last-turn>");
    expect(block.length).toBeLessThan(420);
    expect(classifierPrompt("x y", "p", "", "", { ...last, level: null, aborted: true, answer: "" })).toContain("Ran at the session's effort: 152 steps, 140 tool calls, interrupted by the user. Its answer ended: (no text)");
  });
});

const SECTIONED = AGENT.replace("You read one prompt.\n", `You read one prompt.

Reply with one JSON object and nothing else. It has two lists, one set of answers and one effort answer.

fixes: misheard terms.
- Return [] when nothing was misheard.

process: four companions.

skills: catalog skills.

effort: deeper reasoning.

Examples:
<prompt>x</prompt>
{"effort": ""}

The glossary and the catalog come in a separate block.
`);

describe("agent file", () => {
  test("reads the catalog names and each glossary term with its variants", () => {
    const a = parseAgentFile(AGENT)!;
    expect([...a.known]).toEqual(["dev-workflow", "pr-review", "poneglyph-work:commit-message"]);
    expect([...a.terms]).toEqual([["agentic os", ["agentic os", "isentic"]], ["codex", ["codes"]]]);
    expect(parseAgentFile("no catalog here")).toBeNull();
  });

  test("keeps the agent's intro, fixes, process and skills, and puts the labels and examples in place of effort", () => {
    const a = parseAgentFile(SECTIONED)!;
    expect(a.kind).toBe("mod");
    const order = ["You read one prompt.", "with its keys in this order: task,", "fixes: misheard terms.", '- "heard" must sound like', "process: four companions.", "skills: catalog skills.", "task: what the request", "difficulty: how much", "Examples:", "Glossary (term: heard variants):", "Catalog (name: description):"];
    expect(order.map((t) => a.system.indexOf(t))).toEqual(order.map((t) => a.system.indexOf(t)).toSorted((x, y) => x - y));
    for (const t of order) expect(a.system).toContain(t);
    for (const gone of ["effort answer", "effort: deeper reasoning", '{"effort": ""}', "come in a separate block"]) expect(a.system).not.toContain(gone);
  });

  test("an agent file without those sections falls back to its body plus the rubric", () => {
    const a = parseAgentFile(AGENT)!;
    expect(a.kind).toBe("fallback");
    expect(a.system.startsWith("You read one prompt.")).toBe(true);
    expect(a.system).toContain('"continuity"');
    expect(parseAgentFile(SECTIONED.replace("\nskills: catalog skills.\n", "\n"))!.kind).toBe("fallback");
  });
});

describe("soundsLike", () => {
  test("keeps misheard terms and the glossary's own variants", () => {
    for (const [heard, meant, variants] of [["revo", "repo", []], ["pone grip", "Poneglyph", []], ["agent os", "Agentic OS", []], ["agente cost", "Agentic OS", []], ["cloud code", "Claude Code", []], ["glock", "Grok", []], ["jaiku", "Haiku", []], ["senitod", "Sonnet", ["senitod"]]] as const)
      expect([heard, soundsLike(heard, meant, variants)]).toEqual([heard, true]);
  });

  test("drops a word that only fits the topic", () => {
    for (const [heard, meant] of [["astra", "Codex"], ["company", "Opus"], ["high", "Haiku"], ["window", "worktree"], ["workboard", "Agentic OS"], ["orio", "Orca"], ["os", "Agentic OS"]] as const)
      expect([heard, soundsLike(heard, meant, [])]).toEqual([heard, false]);
  });

  test("a sound key of three letters or fewer only matches an identical key", () => {
    expect(soundsLike("PRO", "PR", ["pe erre"])).toBe(false);
    expect(soundsLike("pro", "prompt", ["prom", "pro"])).toBe(true);
    expect(soundsLike("hug", "hook", ["hug"])).toBe(true);
    expect(soundsLike("os", "Agentic OS", [])).toBe(false);
  });
});

describe("live memory", () => {
  test("glossaries merge like the hook's, only terms the agent file lacks go in the prompt, and fixes see every variant", () => {
    const g = mergeGlossaries(['{"Codex": ["codes"], "Haiku": ["jaiku"]}', '{"Haiku": ["jaicu"]}', "not json"]);
    expect(g).toEqual({ Codex: ["codes"], Haiku: ["jaiku", "jaicu"] });
    const extra = extraGlossary(g, new Map([["codex", ["codecs"]]]));
    expect([...extra.terms]).toEqual([["codex", ["codecs", "codes"]], ["haiku", ["jaiku", "jaicu"]]]);
    expect(extra.block).toBe("<extra-glossary>\nHaiku: jaiku, jaicu\n</extra-glossary>");
    expect(extraGlossary(g, new Map([["codex", []], ["haiku", []]])).block).toBe("");
  });

  test("skills loaded earlier come from the session's history", () => {
    const messages = [{ toolUses: [{ tool: "Skill", input: { skill: "pr-review" } }, { tool: "Read", input: { file_path: "x" } }] }, {}, { toolUses: [{ tool: "Skill", input: {} }] }];
    expect(skillsInHistory(messages)).toEqual(["pr-review"]);
  });
});

describe("parseReply", () => {
  const a = parseAgentFile(AGENT)!;
  const prompt = "revisa la PR de isentic y despliega";

  test("reads skills, companions, fixes and labels from fenced JSON", () => {
    const r = parseReply(reply({ fixes: [{ heard: "isentic", meant: "Agentic OS" }], process: { "dev-workflow": "despliega", "drillme-clarify": "\"\"" }, skills: [{ why: "revisa la PR", name: "pr-review" }], ...LABELS }), prompt, a.known, a.terms)!;
    expect(r.skills.map((s) => s.name)).toEqual(["pr-review", "dev-workflow"]);
    expect(r.fixes).toEqual([{ heard: "isentic", meant: "Agentic OS" }]);
    expect(r.labels).toEqual(LABELS as never);
  });

  test("drops fixes that only respell a right word", () => {
    const r = parseReply(reply({ fixes: [{ heard: "isentic", meant: "Agentic OS" }, { heard: "Agentic-OSes", meant: "Agentic OS" }], skills: [], ...LABELS }), `${prompt} en Agentic-OSes`, a.known, a.terms)!;
    expect(r.fixes).toEqual([{ heard: "isentic", meant: "Agentic OS" }]);
  });

  test("drops unknown, loaded and named skills, and fixes off the glossary or off its sound", () => {
    const r = parseReply(JSON.stringify({ fixes: [{ heard: "despliega", meant: "deploy" }, { heard: "despliega", meant: "Codex" }], skills: [{ name: "ghost" }, { name: "pr-review" }, { name: "dev-workflow" }], ...LABELS }), `${prompt} /dev-workflow`, a.known, a.terms, new Set(["pr-review"]))!;
    expect(r.skills).toEqual([]);
    expect(r.fixes).toEqual([]);
  });

  test("a corrected object written after the first one wins", () => {
    const first = JSON.stringify({ fixes: [{ heard: "isentic", meant: "Agentic OS" }], skills: [], ...LABELS });
    const second = JSON.stringify({ fixes: [], skills: [{ why: "revisa la PR", name: "pr-review" }], ...LABELS });
    const r = parseReply(`${first}\n\nCorrection: the first fix is not real.\n\n${second}`, prompt, a.known, a.terms)!;
    expect(r.fixes).toEqual([]);
    expect(r.skills.map((s) => s.name)).toEqual(["pr-review"]);
  });

  test("the same fix said twice is kept once", () => {
    const text = "el log pos falla y el log pos no avisa";
    const fixes = [{ heard: "log pos", meant: "Log Pose" }, { heard: "Log Pos", meant: "log pose" }];
    expect(parseReply(JSON.stringify({ fixes, skills: [], ...LABELS }), text, a.known, new Map([["log pose", ["log pos"]]]))!.fixes).toEqual([{ heard: "log pos", meant: "Log Pose" }]);
  });

  test("a fix may land on a catalog name when it sounds like one of its parts", () => {
    const known = new Set([...a.known, "drillme-clarify"]);
    const text = "usa trillme antes de tocar nada en el plan";
    const fixes = [{ heard: "trillme", meant: "drillme-clarify" }, { heard: "trillme", meant: "dev-workflow" }, { heard: "plan", meant: "pr-review" }];
    expect(parseReply(JSON.stringify({ fixes, skills: [], ...LABELS }), text, known, a.terms)!.fixes).toEqual([{ heard: "trillme", meant: "drillme-clarify" }]);
  });

  test("bad labels give null labels, no JSON gives null", () => {
    expect(parseReply(JSON.stringify({ skills: [], difficulty: "huge" }), prompt, a.known, null)!.labels).toBeNull();
    expect(parseReply("I cannot help with that", prompt, a.known, null)).toBeNull();
    expect(parseReply('{"skills": [', prompt, a.known, null)).toBeNull();
  });
});

describe("note", () => {
  const d = decide({ difficulty: "hard", uncertainty: "some-doubt", continuity: "new" }, null, null);

  test("keeps the hook's shape and adds the effort line", () => {
    const note = buildNote({ fixes: [], skills: [{ name: "dev-workflow", why: "build it" }], labels: null }, "diseña el \"mod\" nuevo con todos sus tests y docs ya", effortNote(d));
    expect(note.startsWith('<prompt-router re="diseña el &quot;mod&quot; nuevo con todos sus tests …">')).toBe(true);
    expect(note).toContain("- Skill(dev-workflow): build it");
    expect(note).toContain("Say nothing about the rest.");
    expect(note).not.toContain("go much deeper");
    expect(note).toContain("Effort: high for this prompt (hard, some doubt). Wrong level?");
    expect(note.endsWith("</prompt-router>")).toBe(true);
  });

  test("a floor above the mod's level names both, and the override applies from the next step", () => {
    expect(effortNote(d, undefined, "xhigh")).toContain("Effort: xhigh for this prompt (the session's own level, a floor over Log Pose's high: hard, some doubt).");
    expect(effortNote(d, undefined, "medium")).toContain("Effort: high for this prompt (hard, some doubt).");
    expect(effortNote(d)).toContain("it applies from the next step.");
  });

  test("an override names itself and how to clear it", () => {
    const o = decide({ difficulty: "easy", uncertainty: "clear", continuity: "same" }, "xhigh", null);
    expect(effortNote(o, "race condition")).toContain("(your override: race condition)");
    expect(effortNote(o)).toContain("Send auto when the task changes.");
  });

  test("nothing to say gives no note", () => {
    expect(buildNote({ fixes: [], skills: [], labels: null }, "x", "")).toBe("");
  });

  test("each candidate says what it does, from the agent file's catalog", () => {
    const a = parseAgentFile(AGENT.replace("- pr-review: Reviews a PR.", "- anthropic-skills:analista-decisiones: Analista de decisiones: carrera y futuro ante la IA, dinero. Úsala solo cuando la nombren."))!;
    expect(a.purposes.get("dev-workflow")).toBe("The development loop.");
    const note = buildNote({ fixes: [], skills: [{ name: "anthropic-skills:analista-decisiones", why: "qué hago como programador ante la IA." }, { name: "dev-workflow", why: "" }], labels: null }, "qué hago como programador ante la IA estos años", "", a.purposes);
    expect(note).toContain("- Skill(anthropic-skills:analista-decisiones): qué hago como programador ante la IA. What it does: Analista de decisiones: carrera y futuro ante la IA, dinero.\n");
    expect(note).toContain("- Skill(dev-workflow): what it does: The development loop.");
    expect(note).not.toContain("Úsala solo");
  });

  test("a purpose is one sentence, capped at a word, and never names a Skill( call", () => {
    expect(purposeOf(`Builds ${"long spreadsheets ".repeat(20)}now.`)).toMatch(/^Builds long spreadsheets .{100,}…$/);
    expect(purposeOf(`Builds ${"long spreadsheets ".repeat(20)}now.`).length).toBeLessThanOrEqual(160);
    expect(purposeOf("Loads Skill(x) first. Then more.")).toBe("Loads Skill (x) first.");
  });
});

describe("memory, cache and logs", () => {
  test("a fix that only drops the version is a respelling; a real one with a version stays", () => {
    for (const [heard, meant] of [["haiku 5.5", "Haiku"], ["opus 5,6", "Opus"], ["Sonnet-5", "Sonnet"], ["repos", "repo"]] as const) expect(isVariant(heard, meant)).toBe(true);
    for (const [heard, meant] of [["jaicu 5.5", "Haiku"], ["report", "repo"], ["emergear", "merge"]] as const) expect(isVariant(heard, meant)).toBe(false);
  });

  test("a path or a longer command does not name a skill; an order does, with or without its prefix", () => {
    const known = new Set(["handoff", "poneglyph-work:commit-message"]);
    const names = (prompt: string, loaded: string[] = []) => parseReply(JSON.stringify({ skills: [...known].map((name) => ({ name, why: "x" })) }), prompt, known, null, new Set(loaded))!.skills.map((s) => s.name);
    for (const prompt of ["lee docs/handoff.md y sigue", "mira .claude/skills/handoff/SKILL.md", "abre /handoff-old y compara", "abre ~/handoff y compara"]) expect(names(prompt)).toContain("handoff");
    for (const prompt of ["/handoff", "haz el /handoff.", "usa $handoff ahora", "(/handoff)"]) expect(names(prompt)).not.toContain("handoff");
    expect(names("haz /commit-message de esto")).toEqual(["handoff"]);
    expect(names("prepara el ticket", ["commit-message"])).toEqual(["handoff"]);
    expect(names("prepara el ticket", ["poneglyph-work:commit-message"])).toEqual(["handoff"]);
  });

  test("past prompts keep only known skills", () => {
    const memory = parseMemory('{"at":1,"prompt":"revisa la PR del router de skills","skills":["pr-review","gone"]}\nbroken\n{"at":2,"prompt":"otra cosa distinta","skills":["gone"]}');
    expect(memory).toHaveLength(2);
    expect(pastFor("revisa la PR del router", new Set(["pr-review"]), memory).map((e) => e.skills)).toEqual([["pr-review"]]);
  });

  test("the router log line matches the hook's fields", () => {
    const line = logLine("2026-10-15T10:00:00.000Z", { session: "abc-123-def-456", outcome: "ok", ms: 912.4, skills: ["pr-review"], fixes: 1, effort: "medium", floor: "xhigh", past: 2, input: 9000, output: 120, read: 8800, write: 150 });
    expect(line).toBe("2026-10-15T10:00:00.000Z host=claude via=mod session=abc-123- outcome=ok ms=912 skills=pr-review fixes=1 effort=medium floor=xhigh past=2 attended=1 entry=cli cost=- read=8800 write=150 in=9000 out=120 sid=abc-123-def-456");
    expect(logLine("t", { session: "s", outcome: "timeout", ms: 1, skills: [], fixes: 0, effort: "-", past: 0 })).toBe("t host=claude via=mod session=s outcome=timeout ms=1 skills=- fixes=0 effort=- floor=- past=0 attended=1 entry=cli cost=- read=- write=- in=- out=- sid=s");
  });

  test("appending keeps whole lines under the cap", () => {
    expect(appendCapped("", "a")).toBe("a\n");
    expect(appendCapped("a", "b")).toBe("a\nb\n");
    expect(appendCapped("1111\n2222\n", "3333", 12)).toBe("2222\n3333\n");
  });
});

describe("catalog", () => {
  test("a long description is cut at a sentence end and keeps its not-for sentence", () => {
    const text = `Builds spreadsheets. ${"Also reads and cleans tabular files of every kind. ".repeat(12)}Do NOT trigger when the deliverable is a Word document.`;
    const out = clipDescription(text, 300);
    expect(out.length).toBeLessThanOrEqual(300);
    expect(out.startsWith("Builds spreadsheets. Also reads")).toBe(true);
    expect(out.endsWith(". Do NOT trigger when the deliverable is a Word document.")).toBe(true);
    expect(clipDescription("Short one.\n  Two.", 300)).toBe("Short one. Two.");
    expect(clipDescription(`docs ${"word ".repeat(80)}`, 50)).toMatch(/^docs( word)+…$/);
    expect(clipDescription(`docs ${"word ".repeat(80)}`, 50).length).toBeLessThanOrEqual(50);
  });

  test("a project skill reads folded values and when_to_use, and one the model cannot load is left out", () => {
    expect(skillFrontmatter("---\nname: jira\ndescription: >-\n  Reads tickets\n  of JRV.\nwhen_to_use: For a ticket id.\n---\nbody")).toEqual({ name: "jira", description: "Reads tickets of JRV. For a ticket id." });
    expect(skillFrontmatter("---\nname: \"x\"\ndescription: 'One line.'\n---\n")).toEqual({ name: "x", description: "One line." });
    expect(skillFrontmatter("---\nname: hidden\ndescription: Internal.\ndisable-model-invocation: true\n---\n")).toBeNull();
    expect(skillFrontmatter("---\nname: bare\n---\n")).toBeNull();
  });
});

describe("phase hints", () => {
  const known = new Set(["delegate", "natural-writing"]);
  const none = new Set<string>();
  test("an agent launch without its skill gets the hint once a session", () => {
    expect(phaseHint("Agent", {}, none, known, none)).toEqual({ skill: "delegate", text: "Log Pose: Skill(delegate) is not loaded; load it and brief the agent with it, then repeat this call; the repeat is not blocked." });
  });

  test("no hint once loaded or hinted, off the catalog or for another tool", () => {
    expect(phaseHint("Agent", {}, new Set(["delegate"]), known, none)).toBeNull();
    expect(phaseHint("Agent", {}, new Set(["poneglyph:delegate"]), known, none)).toBeNull();
    expect(phaseHint("Agent", {}, none, known, new Set(["delegate"]))).toBeNull();
    expect(phaseHint("Agent", {}, none, none, none)).toBeNull();
    expect(phaseHint("Bash", {}, none, known, none)).toBeNull();
    expect(phaseHint("Artifact", {}, none, known, none)).toBeNull();
    expect(phaseHint("Agent", { subagent_type: "prompt-router" }, none, known, none)).toBeNull();
    expect(phaseHint("Agent", { subagent_type: "Explore" }, none, known, none)?.skill).toBe("delegate");
  });

  const hint = (command: string, cwd = "/work/project", tool = "Bash") => phaseHint(tool, { command }, none, known, none, cwd)?.skill ?? null;
  test("text for other people gets the writing hint", () => {
    for (const command of [
      'git commit -m "fix: x"',
      'git add a.ts && git commit -q -F - <<\'EOF\'\nfix: x\nEOF',
      'cd /work/project; git -C "/work/my repo" -c user.name=me commit -m "init the store"',
      "git commit -F /tmp/message.txt",
      "GH_TOKEN=x gh pr create --draft --title x",
      "git status\ngh pr comment 4 --body x",
      "gh pr review 4 --comment -b x",
      "gh issue create -t x",
      "gh issue edit 3 --body x",
      "git log --oneline # it's\ngit commit -am 'y'",
      "read a <<<abc\ngit commit -m x",
      "F=$(mktemp -d)/out; bun test > $F; git commit -m x",
      // A temp file for the message, or the words in the text itself, are no throwaway repo.
      "gh pr create --body-file=/tmp/body.md",
      'gh pr create --title t --body "explain --help and --dry-run"',
      "S=/private/tmp/claude-501/s/1/scratchpad; cat > $S/m <<'EOF'\nfix: it's done\nEOF\ngit commit -q -F $S/m",
      "f=$(mktemp); echo fix > $f; git commit -F $f",
      'git commit -m "docs: explain git init and --dry-run"',
      'git commit -m "$(cat <<\'EOF\'\nfix: the \"x\" case; don\'t stop\nEOF\n)"',
      // Anywhere in the command, whatever comes before.
      "git commit --no-edit && gh pr create --title t --body b",
      "echo msg | git commit -F -",
      'GIT_AUTHOR_NAME="A B" git --no-pager -c user.name="A B" commit -m x',
      "if git diff --quiet; then git commit -m x; fi",
      "GH_TOKEN=$(gh auth token --user x) gh pr edit 3 --title x",
    ]) expect([command, hint(command)]).toEqual([command, "natural-writing"]);
    expect(hint('git commit -m "x"', "C:\\work", "PowerShell")).toBe("natural-writing");
  });

  test("no writing hint for a reader, a commit without new text or a throwaway repo", () => {
    for (const command of [
      "git log --oneline",
      "git commit --amend --no-edit",
      "git commit --dry-run",
      "git commit -q -C 8b74b63",
      "git commit-tree abc",
      "git commit --fixup HEAD",
      "gh pr edit 3 --add-label bug",
      "gh pr create --help",
      "gh pr create --fill --dry-run",
      "gh issue comment --help",
      "gh pr review 3 --approve",
      "cat >> notes.md <<'EOF'\ngit commit -m x\nEOF",
      'grep -rE "git push|gh pr create|git commit -n" .',
      'echo "git commit"',
      "gh pr view 4 --comments",
      "git init -q r && cd r && git commit -m x",
      "d=$(mktemp -d); cd $d; git commit -m x",
      'd="$(mktemp -d)"; cd "$d" && git commit -m x',
      "S=/tmp/x; C=$S/clone; cd $C && git commit -m x",
      "cd /private/tmp/claude-501/s/1/scratchpad/r && git commit -m x",
      "W=/tmp/r; git -C $W commit -m x",
      "git -C /tmp/r commit -m x",
    ]) expect([command, hint(command)]).toEqual([command, null]);
    expect(hint('git commit -m "x"', "/private/tmp/claude-501/s/1/scratchpad/r")).toBeNull();
  });
});

describe("phaseHint by number of agents", () => {
  const known = new Set(["delegate"]), none = new Set<string>();
  const page = { subagent_type: "web-fetch" };
  test("two page readers pass and the third needs the brief; any other agent needs it at once", () => {
    expect([0, 1, 2].map((n) => phaseHint("Agent", page, none, known, none, "", n)?.skill)).toEqual([undefined, undefined, "delegate"]);
    expect(phaseHint("Agent", { subagent_type: "general-purpose" }, none, known, none, "", 0)?.skill).toBe("delegate");
  });
  test("a headless launch counts as an agent, its help or a look at the script does not", () => {
    const bash = (command: string) => phaseHint("Bash", { command }, none, known, none)?.skill;
    expect(bash('bun ~/.claude/scripts/delegate.ts --role web-researcher --task "x"')).toBe("delegate");
    expect(bash("bun ~/.claude/scripts/delegate.ts --batch tasks.json --json > out.json")).toBe("delegate");
    expect(bash("bun ~/.claude/scripts/delegate.ts \\\n  --role code-explorer --task x")).toBe("delegate");
    expect([bash("bun ~/.claude/scripts/delegate.ts --help"), bash("cat scripts/delegate.ts | grep -- --role"), bash("ls")]).toEqual([undefined, undefined, undefined]);
  });
});

describe("several skills for one tool", () => {
  const known = new Set(["delegate", "natural-writing"]), none = new Set<string>();
  const skill = (command: string, loaded = none, hinted = none) => phaseHint("Bash", { command }, loaded, known, hinted)?.skill;
  test("each command gets the skill of its own condition", () => {
    expect([skill("bun delegate.ts --role x --task y"), skill("git commit -m x"), skill("ls")]).toEqual(["delegate", "natural-writing", undefined]);
  });
  test("one skill loaded or hinted leaves the other one's hint alone", () => {
    expect([skill("git commit -m x", new Set(["delegate"])), skill("git commit -m x", none, new Set(["delegate"]))]).toEqual(["natural-writing", "natural-writing"]);
    expect(skill("git commit -m x", none, new Set(["natural-writing"]))).toBeUndefined();
  });
});

describe("the engine's reminders", () => {
  test("the slow-command note is told apart by its text", () => {
    expect(isSlowNote("One of your commands was slow. From now on, make slow commands finish sooner.")).toBe(true);
    expect(isSlowNote("Before your next step, check it against what the user corrected.")).toBe(false);
  });
  test("only commands that last what someone else takes count as waiting", () => {
    for (const c of ["sleep 45", "cd x && sleep 20; tail log", "until curl -s x; do sleep 5; done", "bun run e2e:isolated e2e/a.e2e.ts", "bun run check", "sleep 9 # it's up soon\ntail log", "until curl -s x; do sleep 2; done", "for i in {1..9}; do [[ $(grep -c a log) -ge 2 ]] && break; sleep 10; done; cat log", 'sleep 10; echo "$(date)"', "bin/aos estudio wait", "gh run watch 12", 'node "$R/scripts/codex-companion.mjs" task --fresh "x"', "agy -p hola", 'for i in $(seq 1 9); do grep -q "^exit" $S/e.log && break; sleep 5; done; [ -s $S/e.log ] && tail -4 $S/e.log | cut -c1-90']) expect([c, onlyWaits(c)]).toEqual([c, true]);
    for (const c of ["bun test ./.claude", "python3 medir.py", "bun run check:config", "grep -rn sleep src", "bunx playwright test", "echo 'sleep 5'", "bun run build && sleep 1", "bun run build && sleep 10", "sleep 10; python3 medir.py", "rg delegate.ts -n /", "cat notes | grep e2e:isolated", "echo listo",
      "for f in *.ts; do bun test $f; sleep 5; done", "while read f; do convert $f o.png; sleep 1; done < l", "sleep 10 # let's wait\nnpm run build -- --env 'p'", 'echo "see <<EOF"; sleep 10\nmake', 'sleep 10; echo "$(npm run build)"']) expect([c, onlyWaits(c)]).toEqual([c, false]);
  });
  test("a reloaded plan says how old it is only when the user wrote after it", () => {
    const row = (at: number, ev = "submit") => JSON.stringify({ at, ev });
    const log = [row(1), row(100 * 60_000), row(110 * 60_000), row(111 * 60_000, "step"), "{broken"].join("\n");
    expect(stalePlanNote(0.5, 120 * 60_000, log)).toContain("2 h ago and the user has written 3 messages");
    expect(stalePlanNote(105 * 60_000, 120 * 60_000, log)).toContain("15 min ago and the user has written 1 message since");
    expect(stalePlanNote(112 * 60_000, 120 * 60_000, log)).toBeNull();
    expect(planPath("A plan file exists from plan mode at: /h/.claude/plans/a-b.md\n\nPlan contents:")).toBe("/h/.claude/plans/a-b.md");
  });
});

describe("what the user did not type or say", () => {
  const message = "[Agentic OS message a10d0766 from a2a244c7]\nUse Opus for the review.";
  test("another agent's message is not the user's prompt, bare, from the courier or pasted whole", () => {
    for (const text of [
      message,
      `The courier plugin sent a message:\n${message}`,
      '[Agentic OS room "Front" from lead]\nhola a todos',
      `<pasted_content id="1456">\n${message}\n</pasted_content>`,
      `\n\n<pasted_content id="1456">\nThe courier plugin sent a message:\n${message}\n</pasted_content id="1456">\n`,
      `<system-reminder>desktop</system-reminder>\n${message}`,
      `<pasted_content id="1">\n${message}\n</pasted_content id="1">\n\n<pasted_content id="1">\n${message}\n</pasted_content id="1">`,
    ]) expect(fromPeer(text)).toBe(true);
  });

  test("with words of the user's around the paste, or the header further down, it is the user's", () => {
    const paste = `<pasted_content id="1">\n${message}\n</pasted_content>`;
    for (const text of [`contéstale tú\n${paste}`, `${paste}\ncontéstale tú`, `${paste}\ny esto otro\n${paste}`, `qué significa "[Agentic OS message" en este log`, "revisa la PR de esta rama", "", '<pasted_content id="1">\nTypeError: x\n</pasted_content>']) {
      expect(fromPeer(text)).toBe(false);
    }
  });

  test("a model the mod does not manage is a full id outside MAIN_MODELS or a cheaper alias", () => {
    for (const m of ["claude-opus-5-6", "claude-fable-5-2", "opus", ""]) expect(isManaged(m)).toBe(true);
    for (const m of ["claude-haiku-5-5", "claude-sonnet-5-6", "claude-opus-5-5", "haiku", "sonnet"]) expect(isManaged(m)).toBe(false);
  });
});

describe("agent guards", () => {
  test("refusing a top model does not name it; naming one beside a refusal does", () => {
    for (const asked of ["No uses Opus, hazlo con Haiku", "sin opus", "no lances agentes en Opus", "no quiero que uses opus ni fable", "don't use opus for this", "nada de Opus aquí"]) {
      expect(tierBlock({ model: "opus" }, asked)).not.toBeNull();
    }
    for (const asked of ["no uses haiku, usa opus", "no, lánzalo con opus", "no uses fable sino opus", "esto no funciona: revísalo con opus"]) {
      expect(tierBlock({ model: "opus" }, asked)).toBeNull();
    }
  });

  test("the top tier needs the user to name it, as an alias or a full id", () => {
    expect(tierBlock({ model: "opus" }, "revisa el diff")).toContain("only when the user names that model");
    expect(tierBlock({ model: "claude-opus-5-6" }, "revisa el diff")).not.toBeNull();
    expect(tierBlock({ model: "fable" }, "")).not.toBeNull();
    expect(tierBlock({ model: "opus" }, "lanza un agente Opus que lo revise")).toBeNull();
    expect(tierBlock({ model: "haiku" }, "")).toBeNull();
    expect(tierBlock({ model: "sonnet", subagent_type: "Explore" }, "")).toBeNull();
  });

  test("Explore and Plan without a model count as the top tier; other types take the cheap default", () => {
    expect(tierBlock({ subagent_type: "Explore" }, "")).toContain("Explore without a model");
    expect(tierBlock({ subagent_type: "Plan" }, "")).toContain("Plan without a model");
    // delegate sends security reads to the mid tier: the refusal must not push them to haiku.
    expect(tierBlock({ subagent_type: "Explore" }, "")).toContain("haiku, or sonnet for security work");
    expect(tierBlock({ subagent_type: "general-purpose" }, "")).toBeNull();
    expect(tierBlock({ subagent_type: "fork" }, "")).toBeNull();
  });

  test("headless in the prompt stops in-process agents, not the router", () => {
    expect(headlessBlock({ subagent_type: "Explore" }, "usa headless para esto")).toContain("delegate.ts");
    expect(headlessBlock({ subagent_type: "Explore" }, "usa agentes para esto")).toBeNull();
    expect(headlessBlock({ subagent_type: "prompt-router" }, "usa headless")).toBeNull();
    // A negation or a headless browser is not an ask; one beside a real ask does not cancel it.
    for (const asked of ["usa headless mode con agentes baratos", "usa headless, no headless chrome", "Use HEADLESS workers"]) {
      expect(headlessBlock({ subagent_type: "Explore" }, asked)).toContain("delegate.ts");
    }
    for (const asked of ["hazlo sin headless", "no uses headless", "no uses agentes headless", "no quiero headless", "no lances agentes en modo headless", "no quiero que uses agentes headless", "don't use headless agents", "nunca headless", "abre un headless browser", "prueba con headless chrome", "abre Chrome en modo headless", "con chrome headless"]) {
      expect(headlessBlock({ subagent_type: "Explore" }, asked)).toBeNull();
    }
  });
});

describe("extractRouter", () => {
  test("takes the run of Router lines that opens the block and leaves the rest", () => {
    expect(extractRouter("Router: deep-research sí (investigación amplia).\n\nEmpiezo por el repo.")).toEqual({
      lines: ["deep-research sí (investigación amplia)."],
      body: "Empiezo por el repo.",
    });
    expect(extractRouter("**Router:** a sí (x)\n\n  Router: b no (y)\nSigo.")).toEqual({ lines: ["a sí (x)", "b no (y)"], body: "Sigo." });
    expect(extractRouter("Router: dev-workflow no (es una lectura).")).toEqual({ lines: ["dev-workflow no (es una lectura)."], body: "" });
    expect(extractRouter("Router: a sí (x)\n\n    const indented = 1;")?.body).toBe("    const indented = 1;");
  });

  test("never moves a Router line from further down, from code or from a quote", () => {
    expect(extractRouter("Leo el fichero.\n\nRouter: a sí (x)")).toBeNull();
    expect(extractRouter("```\nRouter: a sí (x)\n```")).toBeNull();
    expect(extractRouter("    Router: a sí (x)")).toBeNull();
    expect(extractRouter("> Router: a sí (x)")).toBeNull();
    expect(extractRouter("Router:")).toBeNull();
  });

  test("a fence closes only on its own character and at least its own length; one left open covers the rest", () => {
    const lines = ["a", "```ts", "x", "~~~", "y", "```", "b", "````", "```", "c"];
    expect(prose(lines)).toEqual([true, false, false, false, false, false, true, false, false, false]);
  });
});
