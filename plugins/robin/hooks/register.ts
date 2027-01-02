import type { EngineInterface, Register, RenderElement } from "claude-code";
import { ENGLISH_NOTE, isEnglishNote, ROBIN, ROBIN_MISSING, ROBIN_NOTE, waitsOnYou } from "./core.ts";

// Tools whose work outlives the turn.
const BACKGROUND = new Set(["Agent", "Task", "Monitor", "ScheduleWakeup", "Workflow"]);

// The session whose last answer lacked the line: Claude hears of it with that session's next
// prompt, not with the first one after /clear or a resume.
let tell = "";
// Background work was launched or reported since the person last wrote: the answer is an interim
// note. `classic.Stop` lists the running tasks too, but one dev server left open would then
// silence every answer.
let waiting = false;
// The last visible note is in English, and the turn Claude was already told of it: once per turn.
let english = false;
let told = "";
let turn = "";

// One line in the hooks' own log (`.claude/hooks/lib/run-log.ts`): Agentic OS counts the reminders from it.
async function note($: EngineInterface, tool: string) {
  const home = (await $.env.get("HOME")) || (await $.env.get("USERPROFILE"));
  const config = (await $.env.get("CLAUDE_CONFIG_DIR")) || `${home}/.claude`;
  const at = new Date(await $.clock.now()).toISOString();
  const line = { at, host: "claude", session: await $.session.id(), hook: "robin", event: "tool.call", tool, ms: 0, exit: 0, outcome: "ok", out: ENGLISH_NOTE.length, nudges: ["english"] };
  await $.process.run(["/bin/sh", "-c", 'mkdir -p "$(dirname "$1")" && cat >> "$1"', "sh", `${config}/learned/hook-runs/${at.slice(0, 7)}.jsonl`], { stdin: `${JSON.stringify(line)}\n` });
}

export const register: Register = (on) => {
  // What the model itself wrote: an API error the host shows in English is no step's answer.
  on("turn.step", async function* (_, e, next) {
    if (!e.agentId && turn !== e.turnId) {
      turn = e.turnId;
      english = false; // the note of the turn before is not this one's
    }
    const r = yield* next(e);
    if (!e.agentId && r.answer.trim()) english = isEnglishNote(r.answer);
    return r;
  });

  // The next note goes back to Spanish 59 % of the time with the reminder and 19 % without (45 days,
  // 975 English notes, 2026-12). It rides the next request, so it costs no turn of its own.
  on("tool.call", async ($, e, next) => {
    const call = e as unknown as { tool: string; agentId?: string; run_in_background?: unknown };
    if (!call.agentId && (BACKGROUND.has(call.tool) || call.run_in_background === true)) waiting = true;
    const r = await next(e);
    // Asked after the call: it starts before the step that holds the note has ended.
    if (call.agentId || r.deny !== undefined || !english || told === turn) return r;
    told = turn;
    await note($, call.tool).catch(() => {}); // the reminder goes out without its line too
    return { ...r, context: [...(r.context ?? []), ENGLISH_NOTE] };
  });

  on("turn.complete", async ($, e, next) => {
    const r = await next(e);
    if (e.agentId || e.isAborted || e.reason !== "answer") return r;
    const answer = e.answer.trim();
    const missing = !waiting && answer !== "" && answer !== "No response requested." && !ROBIN.test(e.answer);
    tell = missing ? await $.session.id() : "";
    if (missing) $.ui.log(ROBIN_MISSING);
    return r;
  });

  on("prompt.submit", async ($, e, next) => {
    waiting = e.origin.kind === "task-notification";
    const due = tell !== "" && tell === (await $.session.id());
    tell = "";
    return next(due ? { ...e, context: [...(e.context ?? []), ROBIN_NOTE] } : e);
  });

  // Read from the drawn text alone, so the box also shows after a resume, a reload or /clear.
  // Vista splits a reply around its tables: only the last piece ends with the line.
  on("ui.render", { component: "AssistantMessage" }, async ($, e, next) => {
    const { text, isSummary, isFirstOfReply } = e.props;
    const found = isSummary || !e.viewport ? null : ROBIN.exec(text);
    if (!found) return next(e);
    const { Box, Text, Markdown } = $.ui.resolve(e);
    const line = found[1]!;
    const yours = waitsOnYou(line);
    const color = yours ? "warning" : "inactive";
    const frame = Box({
      flexDirection: "column",
      borderStyle: "round",
      borderColor: color,
      paddingX: 1,
      // Markdown keeps the line's links clickable.
      children: [Text({ weight: "semibold", color, children: yours ? "ROBIN · TE TOCA A TI" : "ROBIN" }), Markdown ? Markdown({ text: line }) : Text({ wrap: "wrap", children: line })],
    });
    // The terminal draws a reply's ⏺ in a 2-cell gutter; only the piece that opens it has one.
    const box = e.surface === "terminal" && isFirstOfReply ? Box({ paddingLeft: 2, children: frame }) : frame;
    const body = text.slice(0, found.index).trimEnd();
    if (!body) return box;
    const reply = (await next({ ...e, props: { ...e.props, text: body } })) as RenderElement;
    return Box({ flexDirection: "column", rowGap: 1, children: [reply, box] });
  });
};
