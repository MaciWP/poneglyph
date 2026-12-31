import { describe, expect, it } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

// `analyze-error.ts` imports two modules that do not
// exist, so the script a skill advertises cannot run. Checked as a class, not as one
// instance: every relative import of every script, shared or shipped by a skill, must resolve on disk.
const skillsRoot = resolve(import.meta.dir, "..", "..", "skills");
const IMPORT_RE = /^\s*import[^"']*["'](\.[^"']+)["']/gm;
const CANDIDATES = ["", ".ts", ".js", ".mjs", ".json", "/index.ts", "/index.js"];

function scriptFiles(): string[] {
  const out: string[] = [];
  const shared = resolve(import.meta.dir, "..");
  for (const dir of [shared, ...readdirSync(skillsRoot).map((skill) => join(skillsRoot, skill, "scripts"))]) {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) continue;
    for (const f of readdirSync(dir)) if (/\.(ts|js|mjs)$/.test(f)) out.push(join(dir, f));
  }
  return out;
}

describe("scripts have no dead imports", () => {
  const files = scriptFiles();

  it("finds the scripts", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  for (const file of files) {
    it(`resolves every relative import of ${file.split(/[\/]/).slice(-3).join("/")}`, () => {
      const source = readFileSync(file, "utf8");
      const missing: string[] = [];
      for (const m of source.matchAll(IMPORT_RE)) {
        const base = resolve(dirname(file), m[1]);
        if (!CANDIDATES.some((ext) => existsSync(base + ext))) missing.push(m[1]);
      }
      expect(missing).toEqual([]);
    });
  }
});
