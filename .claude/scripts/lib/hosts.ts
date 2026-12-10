// Which harnesses are installed on this machine (consumed by /sync-poneglyph and doctor).
// "Installed" = the CLI resolves on PATH OR its config home exists. Codex may carry two
// profiles (an account profile in CODEX_HOME plus the default ~/.codex); both are targets.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export type HostName = "claude" | "codex" | "grok" | "agy" | "freehand";

// Dependency order: sync-codex, sync-agy and sync-freehand concatenate the style twin that
// sync-claude regenerates, and sync-grok refuses to install without the shared ~/.claude layer.
export const HOST_ORDER: readonly HostName[] = ["claude", "codex", "grok", "agy", "freehand"];

export interface HostProbe {
  which: (binary: string) => string | null;
  exists: (p: string) => boolean;
  home: string;
  env: NodeJS.ProcessEnv;
}

export interface DetectedHost {
  name: HostName;
  cli: string | null;
  /** Config homes the engine writes to. Codex lists one entry per profile. */
  targets: string[];
  installed: boolean;
}

const CLI: Record<HostName, string> = { claude: "claude", codex: "codex", grok: "grok", agy: "agy", freehand: "freehand" };

// Antigravity (`agy`) keeps its configuration in ~/.gemini/config, which Gemini CLI shares, so
// only its own ~/.gemini/antigravity-cli counts as installed. The others: their config home.
function hostTargets(name: HostName, probe: HostProbe): { targets: string[]; marker: string[] } {
  if (name === "codex") {
    const targets = codexTargets(probe.home, probe.env, probe.exists);
    return { targets, marker: targets };
  }
  if (name === "agy") {
    return { targets: [path.join(probe.home, ".gemini", "config")], marker: [path.join(probe.home, ".gemini", "antigravity-cli")] };
  }
  const home = [name === "freehand" && probe.env.FREEHAND_HOME ? probe.env.FREEHAND_HOME : path.join(probe.home, `.${name}`)];
  return { targets: home, marker: home };
}

// The shared default profile (~/.codex) first: an account profile in CODEX_HOME may link its
// AGENTS.md to the shared one, and sync-codex only preserves that link when the shared target
// is already current. De-duplicated when both resolve to the same directory. Nothing
// installed yet → the single profile an interactive `codex` would use (CODEX_HOME, else ~/.codex).
export function codexTargets(home: string, env: NodeJS.ProcessEnv, exists: HostProbe["exists"]): string[] {
  const candidates = [path.join(home, ".codex"), env.CODEX_HOME ? path.resolve(env.CODEX_HOME) : null]
    .filter((p): p is string => p !== null);
  const unique = candidates.filter((p, i) => candidates.findIndex((q) => samePath(p, q)) === i);
  const existing = unique.filter(exists);
  return existing.length ? existing : [unique[unique.length - 1]];
}

function samePath(a: string, b: string): boolean {
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

export function detectHosts(probe: HostProbe): DetectedHost[] {
  return HOST_ORDER.map((name) => {
    const { targets, marker } = hostTargets(name, probe);
    const cli = probe.which(CLI[name]);
    return { name, cli, targets, installed: cli !== null || marker.some(probe.exists) };
  });
}

export function realProbe(): HostProbe {
  return { which: (binary) => Bun.which(binary), exists: fs.existsSync, home: os.homedir(), env: process.env };
}
