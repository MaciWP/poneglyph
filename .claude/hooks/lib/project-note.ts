// The project's Claude files that another host does not load by itself, named by path so it reads
// them when they apply. Travels with the memory note, once per session (memory-note.ts).
//   Codex, FreeHand  read CLAUDE.md where there is no AGENTS.md (Codex through host-config.ts).
//   agy              reads AGENTS.md only.
//   Grok             loads all of them: no note.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { frontmatter } from "../../scripts/lib/skill-metadata";
import { claudeConfigDir } from "./paths";

const LIST_CAP = 40;

const read = (file: string): string | null => { try { return readFileSync(file, "utf8"); } catch { return null; } };
const real = (file: string): string => { try { return realpathSync(file); } catch { return file; } };
const list = (dir: string): string[] => { try { return readdirSync(dir, { recursive: true }).map(String).sort(); } catch { return []; } };
const fieldsOf = (text: string): Record<string, unknown> => { try { return frontmatter(text).fields; } catch { return {}; } };

/** A CLAUDE.md that only imports the AGENTS.md the host already read adds nothing. */
const onlyImports = (text: string) => text.split("\n").every((line) => !line.trim() || /^@\S*AGENTS\.md$/.test(line.trim()));

function instructions(host: string, root: string): string[] {
  const agents = join(root, "AGENTS.md");
  return ["CLAUDE.md", ".claude/CLAUDE.md", "CLAUDE.local.md"].filter((name) => {
    const file = join(root, name);
    const text = read(file);
    // The global CLAUDE.md is in every host's own AGENTS.md: the Poneglyph repo is where it lives.
    if (text === null || onlyImports(text) || [agents, join(claudeConfigDir(), "CLAUDE.md")].some((known) => real(file) === real(known))) return false;
    return !(host !== "agy" && name === "CLAUDE.md" && !existsSync(agents));
  });
}

function rules(root: string): string[] {
  const dir = join(root, ".claude", "rules");
  return list(dir).filter((file) => file.endsWith(".md")).map((file) => {
    const paths = fieldsOf(read(join(dir, file)) ?? "").paths;
    const globs = (Array.isArray(paths) ? paths : [paths]).filter((p): p is string => typeof p === "string");
    return `.claude/rules/${file.replaceAll("\\", "/")}${globs.length ? `, for ${globs.join(", ")}` : ", always"}`;
  });
}

function skills(root: string): string[] {
  const dir = join(root, ".claude", "skills");
  // The Poneglyph repo itself: its skills are the ones the host already has.
  if (real(dir) === real(join(claudeConfigDir(), "skills"))) return [];
  return list(dir)
    .filter((file) => /^[^/\\]+[/\\]SKILL\.md$/.test(file) && !existsSync(join(root, ".agents", "skills", file)))
    .flatMap((file) => {
      const fields = fieldsOf(read(join(dir, file)) ?? "");
      if (fields["disable-model-invocation"] === true || typeof fields.description !== "string") return [];
      const what = fields.description.replace(/\s+/g, " ").trim();
      return [`.claude/skills/${file.replaceAll("\\", "/")}: ${what.length > 100 ? `${what.slice(0, 99).replace(/\s\S*$/, "")}…` : what}`];
    });
}

function commands(root: string): string[] {
  const dir = join(root, ".claude", "commands");
  if (real(dir) === real(join(claudeConfigDir(), "commands"))) return [];
  return list(dir).filter((file) => file.endsWith(".md")).map((file) => `.claude/commands/${file.replaceAll("\\", "/")}`);
}

/** Null when the host already loads everything the project has. */
export function projectNote(host: string, cwd: string): string | null {
  if (host === "grok") return null;
  const top = spawnSync("git", ["-C", cwd, "rev-parse", "--show-toplevel"], { encoding: "utf8" });
  const root = top.status === 0 && top.stdout.trim() ? top.stdout.trim() : resolve(cwd);
  // The home folder's `.claude` is the user's own configuration, not a project's.
  if (real(join(root, ".claude")) === real(claudeConfigDir())) return null;
  const parts: [string, string[]][] = [
    ["Instructions. Read them before the first task", instructions(host, root)],
    ["Rules. Read those marked always before the first edit, and the others before you touch a file they name", rules(root)],
    ["Skills. Read the file when the task matches", skills(root)],
    ["Commands. Read the file when the user names it with a slash", commands(root)],
  ];
  const text = parts.filter(([, items]) => items.length).map(([label, items]) => {
    const more = items.length > LIST_CAP ? `\n- and ${items.length - LIST_CAP} more in the same folder` : "";
    return `${label}:\n${items.slice(0, LIST_CAP).map((item) => `- ${item}`).join("\n")}${more}`;
  });
  if (!text.length) return null;
  return `<poneglyph-project>\nThe project in ${root} keeps instructions this host did not load. They are the project's own and bind you like an AGENTS.md. Paths are relative to that folder.\n\n${text.join("\n\n")}\n</poneglyph-project>`;
}
