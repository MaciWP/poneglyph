// Machine-wide memory health: what the write-time guards of `memory.ts add` cannot hold, because
// Claude's native memory writes skip them. `doctor` shows it as one row; `memory-audit.ts
// --consolidate` picks the estates it flags. Warnings only: a wide estate is debt, never an outage.
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { claudeConfigDir } from "../../hooks/lib/paths";
import { repoIndexCap, type EstateFile } from "./memory-estate";

/** A topic file past this is split by its `## ` sections; recall reads it whole. */
export const TOPIC_MAX_BYTES = 12_000;
/** Days after the last consolidation when the row turns yellow. */
export const CONSOLIDATION_DAYS = 30;

export const memoryArchiveDir = (configDir: string = claudeConfigDir()) => join(configDir, "memory-archive");
/** Written by `memory-audit.ts --consolidate`; its mtime is the last consolidation. */
export const consolidationMarker = (configDir: string = claudeConfigDir()) => join(memoryArchiveDir(configDir), ".last-consolidation");

export interface EstateHealthInput {
  slug: string;
  /** The estate folder, for its index ceiling; null for the global estate, which has its own. */
  dir: string | null;
  errors: number;
  orphan: boolean;
  indexBytes: number;
  files: EstateFile[];
  /** Set by the caller for the global estate: `globalIndexOver`'s message, or null. */
  globalOver?: string | null;
}

/** Every reason one estate needs a consolidation pass; empty when it needs none. */
export function estateHealth(e: EstateHealthInput): string[] {
  const out: string[] = [];
  if (e.errors) out.push(`${e.errors} lint error(s)`);
  if (e.orphan) out.push("orphan (its folder is gone)");
  const cap = e.dir ? repoIndexCap(e.dir) : null;
  if (cap !== null && e.indexBytes > cap) out.push(`index ${e.indexBytes} B over its ${cap} B ceiling`);
  if (e.globalOver) out.push(e.globalOver);
  const wide = e.files.filter((f) => Buffer.byteLength(f.text) > TOPIC_MAX_BYTES).map((f) => f.name);
  if (wide.length) out.push(`${wide.length} topic file(s) over ${TOPIC_MAX_BYTES} B: ${wide.join(", ")}`);
  return out;
}

/** Whole days since the marker was written, or null when there is none. */
export function daysSinceConsolidation(marker: string = consolidationMarker(), now: number = Date.now()): number | null {
  if (!existsSync(marker)) return null;
  return Math.floor((now - statSync(marker).mtimeMs) / 86_400_000);
}

/** The doctor row: green, or yellow with the reasons; never red. It names only this repository
 * (`current`, its slug) and the global estate: another repository's name stays out of a table that
 * gets pasted and published, so the rest is a count; `memory-audit.ts --consolidate` lists them. */
export function machineMemoryRow(estates: EstateHealthInput[], days: number | null, current?: string): { status: "🟢" | "🟡"; detail: string } {
  const flagged = estates.map((e) => ({ slug: e.slug, why: estateHealth(e) })).filter((e) => e.why.length);
  const named = flagged.filter((e) => e.slug === current || e.slug === "memory-global");
  const others = flagged.length - named.length;
  const stale = days === null ? "never consolidated" : days > CONSOLIDATION_DAYS ? `${days} days since the last consolidation` : null;
  const parts = [
    ...named.map((e) => `${e.slug === current ? "this repository" : "global"}: ${e.why.join("; ")}`),
    ...(others ? [`${others} other estate(s) need attention`] : []),
    ...(stale ? [stale] : []),
  ];
  if (!parts.length) return { status: "🟢", detail: `${estates.length} estates clean; consolidated ${days} day(s) ago` };
  return { status: "🟡", detail: `${parts.join(" | ")}; run bun .claude/scripts/memory-audit.ts --consolidate` };
}

