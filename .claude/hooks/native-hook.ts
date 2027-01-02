#!/usr/bin/env bun
// Event adapters only. Command policy, skill routing and secret detection stay shared.
import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { judgeCommand } from "./headless-model-gate";
import { buildStopResponse, getModifiedFiles, inGitRepo, scanUnseen, shouldSkipStopHook } from "./security-gate";
import { readHookStdin } from "./lib/hook-stdin";
import { ROUTER_PENDING_LINE, routablePrompt, routerNoteFile, routerTurnFile, takeRouterNote } from "./prompt-router";
import { authorized, BYPASS_REASON, hookBypasses, lastQuestion, printedFiles, recursiveRemoval, type RemoteAction, remoteActions } from "./lib/remote-git";
import { EXPENSIVE_MODEL_RE } from "./lib/headless-models";
import { handoffNote } from "./lib/handoff-note";
import { takeMemoryNote } from "./lib/memory-note";
import { isSensitivePath } from "./lib/sensitive-paths";
import { ownWords, readTranscriptTail } from "./lib/transcript";
import { ENGLISH_NOTE, isEnglishNote } from "./turn-nudges";
import { agyAnswerBefore, agyLastAnswer } from "../scripts/lib/host-turns";
import { ROBIN, ROBIN_MISSING, ROBIN_NOTE } from "../../plugins/robin/hooks/core";

export type NativeHost = "codex" | "grok" | "agy" | "freehand";
type Payload = Record<string, unknown>;
type HookOutput = {
  decision?: "deny" | "force_ask" | "continue";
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

const sessionOf = (payload: Payload) => {
  const id = payload.session_id ?? payload.sessionId;
  return typeof id === "string" && id ? id : null;
};

// The router runs detached so the prompt is not held for it; its note is taken by the
// first tool call that follows (`takeRouterNote`). A note left from the previous prompt
// is dropped first, so a prompt that is not routed never gets an older answer.
function startRouter(host: NativeHost, payload: Payload, routable: boolean): ChildProcess | null {
  const session = sessionOf(payload);
  if (!session) return null;
  try {
    rmSync(routerNoteFile(session), { force: true });
    if (!routable) return null;
    const child = spawn(process.execPath, [join(import.meta.dir, "prompt-router.ts"), "--host", host], { detached: true, stdio: ["pipe", "ignore", "ignore"] });
    child.on("error", () => { /* best-effort: no note */ });
    child.stdin!.end(JSON.stringify(payload));
    child.unref();
    return child;
  } catch { return null; /* best-effort: no note */ }
}

// A session's first message is where a skill is usually decided, so it alone is held for the note
// (median 8 s). Under the hook's own 15 s limit (native-hooks.ts), or the host drops every note.
const FIRST_WAIT_MS = 10_000;
/** The note, "" when the router ended without one, or the line that says it may still arrive. */
async function firstNote(child: ChildProcess, session: string): Promise<string> {
  const limit = Number(process.env.PONEGLYPH_ROUTER_WAIT_MS ?? FIRST_WAIT_MS);
  const ended = await new Promise<boolean>((done) => {
    const timer = setTimeout(() => done(false), limit);
    for (const event of ["exit", "error"]) child.once(event, () => { clearTimeout(timer); done(true); });
  });
  return takeRouterNote(session) ?? (ended ? "" : ROUTER_PENDING_LINE);
}

// What a session gets once, with its first message or, on Grok, its first tool call.
function sessionNote(host: string, session: string | null, payload: Payload): string {
  const cwd = typeof payload.cwd === "string" ? payload.cwd : process.cwd();
  const memory = takeMemoryNote(host, session, cwd);
  return memory === null ? "" : [memory, handoffNote(cwd)].filter(Boolean).join("\n\n");
}

// Grok reads context only here, so its memory index rides the first tool call that runs.
function pendingNotes(host: NativeHost, payload: Payload): HookOutput | null {
  const session = sessionOf(payload);
  const memory = host === "grok" ? sessionNote(host, session, payload) : null;
  const notes = [memory, session ? takeRouterNote(session) : null].filter(Boolean);
  return notes.length ? { hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: notes.join("\n\n") } } : null;
}

function object(value: unknown): Payload {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected an event object.");
  return value as Payload;
}

const modifiedFiles = async (cwd: string) => (await getModifiedFiles(cwd)).map((file) => resolve(cwd, file));
// A turn in a folder without Git (a scratch one) has nothing to scan; `--check` fails there.
const checkTurn = async (cwd: string, session: string | null) => scanUnseen(await modifiedFiles(cwd), session);

const REMOVAL_REASON = "A recursive forced removal (`rm -rf`) is never run by an agent (CLAUDE.md §Hard rules, destructive operations). Do not retry it in another form. Tell the user what you would remove and why, and let them run it.";
const REMOVAL_ASK = "Recursive removal: Poneglyph asks before each one, as Claude does.";
const neverRemote = (host: "FreeHand" | "Grok") => `${host} gives this hook no user message, so Poneglyph cannot see an order for this: remote git (push, force push, PR create or merge) never runs from ${host} (CLAUDE.md §Hard rules). Do not retry it in another form. Tell the user the exact command and let them run it.`;

const REMOTE_REASON = "This publishes to the remote and the user's message for this turn does not ask for it (CLAUDE.md §Hard rules). Do not retry it in another form. Stop and ask: it runs once a message of his names the action («haz push», «abre la PR», «mergea la PR»; a force push, «haz push --force»). A «sí» to your own offer counts when that offer is the question that closes your answer.";

const REMOTE_ACTIONS: RemoteAction[] = ["push", "push-force", "pr-create", "pr-merge"];
// What his own words order, `offer` being the answer they reply to. Another agent's message
// arrives as his prompt too, and orders nothing.
const ordersIn = (prompt: string | null, offer = "") => (prompt === null ? [] : REMOTE_ACTIONS.filter((action) => authorized({ prompt: ownWords(prompt), previousAssistantText: offer }, action)));

// Codex tells its message only to UserPromptSubmit: the orders in it, never its words, wait there
// for the commands of the turn. A run another agent launched has no message of the user's.
const ordersFile = (session: string) => routerNoteFile(session).replace(/\.note$/, ".orders");
const TOP_TIER = "top-tier"; // he names an expensive model, so a subagent may run on it
const TO_AGENT = "to-agent"; // another agent's message: its answer carries no house style
type Order = RemoteAction | typeof TOP_TIER | typeof TO_AGENT;

// What the house style asks of an answer he reads, as the `robin` mod and `turn-nudges.ts` do on Claude.
const styleNotes = (answer: string) => (answer.trim() ? [ROBIN.test(answer) ? "" : ROBIN_NOTE, isEnglishNote(answer) ? ENGLISH_NOTE : ""].filter(Boolean) : []);

// Codex tells its answer only to Stop: the question that closes it, and what the style misses in
// it, wait for the next message.
type Answer = { offer: string; notes: string[] };
const answerFile = (session: string) => routerNoteFile(session).replace(/\.note$/, ".answer");
function keepCodexAnswer(payload: Payload): Answer | null {
  const session = sessionOf(payload);
  const text = payload.last_assistant_message;
  if (!session || payload.agent_id || typeof text !== "string") return null;
  const headless = process.env.CLAUDECODE || process.env.PONEGLYPH_DELEGATE === "1";
  const answer = { offer: lastQuestion(text), notes: headless || codexOrders(payload).includes(TO_AGENT) ? [] : styleNotes(text) };
  mkdirSync(dirname(answerFile(session)), { recursive: true });
  writeFileSync(answerFile(session), JSON.stringify(answer), { mode: 0o600 });
  return answer;
}
// Read once: a turn cut short has no Stop, and must not leave an older offer behind.
function takeCodexAnswer(payload: Payload): Answer {
  const session = sessionOf(payload);
  try {
    if (!session || payload.agent_id) throw new Error("no answer of the lead's");
    const answer = JSON.parse(readFileSync(answerFile(session), "utf8")) as Answer;
    rmSync(answerFile(session));
    return answer;
  } catch { return { offer: "", notes: [] }; }
}
function keepCodexOrders(payload: Payload, offer: string): void {
  const session = sessionOf(payload);
  // A subagent shares its lead's session: its brief must not replace the user's order.
  if (!session || payload.agent_id) return;
  const typed = typeof payload.prompt === "string" && !process.env.CLAUDECODE && process.env.PONEGLYPH_DELEGATE !== "1";
  mkdirSync(dirname(ordersFile(session)), { recursive: true });
  const prompt = typed ? String(payload.prompt) : null;
  const orders: Order[] = [...ordersIn(prompt, offer), ...(namesTopTier(prompt) ? [TOP_TIER] as const : []), ...(prompt !== null && !ownWords(prompt).trim() ? [TO_AGENT] as const : [])];
  writeFileSync(ordersFile(session), JSON.stringify(orders));
}
function codexOrders(payload: Payload): Order[] {
  const session = sessionOf(payload);
  if (!session || payload.agent_id) return [];
  try { return JSON.parse(readFileSync(ordersFile(session), "utf8")) as Order[]; } catch { return []; }
}

// Codex as the user runs it (approval `never`, full access), agy and FreeHand run commands without
// asking, so their gate also holds what the user keeps for himself: a skipped git hook, `rm -rf`
// and remote git without his order. `orders`: the remote actions his message for this turn asks for.
function shellVerdict(host: "codex" | "agy" | "freehand", typed: string, orders: Order[]): string | null {
  // ponytail: agy's Windows shell is unprobed; if it is PowerShell, its escape character spells
  // ``g`it push`` as `git push`, so it is dropped there as the Claude gate does.
  const command = process.platform === "win32" ? typed.replace(/`(?=[A-Za-z])/g, "") : typed;
  const verdict = judgeCommand(command);
  if (!verdict.allow) return verdict.reason ?? "Denied by the headless-model gate.";
  if (hookBypasses(command)) return BYPASS_REASON;
  if (recursiveRemoval(command)) return REMOVAL_REASON;
  if (remoteActions(command).every((action) => orders.includes(action))) return null;
  return host === "freehand" ? neverRemote("FreeHand") : REMOTE_REASON;
}

const injected = (lines: string[]): HookOutput | null => {
  const text = lines.filter(Boolean).join("\n\n");
  return text ? { injectSteps: [{ systemMessage: { systemMessage: text } }] } : null;
};

/** The agy tools its PreToolUse hook is registered for (agents-md-host.ts). */
export const AGY_JUDGED_TOOLS = ["run_command", "read_file", "write_file", "edit_file", "invoke_subagent"];
const SENSITIVE_REASON = "Poneglyph keeps secrets, .env files, keys and credentials out of the conversation, as Claude's permissions do. Do not read or write this file by another route, the terminal included. Tell the user what you need from it and let them do it; `.env.example` is open.";
const TOP_TIER_REASON = "A subagent runs on the top tier only when the user names that model (CLAUDE.md §Agents and skills). Repeat with ";
const AGY_TIERS = "Model flash_lite to search or read, or flash to review; or do this work here.";
const CODEX_TIERS = "a cheaper `model` (gpt-6-luna to search or read, gpt-6.2-sol to review); or do this work here.";

const namesTopTier = (prompt: string | null) => EXPENSIVE_MODEL_RE.test(ownWords(prompt ?? ""));

// `inherit`, and no model at all, take the session's own.
function topTierSubagent(askedModel: unknown, sessionModel: unknown, named: boolean): boolean {
  const asked = typeof askedModel === "string" ? askedModel.trim() : "";
  const model = !asked || asked === "inherit" ? String(sessionModel ?? "") : asked;
  return EXPENSIVE_MODEL_RE.test(model) && !named;
}

// What Codex gives a subagent launched with no model, when config.toml says. Loaded only then: no
// other hook run pays for, or depends on, the TOML parser.
async function codexSubagentDefault(): Promise<unknown> {
  try {
    const { parse } = await import("smol-toml");
    const config = parse(readFileSync(join(process.env.CODEX_HOME || join(homedir(), ".codex"), "config.toml"), "utf8"));
    return (config.agents as Payload | undefined)?.default_subagent_model;
  } catch { return undefined; }
}

// Codex writes files with `apply_patch`, whose `command` is the patch.
const patchedFiles = (patch: string) => [...patch.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm)].map((m) => m[1].trim());

// The answer his message replies to. No transcript, no offer: then only his words order.
const agyOffer = (payload: Payload, prompt: string | null) => (prompt === null ? "" : agyAnswerBefore(agyTranscript(payload), prompt));
function agyTranscript(payload: Payload): string {
  try { return readTranscriptTail(String(payload.transcriptPath), 1024 * 1024); } catch { return ""; }
}

function agyDenial(payload: Payload, prompt: string | null): string | null {
  const call = object(payload.toolCall);
  if (!AGY_JUDGED_TOOLS.includes(String(call.name))) return null;
  const args = object(call.args);
  if (call.name === "invoke_subagent") return topTierSubagent(args.Model, payload.modelName, namesTopTier(prompt)) ? TOP_TIER_REASON + AGY_TIERS : null;
  if (call.name !== "run_command") {
    if (typeof args.Path !== "string") throw new Error("Expected a file path.");
    return isSensitivePath(args.Path, typeof payload.cwd === "string" ? payload.cwd : process.cwd()) ? SENSITIVE_REASON : null;
  }
  if (typeof args.CommandLine !== "string") throw new Error("Expected a shell command string.");
  const cwd = [args.Cwd, payload.cwd].find((c): c is string => typeof c === "string" && c !== "") ?? process.cwd();
  if (printedFiles(args.CommandLine).some((file) => isSensitivePath(file, cwd))) return SENSITIVE_REASON;
  return shellVerdict("agy", args.CommandLine, ordersIn(prompt, agyOffer(payload, prompt)));
}

// agy 1.6.6 (probed): PreToolUse carries `toolCall: {name, args}`, and a non-zero exit does not
// block, only `decision: deny` does. Stop's systemMessage is not shown; its `continue` reaches the
// model, and what a cut turn left unscanned arrives with the next PreInvocation. Every event
// carries `conversationId`, `cwd` and `lastUserInput`.

// `continue` gives the model one more step in the same turn: the scan reports each line once per
// session, and a turn already prolonged, cancelled or failed is left alone.
async function agyStop(payload: Payload): Promise<HookOutput | null> {
  if (payload.continuationActive === true || payload.terminationReason !== "NO_TOOL_CALL" || process.env.PONEGLYPH_DELEGATE === "1") return null;
  const session = typeof payload.conversationId === "string" ? payload.conversationId : null;
  if (!session || typeof payload.cwd !== "string") return null;
  const secrets = buildStopResponse(await checkTurn(payload.cwd, session));
  return secrets ? { decision: "continue", reason: secrets.hookSpecificOutput.additionalContext } : null;
}

async function handleAgy(event: string, payload: Payload): Promise<HookOutput | null> {
  const prompt = typeof payload.lastUserInput === "string" ? payload.lastUserInput : null;
  if (event === "PreToolUse") {
    const reason = agyDenial(payload, prompt);
    if (reason) return { decision: "deny", reason };
    const { name, args } = object(payload.toolCall);
    return name === "run_command" && recursiveRemoval(String(object(args).CommandLine), false) ? { decision: "force_ask", reason: REMOVAL_ASK } : null;
  }
  if (event === "Stop") return agyStop(payload);
  if (event !== "PreInvocation") return null;
  // A delegate worker (`delegate.ts`) has nobody typing: no router or scan per turn.
  if (process.env.PONEGLYPH_DELEGATE === "1") return null;
  const session = typeof payload.conversationId === "string" ? payload.conversationId : null;
  if (!session || prompt === null) return null;
  // Every model call of a turn runs PreInvocation; `invocationNum` is 0 on the first one (its JSON
  // may leave a zero out). A subagent that reports back also starts a turn, with the same message:
  // the secret check runs on each turn, the router only on a message it has not read.
  // The file keeps a hash, never his words.
  if (payload.invocationNum) return injected([takeRouterNote(session) ?? ""]);
  const turnFile = routerTurnFile(session);
  const mark = createHash("sha256").update(`${session}\n${prompt}`).digest("hex");
  let last: string | null = null;
  try { last = readFileSync(turnFile, "utf8"); } catch { /* first turn */ }
  const fresh = last !== mark;
  let router = "";
  if (fresh) {
    mkdirSync(dirname(turnFile), { recursive: true });
    writeFileSync(turnFile, mark);
    const routerPayload = { prompt, session_id: session, cwd: payload.cwd };
    const child = startRouter("agy", routerPayload, routablePrompt(JSON.stringify(routerPayload), process.env, process.platform, "agy") !== null);
    if (child) router = last === null ? await firstNote(child, session) : ROUTER_PENDING_LINE;
  }
  const secrets = typeof payload.cwd === "string" ? buildStopResponse(await checkTurn(payload.cwd, session)) : null;
  return injected([
    fresh ? "" : takeRouterNote(session) ?? "",
    sessionNote("agy", session, payload),
    ...(fresh ? styleNotes(agyLastAnswer(agyTranscript(payload))) : []),
    router,
    secrets ? `Poneglyph's secret check on the modified files found this; tell the user before anything else:\n${secrets.systemMessage}` : "",
  ]);
}

export async function handleNativeHook(host: NativeHost, event: string, input: unknown): Promise<HookOutput | null> {
  const payload = object(input);
  if (host === "agy") return handleAgy(event, payload);
  // FreeHand 0.2.2: only pre_bash acts, its other events drop what a hook prints.
  if (host === "freehand") {
    if (event !== "pre_bash") return null;
    if (typeof payload.command !== "string") throw new Error("Expected a shell command string.");
    const reason = shellVerdict("freehand", payload.command, []);
    return reason ? { decision: "deny", reason } : null;
  }
  if (event === "PreToolUse") {
    const tool = host === "grok" ? payload.toolName : payload.tool_name;
    const cwd = typeof payload.cwd === "string" ? payload.cwd : process.cwd();
    const codexDeny = (reason: string): HookOutput => ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } });
    if (host === "codex" && tool === "apply_patch") {
      const patch = object(payload.tool_input).command;
      if (typeof patch !== "string") throw new Error("Expected a patch string.");
      return patchedFiles(patch).some((file) => isSensitivePath(file, cwd)) ? codexDeny(SENSITIVE_REASON) : pendingNotes(host, payload);
    }
    // Its transcript files the tool under a namespace, `collaboration`; the hook's own name for it is unprobed.
    if (host === "codex" && /^(?:.*[^A-Za-z])?spawn_agent$|^Agent$/.test(String(tool))) {
      const asked = object(payload.tool_input).model ?? (await codexSubagentDefault());
      return topTierSubagent(asked, payload.model, codexOrders(payload).includes(TOP_TIER)) ? codexDeny(TOP_TIER_REASON + CODEX_TIERS) : pendingNotes(host, payload);
    }
    // Grok names its shell tool run_terminal_command (10-hooks.md, Tool Name Aliases).
    if (!["Bash", "exec_command", "shell", "shell_command", "run_shell_command", "run_terminal_command"].includes(String(tool))) return pendingNotes(host, payload);
    const args = object(host === "grok" ? payload.toolInput : payload.tool_input);
    const command = args.command ?? args.cmd;
    if (typeof command !== "string") throw new Error("Expected a shell command string.");
    // A denied call never runs, so the notes wait for the next one.
    if (host === "codex") {
      const reason = printedFiles(command).some((file) => isSensitivePath(file, cwd)) ? SENSITIVE_REASON : shellVerdict("codex", command, codexOrders(payload));
      return reason ? codexDeny(reason) : pendingNotes(host, payload);
    }
    const verdict = judgeCommand(command);
    if (!verdict.allow) return { decision: "deny", reason: verdict.reason };
    return remoteActions(command).length ? { decision: "deny", reason: neverRemote("Grok") } : pendingNotes(host, payload);
  }
  const routable = event === "UserPromptSubmit" && routablePrompt(JSON.stringify(payload), process.env, process.platform, host) !== null;
  const child = event === "UserPromptSubmit" ? startRouter(host, payload, routable) : null;
  const first = !!sessionOf(payload) && !payload.agent_id && !existsSync(ordersFile(String(sessionOf(payload))));
  const last = event === "UserPromptSubmit" && host === "codex" ? takeCodexAnswer(payload) : null;
  if (last) keepCodexOrders(payload, last.offer);
  // Grok takes no UserPromptSubmit or Stop context. Routing and review use the shared runtime rule.
  if (host === "grok") return null;
  if (event === "UserPromptSubmit") {
    const memory = sessionNote(host, sessionOf(payload), payload);
    const router = !child ? "" : first ? await firstNote(child, String(sessionOf(payload))) : ROUTER_PENDING_LINE;
    const context = [memory, ...(last?.notes ?? []), router].filter(Boolean).join("\n");
    return context ? { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: context } } : null;
  }
  if (event === "Stop") {
    const answer = host === "codex" ? keepCodexAnswer(payload) : null;
    if (shouldSkipStopHook(payload)) return null;
    if (typeof payload.cwd !== "string") throw new Error("Stop requires the project cwd.");
    const response = buildStopResponse(await checkTurn(payload.cwd, sessionOf(payload)));
    // Stop's systemMessage is a user warning. Do not block to force a model turn,
    // or interpret transcript_path using another vendor's undocumented format.
    const warnings = [response?.systemMessage, answer?.notes.includes(ROBIN_NOTE) ? ROBIN_MISSING : ""].filter(Boolean);
    return warnings.length ? { systemMessage: warnings.join("\n\n") } : null;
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
      const cwd = resolve(values.cwd ?? process.cwd());
      if (!(await inGitRepo(cwd))) throw new Error("No repository to check.");
      const response = buildStopResponse(await checkTurn(cwd, null));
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
