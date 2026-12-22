import { describe, expect, it, setDefaultTimeout } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { addonPlan, addonSkillDirs, managedManifest, pathKey, rootManifest } from "../lib/agy-addons";
import { statusFromSyncOutput } from "../doctor";

setDefaultTimeout(60_000);

const ROOT = resolve(import.meta.dir, "../../..");

// A synthetic machine: one marketplace whose plugin is its root, one with nested plugins
// (one disabled, one without skills), a local marketplace with no catalog, and a remote one.
function machine() {
  const base = mkdtempSync(join(tmpdir(), "agy-addons-"));
  const write = (file: string, value: unknown) => {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, JSON.stringify(value));
  };
  const solo = join(base, "solo");
  write(join(solo, ".claude-plugin", "marketplace.json"), { plugins: [{ name: "solo", source: "./" }] });
  mkdirSync(join(solo, "skills", "alpha"), { recursive: true });
  const multi = join(base, "multi");
  write(join(multi, ".claude-plugin", "marketplace.json"), {
    plugins: [
      { name: "on", source: "./plugins/on" },
      { name: "off", source: "./plugins/off" },
      { name: "bare", source: "./plugins/bare" },
      { name: "remote", source: { source: "github", repo: "someone/remote" } },
    ],
  });
  for (const p of ["on", "off"]) mkdirSync(join(multi, "plugins", p, "skills", "beta"), { recursive: true });
  mkdirSync(join(multi, "plugins", "bare"), { recursive: true });
  mkdirSync(join(base, "empty"), { recursive: true });
  const overlay = {
    enabledPlugins: { "solo@solo-mk": true, "on@multi-mk": true, "off@multi-mk": false, "bare@multi-mk": true, "remote@multi-mk": true, "x@empty-mk": true, "y@gh-mk": true },
    extraKnownMarketplaces: {
      "solo-mk": { source: { source: "directory", path: solo } },
      "multi-mk": { source: { source: "directory", path: multi } },
      "empty-mk": { source: { source: "directory", path: join(base, "empty") } },
      "gh-mk": { source: { source: "github", repo: "someone/market" } },
    },
  };
  const home = join(base, "home");
  mkdirSync(home);
  return { base, home, overlay, solo: join(solo, "skills"), on: join(multi, "plugins", "on", "skills"), off: join(multi, "plugins", "off", "skills") };
}

const json = (file: string) => JSON.parse(readFileSync(file, "utf8"));
function apply(home: string, overlay: unknown) {
  const plan = addonPlan(home, overlay);
  for (const f of [plan.manifest, plan.root]) {
    if (!f || f.status === "linked") continue;
    mkdirSync(join(f.file, ".."), { recursive: true });
    writeFileSync(f.file, f.content);
  }
  return plan;
}

describe("addon skill directories", () => {
  it("takes enabled local plugins with skills, root or nested, and skips the rest", () => {
    const m = machine();
    const { dirs, warnings } = addonSkillDirs(m.overlay);
    expect(dirs).toEqual([m.on, m.solo].sort());
    expect(warnings).toEqual(["🟡 local marketplace empty-mk has no .claude-plugin/marketplace.json; its plugins are skipped"]);
  });

  it("no overlay is no addon; a malformed one fails before anything is written", () => {
    expect(addonSkillDirs(null)).toEqual({ dirs: [], warnings: [] });
    expect(() => addonSkillDirs([])).toThrow("expected an object");
    expect(() => addonSkillDirs({ enabledPlugins: [] })).toThrow("must be objects");
    const m = machine();
    writeFileSync(join(m.solo, "..", ".claude-plugin", "marketplace.json"), "{not json");
    expect(() => addonSkillDirs(m.overlay)).toThrow("Unreadable marketplace catalog");
  });
});

describe("skills.json ownership", () => {
  it("plans nothing when there are no addon skills and none were installed", () => {
    const m = machine();
    expect(addonPlan(m.home, { enabledPlugins: {} })).toEqual({ manifest: null, root: null, warnings: [] });
  });

  it("a fresh home gets our manifest and one inherit to it; a second run changes nothing", () => {
    const m = machine();
    const first = apply(m.home, m.overlay);
    expect([first.manifest?.status, first.root?.status]).toEqual(["missing", "missing"]);
    expect(json(managedManifest(m.home))).toEqual({ entries: [{ path: m.on }, { path: m.solo }].sort((a, b) => a.path.localeCompare(b.path)) });
    expect(json(rootManifest(m.home))).toEqual({ inherits: [{ path: managedManifest(m.home) }] });
    const again = addonPlan(m.home, m.overlay);
    expect([again.manifest?.status, again.root?.status]).toEqual(["linked", "linked"]);
  });

  it("keeps the user's fields, entries, filters and inherits in order, and their formatting once linked", () => {
    const m = machine();
    const user = { note: "mine", inherits: [{ path: "/shared/skills.json", include_only: ["lint"] }], entries: [{ path: "~/personal-skills", exclude: ["old"] }] };
    mkdirSync(join(rootManifest(m.home), ".."), { recursive: true });
    writeFileSync(rootManifest(m.home), JSON.stringify(user));
    const plan = apply(m.home, m.overlay);
    expect(plan.root?.status).toBe("stale");
    expect(json(rootManifest(m.home))).toEqual({ ...user, inherits: [...user.inherits, { path: managedManifest(m.home) }] });
    // Compact JSON written by the user is left byte for byte.
    const compact = JSON.stringify(json(rootManifest(m.home)));
    writeFileSync(rootManifest(m.home), compact);
    expect(addonPlan(m.home, m.overlay).root?.status).toBe("linked");
    expect(readFileSync(rootManifest(m.home), "utf8")).toBe(compact);
  });

  it("a plugin disabled or moved leaves our manifest only", () => {
    const m = machine();
    apply(m.home, m.overlay);
    const disabled = { ...m.overlay, enabledPlugins: { ...m.overlay.enabledPlugins, "on@multi-mk": false } };
    const plan = apply(m.home, disabled);
    expect([plan.manifest?.status, plan.root?.status]).toEqual(["stale", "linked"]);
    expect(json(managedManifest(m.home))).toEqual({ entries: [{ path: m.solo }] });
    // Every addon gone: the manifest stays, empty, so the inherit never points at nothing.
    expect(apply(m.home, { enabledPlugins: {} }).manifest?.status).toBe("stale");
    expect(json(managedManifest(m.home))).toEqual({ entries: [] });
  });

  it("a directory the user already lists keeps the user's filters and leaves our manifest", () => {
    const m = machine();
    mkdirSync(join(rootManifest(m.home), ".."), { recursive: true });
    writeFileSync(rootManifest(m.home), JSON.stringify({ entries: [{ path: m.solo, exclude: ["alpha"] }] }));
    const plan = apply(m.home, m.overlay);
    expect(plan.warnings).toContain(`🟡 ${m.solo} is already registered in your Antigravity skills configuration; Poneglyph leaves it there`);
    expect(json(managedManifest(m.home))).toEqual({ entries: [{ path: m.on }] });
    expect(json(rootManifest(m.home)).entries).toEqual([{ path: m.solo, exclude: ["alpha"] }]);
  });

  it("an invalid skills.json of the user's fails before anything is written", () => {
    const m = machine();
    mkdirSync(join(rootManifest(m.home), ".."), { recursive: true });
    for (const bad of ["[]", "{\"inherits\": {}}", "{oops", '{"entries":[{}]}', '{"inherits":[17]}', '{"entries":[{"path":"/x","exclude":"old"}]}']) {
      writeFileSync(rootManifest(m.home), bad);
      expect(() => addonPlan(m.home, m.overlay)).toThrow();
      expect(readFileSync(rootManifest(m.home), "utf8")).toBe(bad);
    }
    for (const bad of ['{"entries":[{}]}', '{"inherits":[17]}']) {
      writeFileSync(rootManifest(m.home), bad);
      expect(() => addonPlan(m.home, m.overlay)).toThrow("needs a path");
    }
    expect(existsSync(managedManifest(m.home))).toBe(false);
  });

  it("reads ~/ and relative paths as agy does: a filtered ~/ entry or inherit is the user's", () => {
    // The home is the fixture base, so its marketplace is ~/solo.
    const homeMarket = machine();
    const home = join(homeMarket.base, "solo", "..");
    mkdirSync(join(rootManifest(home), ".."), { recursive: true });
    writeFileSync(rootManifest(home), JSON.stringify({
      entries: [{ path: "~/solo/skills", exclude: ["alpha"] }],
      inherits: [{ path: "~/.gemini/poneglyph/skills.json", exclude: ["beta"] }],
    }));
    const plan = addonPlan(home, homeMarket.overlay);
    // Our filtered inherit is already there: one registration, the user's file untouched.
    expect(plan.root?.status).toBe("linked");
    expect(json(rootManifest(home)).inherits).toHaveLength(1);
    // ~/solo/skills is the user's (filtered): it stays out of our manifest.
    expect(JSON.parse(plan.manifest!.content).entries).toEqual([{ path: homeMarket.on }]);
    expect(plan.warnings.some((w) => w.includes(homeMarket.solo))).toBe(true);
  });

  it("a directory registered in a manifest the user inherits is the user's too, cycles included", () => {
    const m = machine();
    const shared = join(m.base, "shared.json");
    writeFileSync(shared, JSON.stringify({ entries: [{ path: m.on, include_only: ["beta"] }], inherits: [{ path: rootManifest(m.home) }] }));
    mkdirSync(join(rootManifest(m.home), ".."), { recursive: true });
    writeFileSync(rootManifest(m.home), JSON.stringify({ inherits: [{ path: shared }] }));
    const plan = addonPlan(m.home, m.overlay);
    expect(JSON.parse(plan.manifest!.content).entries).toEqual([{ path: m.solo }]);
  });

  it("refuses a managed manifest that is a link, and leaves its target unchanged", () => {
    const m = machine();
    mkdirSync(join(rootManifest(m.home), ".."), { recursive: true });
    const user = JSON.stringify({ entries: [{ path: "/mine" }], inherits: [{ path: managedManifest(m.home) }] });
    writeFileSync(rootManifest(m.home), user);
    mkdirSync(join(managedManifest(m.home), ".."), { recursive: true });
    symlinkSync(rootManifest(m.home), managedManifest(m.home));
    expect(() => addonPlan(m.home, m.overlay)).toThrow("is a link");
    expect(readFileSync(rootManifest(m.home), "utf8")).toBe(user);
  });

  it("an inherit left behind with no addon and no manifest still plans the manifest", () => {
    const m = machine();
    mkdirSync(join(rootManifest(m.home), ".."), { recursive: true });
    writeFileSync(rootManifest(m.home), JSON.stringify({ inherits: [{ path: managedManifest(m.home) }] }));
    const plan = addonPlan(m.home, { enabledPlugins: {} });
    expect(plan.manifest?.status).toBe("missing");
    expect(plan.manifest?.content).toBe('{\n  "entries": []\n}\n');
  });

  it("with no addon, a manifest left behind but not inherited leaves the user's skills.json alone", () => {
    const m = machine();
    mkdirSync(join(managedManifest(m.home), ".."), { recursive: true });
    writeFileSync(managedManifest(m.home), '{\n  "entries": []\n}\n');
    mkdirSync(join(rootManifest(m.home), ".."), { recursive: true });
    writeFileSync(rootManifest(m.home), JSON.stringify({ entries: [{ path: "~/mine" }] }));
    const plan = addonPlan(m.home, { enabledPlugins: {} });
    expect(plan.root).toBeNull();
    expect(plan.manifest?.status).toBe("linked");
  });

  it("compares Windows paths whatever their case or slash", () => {
    expect(pathKey("D:\\Skills\\a", "win32")).toBe(pathKey("d:/skills/a/", "win32"));
    expect(pathKey("/Users/u/Skills", "darwin")).not.toBe(pathKey("/users/u/skills", "darwin"));
  });

  it.skipIf(process.platform !== "win32")("on Windows reads a ~\\ inherit as the home, the way agy reads ~/", () => {
    const m = machine();
    writeFileSync(join(m.home, "inh.json"), JSON.stringify({ entries: [{ path: m.solo }] }));
    mkdirSync(join(rootManifest(m.home), ".."), { recursive: true });
    writeFileSync(rootManifest(m.home), JSON.stringify({ inherits: [{ path: "~\\inh.json" }] }));
    const plan = addonPlan(m.home, m.overlay);
    expect(plan.warnings.some((w) => w.includes(m.solo) && w.includes("already registered"))).toBe(true);
    expect(plan.manifest?.content).not.toContain(JSON.stringify(m.solo));
  });

  it("a parseable catalog without a plugins list fails instead of dropping the addons", () => {
    const m = machine();
    writeFileSync(join(m.solo, "..", ".claude-plugin", "marketplace.json"), JSON.stringify({ plugins: {} }));
    expect(() => addonSkillDirs(m.overlay)).toThrow("expected a plugins list");
  });
});

describe("sync-agy with addon skills", () => {
  const run = (home: string, overlay: string, ...flags: string[]) =>
    Bun.spawnSync([process.execPath, join(ROOT, ".claude", "scripts", "sync-agy.ts"), "--home-dir", home, ...flags], {
      stdin: "ignore", env: { ...process.env, LOCALAPPDATA: join(home, "backups"), PONEGLYPH_MACHINE_OVERLAY: overlay },
    });

  it("--status writes nothing; --execute installs; a changed skills.json of the user's needs --backup", () => {
    const m = machine();
    const overlay = join(m.base, "overlay.json");
    writeFileSync(overlay, JSON.stringify(m.overlay));
    const status = run(m.home, overlay, "--status");
    expect(status.exitCode).toBe(0);
    expect(statusFromSyncOutput(status.stdout.toString(), status.exitCode)).toBe("🔴");
    expect(status.stdout.toString()).toMatch(new RegExp(`^missing\\s+${managedManifest(m.home).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"));
    expect(existsSync(managedManifest(m.home))).toBe(false);
    expect(run(m.home, overlay, "--execute", "--force").exitCode).toBe(0);
    expect(json(rootManifest(m.home))).toEqual({ inherits: [{ path: managedManifest(m.home) }] });
    const after = run(m.home, overlay, "--status");
    expect(after.exitCode).toBe(0);
    expect(after.stdout.toString()).toMatch(/^linked\s+\S*skills\.json$/m);
    // The fixture's marketplace without a catalog keeps it yellow, never green or red.
    expect(statusFromSyncOutput(after.stdout.toString(), after.exitCode)).toBe("🟡");

    const other = machine();
    writeFileSync(overlay, JSON.stringify(other.overlay));
    mkdirSync(join(rootManifest(other.home), ".."), { recursive: true });
    writeFileSync(rootManifest(other.home), JSON.stringify({ entries: [{ path: "/mine" }] }));
    const refused = run(other.home, overlay, "--execute", "--force");
    expect(refused.exitCode).toBe(1);
    expect(refused.stderr.toString()).toContain(`Changing ${rootManifest(other.home)} requires --backup`);
    expect(existsSync(managedManifest(other.home))).toBe(false);
    expect(run(other.home, overlay, "--execute", "--force", "--backup").exitCode).toBe(0);
    expect(json(rootManifest(other.home)).entries).toEqual([{ path: "/mine" }]);
    const backups = join(other.home, "backups", "Poneglyph", "installation-backups");
    const saved = readdirSync(backups).map((d) => join(backups, d, "skills.json")).filter(existsSync);
    expect(saved.map((f) => readFileSync(f, "utf8"))).toEqual([JSON.stringify({ entries: [{ path: "/mine" }] })]);
  });
});
