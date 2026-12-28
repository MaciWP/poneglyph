import { describe, expect, it, setDefaultTimeout } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { handleNativeHook, patchPaths } from "../native-hook";
import { recursiveRemoval } from "../lib/remote-git";
import { routerNoteFile, routerTurnFile } from "../prompt-router";
import { analyzePayload } from "../skill-activation";
import { ignoreLearned } from "./learned-fixture";
import { SPAWN_TEST_TIMEOUT_MS } from "./spawn-timeout";

setDefaultTimeout(SPAWN_TEST_TIMEOUT_MS);
// These contracts assert exact outputs; the memory note has its own tests (memory-note.test.ts).
process.env.PONEGLYPH_MEMORY_NOTE = "0";

describe("native hook contracts", () => {
  it("applies one command decision through Codex and Grok payloads", async () => {
    const codex = await handleNativeHook("codex", "PreToolUse", {
      tool_name: "Bash", tool_input: { command: "claude -p test" },
    });
    const grok = await handleNativeHook("grok", "PreToolUse", {
      toolName: "run_terminal_command", toolInput: { command: "claude -p test" },
    });
    expect(codex?.hookSpecificOutput?.permissionDecision).toBe("deny");
    expect(grok?.decision).toBe("deny");
    expect(grok?.reason).toBe(codex?.hookSpecificOutput?.permissionDecisionReason);
    expect(await handleNativeHook("codex", "PreToolUse", {
      tool_name: "exec_command", tool_input: { cmd: "git status --short" },
    })).toBeNull();
  });

  it("does not invent passive Grok injection or a Codex transcript contract", async () => {
    expect(await handleNativeHook("grok", "UserPromptSubmit", { prompt: "revisa la pr" })).toBeNull();
    const dir = mkdtempSync(join(tmpdir(), "native-stop-"));
    expect(Bun.spawnSync(["git", "init", "--quiet", dir]).exitCode).toBe(0);
    const transcript = join(dir, "transcript.jsonl");
    writeFileSync(transcript, "this is not a portable transcript interface");
    expect(await handleNativeHook("codex", "Stop", { cwd: dir, transcript_path: transcript })).toBeNull();
    expect(await handleNativeHook("codex", "Stop", { stop_hook_active: true })).toBeNull();
  });

  it("delivers Codex hints as context and leaves explicit skill invocation alone", async () => {
    const hint = await handleNativeHook("codex", "UserPromptSubmit", { prompt: "quiero una nueva funcionalidad de informes" });
    expect(hint?.hookSpecificOutput?.hookEventName).toBe("UserPromptSubmit");
    expect(hint?.hookSpecificOutput?.additionalContext).toContain("$flow-lifecycle");
    // Skill discovery is the prompt router's job; the shared hint names no skill.
    expect(hint?.hookSpecificOutput?.additionalContext).not.toContain("Skill(");
    expect(await handleNativeHook("codex", "UserPromptSubmit", { prompt: "$flow-lifecycle una nueva funcionalidad" })).toBeNull();
  });

  it("a folder without Git ends its turn clean; a repo Git cannot read is still an error", async () => {
    const dir = mkdtempSync(join(tmpdir(), "native-nogit-"));
    expect(await handleNativeHook("codex", "Stop", { cwd: dir })).toBeNull();
    writeFileSync(join(dir, ".git"), "gitdir: /nonexistent/broken\n");
    await expect(handleNativeHook("codex", "Stop", { cwd: dir })).rejects.toThrow("Cannot inspect");
    // Git says "not a git repository" of a repo that lost its HEAD, too.
    const headless = mkdtempSync(join(tmpdir(), "native-nohead-"));
    mkdirSync(join(headless, ".git"));
    await expect(handleNativeHook("codex", "Stop", { cwd: headless })).rejects.toThrow("Cannot inspect");
  });

  it("scans the payload project, including an unborn repo and spaced filenames", async () => {
    const dir = mkdtempSync(join(tmpdir(), "native-scan-"));
    expect(Bun.spawnSync(["git", "init", "--quiet", dir]).exitCode).toBe(0);
    writeFileSync(join(dir, "new settings.ts"), 'const password = "' + "synthetic-" + "fixture-value" + '";\n');
    const response = await handleNativeHook("codex", "Stop", { cwd: dir });
    expect(response?.systemMessage).toContain("new settings.ts:1");
    expect(response?.systemMessage).not.toContain("fixture-value");
    expect(response).not.toHaveProperty("decision");
    expect(response).not.toHaveProperty("hookSpecificOutput");
  });

  it("hands the router note to the first tool call that runs, once", async () => {
    const session = `test-${process.pid}-${Date.now()}`;
    mkdirSync(join(tmpdir(), "poneglyph-router"), { recursive: true });
    writeFileSync(routerNoteFile(session), "<prompt-router>note</prompt-router>");
    // A denied call never runs, so the note waits for the next one.
    const denied = await handleNativeHook("grok", "PreToolUse", {
      sessionId: session, toolName: "run_terminal_command", toolInput: { command: "claude -p test" },
    });
    expect(denied?.decision).toBe("deny");
    const grok = await handleNativeHook("grok", "PreToolUse", {
      sessionId: session, toolName: "read_file", toolInput: { path: "a.ts" },
    });
    expect(grok?.hookSpecificOutput?.additionalContext).toBe("<prompt-router>note</prompt-router>");
    expect(await handleNativeHook("grok", "PreToolUse", {
      sessionId: session, toolName: "read_file", toolInput: { path: "a.ts" },
    })).toBeNull();
    writeFileSync(routerNoteFile(session), "<prompt-router>again</prompt-router>");
    const codex = await handleNativeHook("codex", "PreToolUse", {
      session_id: session, tool_name: "Bash", tool_input: { command: "git status" },
    });
    expect(codex?.hookSpecificOutput).toEqual({ hookEventName: "PreToolUse", additionalContext: "<prompt-router>again</prompt-router>" });
  });

  it("a new prompt drops the note left for the previous one", async () => {
    const session = `test-new-${process.pid}-${Date.now()}`;
    mkdirSync(join(tmpdir(), "poneglyph-router"), { recursive: true });
    writeFileSync(routerNoteFile(session), "stale");
    // Two words: below the router gate, so nothing is spawned.
    await handleNativeHook("grok", "UserPromptSubmit", { sessionId: session, prompt: "sigue así" });
    expect(existsSync(routerNoteFile(session))).toBe(false);
  });

  it("reports malformed CLI payloads as errors instead of silently succeeding", () => {
    const proc = Bun.spawnSync([process.execPath, resolve(import.meta.dir, "../native-hook.ts"), "--host", "grok", "--event", "PreToolUse"], {
      stdin: Buffer.from("{broken"),
    });
    expect(proc.exitCode).toBe(1);
    expect(proc.stderr.toString()).toContain("native-hook failed");
    expect(proc.stderr.toString()).not.toContain("{broken");
  });
});

// The shared hint text names Claude built-ins
// (`/autocompact`, `/effort`) and the Claude command prefix (`/flow-lifecycle`); Codex
// reads the same text through this adapter. Self-maintaining: the expected tokens are
// read from the Claude-bound injection, not hardcoded, so a reworded hint stays covered.
describe("native hook host-neutral hints", () => {
  // A slash command: not a path segment (`docs/x`), not the wrapper's closing tag (`</…>`).
  const SLASH = /(?<![\w/<])\/[a-z][\w-]*/g;
  const PROMPTS = [
    "quiero llevar esta funcionalidad de principio a fin",
    "haz un barrido mecanico sobre el repo entero",
    "pregunta rapida sobre este flag",
  ];

  it("leaves no Claude-only command in the Codex context", async () => {
    for (const prompt of PROMPTS) {
      const claude = analyzePayload(JSON.stringify({ prompt })).injection;
      const tokens = [...new Set(claude.match(SLASH) ?? [])];
      expect(tokens.length).toBeGreaterThan(0);
      const codex = (await handleNativeHook("codex", "UserPromptSubmit", { prompt }))
        ?.hookSpecificOutput?.additionalContext ?? "";
      expect(codex).not.toBe("");
      for (const token of tokens.filter(token => token !== "/model")) expect(codex).not.toContain(token);
    }
  });
  it("offers the interactive Codex model selector for effort changes", async () => {
    const hint = (await handleNativeHook("codex", "UserPromptSubmit", { prompt: PROMPTS[2] }))?.hookSpecificOutput?.additionalContext;
    expect(hint).toContain("/model");
    expect(hint).not.toContain("not an in-session command");
  });
});

// The design-file note on a Codex apply_patch; Grok stays silent.
describe("native hook design-file note", () => {
  const fresh = () => ignoreLearned(mkdtempSync(join(tmpdir(), "native-design-")));
  const patch = (...lines: string[]) => ["*** Begin Patch", ...lines, "*** End Patch", ""].join("\n");
  const logOf = (dir: string) => join(dir, ".claude", "learned", "design-file-hints.log");

  it("T5.1 a Codex patch on a UI file returns the note without a decision", async () => {
    const out = await handleNativeHook("codex", "PreToolUse", {
      session_id: "c-1", cwd: fresh(), tool_name: "apply_patch",
      tool_input: { command: patch("*** Update File: web/index.html", "@@", "-a", "+b") },
    });
    expect(out).not.toBeNull();
    expect(out?.hookSpecificOutput?.hookEventName).toBe("PreToolUse");
    expect(out?.hookSpecificOutput?.additionalContext).toContain("DESIGN_SYSTEM.md");
    expect(out?.hookSpecificOutput).not.toHaveProperty("permissionDecision");
  });

  it("T5.2 parses Add/Update paths; non-UI patches and a noted session stay silent", async () => {
    expect(patchPaths("*** Begin Patch\n*** Add File: a.ts\n*** Update File: b/C.vue\n*** End Patch\n")).toEqual(["a.ts", "b/C.vue"]);
    const dir = fresh();
    const call = (session: string, ...lines: string[]) => handleNativeHook("codex", "PreToolUse", {
      session_id: session, cwd: dir, tool_name: "apply_patch", tool_input: { command: patch(...lines) },
    });
    expect(await call("c-2", "*** Add File: src/util.ts", "+x")).toBeNull();
    expect(await call("c-3", "*** Add File: src/util.ts", "+x", "*** Add File: src/Button.vue", "+y")).not.toBeNull();
    expect(await call("c-3", "*** Add File: src/Button.vue", "+y")).toBeNull();
  });

  it("T5.4 a router note waiting for the session joins the design note in one context", async () => {
    const session = `c-combo-${process.pid}-${Date.now()}`;
    mkdirSync(join(tmpdir(), "poneglyph-router"), { recursive: true });
    writeFileSync(routerNoteFile(session), "<prompt-router>n</prompt-router>");
    const out = await handleNativeHook("codex", "PreToolUse", {
      session_id: session, cwd: fresh(), tool_name: "apply_patch",
      tool_input: { command: patch("*** Update File: web/index.html", "@@", "-a", "+b") },
    });
    const context = out?.hookSpecificOutput?.additionalContext ?? "";
    expect(context).toContain("DESIGN_SYSTEM.md");
    expect(context).toEndWith("\n\n<prompt-router>n</prompt-router>");
  });

  it("T5.3 Grok gets nothing for the same payload", async () => {
    const dir = fresh();
    expect(await handleNativeHook("grok", "PreToolUse", {
      sessionId: "g-1", cwd: dir, toolName: "apply_patch", toolInput: { command: "*** Update File: index.html\n" },
    })).toBeNull();
    expect(existsSync(logOf(dir))).toBe(false);
  });
});

// agy and FreeHand run commands without asking: their gate also holds a skipped git hook,
// `rm -rf` and remote git without the user's order (the user's «Sí, bloquear»).
describe("native hook: agy and FreeHand shell gate", () => {
  const agy = (command: string, lastUserInput = "arregla el test que falla") =>
    handleNativeHook("agy", "PreToolUse", { conversationId: "c1", lastUserInput, toolCall: { name: "run_command", args: { CommandLine: command } } });
  const freehand = (command: string) => handleNativeHook("freehand", "pre_bash", { event: "pre_bash", session: "s1", cwd: "/w", command });

  it("denies what the gate holds and lets the rest run", async () => {
    for (const command of ["claude -p test", "rm -rf build", "git commit --no-verify -m x", "git push"]) {
      expect((await agy(command))?.decision).toBe("deny");
      expect((await freehand(command))?.decision).toBe("deny");
    }
    for (const command of ["git status --short", "rm -r build", "bun test"]) {
      expect(await agy(command)).toBeNull();
      expect(await freehand(command)).toBeNull();
    }
    // Only agy's shell tool is judged.
    expect(await handleNativeHook("agy", "PreToolUse", { toolCall: { name: "view_file", args: { AbsolutePath: "/w/a.ts" } } })).toBeNull();
  });

  it("agy pushes when the user's message asks for it; a force push needs the words", async () => {
    expect(await agy("git push", "haz commit y push")).toBeNull();
    expect((await agy("git push --force", "haz commit y push"))?.decision).toBe("deny");
    expect(await agy("git push --force", "haz push --force")).toBeNull();
    // FreeHand gives no message: never.
    expect((await freehand("git push"))?.reason).toContain("FreeHand gives hooks no user message");
  });

  it("finds a recursive forced removal in any statement", () => {
    for (const command of [
      "rm -rf x", "rm -fr x", "rm -r -f x", "rm --recursive --force x", "sudo rm -Rf /", "sudo -u me rm -rf x",
      "cd a && rm -rf b", "echo $(rm -rf x)", "find . | xargs rm -rf", "FOO=1 /bin/rm -rf x",
      'bash -c "rm -rf build"', "sh -c 'rm -rf x'", "bash <<EOF\nrm -rf x\nEOF",
    ]) {
      expect(recursiveRemoval(command)).toBe(true);
    }
    for (const command of ["rm -r x", "rm -f x", "rm x -- -rf", "git rm -r --cached x", "echo rm -rf x", "trash -rf x", 'git commit -m "a; rm -rf b"']) {
      expect(recursiveRemoval(command)).toBe(false);
    }
  });

  it("FreeHand blocks with exit 2 and the reason on stderr, and never blocks on its own error", () => {
    const run = (stdin: string) => Bun.spawnSync([process.execPath, resolve(import.meta.dir, "../native-hook.ts"), "--host", "freehand", "--event", "pre_bash"], { stdin: Buffer.from(stdin) });
    const denied = run(JSON.stringify({ event: "pre_bash", command: "rm -rf build" }));
    expect(denied.exitCode).toBe(2);
    expect(denied.stderr.toString()).toContain("rm -rf");
    expect(denied.stdout.toString()).toBe("");
    expect(run(JSON.stringify({ event: "pre_bash", command: "ls" })).exitCode).toBe(0);
    const broken = run("{broken");
    expect(broken.exitCode).toBe(0);
    expect(broken.stderr.toString()).toContain("native-hook failed");
  });

  it("agy denies through JSON on stdout", () => {
    const proc = Bun.spawnSync([process.execPath, resolve(import.meta.dir, "../native-hook.ts"), "--host", "agy", "--event", "PreToolUse"], {
      stdin: Buffer.from(JSON.stringify({ lastUserInput: "hola", toolCall: { name: "run_command", args: { CommandLine: "rm -rf build" } } })),
    });
    expect(proc.exitCode).toBe(0);
    expect(JSON.parse(proc.stdout.toString())).toMatchObject({ decision: "deny" });
  });
});

describe("native hook: agy context through PreInvocation", () => {
  it("a new message brings the secret check; later calls of its turn take the router note once", async () => {
    const dir = mkdtempSync(join(tmpdir(), "native-agy-"));
    expect(Bun.spawnSync(["git", "init", "--quiet", dir]).exitCode).toBe(0);
    writeFileSync(join(dir, "settings.ts"), 'const password = "' + "synthetic-" + "fixture-value" + '";\n');
    const session = `agy-${process.pid}-${Date.now()}`;
    // Two words: below the router gate, so nothing is spawned.
    const call = (lastUserInput: string) => handleNativeHook("agy", "PreInvocation", { conversationId: session, cwd: dir, lastUserInput, invocationNum: 0 });
    const first = await call("sigue así");
    const text = first?.injectSteps?.[0]?.systemMessage.systemMessage ?? "";
    expect(text).toContain("settings.ts:1");
    expect(text).not.toContain("fixture-value");
    expect(existsSync(routerTurnFile(session))).toBe(true);
    // Same message: no second scan, the note once, then nothing.
    expect(await call("sigue así")).toBeNull();
    writeFileSync(routerNoteFile(session), "<prompt-router>note</prompt-router>");
    expect((await call("sigue así"))?.injectSteps).toEqual([{ systemMessage: { systemMessage: "<prompt-router>note</prompt-router>" } }]);
    expect(await call("sigue así")).toBeNull();
    // Other events and a payload with no message add nothing.
    expect(await handleNativeHook("agy", "Stop", { conversationId: session, cwd: dir })).toBeNull();
    expect(await handleNativeHook("agy", "PreInvocation", { conversationId: session, cwd: dir })).toBeNull();
  });

  it("a feature-shaped message gets the shape hint once, without Claude-only commands", async () => {
    // Long enough for the router: keep it from spawning a real one.
    const router = process.env.PONEGLYPH_ROUTER;
    process.env.PONEGLYPH_ROUTER = "off";
    try {
      const session = `agy-hint-${process.pid}-${Date.now()}`;
      const call = () => handleNativeHook("agy", "PreInvocation", { conversationId: session, lastUserInput: "quiero llevar esta funcionalidad de principio a fin" });
      const text = (await call())?.injectSteps?.map((s) => s.systemMessage.systemMessage).join("\n") ?? "";
      expect(text).toContain("/flow-lifecycle");
      expect(text).not.toContain("/autocompact");
      expect(await call()).toBeNull();
      // A message that already invokes a command gets no hint.
      const slash = await handleNativeHook("agy", "PreInvocation", { conversationId: `${session}-s`, lastUserInput: "/flow-lifecycle quiero una nueva funcionalidad" });
      expect(slash?.injectSteps?.map((s) => s.systemMessage.systemMessage).join("\n") ?? "").not.toContain("Feature-shaped");
    } finally {
      if (router === undefined) delete process.env.PONEGLYPH_ROUTER;
      else process.env.PONEGLYPH_ROUTER = router;
    }
  });

  it("an agy edit of a UI file brings the design note once, at the next model call", async () => {
    const dir = ignoreLearned(mkdtempSync(join(tmpdir(), "native-agy-design-")));
    const session = `agy-design-${process.pid}-${Date.now()}`;
    const edit = (Path: string, name = "edit_file", s = session) =>
      handleNativeHook("agy", "PreToolUse", { conversationId: s, cwd: dir, lastUserInput: "sigue así", toolCall: { name, args: { Path } } });
    const invoke = (s = session) => handleNativeHook("agy", "PreInvocation", { conversationId: s, cwd: dir, lastUserInput: "sigue así", invocationNum: 0 });
    const notes = async (s = session) => (await invoke(s))?.injectSteps?.map((x) => x.systemMessage.systemMessage).join("\n") ?? "";
    // Outside the project or not a UI file: no note.
    expect(await edit("/elsewhere/App.tsx")).toBeNull();
    expect(await edit(join(dir, "src", "util.ts"), "write_file")).toBeNull();
    expect(await notes()).not.toContain("Design file:");
    // A UI file in the project: the file tool is never denied, the note comes once.
    expect(await edit(join(dir, "src", "App.tsx"))).toBeNull();
    expect(await notes()).toContain("Design file: none found");
    expect(await edit(join(dir, "src", "Other.tsx"), "write_file")).toBeNull();
    expect(await notes()).not.toContain("Design file:");
    // Another session gets its own note; a delegate worker never stages one.
    expect(await edit(join(dir, "src", "App.tsx"), "write_file", `${session}-b`)).toBeNull();
    expect(await notes(`${session}-b`)).toContain("Design file:");
    process.env.PONEGLYPH_DELEGATE = "1";
    try {
      expect(await edit(join(dir, "src", "App.tsx"), "edit_file", `${session}-d`)).toBeNull();
    } finally {
      delete process.env.PONEGLYPH_DELEGATE;
    }
    expect(await notes(`${session}-d`)).not.toContain("Design file:");
    // A malformed file-tool payload is no hook error.
    expect(await handleNativeHook("agy", "PreToolUse", { conversationId: session, toolCall: { name: "edit_file", args: null } })).toBeNull();
  });

  it("a delegate worker gets nothing per turn", async () => {
    process.env.PONEGLYPH_DELEGATE = "1";
    try {
      const session = `agy-delegate-${process.pid}-${Date.now()}`;
      expect(await handleNativeHook("agy", "PreInvocation", { conversationId: session, lastUserInput: "quiero llevar esta funcionalidad de principio a fin" })).toBeNull();
      expect(existsSync(routerTurnFile(session))).toBe(false);
    } finally {
      delete process.env.PONEGLYPH_DELEGATE;
    }
  });
});
