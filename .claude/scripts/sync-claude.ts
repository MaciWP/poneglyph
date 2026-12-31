#!/usr/bin/env bun
// The Claude layer of /sync-poneglyph: links this repo's .claude/ into ~/.claude and generates three
// files there: settings.json, the body-only style twin (in the repo) and the prompt-router agent.
import * as fs from "node:fs";
import { homedir } from "node:os";
import * as path from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { stripLongPathPrefix } from "./lib/long-path";
import { backupDestination, replaceWithBackup } from "./lib/native-hooks";
import { createLink, linkStatus, type CodexLink } from "./sync-codex";

// evals/ and plans/ are never installed: ~/.claude/plans is Claude Code's own plan store.
const LINK_FOLDERS = ["skills", "commands", "hooks", "output-styles", "scripts"];
// Linked entry by entry, so that a project-only entry, or a file of the user's, can live beside them.
const ENTRY_FOLDERS = ["rules", "docs"];
// `rules/paths` describes Poneglyph's own hooks; its globs would match every other repo too.
const PROJECT_ONLY = new Set([path.join("rules", "paths")]);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isLink = (p: string) => fs.lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
const samePath = (p: string) => p.replace(/\\/g, "/").toLowerCase();

// === LINKS ===

export function claudeLinks(repo: string, home: string): CodexLink[] {
  const [src, dest] = [path.join(repo, ".claude"), path.join(home, ".claude")];
  const entries = ENTRY_FOLDERS.flatMap((folder) =>
    !fs.existsSync(path.join(src, folder)) ? [] : fs.readdirSync(path.join(src, folder))
      .map((name) => path.join(folder, name))
      .filter((entry) => !path.basename(entry).startsWith(".") && !PROJECT_ONLY.has(entry)));
  return [
    ...[...LINK_FOLDERS, ...entries].map((entry) => ({ source: path.join(src, entry), dest: path.join(dest, entry) })),
    { source: path.join(repo, "CLAUDE.md"), dest: path.join(dest, "CLAUDE.md") },
  ].filter((l) => fs.existsSync(l.source))
    .map((l) => ({ ...l, type: fs.statSync(l.source).isDirectory() ? "directory" as const : "file" as const }));
}

/** What an earlier sync left in ~/.claude and this one no longer installs. `remove`: links into this
 *  repo (a retired rule keeps loading everywhere; writing through a folder link would edit the repo).
 *  Outside rules/ and docs/ a link that still works may be the user's own, so only a dangling one goes.
 *  `report`: a plain file in rules/ or docs/, or a retired loop.md, because a Windows copy looks like
 *  a file of the user's. */
export function leftovers(repo: string, home: string): { remove: string[]; report: string[] } {
  const wanted = new Set(claudeLinks(repo, home).map((l) => l.dest));
  const owned = samePath(path.join(repo, ".claude")) + "/";
  const out = { remove: [] as string[], report: [] as string[] };
  for (const folder of ["", "agents", "plans", ...ENTRY_FOLDERS]) {
    const dir = path.join(home, ".claude", folder);
    if (isLink(dir) || !fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      const dest = path.join(dir, name);
      if (name.startsWith(".") || wanted.has(dest)) continue;
      if (isLink(dest)) {
        const oldInstall = ENTRY_FOLDERS.includes(folder || name) || (!folder && name === "agents") || !fs.existsSync(dest);
        if (oldInstall && samePath(path.resolve(dir, stripLongPathPrefix(fs.readlinkSync(dest)))).startsWith(owned)) out.remove.push(dest);
      } else if (ENTRY_FOLDERS.includes(folder) || (!folder && name === "loop.md")) out.report.push(dest);
    }
  }
  return out;
}

// === GENERATED FILES ===

export interface Result { status: "written" | "up-to-date" | "preview" | "error"; message: string }
const ICONS = { written: "🟢", "up-to-date": "🟢", preview: "🟡", error: "🔴" };
const show = (name: string, r: Result) => console.log(`${ICONS[r.status]} ${name}: ${r.message}`);
const failure = (e: unknown): Result => ({ status: "error", message: e instanceof Error ? e.message : String(e) });

export function stripFrontmatter(content: string): string {
  const lf = content.replace(/\r\n/g, "\n"); // git on Windows checks the style out with CRLF
  return lf.replace(/^---\n[\s\S]*?\n---\n+/, "").trimEnd() + "\n";
}

/** The style without its frontmatter, for the hosts that take raw system-prompt text. It carries no
 *  mark: every line of it reaches a model. */
export function generateSpTwin(repo: string, execute: boolean): Result {
  try {
    const dest = path.join(repo, ".claude", "system-prompts", "poneglyph-sp.md");
    const content = stripFrontmatter(fs.readFileSync(path.join(repo, ".claude", "output-styles", "poneglyph.md"), "utf8"));
    if (fs.existsSync(dest) && fs.readFileSync(dest, "utf8").replace(/\r\n/g, "\n") === content) return { status: "up-to-date", message: "matches the output style" };
    if (!execute) return { status: "preview", message: "STALE, the output style changed; run --execute" };
    fs.writeFileSync(dest, content);
    return { status: "written", message: "regenerated from the output style" };
  } catch (e) { return failure(e); }
}

const AGENT_MARK = "<!-- generated by sync-claude";

/** ~/.claude/agents/prompt-router.md: its source plus the skill catalog and the glossary, so both sit
 *  in the cached system prompt. A file without the mark is the user's and needs --backup. */
export async function generateRouterAgent(repo: string, home: string, execute: boolean, backup = false): Promise<Result> {
  try {
    const config = path.join(home, ".claude");
    const dest = path.join(config, "agents", "prompt-router.md");
    // Loaded here: a failure in the router hook must not break the rest of the sync.
    const { enabledPluginRoots, glossaryFiles, loadCatalog, loadGlossary, routerAgentFile } = await import("../hooks/prompt-router");
    const plugins = enabledPluginRoots(home, config);
    const body = routerAgentFile(path.join(repo, ".claude", "hooks", "router", "prompt-router.md"), loadCatalog(home, config, plugins), loadGlossary(glossaryFiles(home, config, plugins)));
    const content = `${body}\n${AGENT_MARK} from hooks/router/prompt-router.md; edit the source, then re-sync -->\n`;
    for (const p of [path.dirname(dest), dest]) if (isLink(p)) throw new Error(`${p} is a link; not writing through it`);
    const current = fs.existsSync(dest) ? fs.readFileSync(dest, "utf8") : null;
    if (current === content) return { status: "up-to-date", message: "matches its source and the catalog" };
    const handMade = current !== null && !current.includes(AGENT_MARK);
    if (handMade && !backup) throw new Error(`${dest} is not generated by sync-claude; rerun with --backup to replace it`);
    if (!execute) return { status: "preview", message: "STALE, the source or the catalog changed; run --execute" };
    if (handMade) replaceWithBackup(dest, content);
    else {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, content);
    }
    return { status: "written", message: "regenerated with the catalog" };
  } catch (e) { return failure(e); }
}

// Objects merge key by key (so `env` keeps both sides); a list or a value of the overlay wins.
function deepMerge(base: Record<string, unknown>, overlay: Record<string, unknown>): Record<string, unknown> {
  const out = { ...base };
  for (const [key, value] of Object.entries(overlay)) {
    const own = out[key];
    out[key] = isObject(value) && isObject(own) ? deepMerge(own, value) : value;
  }
  return out;
}

type HookGroup = { matcher?: string; hooks: Array<{ command: string } & Record<string, unknown>> };

/** Hooks are united per event, base first: an overlay that replaced the list once hid every base hook.
 *  The same matcher and command is one hook; one script under two matchers is two. */
export function mergeHookEvents(base: unknown, overlay: unknown): unknown {
  if (!isObject(base) || !isObject(overlay)) return overlay ?? base;
  const out: Record<string, unknown> = { ...base };
  for (const [event, groups] of Object.entries(overlay)) {
    const seen = new Set<string>();
    out[event] = [...((base[event] as HookGroup[] | undefined) ?? []), ...(groups as HookGroup[])].flatMap((group) => {
      const hooks = group.hooks.filter((h) => {
        const key = `${group.matcher ?? ""}::${h.command}`;
        return !seen.has(key) && !!seen.add(key);
      });
      return hooks.length ? [{ ...group, hooks }] : [];
    });
  }
  return out;
}

/** settings.global.json plus this machine's settings.machine.json (ignored by git, optional). */
export function mergedSettings(repo: string): Record<string, unknown> {
  const read = (name: string) => JSON.parse(fs.readFileSync(path.join(repo, ".claude", name), "utf8")) as Record<string, unknown>;
  const base = read("settings.global.json");
  if (!fs.existsSync(path.join(repo, ".claude", "settings.machine.json"))) return base;
  const overlay = read("settings.machine.json");
  const merged = deepMerge(base, overlay);
  if ("hooks" in overlay) merged.hooks = mergeHookEvents(base.hooks, overlay.hooks);
  // Safety lists: the overlay adds rules and never drops one of the base.
  const perms = (s: Record<string, unknown>) => (isObject(s.permissions) ? s.permissions : {});
  for (const key of ["ask", "deny"]) {
    const [own, extra] = [perms(base)[key], perms(overlay)[key]];
    if (Array.isArray(own) && Array.isArray(extra)) perms(merged)[key] = [...new Set([...own, ...extra])];
  }
  return merged;
}

/** ~/.claude/settings.json, a real file: Claude Code has no user-level include, and a link would put
 *  this machine's paths in the repo. `previous` is the text it replaced, to undo a rejected file. */
export function generateSettings(repo: string, home: string, execute: boolean): Result & { previous?: string } {
  try {
    const merged = mergedSettings(repo);
    const dest = path.join(home, ".claude", "settings.json");
    const previous = !isLink(dest) && fs.existsSync(dest) ? fs.readFileSync(dest, "utf8") : undefined;
    let installed: unknown;
    try { installed = JSON.parse(previous ?? ""); } catch { /* absent or broken: regenerate it */ }
    if (isDeepStrictEqual(installed, merged)) return { status: "up-to-date", message: "matches the repo's settings" };
    // Claude Code writes here too (/model, /effort), so a difference can be a choice of the user's.
    if (!execute) return { status: "preview", message: "differs from the repo's settings; run --execute to regenerate" };
    if (isLink(dest)) fs.renameSync(dest, backupDestination(dest));
    replaceWithBackup(dest, JSON.stringify(merged, null, 2) + "\n");
    return { status: "written", message: "regenerated", previous };
  } catch (e) { return failure(e); }
}

// === ACCEPTANCE ===
// Claude Code drops a whole settings file over one wrong type, and `claude -p` says nothing. Only
// `claude doctor` tells, in its text: it exits 0 even then.

export interface Validation { ok: boolean; problems: string[]; skipped?: string }

export function classifySettingsValidation(output: string, code: number, file: string): Validation {
  const lines = output.split(/\r?\n/);
  const start = lines.findIndex((l) => /^\s*invalid settings\s*$/i.test(l));
  const section = start < 0 ? [] : lines.slice(start + 1);
  const end = section.findIndex((l) => !l.trim());
  const problems = section.slice(0, end < 0 ? undefined : end).map((l) => l.trim().replace(/^-\s*/, ""))
    .filter((l) => samePath(l).includes(samePath(file))); // a project's own settings are not ours to judge
  if (problems.length) return { ok: false, problems };
  return { ok: true, problems, ...(code === 0 ? {} : { skipped: `claude doctor exited ${code}; acceptance is unknown` }) };
}

/** 0 accepted, 1 rejected, 2 unknown. /sync-poneglyph and doctor.ts read it. */
export const statusExitCode = (v: Validation) => (v.skipped ? 2 : v.ok ? 0 : 1);

export function formatSettingsValidationLine(v: Validation): string {
  if (v.skipped) return `🟡 settings.json: not validated, ${v.skipped}`;
  if (v.ok) return "🟢 settings.json: accepted by claude doctor";
  return ["🔴 settings.json: REJECTED by claude doctor, Claude Code would skip this file entirely", ...v.problems.map((p) => `   - ${p}`)].join("\n");
}

function validateSettings(file: string, wanted: boolean): Validation {
  const skip = (skipped: string): Validation => ({ ok: true, problems: [], skipped });
  if (!wanted) return skip("--no-validate");
  if (isLink(file) || !fs.existsSync(file)) return skip("generated settings file unavailable");
  try {
    const run = Bun.spawnSync(["claude", "doctor"], { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 90_000 });
    if (run.exitedDueToTimeout) return skip("claude doctor exceeded 90s");
    return classifySettingsValidation(`${run.stdout}\n${run.stderr}`, run.exitCode, file);
  } catch (e) { return skip(`claude CLI not runnable (${e instanceof Error ? e.message : e})`); }
}

// === MAIN ===

async function main(): Promise<void> {
  const flag = { type: "boolean", default: false } as const;
  const { values } = parseArgs({ options: { status: flag, execute: flag, backup: flag, force: flag, "no-validate": flag, help: flag } });
  if (values.help) {
    console.log("sync-claude [--status|--execute] [--backup] [--force] [--no-validate]\nLink .claude/ into ~/.claude and generate settings.json, the style twin and the prompt-router agent.\nWithout --execute it only shows the state. --backup saves what is in the way before replacing it.");
    return;
  }
  if (values.execute && !values.force && !process.stdin.isTTY) {
    console.error("❌ No interactive terminal: re-run with --force.");
    process.exit(2);
  }

  const repo = fs.realpathSync.native(path.resolve(import.meta.dir, "../.."));
  const home = homedir();
  const settingsFile = path.join(home, ".claude", "settings.json"); // config-dir: install target, the sync destination
  const links = claudeLinks(repo, home);
  console.log(`\n🔧 Sync Claude: ${path.join(repo, ".claude")} → ${path.join(home, ".claude")}\n`);

  if (!values.execute) {
    for (const link of links) console.log(`${linkStatus(link).padEnd(8)} ${link.dest}`);
    const stale = leftovers(repo, home);
    for (const p of stale.remove) console.log(`🟡 ${p}: stale link; the next --execute removes it`);
    for (const p of stale.report) console.log(`🟡 ${p}: not installed by this sync (a retired copy?); delete it if Poneglyph put it there`);
    if (isLink(settingsFile)) console.log(`conflict ${settingsFile}`);
    show("settings.json", generateSettings(repo, home, false));
    show("style twin", generateSpTwin(repo, false));
    show("router agent", await generateRouterAgent(repo, home, false, values.backup));
    if (values.status) {
      const verdict = validateSettings(settingsFile, !values["no-validate"]);
      console.log(formatSettingsValidationLine(verdict));
      process.exitCode = statusExitCode(verdict);
    }
    return;
  }

  // Check everything before the first change.
  const stale = leftovers(repo, home);
  const foreign = ENTRY_FOLDERS.map((f) => path.join(home, ".claude", f)).filter((p) => isLink(p) && !stale.remove.includes(p));
  if (foreign.length) throw new Error(`${foreign.join(", ")}: a link to another folder; remove it first, the sync does not write through it.`);
  // An entry seen through a folder link about to be removed is the repo's own file, not something in the way.
  const inTheWay = links.filter((l) => ["local", "conflict"].includes(linkStatus(l)) && !stale.remove.includes(path.dirname(l.dest)));
  if (inTheWay.length && !values.backup) throw new Error(`In the way: ${inTheWay.map((l) => l.dest).join(", ")}. Add --backup to save them first.`);
  const agentsStale = stale.remove.includes(path.join(home, ".claude", "agents"));
  for (const r of [generateSettings(repo, home, false), generateSpTwin(repo, false), ...(agentsStale ? [] : [await generateRouterAgent(repo, home, false, values.backup)])]) {
    if (r.status === "error") throw new Error(`${r.message}. Nothing was changed.`);
  }

  for (const p of stale.remove) {
    // rmdir removes a Windows junction itself; a symlink needs unlink. Neither follows the link.
    try { fs.rmdirSync(p); } catch { fs.unlinkSync(p); }
    console.log(`removed  ${p} (stale link)`);
  }
  for (const link of links) createLink(link, values.backup);

  const settings = generateSettings(repo, home, true);
  show("settings.json", settings);
  if (settings.status === "error") throw new Error("the Claude layer is incomplete.");
  const verdict = validateSettings(settingsFile, !values["no-validate"]);
  console.log(formatSettingsValidationLine(verdict));
  if (!verdict.ok && settings.previous !== undefined) {
    fs.writeFileSync(settingsFile, settings.previous);
    console.log("↩️  Restored the previous settings.json");
  }

  const twin = generateSpTwin(repo, true);
  show("style twin", twin);
  // Last: its catalog reads the enabled plugins from the settings.json that stayed.
  const agent = await generateRouterAgent(repo, home, true, values.backup);
  show("router agent", agent);
  if ([twin, agent].some((r) => r.status === "error")) throw new Error("the Claude layer is incomplete.");
  process.exitCode = statusExitCode(verdict);
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(`❌ sync-claude failed: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  });
}
