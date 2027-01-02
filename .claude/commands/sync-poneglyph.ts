#!/usr/bin/env bun
// .claude/commands/sync-poneglyph.ts, one sync for every installed harness.
//
// Detects Claude Code, Codex, Grok Build, Antigravity (agy) and FreeHand (CLI on PATH or config
// home present), shows the detected set, asks once, then runs the per-host engines in order:
//   sync-claude → sync-codex (one run per profile) → sync-grok → sync-agy → sync-freehand
import * as fs from "node:fs";
import * as path from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { statusFromSyncOutput, type Status } from "../scripts/doctor";
import { detectHosts, HOST_ORDER, realProbe, type DetectedHost, type HostName } from "../scripts/lib/hosts";

export interface SyncFlags {
  status: boolean;
  execute: boolean;
  backup: boolean;
  noValidate: boolean;
}

export interface Run {
  host: HostName;
  label: string;
  cmd: string[];
  env: Record<string, string>;
}

const ENGINES: Record<HostName, string> = {
  claude: path.join(".claude", "scripts", "sync-claude.ts"),
  codex: path.join(".claude", "scripts", "sync-codex.ts"),
  grok: path.join(".claude", "scripts", "sync-grok.ts"),
  agy: path.join(".claude", "scripts", "sync-agy.ts"),
  freehand: path.join(".claude", "scripts", "sync-freehand.ts"),
};

// Default = every detected host. `--hosts a,b` overrides detection; `all` forces every host.
// Any other host pulls Claude in.
export function selectHosts(detected: DetectedHost[], hostsFlag?: string): { selected: DetectedHost[]; notes: string[] } {
  const byName = new Map(detected.map((h) => [h.name, h]));
  let names: HostName[];
  if (!hostsFlag) names = detected.filter((h) => h.installed).map((h) => h.name);
  else if (hostsFlag === "all") names = [...HOST_ORDER];
  else {
    names = hostsFlag.split(",").map((s) => s.trim()).filter(Boolean) as HostName[];
    const unknown = names.filter((n) => !byName.has(n));
    if (unknown.length) throw new Error(`Unknown host(s): ${unknown.join(", ")}. Valid: ${HOST_ORDER.join(", ")}, all.`);
  }
  const notes: string[] = [];
  // Grok reuses ~/.claude, and the others embed the style twin that the Claude engine regenerates.
  if (names.length && !names.includes("claude")) {
    names.push("claude");
    notes.push("The other hosts reuse what the Claude engine generates: Claude is synced first.");
  }
  const selected = HOST_ORDER.filter((n) => names.includes(n)).map((n) => byName.get(n)!);
  return { selected, notes };
}

// Every engine gets --force: the orchestrator already asked (or the caller passed --force).
export function planRuns(selected: DetectedHost[], flags: SyncFlags, projectRoot: string): Run[] {
  const mode = flags.status ? ["--status"] : flags.execute ? ["--execute"] : [];
  const common = [...mode, ...(flags.backup ? ["--backup"] : []), "--force"];
  const runs: Run[] = [];
  for (const host of selected) {
    const script = path.join(projectRoot, ENGINES[host.name]);
    if (host.name === "codex") {
      for (const profile of host.targets) {
        runs.push({ host: "codex", label: `codex (${profile})`, cmd: [process.execPath, script, ...common], env: { CODEX_HOME: profile } });
      }
      continue;
    }
    const extra = host.name === "claude" && flags.noValidate ? ["--no-validate"] : [];
    runs.push({ host: host.name, label: host.name, cmd: [process.execPath, script, ...common, ...extra], env: {} });
  }
  return runs;
}

export function formatDetection(detected: DetectedHost[], selected: ReadonlySet<HostName>): string {
  const action = (h: DetectedHost) => (selected.has(h.name) ? "sync" : h.installed ? "skip (not selected)" : "skip (not installed)");
  return [
    "| Host | CLI | Targets | Action |",
    "|---|---|---|---|",
    ...detected.map((h) => `| ${h.name} | ${h.cli ?? "—"} | ${h.targets.join(", ")} | ${action(h)} |`),
  ].join("\n");
}

/**
 * Why this checkout must not be installed, or null. Every session runs the hooks, skills and mods of
 * the installed checkout, so only what was merged goes in: on `main`, with nothing unsaved and no
 * commit that its remote lacks. `branch` null: not a Git checkout, nothing to compare with.
 */
type Checkout = { branch: string | null; dirty: string[]; ahead?: number };
export function deployBlock({ branch, dirty, ahead = 0 }: Checkout): string | null {
  if (branch === null) return null;
  const reasons = [
    ...(branch === "main" ? [] : [`it is on ${branch ? `branch ${branch}` : "no branch"}, not on main`]),
    ...(dirty.length ? [`it has ${dirty.length} unsaved ${dirty.length === 1 ? "file" : "files"}:\n${dirty.map((f) => `     ${f}`).join("\n")}`] : []),
    ...(ahead ? [`it has ${ahead} ${ahead === 1 ? "commit" : "commits"} that its remote does not have`] : []),
  ];
  if (!reasons.length) return null;
  return (
    `This checkout is not what was merged: ${reasons.join("\n   and ")}\n` +
    "   Commit it in a worktree of its own, merge its pull request and run git pull --ff-only here.\n" +
    "   In an emergency the user can add --allow-dirty. --force does not skip this check."
  );
}

export function readCheckout(root: string): Checkout {
  const git = (...args: string[]) => Bun.spawnSync(["git", "-C", root, ...args], { stdout: "pipe", stderr: "ignore" });
  // Git failing in a repository is not a copy without Git: below, it stops the sync.
  if (!fs.existsSync(path.join(root, ".git"))) return { branch: null, dirty: [] };
  const status = git("-c", "core.quotePath=false", "status", "--porcelain", "--untracked-files=normal");
  if (status.exitCode !== 0) throw new Error(`git status failed in ${root}: the sync cannot tell what it would install.`);
  return {
    branch: git("branch", "--show-current").stdout.toString().trim(),
    dirty: status.stdout.toString().split("\n").filter(Boolean),
    ahead: Number(git("rev-list", "--count", "@{upstream}..HEAD").stdout.toString()), // 0 without a remote
  };
}

function usage(): void {
  console.log(`
sync-poneglyph - sync Poneglyph into every installed harness (Claude Code, Codex, Grok Build,
Antigravity, FreeHand)

Usage:
  bun .claude/commands/sync-poneglyph.ts [--status|--execute] [--backup] [--force] [--allow-dirty] [--hosts LIST] [--no-validate]

Options:
  (none)          Preview: detect hosts and show what each engine would change
  --status        Show the current state of every detected host
  --execute       Apply changes (asks once; add --force to skip the prompt)
  --backup        Save existing content before replacing (required when a target exists)
  --force         No confirmation prompt; required without an interactive terminal
  --allow-dirty   Install a checkout that is not what was merged (--execute stops otherwise)
  --hosts LIST    Override detection: comma list of claude,codex,grok,agy,freehand, or "all"
  --no-validate   Skip the 'claude doctor' acceptance check of the generated settings.json (Claude only)
  -h, --help      Show this help

Detection: a host counts as installed when its CLI resolves on PATH or its config home exists
(~/.claude · ~/.codex and $CODEX_HOME · ~/.grok · ~/.gemini/antigravity-cli · ~/.freehand). Codex
runs once per existing profile, ~/.codex first. Order: claude → codex → grok → agy → freehand
(Codex, agy and FreeHand embed the style twin Claude regenerates; Grok reuses ~/.claude).
`);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      status: { type: "boolean", default: false },
      execute: { type: "boolean", default: false },
      backup: { type: "boolean", default: false },
      force: { type: "boolean", short: "f", default: false },
      "allow-dirty": { type: "boolean", default: false },
      hosts: { type: "string" },
      "no-validate": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) return usage();
  if (values.status && values.execute) throw new Error("--status and --execute are exclusive.");
  const flags: SyncFlags = {
    status: values.status ?? false,
    execute: values.execute ?? false,
    backup: values.backup ?? false,
    noValidate: values["no-validate"] ?? false,
  };
  if (flags.execute && !values.force && !process.stdin.isTTY) {
    console.error(
      "\n❌ No interactive terminal and --force not set, this would hang on the\n" +
        "   confirmation prompt. Re-run non-interactively with --force:\n" +
        "     bun .claude/commands/sync-poneglyph.ts --execute --backup --force\n",
    );
    process.exit(2);
  }

  // Resolve through the ~/.claude junction so the engines sync from the real checkout.
  const projectRoot = fs.realpathSync.native(path.resolve(import.meta.dir, "../.."));
  const block = flags.status || values["allow-dirty"] ? null : deployBlock(readCheckout(projectRoot));
  if (block && flags.execute) {
    console.error(`\n❌ ${block}\n`);
    process.exit(2);
  }
  if (block) console.log(`\n⚠️  --execute would stop here. ${block}`);
  const detected = detectHosts(realProbe());
  const { selected, notes } = selectHosts(detected, values.hosts);

  console.log(`\n🔧 Sync Poneglyph\n   Source: ${projectRoot}\n`);
  console.log(formatDetection(detected, new Set(selected.map((h) => h.name))));
  for (const note of notes) console.log(`ℹ️  ${note}`);
  if (!selected.length) {
    console.log("\nNo harness detected. Install Claude Code, Codex or Grok Build, or pass --hosts.");
    return;
  }

  const runs = planRuns(selected, flags, projectRoot);
  if (flags.execute && !values.force) {
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await prompt.question(`\nSync ${runs.length} target(s): ${runs.map((r) => r.label).join(", ")}? (y/N): `);
    prompt.close();
    if (!/^y(es)?$/i.test(answer.trim())) {
      console.log("❌ Cancelled");
      return;
    }
    // Another session may have saved a file while the question waited.
    const late = values["allow-dirty"] ? null : deployBlock(readCheckout(projectRoot));
    if (late) {
      console.error(`\n❌ ${late}\n`);
      process.exit(2);
    }
  }

  // Sequential and fail-fast: a later engine depends on the earlier one's output. --status only
  // reads, so it goes on: a red host must not hide the state of the others.
  const exitCodes = new Map<string, number>();
  const statuses = new Map<string, Status>();
  for (const run of runs) {
    console.log(`\n▶ ${run.label}`);
    const proc = Bun.spawn(run.cmd, {
      cwd: projectRoot,
      env: { ...process.env, ...run.env },
      stdin: "inherit",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    process.stdout.write(out);
    process.stderr.write(err);
    let finalCode = code;
    let finalOutput = out + "\n" + err;
    // Execute output includes the BEFORE inventory. Verify the resulting state;
    // an old conflict in that transcript must not override a repaired installation.
    if (flags.execute && (code === 0 || code === 2)) {
      const probe = Bun.spawn(run.cmd.map(arg => arg === "--execute" ? "--status" : arg), {
        cwd: projectRoot, env: { ...process.env, ...run.env }, stdin: "ignore", stdout: "pipe", stderr: "pipe",
      });
      const [checked, errors, checkedCode] = await Promise.all([
        new Response(probe.stdout).text(), new Response(probe.stderr).text(), probe.exited,
      ]);
      process.stdout.write(checked);
      process.stderr.write(errors);
      finalCode = checkedCode;
      finalOutput = checked + "\n" + errors;
    }
    exitCodes.set(run.label, finalCode);
    const status = !flags.execute && !flags.status ? (code === 0 ? "🟡" : "🔴") : statusFromSyncOutput(finalOutput, finalCode);
    statuses.set(run.label, status);
    if (!flags.status && status === "🔴") break;
  }

  console.log("\nSummary:");
  for (const run of runs) {
    const code = exitCodes.get(run.label);
    const icon = statuses.get(run.label) ?? "⚪";
    const suffix = code === undefined ? " (not run)" : icon === "🟡" ? " (unverified; see details above)" : code === 0 ? "" : ` (exit ${code})`;
    console.log(`  ${icon} ${run.label}${suffix}`);
  }
  if ([...statuses.values()].includes("🔴")) process.exit(1);
  if ((flags.execute || flags.status) && [...statuses.values()].includes("🟡")) process.exit(2);
  if (!flags.execute && !flags.status) {
    console.log("\n💡 Preview only. Use --execute to sync (add --backup when a target already exists).");
  }
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(`sync-poneglyph failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
