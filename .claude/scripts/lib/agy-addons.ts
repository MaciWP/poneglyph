// Local addon skills for Antigravity (plan 050, D4). Claude Code loads them as plugins from the
// machine overlay; agy reads skill directories from `skills.json`. Ownership stays explicit: the
// directories go into a manifest Poneglyph owns, outside agy's config folder, and the user's
// `~/.gemini/config/skills.json` gets one `inherits` reference to it (agy's own manifest
// composition, `builtin/skills/agy-customizations/docs/json_configs.md`). A plugin that is
// disabled or moved then leaves our manifest on the next sync, and nothing of the user's moves.
import * as fs from "node:fs";
import * as path from "node:path";

type Json = Record<string, unknown>;
export type FileStatus = "linked" | "missing" | "stale";
export interface FilePlan { file: string; status: FileStatus; content: string }
export interface AddonPlan { manifest: FilePlan | null; root: FilePlan | null; warnings: string[] }

const isObject = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);

function readJson(file: string, what: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`Unreadable ${what} (${file}): ${e instanceof Error ? e.message : "invalid JSON"}.`);
  }
}

export const managedManifest = (userHome: string) => path.join(userHome, ".gemini", "poneglyph", "skills.json");
export const rootManifest = (userHome: string) => path.join(userHome, ".gemini", "config", "skills.json");

/**
 * The `skills/` directories of the enabled plugins from local (`directory`) marketplaces in the
 * machine overlay. Remote marketplaces and plugins without skills are skipped; a local
 * marketplace without its `marketplace.json` is a warning, never a guess.
 */
export function addonSkillDirs(overlay: unknown): { dirs: string[]; warnings: string[] } {
  const dirs: string[] = [];
  const warnings: string[] = [];
  if (overlay === null || overlay === undefined) return { dirs, warnings };
  if (!isObject(overlay)) throw new Error("Invalid machine overlay (expected an object).");
  const enabled = overlay.enabledPlugins ?? {};
  const markets = overlay.extraKnownMarketplaces ?? {};
  if (!isObject(enabled) || !isObject(markets)) throw new Error("Invalid machine overlay (enabledPlugins and extraKnownMarketplaces must be objects).");
  const catalogs = new Map<string, unknown[] | null>();
  for (const [id, on] of Object.entries(enabled)) {
    if (on !== true) continue;
    const at = id.lastIndexOf("@");
    if (at <= 0) continue;
    const [plugin, market] = [id.slice(0, at), id.slice(at + 1)];
    const source = isObject(markets[market]) ? (markets[market] as Json).source : undefined;
    if (!isObject(source) || source.source !== "directory" || typeof source.path !== "string") continue;
    const marketRoot = path.resolve(source.path);
    if (!catalogs.has(market)) {
      const file = path.join(marketRoot, ".claude-plugin", "marketplace.json");
      if (!fs.existsSync(file)) {
        warnings.push(`🟡 local marketplace ${market} has no .claude-plugin/marketplace.json; its plugins are skipped`);
        catalogs.set(market, null);
      } else {
        const catalog = readJson(file, "marketplace catalog");
        if (!isObject(catalog) || !Array.isArray(catalog.plugins)) throw new Error(`Invalid marketplace catalog ${file} (expected a plugins list).`);
        catalogs.set(market, catalog.plugins);
      }
    }
    const entry = catalogs.get(market)?.find((p) => isObject(p) && p.name === plugin);
    if (!isObject(entry) || typeof entry.source !== "string") continue; // remote or unknown source
    const skills = path.join(path.resolve(marketRoot, entry.source), "skills");
    if (fs.existsSync(skills) && fs.statSync(skills).isDirectory() && !dirs.some((d) => pathKey(d) === pathKey(skills))) dirs.push(skills);
  }
  return { dirs: dirs.sort(), warnings };
}

// agy resolves `~/` against the home and a relative path against the file that declares it
// (`json_configs.md`, Path Resolution Rules); comparing paths any other way misses the user's.
function resolveRef(ref: string, home: string, from: string): string {
  // `~\` is the home only where `\` separates paths; elsewhere agy reads it as a relative name.
  if (ref === "~" || ref.startsWith("~/") || (process.platform === "win32" && ref.startsWith("~\\"))) return path.join(home, ref.slice(2));
  return path.resolve(path.dirname(from), ref);
}

/** The form two paths are compared in: on Windows `D:\\x` and `d:/x` are one directory. */
export function pathKey(p: string, platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? path.win32.resolve(p).toLowerCase() : path.posix.resolve(p);
}

// A config of agy's: an object whose `entries` and `inherits` hold `{path, exclude?, include_only?}`.
// Parseable but malformed input fails here, before anything is written.
function references(config: unknown, file: string): { entries: Json[]; inherits: Json[] } {
  if (!isObject(config)) throw new Error(`Invalid ${file} (expected an object).`);
  const list = (key: string): Json[] => {
    const value = config[key] ?? [];
    if (!Array.isArray(value)) throw new Error(`Invalid ${file} (${key} must be an array).`);
    for (const item of value) {
      if (!isObject(item) || typeof item.path !== "string" || !item.path) throw new Error(`Invalid ${file} (every ${key} item needs a path).`);
      for (const filter of ["exclude", "include_only"]) {
        const f = item[filter];
        if (f !== undefined && (!Array.isArray(f) || f.some((x) => typeof x !== "string"))) throw new Error(`Invalid ${file} (${filter} must be a list of names).`);
      }
    }
    return value as Json[];
  };
  return { entries: list("entries"), inherits: list("inherits") };
}

// Every directory the user's configuration already registers, through its entries and the
// manifests it inherits (ours excluded), each manifest read once.
function userDirs(home: string, file: string, config: unknown, ours: string, seen = new Set<string>()): Set<string> {
  const dirs = new Set<string>();
  seen.add(pathKey(file));
  const { entries, inherits } = references(config, file);
  for (const e of entries) dirs.add(pathKey(resolveRef(e.path as string, home, file)));
  for (const i of inherits) {
    const next = resolveRef(i.path as string, home, file);
    if (pathKey(next) === pathKey(ours) || seen.has(pathKey(next)) || !fs.existsSync(next)) continue;
    for (const d of userDirs(home, next, readJson(next, "inherited skills manifest"), ours, seen)) dirs.add(d);
  }
  return dirs;
}

// The manifest is ours only as a plain file in a plain folder: a link there could point at
// the user's own config, and writing through it would replace it.
function assertOwned(file: string): void {
  for (const p of [path.dirname(file), file]) {
    try {
      if (fs.lstatSync(p).isSymbolicLink()) throw new Error(`${p} is a link; Poneglyph writes its manifest only as a plain file. Remove the link first.`);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
  }
}

function plan(file: string, next: unknown): FilePlan {
  const content = JSON.stringify(next, null, 2) + "\n";
  if (!fs.existsSync(file)) return { file, status: "missing", content };
  return { file, status: fs.readFileSync(file, "utf8") === content ? "linked" : "stale", content };
}

/**
 * What both files should hold. Nothing is planned only when there are no addon skills, our
 * manifest was never written and nothing inherits it. The user's `skills.json` keeps every
 * field, entry, filter and inherit, in order; ours is appended once. A directory the user
 * already registers, filtered or not, leaves our manifest, with a warning.
 */
export function addonPlan(userHome: string, overlay: unknown): AddonPlan {
  const { dirs, warnings } = addonSkillDirs(overlay);
  const manifestFile = managedManifest(userHome);
  const rootFile = rootManifest(userHome);
  assertOwned(manifestFile);
  const existing = fs.existsSync(rootFile) ? readJson(rootFile, "Antigravity skills.json") : {};
  const { inherits } = references(existing, rootFile);
  const linked = inherits.some((i) => pathKey(resolveRef(i.path as string, userHome, rootFile)) === pathKey(manifestFile));
  if (!dirs.length && !fs.existsSync(manifestFile) && !linked) return { manifest: null, root: null, warnings };
  const registered = userDirs(userHome, rootFile, existing, manifestFile);
  const ours = dirs.filter((d) => {
    if (!registered.has(pathKey(d))) return true;
    warnings.push(`🟡 ${d} is already registered in your Antigravity skills configuration; Poneglyph leaves it there`);
    return false;
  });
  const manifest = plan(manifestFile, { entries: ours.map((p) => ({ path: p })) });
  // Already inherited, filters and all: the user's file stays byte for byte. With no addon and
  // no inherit yet, an inherit to an empty manifest would change the user's file for nothing.
  const root = linked
    ? { file: rootFile, status: "linked" as const, content: fs.readFileSync(rootFile, "utf8") }
    : ours.length
      ? plan(rootFile, { ...(existing as Json), inherits: [...inherits, { path: manifestFile }] })
      : null;
  return { manifest, root, warnings };
}

/** The machine overlay sync-claude merges; a test passes its own through the environment. */
export function readOverlay(coreRoot: string, env = process.env): unknown {
  const file = env.PONEGLYPH_MACHINE_OVERLAY || path.join(coreRoot, ".claude", "settings.machine.json");
  return fs.existsSync(file) ? readJson(file, "machine overlay") : null;
}
