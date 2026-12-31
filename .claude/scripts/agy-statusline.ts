#!/usr/bin/env bun
// Antigravity's status line, below its own one (`stack_with_default`), which already shows the
// model, the context and the quota. This adds what that one lacks: cost and work in progress.
import { usd } from "../../plugins/hud/hooks/core";

const count = (n: unknown, one: string, many: string) => (typeof n === "number" && n > 0 ? `${n} ${n === 1 ? one : many}` : "");

/** `payload`: https://antigravity.google/docs/cli/statusline §Available JSON fields. */
export function statusLine(payload: unknown): string {
  const p = (payload && typeof payload === "object" ? payload : {}) as { cost?: { total_usd?: unknown } | null; subagents?: unknown; task_count?: unknown };
  const spent = p.cost?.total_usd;
  const running = Array.isArray(p.subagents) ? p.subagents.filter((s) => s?.status === "running").length : 0;
  return [typeof spent === "number" && spent > 0 ? `coste ${usd(spent)}` : "", count(running, "agente", "agentes"), count(p.task_count, "tarea", "tareas")].filter(Boolean).join(" · ");
}

if (import.meta.main) {
  try { console.log(statusLine(await Bun.stdin.json())); } catch { /* no line: agy keeps its own */ }
}
