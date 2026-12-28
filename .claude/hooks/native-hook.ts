#!/usr/bin/env bun
// Event adapters only. Command policy, skill routing, the design-file note and secret detection stay shared.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { judgeCommand } from "./headless-model-gate";
import { FLOW_HINT_LINE, ROUTING_LINES, analyzePayload } from "./skill-activation";
import { buildStopResponse, getModifiedFiles, inGitRepo, scanFile, shouldSkipStopHook } from "./security-gate";
import { noteOnce, noteOutput } from "./design-file-hint";
import { readHookStdin } from "./lib/hook-stdin";
import { ROUTER_PENDING_LINE, routablePrompt, routerNoteFile, routerTurnFile, takeRouterNote } from "./prompt-router";
import { BYPASS_REASON, hookBypasses, judge, recursiveRemoval, remoteActions } from "./lib/remote-git";
import { recordFreehandPreBash, resetLoopState, stageLoopNote, takeLoopNote } from "./lib/loop-guard";
import { takeMemoryNote } from "./lib/memory-note";

export type NativeHost = "codex" | "grok" | "agy" | "freehand";
type Payload = Record<string, unknown>;
type HookOutput = {
  decision?: "deny";
  injectSteps?: { systemMessage: { systemMessage: string } }[];
  reason?: string;
  systemMessage?: string;
  hookSpecificOutput?: {
    hookEventName: string;
    permissionDecision?: "deny";
    permissionDecisionReason?: string;
    additionalContext?: string;
  };
};

// The shared hint text is written for Claude: `/flow-lifecycle` is a Claude command prefix and
// `/autocompact` and `/effort` are Claude built-ins. Codex also offers `/model` in its
// interactive CLI, including reasoning selection. Its skill prefix is `$name` and
// compaction uses launch-time `-c` flags. Mapping by
// whole line, so a reworded hint stops matching instead of being half-translated; the suite
// asserts no Claude-only command survives, which is what catches that case.
const CODEX_HINT_LINES: ReadonlyMap<string, string> = new Map([
  [FLOW_HINT_LINE, "Feature-shaped task → consider $flow-lifecycle, the full lifecycle (Skill flow: scope→plan→test-plan→build→review→retro). Wide scope → on Codex the 400k ceiling is a launch-time flag, not an in-session command: start with `codex -c model_auto_compact_token_limit=400000` (default ceiling 300k)."],
  [ROUTING_LINES.bulk, "Bulk/mechanical shape → consider a cheaper model and effort via `/model` in the Codex interactive CLI. Launch alternative: `codex -c model_reasoning_effort=low` (shape-only suggestion, session state unknown, playbook §4)."],
  [ROUTING_LINES.quick, "Quick-lookup shape → consider lower reasoning effort via `/model` in the Codex interactive CLI. Launch alternative: `codex -c model_reasoning_effort=low` (shape-only suggestion, session state unknown, playbook §4)."],
]);

// agy has `/model` and `/effort`, so only the context ceiling, a Claude command, is dropped.
const AGY_HINT_LINES: ReadonlyMap<string, string> = new Map([
  [FLOW_HINT_LINE, "Feature-shaped task → consider /flow-lifecycle, the full lifecycle (Skill flow: scope→plan→test-plan→build→review→retro)."],
]);

/** Rewrites the shared hint into what the target host actually offers. */
function translateHint(injection: string, lines: ReadonlyMap<string, string>): string {
  return injection.split("\n").map(line => lines.get(line) ?? line).join("\n");
}

/** Paths a Codex patch adds or updates, in patch order. */
export function patchPaths(patch: string): string[] {
  return [...patch.matchAll(/^\*\*\* (?:Add|Update) File: (.+?)\r?$/gm)].map(m => m[1].trim());
}

// The note is best-effort: a malformed patch payload yields no note instead of a hook error.
function codexDesignFileNote(payload: Payload): HookOutput | null {
  const args = payload.tool_input;
  const command = args && typeof args === "object" ? (args as Payload).command : undefined;
  if (typeof command !== "string") return null;
  const note = noteOnce({
    cwd: typeof payload.cwd === "string" ? payload.cwd : process.cwd(),
    session: typeof payload.session_id === "string" ? payload.session_id : "unknown",
    paths: patchPaths(command),
  });
  return note ? noteOutput(note) : null;
}

const sessionOf = (payload: Payload) => {
  const id = payload.session_id ?? payload.sessionId;
  return typeof id === "string" && id ? id : null;
};

// The router runs detached so the prompt is not held for it; its note is taken by the
// first tool call that follows (`takeRouterNote`). A note left from the previous prompt
// is dropped first, so a prompt that is not routed never gets an older answer.
function startRouter(host: NativeHost, payload: Payload, routable: boolean): void {
  const session = sessionOf(payload);
  if (!session) return;
  try {
    rmSync(routerNoteFile(session), { force: true });
    if (!routable) return;
    const child = spawn(process.execPath, [join(import.meta.dir, "prompt-router.ts"), "--host", host], { detached: true, stdio: ["pipe", "ignore", "ignore"] });
    child.on("error", () => { /* best-effort: no note */ });
    child.stdin!.end(JSON.stringify(payload));
    child.unref();
  } catch { /* best-effort: no note */ }
}

// The router note and another note (the Codex design-file note) share one context field.
// Grok reads context only here, so its memory index rides the first tool call that runs.
function withRouterNote(host: NativeHost, payload: Payload, output: HookOutput | null): HookOutput | null {
  const session = sessionOf(payload);
  const memory = host === "grok" ? takeMemoryNote(host, session, typeof payload.cwd === "string" ? payload.cwd : process.cwd()) : null;
  const notes = [memory, session ? takeRouterNote(session) : null, session ? takeLoopNote(host, session) : null].filter(Boolean);
  if (!notes.length) return output;
  const other = output?.hookSpecificOutput?.additionalContext;
  const joined = notes.join("\n\n");
  return { hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: other ? `${other}\n\n${joined}` : joined } };
}

function object(value: unknown): Payload {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected an event object.");
  return value as Payload;
}

async function checkModifiedFiles(cwd: string): Promise<string[]> {
  const files = await getModifiedFiles(cwd);
  return (await Promise.all(files.map(file => scanFile(resolve(cwd, file))))).flat();
}
// A turn in a folder without Git (a scratch one) has nothing to scan; `--check` still says so.
const checkTurn = async (cwd: string) => ((await inGitRepo(cwd)) ? checkModifiedFiles(cwd) : []);

const REMOVAL_REASON = "A recursive forced removal (`rm -rf`) is never run by an agent (CLAUDE.md §Hard rules, destructive operations). Do not retry it in another form. Tell the user what you would remove and why, and let them run it.";
const FREEHAND_REMOTE_REASON = "FreeHand gives hooks no user message, so Poneglyph cannot see an order for this: remote git (push, force push, PR create or merge) never runs from FreeHand (CLAUDE.md §Hard rules). Do not retry it in another form. Tell the user the exact command and let them run it.";

// agy and FreeHand run commands without asking, so their gate also holds what the user keeps for
// himself: a skipped git hook, `rm -rf` and remote git without his order. `prompt`: his message
// for this turn, or null when the host gives none (then remote git is always denied).
async function shellVerdict(host: "agy" | "freehand", typed: string, prompt: string | null): Promise<string | null> {
  // ponytail: agy's Windows shell is unprobed; if it is PowerShell, its escape character spells
  // ``g`it push`` as `git push`, so it is dropped there as the Claude gate does.
  const command = process.platform === "win32" ? typed.replace(/`(?=[A-Za-z])/g, "") : typed;
  const verdict = judgeCommand(command);
  if (!verdict.allow) return verdict.reason ?? "Denied by the headless-model gate.";
  if (hookBypasses(command)) return BYPASS_REASON;
  if (recursiveRemoval(command)) return REMOVAL_REASON;
  if (host === "freehand") return remoteActions(command).length ? FREEHAND_REMOTE_REASON : null;
  // agy's last user message stands in for the turn; an offer he answers with "sí" is not in it.
  return judge(command, async () => (prompt === null ? null : { prompt, previousAssistantText: "" }));
}

const injected = (lines: string[]): HookOutput | null => {
  const text = lines.filter(Boolean).join("\n\n");
  return text ? { injectSteps: [{ systemMessage: { systemMessage: text } }] } : null;
};

// agy 1.5.26 (probed): PreToolUse carries `toolCall: {name, args}`, and a non-zero exit does not
// block, only `decision: deny` does. Stop's systemMessage is not shown, so what Codex gets at
// Stop reaches agy's model on the next PreInvocation, through `injectSteps`. Every event
// carries `conversationId`, `cwd` and `lastUserInput`.
// agy's file tools carry the path in `args.Path` (antigravity.google/docs/hooks). PreToolUse
// output reaches agy's model only as a deny, so the design-file note is staged in the
// loop-guard note store under its own key and delivered once by the next PreInvocation.
const AGY_FILE_TOOLS = ["write_file", "edit_file"];
const designKey = (session: string) => `design:${session}`;
// A memory failure must not cost the turn its other notes (the secret warning among them).
function agyMemoryNote(session: string | null, payload: Payload): string {
  return takeMemoryNote("agy", session, typeof payload.cwd === "string" ? payload.cwd : process.cwd()) ?? "";
}

function stageAgyDesignNote(payload: Payload, args: Payload): void {
  const session = typeof payload.conversationId === "string" ? payload.conversationId : null;
  if (!session || typeof args.Path !== "string" || process.env.PONEGLYPH_DELEGATE === "1") return;
  const note = noteOnce({ cwd: typeof payload.cwd === "string" ? payload.cwd : process.cwd(), session, paths: [args.Path] });
  if (note) stageLoopNote("agy", designKey(session), note);
}

async function handleAgy(event: string, payload: Payload): Promise<HookOutput | null> {
  const prompt = typeof payload.lastUserInput === "string" ? payload.lastUserInput : null;
  if (event === "PreToolUse") {
    const call = object(payload.toolCall);
    if (AGY_FILE_TOOLS.includes(String(call.name))) {
      // Best-effort: a malformed payload yields no note instead of a hook error.
      try { stageAgyDesignNote(payload, object(call.args)); } catch { /* no note */ }
      return null;
    }
    if (call.name !== "run_command") return null;
    const command = object(call.args).CommandLine;
    if (typeof command !== "string") throw new Error("Expected a shell command string.");
    const reason = await shellVerdict("agy", command, prompt);
    return reason ? { decision: "deny", reason } : null;
  }
  if (event !== "PreInvocation") return null;
  // A delegate worker (`delegate.ts`) has nobody typing: no router, scan or hint per turn.
  if (process.env.PONEGLYPH_DELEGATE === "1") return null;
  const session = typeof payload.conversationId === "string" ? payload.conversationId : null;
  if (!session || prompt === null) return null;
  // Every model call of a turn runs PreInvocation; the first one with a new message starts the
  // turn. The file keeps a hash, never his words.
  // ponytail: the same message typed twice in a row reads as one turn (no second scan or router);
  // key on `invocationNum` if a probe shows agy resets it per message.
  const turnFile = routerTurnFile(session);
  const mark = createHash("sha256").update(`${session}\n${prompt}`).digest("hex");
  let last: string | null = null;
  try { last = readFileSync(turnFile, "utf8"); } catch { /* first turn */ }
  const design = takeLoopNote("agy", designKey(session)) ?? "";
  if (last === mark) return injected([takeRouterNote(session) ?? "", takeLoopNote("agy", session) ?? "", design]);
  mkdirSync(dirname(turnFile), { recursive: true });
  writeFileSync(turnFile, mark);
  resetLoopState("agy", session);
  const routerPayload = { prompt, session_id: session, cwd: payload.cwd };
  const routable = routablePrompt(JSON.stringify(routerPayload), process.env, process.platform, "agy") !== null;
  startRouter("agy", routerPayload, routable);
  const secrets = typeof payload.cwd === "string" ? buildStopResponse(await checkTurn(payload.cwd)) : null;
  const hint = analyzePayload(JSON.stringify({ prompt })).injection;
  return injected([
    agyMemoryNote(session, payload),
    hint ? translateHint(hint, AGY_HINT_LINES) : "",
    routable ? ROUTER_PENDING_LINE : "",
    design,
    secrets ? `Poneglyph's secret check on the modified files found this; tell the user before anything else:\n${secrets.systemMessage}` : "",
  ]);
}

export async function handleNativeHook(host: NativeHost, event: string, input: unknown): Promise<HookOutput | null> {
  const payload = object(input);
  if (host === "agy") return handleAgy(event, payload);
  // FreeHand 0.1.3: only pre_bash acts, its other events drop what a hook prints.
  if (host === "freehand") {
    if (event !== "pre_bash") return null;
    if (typeof payload.command !== "string") throw new Error("Expected a shell command string.");
    const reason = await shellVerdict("freehand", payload.command, null);
    if (reason) return { decision: "deny", reason };
    const session = typeof payload.session === "string" && payload.session ? payload.session : "default";
    const loopReason = recordFreehandPreBash(session, payload.command, payload.cwd);
    return loopReason ? { decision: "deny", reason: loopReason } : null;
  }
  if (event === "PreToolUse") {
    const tool = host === "grok" ? payload.toolName : payload.tool_name;
    // Codex edits files through apply_patch. A denied call never runs, so the router note
    // waits for the next one.
    if (host === "codex" && tool === "apply_patch") return withRouterNote(host, payload, codexDesignFileNote(payload));
    // Grok names its shell tool run_terminal_command (10-hooks.md, Tool Name Aliases).
    if (!["Bash", "exec_command", "shell", "shell_command", "run_shell_command", "run_terminal_command"].includes(String(tool))) return withRouterNote(host, payload, null);
    const args = object(host === "grok" ? payload.toolInput : payload.tool_input);
    const command = args.command ?? args.cmd;
    if (typeof command !== "string") throw new Error("Expected a shell command string.");
    const verdict = judgeCommand(command);
    if (verdict.allow) return withRouterNote(host, payload, null);
    return host === "grok" ? { decision: "deny", reason: verdict.reason } : {
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: verdict.reason },
    };
  }
  const routable = event === "UserPromptSubmit" && routablePrompt(JSON.stringify(payload), process.env, process.platform, host) !== null;
  if (event === "UserPromptSubmit") {
    const session = sessionOf(payload);
    if (session) resetLoopState(host, session);
    startRouter(host, payload, routable);
  }
  // Grok takes no UserPromptSubmit or Stop context. Routing and review use the shared runtime rule.
  if (host === "grok") return null;
  if (event === "UserPromptSubmit") {
    const memory = takeMemoryNote(host, sessionOf(payload), typeof payload.cwd === "string" ? payload.cwd : process.cwd());
    // A `$skill` prompt gets no hint, but the session's first one still carries the memory index.
    const skillCall = typeof payload.prompt === "string" && /^\s*\$[a-z][\w-]*(?:\s|$)/i.test(payload.prompt);
    const hint = skillCall ? { injection: "" } : analyzePayload(JSON.stringify(payload));
    const context = [memory ?? "", hint.injection ? translateHint(hint.injection, CODEX_HINT_LINES) : "", !skillCall && routable ? ROUTER_PENDING_LINE : ""].filter(Boolean).join("\n");
    return context ? { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: context } } : null;
  }
  if (event === "Stop") {
    if (shouldSkipStopHook(payload)) return null;
    if (typeof payload.cwd !== "string") throw new Error("Stop requires the project cwd.");
    const response = buildStopResponse(await checkTurn(payload.cwd));
    // Stop's systemMessage is a user warning. Do not block to force a model turn,
    // or interpret transcript_path using another vendor's undocumented format.
    return response ? { systemMessage: response.systemMessage } : null;
  }
  throw new Error("Unsupported native event.");
}

if (import.meta.main) {
  const freehand = process.argv[process.argv.indexOf("--host") + 1] === "freehand";
  try {
    const { values } = parseArgs({ options: {
      host: { type: "string" }, event: { type: "string" },
      check: { type: "boolean" }, cwd: { type: "string" },
    } });
    if (values.check) {
      const response = buildStopResponse(await checkModifiedFiles(resolve(values.cwd ?? process.cwd())));
      console.log(response?.systemMessage ?? "Modified-file secret check passed (heuristic scope; not a full-history scan).");
      process.exit(response ? 1 : 0);
    }
    if (!["codex", "grok", "agy", "freehand"].includes(values.host ?? "")) throw new Error("Select a supported host.");
    const host = values.host as NativeHost;
    const output = await handleNativeHook(host, values.event ?? "", JSON.parse(await readHookStdin()));
    // FreeHand reads no JSON: a non-zero exit blocks the command and shows the model stderr.
    if (host === "freehand" && output?.reason) {
      console.error(output.reason);
      process.exit(2);
    }
    if (output && host !== "freehand") console.log(JSON.stringify(output));
  } catch {
    // Hosts fail open on hook errors; report the failure without echoing payloads. FreeHand
    // blocks on any non-zero exit, so there an error exits 0: a changed payload must not stop
    // every command.
    console.error("native-hook failed: invalid event or unavailable project scan; verification is incomplete.");
    process.exitCode = freehand ? 0 : 1;
  }
}
