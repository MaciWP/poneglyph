// Turns and subagent spawns of a Claude Code main-session transcript, for the per-turn subagent
// cap (`router/agent-hooks.ts`).
//
// Transcript facts it relies on (read from real sessions, Claude Code 2.1.319-2.1.322):
// - An Agent spawn is an assistant `tool_use` named `Agent` (`Task` before); its `tool_result`
//   record carries `toolUseResult.agentId` and, for a background spawn, `status: "async_launched"`.
// - A foreground answer is in that `tool_result`: in `toolUseResult.handbackReport.text` when the
//   agent handed back, else in `content`. A spawn a PreToolUse hook refused is a failed result.
// - A background agent's answer is a message holding `<task-notification>` with `<tool-use-id>`,
//   `<status>` and `<result>`.
// - A message that lands mid-turn is a `queued_command` attachment; one that lands while the
//   session is idle is a `user` record whose content is the same text.
import { isHumanOrigin, queuedPromptOf, tag, userPromptOf } from "./transcript";

export type Event =
  | { kind: "spawn"; idx: number; id: string; type: string }
  | { kind: "result"; idx: number; id: string; status: string; text: string }
  /** `queued`: typed while the Lead was working; it lands mid-turn and does not open a turn. */
  | { kind: "prompt"; idx: number; text: string; queued?: boolean }
  /** A message that opens a turn without a human: a courier or other plugin message. */
  | { kind: "wake"; idx: number };

type Of<K extends Event["kind"]> = Extract<Event, { kind: K }>;
export const is = <K extends Event["kind"]>(kind: K) => (e: Event): e is Of<K> => e.kind === kind;

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((b) => (b && typeof b === "object" && (b as { type?: string }).type === "text" ? String((b as { text?: unknown }).text ?? "") : "")).join("\n");
}

/** Parses JSONL lines into ordered turn and spawn events of the main session (sidechains skipped). */
export function parseTurnEvents(lines: Iterable<string>): Event[] {
  const out: Event[] = [];
  const spawns = new Map<string, Of<"spawn">>();
  const byAgentId = new Map<string, string>();
  let idx = 0;
  for (const line of lines) {
    idx++;
    if (!line.trim()) continue;
    let r: Record<string, any>;
    try {
      r = JSON.parse(line);
    } catch {
      continue;
    }
    if (r.isSidechain) continue;
    const content = r.message?.content;
    const message = r.type === "attachment" && r.attachment?.type === "queued_command" ? String(r.attachment.prompt ?? "") : r.type === "user" && typeof content === "string" ? content : null;
    if (message?.includes("<task-notification>")) {
      const id = tag(message, "tool-use-id");
      if (id && spawns.has(id)) out.push({ kind: "result", idx, id, status: tag(message, "status") ?? "unknown", text: tag(message, "result") ?? "" });
      continue;
    }
    // A subagent's reply is its result; a message from anyone else falls through and opens a turn like any idle delivery.
    const from = message?.match(/<agent-message from="([^"]+)">/)?.[1];
    const replyTo = from ? byAgentId.get(from) : undefined;
    if (replyTo) {
      out.push({ kind: "result", idx, id: replyTo, status: "completed", text: message! });
      continue;
    }
    const queued = queuedPromptOf(r);
    const prompt = queued ?? userPromptOf(r);
    if (prompt !== null && isHumanOrigin(r)) {
      out.push(queued !== null ? { kind: "prompt", idx, text: prompt, queued: true } : { kind: "prompt", idx, text: prompt });
      continue;
    }
    const origin = r.origin?.kind ?? r.attachment?.origin?.kind;
    // Only a record delivered while idle opens a turn; a queued attachment lands mid-turn.
    if (r.type === "user" && message !== null && !r.isMeta && origin !== undefined && origin !== "human") {
      out.push({ kind: "wake", idx });
      continue;
    }
    if (r.type === "assistant" && Array.isArray(content)) {
      for (const b of content) {
        if (b?.type !== "tool_use" || (b.name !== "Agent" && b.name !== "Task")) continue;
        const ev: Of<"spawn"> = { kind: "spawn", idx, id: String(b.id), type: String(b.input?.subagent_type ?? "general-purpose") };
        spawns.set(ev.id, ev);
        out.push(ev);
      }
    }
    if (r.type === "user" && Array.isArray(content)) {
      for (const b of content) {
        if (b?.type !== "tool_result") continue;
        const spawn = spawns.get(String(b.tool_use_id));
        if (!spawn) continue;
        const tur = r.toolUseResult && typeof r.toolUseResult === "object" ? r.toolUseResult : {};
        if (typeof tur.agentId === "string") byAgentId.set(tur.agentId, spawn.id);
        // A background launch is not a result: the result arrives later as a notification.
        if (tur.status === "async_launched" || tur.isAsync === true) continue;
        const text = typeof tur.handbackReport?.text === "string" ? tur.handbackReport.text : textOf(b.content);
        out.push({ kind: "result", idx, id: spawn.id, status: b.is_error ? "failed" : String(tur.status ?? "completed"), text });
      }
    }
  }
  return out;
}

/** Where each turn starts: a human prompt typed while idle, or a plugin or peer message. */
export const turnStarts = (events: Event[]) => events.filter((e) => (e.kind === "prompt" && !e.queued) || e.kind === "wake").map((e) => e.idx);

/** Spawns a PreToolUse hook refused: they never ran. */
export const hookDenied = (events: Event[]) =>
  new Set(events.filter(is("result")).filter((e) => e.status === "failed" && /^PreToolUse:Agent hook /.test(e.text)).map((e) => e.id));
