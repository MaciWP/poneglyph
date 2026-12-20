import { expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { consolidationMarker } from "../lib/memory-health";

const read = (file: string) => readFileSync(file, "utf8");
function fixture() {
  const home = mkdtempSync(join(tmpdir(), "audit-"));
  const config = join(home, ".claude");
  const projects = join(config, "projects");
  function add(slug: string, name: string, body: string) {
    const dir = slug === "memory-global" ? join(config, slug) : join(projects, slug, "memory");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "MEMORY.md"), `- [Topic](${name}.md) — lookup\n`);
    const path = join(dir, name + ".md");
    writeFileSync(path, `---\nname: ${name}\ndescription: lookup\nmetadata:\n  type: reference\n---\n\n${body}\n`);
    return path;
  }
  function run(...args: string[]) {
    const result = spawnSync("bun", [join(import.meta.dir, "../memory-audit.ts"), ...args], {
      env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: config }, encoding: "utf8",
    });
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
  }
  add("memory-global", "shared", "Global detail");
  add("-clean", "local", "See [[shared]].");
  return { home, projects, add, run, marker: consolidationMarker(config) };
}

it("resolves global links, counts errors and distinguishes unknown from missing directories", () => {
  const { run, add, projects } = fixture();
  add("-gone", "bad", "See [[absent]].");
  writeFileSync(join(projects, "-gone", "a.jsonl"), JSON.stringify({ cwd: join(projects, "missing") }));
  const rows = JSON.parse(run("--json")).estates;
  expect(rows).toContainEqual(expect.objectContaining({ slug: "-clean", errors: 0, cwdStatus: "unknown", orphan: false }));
  expect(rows).toContainEqual(expect.objectContaining({ slug: "-gone", errors: 1, cwdStatus: "orphan", orphan: true }));
  expect(run()).toContain("cwd desconocido: 1");
});

it("keeps the read-only --bundle export available for all estates", () => {
  const { run, home } = fixture();
  const dir = join(home, "export");
  run("--bundle", dir);
  expect(readdirSync(dir)).toHaveLength(2);
  expect(read(join(dir, "-clean-1.md"))).toContain("===== FILE: local.md =====");
});

it("prepares only warnings, preserves notes and never overwrites a previous run", () => {
  const { run, add, marker } = fixture();
  const wide = add("-wide", "wide", "é".repeat(6100));
  const original = read(wide);
  const manifest = run("--consolidate").split("Manifiesto en ")[1];
  expect(read(marker).trim()).toBe(JSON.parse(read(manifest)).createdAt);
  const { estates, batches } = JSON.parse(read(manifest));
  expect(estates.map((e: { slug: string }) => e.slug)).toEqual(["-wide"]);
  const dir = dirname(manifest);
  const tasks = JSON.parse(read(join(dir, batches[0])));
  expect(tasks).toEqual([{ role: "memory-auditor", cwd: dir, task: expect.stringContaining(estates[0].bundles[0]) }]);
  expect(read(join(dir, estates[0].bundles[0]))).toContain(original);
  expect(run("--consolidate")).not.toContain(manifest);
  expect(read(wide)).toBe(original);
});

it("marks a clean scan without creating empty delegate batches", () => {
  const { run, marker } = fixture();
  const file = run("--consolidate").split("Manifiesto en ")[1];
  expect(JSON.parse(read(file))).toMatchObject({ estates: [], batches: [], createdAt: read(marker).trim() });
  expect(readdirSync(dirname(file))).toEqual(["manifest.json"]);
});
