#!/usr/bin/env bun
/**
 * One write path into the shared memory for every host. Claude saves repository notes natively;
 * Codex, Grok and Antigravity have no native writer into these estates, and nobody has one into
 * the global estate. The command writes the note and its index line under a lock, and refuses a
 * note the estate lint would reject or that repeats an existing one.
 *
 *   bun ~/.claude/scripts/memory.ts add --title "Shell y CLIs" --hook "zsh, PATH, npx" \
 *     --type feedback [--global] [--name slug] [--cwd DIR] [--allow-duplicate] < body.md
 */
import { mkdirSync, readFileSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { globalMemoryDir } from "../hooks/lib/paths";
import { repoMemoryDir } from "../hooks/lib/memory-note";
import { readDir, stemsOf } from "./memory-audit";
import { globalIndexOver, HOOK_MAX_CHARS, hookLength, lintEstate, nearDuplicates, repoIndexCap, SLUG, TYPES, type EstateFile } from "./lib/memory-estate";

export interface AddInput {
  dir: string;
  title: string;
  hook: string;
  type: string;
  body: string;
  name?: string;
  global?: boolean;
  allowDuplicate?: boolean;
  /** Slugs of the global estate, which a repository note may link. */
  external?: ReadonlySet<string>;
}

export const slugify = (title: string) =>
  title.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const errorsOf = (index: string, files: EstateFile[], external?: ReadonlySet<string>) =>
  new Set(lintEstate(index, files, external).findings.filter((f) => f.level === "error").map((f) => `${f.file}: ${f.message}`));

/** Pure: returns the note and the new index, or the reason the estate refuses them. */
export function planAdd(input: AddInput, index: string, files: EstateFile[]): { file: EstateFile; index: string } | { error: string } {
  const name = input.name ?? slugify(input.title);
  // Hosts call this command: a name is a file in the estate, never a path out of it.
  if (!SLUG.test(name)) return { error: `"${name}" is not a file name of lowercase letters, digits and hyphens; pass --name` };
  if (!TYPES.includes(input.type as (typeof TYPES)[number])) return { error: `--type must be one of ${TYPES.join(", ")}` };
  if (!input.title.trim() || !input.hook.trim() || !input.body.trim()) return { error: "title, hook and body are all required" };
  // The index is one line per note: a line break or a bracket would write a second, forged entry.
  if (/[\r\n]/.test(input.title + input.hook) || /[[\]]/.test(input.title)) return { error: "title and hook are one line each, and the title has no [ or ]" };
  // macOS and Windows fold case: `memory.md` would overwrite the index, `Foo.md` an existing `foo.md`.
  if (name === "memory") return { error: "memory.md is the index: pick another name" };
  if (files.some((f) => f.name.toLowerCase() === `${name}.md`)) return { error: `${name}.md already exists: edit that file instead` };
  const line = `- [${input.title.trim()}](${name}.md) — ${input.hook.trim()}`;
  const length = hookLength(line);
  if (length > HOOK_MAX_CHARS) return { error: `the index line has ${length} characters, over ${HOOK_MAX_CHARS}: shorten the title or hook` };

  const file = {
    name: `${name}.md`,
    text: `---\nname: ${name}\ndescription: ${JSON.stringify(input.hook.trim())}\nmetadata:\n  type: ${input.type}\n---\n\n${input.body.trim()}\n`,
  };
  if (!input.allowDuplicate) {
    const dups = nearDuplicates([...files, file].map((f) => ({ id: f.name, text: f.text }))).filter((p) => p.a === file.name || p.b === file.name);
    if (dups.length) {
      const other = (p: (typeof dups)[number]) => (p.a === file.name ? p.b : p.a);
      return { error: `close to ${dups.map((p) => `${other(p)} (${p.shared.join(", ")})`).join("; ")}: add to that file, or pass --allow-duplicate` };
    }
  }
  const next = `${index.trimEnd()}${index.trim() ? "\n" : ""}${line}\n`;
  const before = errorsOf(index, files, input.external);
  const added = [...errorsOf(next, [...files, file], input.external)].filter((e) => !before.has(e));
  if (added.length) return { error: added.join("; ") };
  if (input.global) {
    const over = globalIndexOver({ entries: next.split("\n").filter((l) => l.trim()).length, indexBytes: Buffer.byteLength(next) });
    if (over) return { error: `the global index would pass its ceiling (${over}): merge into an existing global note` };
  } else {
    const cap = repoIndexCap(input.dir), size = Buffer.byteLength(next);
    if (size > cap) return { error: `the index would reach ${size} B, over its ${cap} B ceiling: add to an existing note instead` };
  }
  return { file, index: next };
}

/** A lock older than this belongs to a killed writer: one write takes milliseconds. */
const STALE_LOCK_MS = 30_000;

/** Inside the estate, not the temp folder: hosts can run with different TMPDIR values. */
function withLock<T>(dir: string, fn: () => T): T {
  const lock = join(dir, ".memory.lock");
  for (let tries = 0; ; tries++) {
    try { mkdirSync(lock); break; } catch (e) {
      // Only a held lock waits; a sandbox denial is reported as itself.
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    if (reclaimStale(lock)) continue;
    if (tries >= 30) throw new Error(`${lock} is held; if no other write is running, remove that empty folder`);
    Bun.sleepSync(100);
  }
  try { return fn(); } finally { rmdirSync(lock); }
}

/** Moves a stale lock aside under a unique name first, so two reclaimers never both delete a fresh one. */
function reclaimStale(lock: string): boolean {
  try {
    if (Date.now() - statSync(lock).mtimeMs <= STALE_LOCK_MS) return false;
    const aside = `${lock}.stale-${process.pid}-${Date.now()}`;
    renameSync(lock, aside);
    try { rmdirSync(aside); } catch { /* not empty: left aside, the lock path is free */ }
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT"; // released meanwhile: try again at once
  }
}

export function addNote(input: AddInput): string {
  mkdirSync(input.dir, { recursive: true });
  const indexPath = join(input.dir, "MEMORY.md");
  const readIndex = () => { try { return readFileSync(indexPath, "utf8"); } catch { return ""; } };
  return withLock(input.dir, () => {
    // Claude writes MEMORY.md natively, outside this lock: the index is compared right before it is
    // replaced, and a moved index re-plans. A narrow window remains between that read and the rename.
    for (let attempt = 0; attempt < 3; attempt++) {
      const estate = readDir(input.dir) ?? { index: "", files: [] };
      const plan = planAdd(input, estate.index, estate.files);
      if ("error" in plan) throw new Error(plan.error);
      const notePath = join(input.dir, plan.file.name);
      const tmp = `${indexPath}.${process.pid}.tmp`;
      writeFileSync(notePath, plan.file.text, { flag: "wx" });
      try {
        writeFileSync(tmp, plan.index, { flag: "wx" });
        if (readIndex() === estate.index) {
          renameSync(tmp, indexPath);
          return notePath;
        }
        unlinkSync(tmp);
      } catch (e) {
        try { unlinkSync(tmp); } catch { /* never written */ }
        unlinkSync(notePath); // no note without its index line
        throw e;
      }
      unlinkSync(notePath);
    }
    throw new Error("MEMORY.md kept changing while this note was being added; run the command again");
  });
}

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && !args[i + 1]?.startsWith("--") ? args[i + 1] : undefined;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args[0] !== "add") {
    console.error('usage: memory.ts add --title T --hook H --type user|feedback|project|reference [--global] [--name slug] [--cwd DIR] [--allow-duplicate] < body');
    process.exit(2);
  }
  const global = args.includes("--global");
  const dir = global ? globalMemoryDir() : repoMemoryDir(flag(args, "cwd") ?? process.cwd());
  const globalStems = stemsOf(readDir(globalMemoryDir()));
  try {
    const path = addNote({
      dir, global,
      title: flag(args, "title") ?? "", hook: flag(args, "hook") ?? "", type: flag(args, "type") ?? "",
      name: flag(args, "name"), allowDuplicate: args.includes("--allow-duplicate"),
      body: process.stdin.isTTY ? "" : await Bun.stdin.text(),
      external: global ? undefined : globalStems,
    });
    console.log(`saved ${path}`);
  } catch (e) {
    console.error(`memory.ts: ${(e as Error).message}`);
    process.exit(1);
  }
}
