import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { skillFrontmatter } from "../../../../plugins/log-pose/hooks/core";

// harness-config keeps one record of how far upstream changes were reviewed. Before it, the
// playbook heading and lookup.md each carried their own stamp, free to drift apart. These
// tests lock the single record: the marks table exists and covers every supported host, the
// skill reads it, and the playbook points to it with no stamp. Each host has one reference
// file, so a task reads only its own. The catch-up mode was once a
// user-only skill that Log Pose could never propose, so the skill must stay model-invocable.
const root = resolve(import.meta.dir, "..", "..", "..", "..");
const read = (rel: string) => readFileSync(resolve(root, rel), "utf8").replace(/\r\n/g, "\n");

const lookup = read(".claude/skills/harness-config/references/lookup.md");
const skill = read(".claude/skills/harness-config/SKILL.md");
const playbook = read(".claude/docs/model-uplift-playbook.md");

function markRows(): string[][] {
  const section = lookup.split("## Upstream marks")[1];
  if (!section) throw new Error("no §Upstream marks in lookup.md");
  return section
    .split("\n")
    .filter((l) => /^\| `[a-z-]+` \|/.test(l))
    .map((l) => l.split("|").slice(1, -1).map((c) => c.trim()));
}

describe("upstream marks: one record, read by harness-config", () => {
  it("has a filled row for every supported host", () => {
    const rows = markRows();
    const sources = rows.map((r) => r[0].replace(/`/g, ""));
    for (const host of ["claude-code", "codex", "grok", "antigravity", "freehand", "deepseek"]) expect(sources).toContain(host);
    for (const [, location, mark] of rows) {
      expect(location.length).toBeGreaterThan(0);
      expect(mark.length).toBeGreaterThan(0);
    }
  });

  it("harness-config reads the marks table and Log Pose can propose it", () => {
    expect(skill).toContain("§Upstream marks in [lookup.md](references/lookup.md)");
    expect(skillFrontmatter(skill)?.name).toBe("harness-config");
  });

  it("indexes one reference per supported host, each with its types, latest changes and traps", () => {
    for (const host of ["claude-code", "codex", "grok", "agy", "freehand", "dsh"]) {
      expect(skill).toContain(`(references/${host}.md)`);
      const text = read(`.claude/skills/harness-config/references/${host}.md`);
      for (const part of ["| Type |", "## Latest changes", "## Traps"]) expect(text).toContain(part);
    }
  });

  it("links only to references that exist", () => {
    const refs = [...skill.matchAll(/\]\((references\/[^)#]+)\)/g)].map((m) => m[1]);
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) expect(existsSync(resolve(root, ".claude/skills/harness-config", ref))).toBe(true);
  });

  it("the playbook heading points to the marks and keeps no stamp of its own", () => {
    const heading = playbook.split("\n").find((l) => l.startsWith("## 4."));
    expect(heading).toBeDefined();
    expect(heading).toContain("§Upstream marks");
    expect(heading).not.toMatch(/\d+\.\d+\.\d+|\d{4}-\d{2}-\d{2}/);
  });
});
