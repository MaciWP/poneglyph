import type { Register, RenderElement } from "claude-code";
import { ROBIN, ROBIN_MISSING, ROBIN_NOTE, waitsOnYou } from "./core.ts";

// Tools whose work outlives the turn.
const BACKGROUND = new Set(["Agent", "Task", "Monitor", "ScheduleWakeup", "Workflow"]);

// The session whose last answer lacked the line: Claude hears of it with that session's next
// prompt, not with the first one after /clear or a resume.
let tell = "";
// Background work was launched or reported since the person last wrote: the answer is an interim
// note. `classic.Stop` lists the running tasks too, but one dev server left open would then
// silence every answer.
let waiting = false;

export const register: Register = (on) => {
  on("tool.call", async (_, e, next) => {
    const call = e as unknown as { tool: string; agentId?: string; run_in_background?: unknown };
    if (!call.agentId && (BACKGROUND.has(call.tool) || call.run_in_background === true)) waiting = true;
    return next(e);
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
