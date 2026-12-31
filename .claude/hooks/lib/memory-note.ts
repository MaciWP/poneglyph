// The memory index for hosts that do not load Claude's auto memory (Codex, Grok, Antigravity):
// the repository's estate and the global one, injected once per session by native-hook.ts.
// FreeHand's hook only denies, so its AGENTS.md names this file as a command (agents-md-host.ts).
// Claude reads the same files natively (estate) and through the CLAUDE.md import (global).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { slugOf } from "../../scripts/lib/memory-estate";
import { claudeConfigDir, globalMemoryDir } from "./paths";
import { projectNote } from "./project-note";

/** Auto memory is per git REPOSITORY: every worktree shares the estate of the common dir's parent. */
export function repoMemoryDir(cwd: string, configDir: string = claudeConfigDir()): string {
  cwd = resolve(cwd); // a relative `--cwd` from another model must not name a folder outside projects/
  const common = spawnSync("git", ["-C", cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" });
  const root = common.status === 0 && common.stdout.trim() ? dirname(common.stdout.trim()) : cwd;
  return join(configDir, "projects", slugOf(root), "memory");
}

export const MEMORY_COMMAND = join(import.meta.dir, "..", "..", "scripts", "memory.ts");

// An index is hooks, a few KB; the cap only stops a runaway file from flooding the context.
const INDEX_CAP = 12 * 1024;

function indexOf(dir: string): string | null {
  try {
    const text = readFileSync(join(dir, "MEMORY.md"), "utf8").trim();
    return text ? (text.length > INDEX_CAP ? `${text.slice(0, INDEX_CAP)}\n[index cut at ${INDEX_CAP} characters]` : text) : null;
  } catch { return null; }
}

/** How a host with no native writer into these estates saves a note; `command` defaults to the copy beside this hook. */
export const saveRule = (command: string = MEMORY_COMMAND) =>
  `Save a non-obvious lesson with \`bun "${command}" add --title T --hook H --type feedback|project|reference|user < body\`; add \`--global\` only for a personal fact that serves 2 or more repositories.`;

/** Both indexes with the folder each one's links resolve in, and how to save a note. */
export function memoryNote(repoDir: string, globalDir: string = globalMemoryDir()): string {
  const parts = [
    [repoDir, "Repository memory"],
    [globalDir, "Global memory, for every repository"],
  ].flatMap(([dir, label]) => {
    const index = indexOf(dir);
    return index ? [`${label} (files in ${dir}):\n${index}`] : [];
  });
  // Even with no index yet, the host learns how to start one: it has no native writer into these estates.
  // Absolute and quoted, the copy installed beside this hook: cmd.exe and Windows PowerShell 5.1 do not expand `~`.
  const save = saveRule();
  const read = parts.length ? "Each line links a file in the folder named above it: read that file when its hook fits the task, and trust the repository over a stale note.\n" : "";
  return `<poneglyph-memory>\nMemory shared with Claude Code. ${read}${save}${parts.length ? `\n\n${parts.join("\n\n")}` : ""}\n</poneglyph-memory>`;
}

const markerDir = () => join(tmpdir(), "poneglyph-memory");

/** The memory note and, when the project has files this host does not load, the project one. */
const sessionNote = (host: string, cwd: string) => [projectNote(host, cwd), memoryNote(repoMemoryDir(cwd))].filter(Boolean).join("\n\n");

/** The note the first time a session asks, then null. A delegate worker (`delegate.ts`) gets none,
 * and `PONEGLYPH_MEMORY_NOTE=0` turns it off. */
export function takeMemoryNote(host: string, session: string | null, cwd: string, dir: string = markerDir()): string | null {
  if (!session || process.env.PONEGLYPH_DELEGATE === "1" || process.env.PONEGLYPH_MEMORY_NOTE === "0") return null;
  // Fail open: a read-only temp folder or a sandbox refusal costs the note, never the hook's other output.
  try {
    const marker = join(dir, `${host}-${createHash("sha256").update(session).digest("hex").slice(0, 32)}`);
    mkdirSync(dirname(marker), { recursive: true });
    // One atomic claim: parallel tool calls of one session (Grok) must not each carry the note.
    writeFileSync(marker, "", { flag: "wx" });
    return sessionNote(host, cwd);
  } catch {
    return null;
  }
}

// `bun memory-note.ts [cwd]` prints the note, for a host whose hooks cannot inject it (FreeHand).
if (import.meta.main) console.log(sessionNote("freehand", process.argv[2] ?? process.cwd()));
