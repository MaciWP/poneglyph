import type { BoxProps, ElementConstructor, RenderChildren, RenderElement, TextProps } from "claude-code";
import type { Drawn, Feature } from "./core.ts";

// Presentation only: core.ts decides what a progress call shows, this file draws it.
export type Ui = { Box: ElementConstructor<BoxProps>; Text: ElementConstructor<TextProps> };

export const C = {
  plan: "#4ade80",
  warn: "#fbbf24",
  fail: "#f87171",
  faint: "#4b5563",
} as const;

export const gauge = (ratio: number, width: number) => {
  const on = Math.round(Math.min(1, Math.max(0, ratio)) * width);
  return { on: "▰".repeat(on), off: "▱".repeat(width - on) };
};

const pendingIcon: { icon: string; color?: string } = { icon: "○" };
const icons: Record<string, { icon: string; color?: string }> = {
  completed: { icon: "✓", color: C.plan },
  running: { icon: "●", color: C.plan },
  pending: pendingIcon,
  blocked: { icon: "⏸", color: C.warn },
  failed: { icon: "✗", color: C.fail },
};
const icon = (ui: Ui, state: string) => {
  const s = icons[state] ?? pendingIcon;
  return ui.Text({ color: s.color, dimColor: !s.color, weight: state === "running" ? "semibold" : "regular", children: s.icon });
};

// A row whose middle text truncates while its icon and trailing label stay visible.
function row(ui: Ui, lead: RenderChildren, text: RenderElement, trail?: RenderChildren): RenderElement {
  return ui.Box({
    columnGap: 1,
    children: [lead, ui.Box({ flexGrow: 1, flexShrink: 1, children: text }), trail ? ui.Box({ flexShrink: 0, children: trail }) : null],
  });
}
// Done fades, what runs stands out, the rest reads plain.
const title = (ui: Ui, text: string, state: string) =>
  ui.Text({ wrap: "truncate-end", dimColor: state === "completed", weight: state === "running" ? "semibold" : "regular", children: text });

const GAUGE = 12;
// "PLAN ▰▰▰▱▱▱ 4/12", the header of both boxes and the rail's meter.
function meter(ui: Ui, d: Drawn, color: string, width = GAUGE): RenderElement[] {
  const g = gauge(d.total ? d.done / d.total : 0, width);
  return [ui.Text({ color, children: g.on }), ui.Text({ color: C.faint, children: g.off }), ui.Text({ color, weight: "semibold", children: ` ${d.done}/${d.total}` })];
}
const header = (ui: Ui, d: Drawn, color: string, note: string | null) =>
  row(
    ui,
    ui.Text({ color, weight: "semibold", children: "PLAN" }),
    d.total ? ui.Text({ wrap: "truncate-end", children: meter(ui, d, color) }) : ui.Text({ dimColor: true, children: "vaciado" }),
    note ? ui.Text({ dimColor: true, children: note }) : undefined,
  );
// A box as wide as its plan reads well, not as the terminal: the counts stay near their titles.
export const BOX_WIDTH = 64;
const frame = (ui: Ui, color: string, width: number | undefined, children: (RenderElement | null)[]) =>
  ui.Box({ flexDirection: "column", borderStyle: "round", borderColor: color, paddingX: 1, width, children });

function feature(ui: Ui, f: Feature, isOpen: boolean): RenderElement[] {
  const head = row(ui, icon(ui, f.state), title(ui, f.title, f.state), f.total ? ui.Text({ dimColor: f.state === "completed", children: `${f.done}/${f.total}` }) : undefined);
  if (!isOpen) return [head];
  return [head, ...f.subtasks.map((t) => ui.Box({ paddingLeft: 4, children: row(ui, icon(ui, t.state), title(ui, t.title, t.state)) }))];
}

/** One progress call in the chat: the plan boxed as the other mods box their rows, a box naming
 *  what failed or blocked, or a one-line rail with the meter. `width` is the box's, in cells;
 *  without it the surface sizes the box. */
export function progressView(ui: Ui, d: Drawn, width?: number): RenderElement {
  const ticket = d.ticket ? ui.Text({ dimColor: true, children: d.ticket }) : null;
  if (d.kind === "box")
    return frame(ui, C.plan, width, [
      header(ui, d, C.plan, d.position),
      ticket,
      d.features.length ? ui.Text({ children: " " }) : null,
      ...d.features.flatMap((f, i) => feature(ui, f, i === d.current)),
      d.more ? ui.Text({ dimColor: true, children: `… y ${d.more} más` }) : null,
    ]);
  if (d.kind === "alert") {
    const color = d.isFailure ? C.fail : C.warn;
    return frame(ui, color, width, [
      header(ui, d, color, d.note),
      ticket,
      ...d.rows.map((r) => row(ui, icon(ui, r.state), ui.Text({ wrap: "truncate-end", weight: "semibold", children: r.title }))),
    ]);
  }
  const more = d.more ? ui.Text({ dimColor: true, children: `+${d.more}` }) : null;
  return ui.Box({
    columnGap: 1,
    children: [
      ui.Text({ color: C.plan, children: "▎" }),
      d.task ? icon(ui, d.task.state) : null,
      ui.Box({ flexShrink: 1, children: ui.Text({ wrap: "truncate-end", children: d.task?.title ?? d.ticket ?? "plan sin cambios" }) }),
      more,
      d.total ? ui.Box({ flexShrink: 0, children: ui.Text({ children: meter(ui, d, C.plan) }) }) : null,
      d.next ? ui.Box({ flexShrink: 2, children: ui.Text({ wrap: "truncate-end", dimColor: true, children: `→ ${d.next}` }) }) : null,
      d.task && d.ticket ? ui.Text({ dimColor: true, children: d.ticket }) : null,
    ],
  });
}
