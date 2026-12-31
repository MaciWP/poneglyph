import { describe, expect, it, setDefaultTimeout } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ENGLISH_NOTE, isEnglishNote, readTail } from "../turn-nudges";
import { ignoreLearned } from "./learned-fixture";
import { SPAWN_TEST_TIMEOUT_MS } from "./spawn-timeout";

setDefaultTimeout(SPAWN_TEST_TIMEOUT_MS);

const HOOK = resolve(import.meta.dir, "../turn-nudges.ts");

const prompt = (text: string, ts: string) => ({ type: "user", timestamp: ts, message: { content: text } });
const say = (text: string) => ({ type: "assistant", message: { content: [{ type: "text", text }] } });
const tool = (name: string, input: Record<string, unknown> = {}) => ({ type: "assistant", message: { content: [{ type: "tool_use", name, input }] } });
const jsonl = (...events: object[]) => events.map((e) => JSON.stringify(e)).join("\n");

const PROMPT = "arregla el bug del export cuando el fichero viene vacío por favor";
const ENGLISH = "The failure causes match and it is the same for all of the controls.";

describe("turn-nudges: pure parts", () => {
  it("a message sent mid-turn opens its own turn; a queued task notification does not", () => {
    const queued = (text: string, ts: string, kind = "human") => ({
      type: "attachment",
      timestamp: ts,
      attachment: { type: "queued_command", prompt: text, commandMode: kind === "human" ? "prompt" : kind, origin: { kind } },
    });
    const tail = readTail(jsonl(prompt("antes", "t0"), say("Miro el fichero."), queued(PROMPT, "t1"), tool("Read")));
    expect(tail?.key).toBe("t1");
    expect(tail?.lastText).toBeNull();
    const notice = readTail(jsonl(prompt(PROMPT, "t1"), queued("<task-notification>done</task-notification>", "t2", "task-notification")));
    expect(notice?.key).toBe("t1");
  });

  it("an API error the host writes as an assistant message is not a note", () => {
    const error = "API Error: The request failed because your computer went to sleep and the connection was lost.";
    for (const mark of [{ isApiErrorMessage: true, message: { content: [{ type: "text", text: error }] } }, { message: { model: "<synthetic>", content: [{ type: "text", text: error }] } }]) {
      const tail = readTail(jsonl(prompt(PROMPT, "t1"), say("Miro el fichero."), { type: "assistant", ...mark }));
      expect(tail?.lastText).toBe("Miro el fichero.");
    }
  });

  it("flags English notes, ignoring code and short lines", () => {
    expect(isEnglishNote("The failure causes match and it is the same for all of the controls.")).toBe(true);
    expect(isEnglishNote("Los fallos coinciden y es el mismo para todos los controles de la lista.")).toBe(false);
    expect(isEnglishNote("Ejecuto `the test of the thing that is for the one with it`.")).toBe(false);
    expect(isEnglishNote("The end.")).toBe(false);
  });
});

describe("turn-nudges: hook process", () => {
  function setup(events: object[]) {
    const dir = ignoreLearned(mkdtempSync(join(tmpdir(), "turn-nudges-")));
    const transcript = join(dir, "t.jsonl");
    writeFileSync(transcript, jsonl(...events));
    return { dir, transcript };
  }
  function run(dir: string, payload: object): string {
    const proc = Bun.spawnSync([process.execPath, HOOK], { stdin: Buffer.from(JSON.stringify(payload)), env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });
    expect(proc.exitCode).toBe(0);
    return proc.stdout.toString().trim();
  }

  it("reminds once per turn and logs it", () => {
    const { dir, transcript } = setup([prompt(PROMPT, "t1"), say(ENGLISH), tool("Read")]);
    const payload = { hook_event_name: "PostToolUse", session_id: "s1", transcript_path: transcript, tool_name: "Read", tool_input: {} };
    const out = JSON.parse(run(dir, payload));
    expect(out.hookSpecificOutput.hookEventName).toBe("PostToolUse");
    expect(out.hookSpecificOutput.additionalContext).toBe(ENGLISH_NOTE);
    expect(run(dir, payload)).toBe("");
    expect(readFileSync(join(dir, ".claude", "learned", "turn-nudges.log"), "utf8")).toMatch(/ s1 english t1\n$/);
  });

  it("stays silent inside a subagent and leaves the main thread's marker unspent", () => {
    const { dir, transcript } = setup([prompt(PROMPT, "t1"), say(ENGLISH), tool("Read")]);
    const base = { hook_event_name: "PostToolUse", session_id: "s1", transcript_path: transcript, tool_name: "Read", tool_input: {} };
    expect(run(dir, { ...base, agent_id: "a1" })).toBe("");
    expect(JSON.parse(run(dir, base)).hookSpecificOutput.additionalContext).toBe(ENGLISH_NOTE);
  });

  it("stays silent on UserPromptSubmit: installed settings may still call it there", () => {
    const { dir, transcript } = setup([prompt("uno", "t1"), say("**Hecho.**\n¿Borramos el endpoint?\nROBIN: hecho."), prompt("sí", "t2")]);
    expect(run(dir, { hook_event_name: "UserPromptSubmit", session_id: "s1", transcript_path: transcript, prompt: "sí" })).toBe("");
  });

  it("stays silent and exits 0 on a broken payload", () => {
    const { dir } = setup([]);
    expect(run(dir, { hook_event_name: "PostToolUse", transcript_path: "/nope.jsonl" })).toBe("");
  });
});
