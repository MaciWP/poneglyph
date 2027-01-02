// Turns of the hosts whose transcripts are not Claude's, in the shape compliance.ts judges. Only
// what the user typed counts: a headless delegate, a subagent and another agent's message are out.
//   agy    ~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript.jsonl (1.6.6)
//   Codex  $CODEX_HOME/sessions/YYYY/MM/DD/*.jsonl (0.180.0)
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { stopwordCounts } from "../../../plugins/robin/hooks/core";
import { ownWords } from "../../hooks/lib/transcript";
import type { ComplianceTurn } from "../compliance";

export type TurnHost = "agy" | "codex";
/** `skills`: read in this turn. `routed`: what the router's note proposed. */
export interface HostTurn extends ComplianceTurn { prompt: string; skills: string[]; routed: string[] }

const CODE = /\.(ts|tsx|js|jsx|py|go|rs|java|rb|astro|vue|svelte|css|scss|sql)$/;
const CHECK = /\b(test|pytest|vitest|jest|tsc|typecheck|lint|ruff|mypy|eslint|biome|check|doctor|build)\b/;
/** A command and an edit, as C-REVIEW reads them: a check settles the code edited before it. */
export function ranCommand(turn: ComplianceTurn, command: string): void {
  turn.bash.push(command);
  if (turn.reviewed === false && CHECK.test(command)) turn.reviewed = true;
}
export function editedFile(turn: ComplianceTurn, file: string): void {
  turn.edits.push(file);
  if (CODE.test(file)) turn.reviewed = false;
}

// These hosts load a skill by reading its file: `skills/x/SKILL.md`, or `skills/{x,y}/SKILL.md`.
function loadedSkills(turn: HostTurn, text: string, session: Set<string>): void {
  for (const [, names] of text.matchAll(/skills\/(\{[^}\s]+\}|[\w:-]+)\/SKILL\.md/g)) {
    for (const name of names.replace(/[{}]/g, "").split(",")) {
      if (!turn.skills.includes(name)) turn.skills.push(name);
      session.add(name);
      turn.sessionSkills.add(name);
    }
  }
}

// The candidates in a router note (`buildRouterNote`): one `- ` line each, the name first.
function routedSkills(turn: HostTurn, text: string): void {
  const note = /<prompt-router re=[\s\S]*?<\/prompt-router>/.exec(text)?.[0].split("Candidate skills:")[1] ?? "";
  for (const [, name] of note.matchAll(/^- [`$]*([\w-]+(?::[\w-]+)?)/gm)) if (!turn.routed.includes(name)) turn.routed.push(name);
}

// The reply contract of delegate.ts.
const FROM_AN_AGENT = /Ignore user-facing house-style rules/;

// The user writes Spanish: a prompt in plain English is a brief another agent sent.
function fromAnAgent(prompt: string): boolean {
  const { es, en } = stopwordCounts(prompt);
  return FROM_AN_AGENT.test(prompt) || !ownWords(prompt).trim() || (en >= 3 && en > es);
}

const newTurn = (at: unknown, prompt: string, session: Set<string>): HostTurn =>
  ({ prompt, skills: [], routed: [], at: typeof at === "string" ? Date.parse(at) : undefined, model: "", texts: [], bash: [], edits: [], errors: [], asks: [], spawns: [], reviewed: null, sessionSkills: new Set(session) });

const records = (text: string): any[] => text.split("\n").flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });

const agyPrompt = (r: any) => String(r.content ?? "").replace(/^<USER_REQUEST>\s*/, "");

/** The last text agy showed before `prompt`, "" when the transcript does not end in that prompt's
 *  turn: a text of the running turn, or one from an older turn, is not what the user answered. */
export function agyAnswerBefore(text: string, prompt: string): string {
  const all = records(text);
  const asked = all.findLastIndex((r) => r?.type === "USER_INPUT");
  if (asked === -1 || agyPrompt(all[asked]).split("</USER_REQUEST>")[0].trim() !== prompt.trim()) return "";
  const before = all.slice(0, asked);
  const turn = before.slice(before.findLastIndex((r) => r?.type === "USER_INPUT") + 1);
  return turn.findLast((r) => r?.type === "PLANNER_RESPONSE" && typeof r.content === "string" && r.content.trim())?.content ?? "";
}

/** The answer that closed the last turn, "" when it was cut short or answered another agent. */
export function agyLastAnswer(text: string): string {
  const all = records(text);
  const asked = all.findLast((r) => r?.type === "USER_INPUT");
  const last = all.findLast((r) => r?.type === "PLANNER_RESPONSE");
  if (!asked || !ownWords(agyPrompt(asked)).trim() || last?.tool_calls?.length) return "";
  return typeof last?.content === "string" ? last.content : "";
}

// agy writes each argument as JSON inside a string: `"\\"bun test\\""`.
const agyArg = (value: unknown): string => {
  try { const v = JSON.parse(String(value)); return typeof v === "string" ? v : String(value); } catch { return String(value ?? ""); }
};

/** A turn counts once its last step is an answer: text, with no tool call after it. */
export function agyTurns(text: string): HostTurn[] {
  const turns: HostTurn[] = [];
  const session = new Set<string>();
  let cur: HostTurn | null = null;
  let answered = false;
  const close = () => { if (cur && answered) turns.push(cur); cur = null; answered = false; };
  for (const r of records(text)) {
    if (r?.type === "USER_INPUT") {
      close();
      const said = agyPrompt(r);
      if (r.source === "USER_EXPLICIT" && !fromAnAgent(said)) cur = newTurn(r.created_at, said.split("</USER_REQUEST>")[0].trim(), session);
    } else if (cur && r?.type === "PLANNER_RESPONSE") {
      cur.model = r.model ?? cur.model;
      const calls = Array.isArray(r.tool_calls) ? r.tool_calls : [];
      const said = typeof r.content === "string" && r.content.trim() !== "";
      if (said) cur.texts.push(r.content);
      for (const { name, args = {} } of calls) {
        if (name === "run_command") {
          ranCommand(cur, agyArg(args.CommandLine));
          loadedSkills(cur, agyArg(args.CommandLine), session);
        }
        if (name === "read_file") loadedSkills(cur, agyArg(args.Path), session);
        if (name === "edit_file" || name === "write_file") editedFile(cur, agyArg(args.Path));
        if (name === "ask_question") cur.asks.push({});
        if (name === "invoke_subagent") cur.spawns.push({ model: args.Model === undefined ? undefined : agyArg(args.Model) });
      }
      answered = said && !calls.length;
    } else if (cur && r?.type === "GENERIC" && r.status === "ERROR") cur.errors.push(String(r.content ?? ""));
    else if (cur && r?.type === "SYSTEM_MESSAGE") routedSkills(cur, String(r.content ?? ""));
  }
  close();
  return turns;
}

export function codexTurns(text: string): HostTurn[] {
  const turns: HostTurn[] = [];
  const session = new Set<string>();
  let cur: HostTurn | null = null;
  let model = "";
  for (const r of records(text)) {
    const p = r?.payload;
    // `source` is an object for a subagent, "exec" for a headless run and "vscode" for the app server.
    if (r?.type === "session_meta" && p?.source !== "cli") return [];
    if (r?.type === "turn_context") model = p?.model ?? model;
    // The router's note is a developer message; a launch names its model only in the call.
    if (cur && r?.type === "response_item") {
      if (p?.role === "developer") routedSkills(cur, (Array.isArray(p.content) ? p.content : []).map((c: any) => c?.text ?? "").join("\n"));
      if (p?.name === "spawn_agent") cur.spawns.push({ model: records(String(p.arguments ?? ""))[0]?.model });
    }
    if (r?.type !== "event_msg") continue;
    const item = p?.type === "item_completed" ? p.item : null;
    const said = (Array.isArray(item?.content) ? item.content : []).map((c: any) => c?.text ?? "").join("");
    if (item?.type === "UserMessage") cur = fromAnAgent(said) ? null : { ...newTurn(r.timestamp, said, session), model };
    else if (cur && item?.type === "AgentMessage" && said.trim()) cur.texts.push(said);
    else if (cur && item?.type === "CommandExecution") {
      const command = String(Array.isArray(item.command) ? item.command.at(-1) : item.command ?? "");
      ranCommand(cur, command);
      loadedSkills(cur, command, session);
      if (item.exit_code) cur.errors.push(String(item.aggregated_output ?? ""));
    } else if (cur && item?.type === "FileChange") for (const file of Object.keys(item.changes ?? {})) editedFile(cur, file);
    else if (cur && p?.type === "task_complete") { if (cur.texts.length && p.last_agent_message) turns.push(cur); cur = null; }
  }
  return turns;
}

export function hostTurnFiles(host: TurnHost, since: number, env: NodeJS.ProcessEnv = process.env): string[] {
  const root = host === "agy" ? join(homedir(), ".gemini", "antigravity-cli", "brain") : join(env.CODEX_HOME || join(homedir(), ".codex"), "sessions");
  const fresh = (file: string) => { try { return statSync(file).mtimeMs >= since; } catch { return false; } };
  let names: string[];
  try { names = readdirSync(root, { recursive: host === "codex" }).map(String); } catch { return []; }
  const files = host === "agy"
    ? names.map((id) => join(root, id, ".system_generated", "logs", "transcript.jsonl"))
    : names.filter((name) => name.endsWith(".jsonl")).map((name) => join(root, name));
  return files.filter(fresh).sort();
}

export function loadHostTurns(host: TurnHost, since: number): HostTurn[] {
  const parse = host === "agy" ? agyTurns : codexTurns;
  return hostTurnFiles(host, since)
    .flatMap((file) => { try { return parse(readFileSync(file, "utf8")); } catch { return []; } })
    .filter((t) => t.at === undefined || t.at >= since);
}
