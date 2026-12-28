import { describe, expect, it } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parse as parseToml } from "smol-toml";

// Four defects in the
// always-loaded catalog and in the harness-config references. Each assertion below locks the
// corrected behaviour so the next edit cannot reintroduce the defect.
const root = resolve(import.meta.dir, "..", "..", "..");
const claude = join(root, ".claude");
const metaHarness = join(claude, "skills", "harness-config");

function read(...parts: string[]): string {
  return readFileSync(join(...parts), "utf8").replace(/\r\n/g, "\n");
}

function markdownFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...markdownFiles(p));
    else if (e.name.endsWith(".md")) out.push(p);
  }
  return out;
}

// A markdown inline-code span that assigns the Codex statusline key, e.g. `tui.status_line = null`.
function statusLineAssignments(text: string): string[] {
  return [...text.matchAll(/`([^`\n]*tui\.status_line\s*=[^`\n]*)`/g)].map((m) => m[1].trim());
}

describe("the Codex reference only shows TOML that a TOML parser accepts", () => {
  const pack = read(metaHarness, "references", "codex.md");

  it("shows at least one Codex statusline assignment", () => {
    expect(statusLineAssignments(pack).length).toBeGreaterThan(0);
  });

  // `codex doctor` with CODEX_HOME holding `tui.status_line = null` reports
  // "config could not be loaded" (Codex CLI 0.153.4, 2026-09-11): TOML has no null literal,
  // so the reference table's `null` is type notation, not a value a user can write.
  it("every shown assignment parses as TOML", () => {
    for (const assignment of statusLineAssignments(pack)) {
      expect(() => parseToml(assignment)).not.toThrow();
    }
  });

  it("never prescribes a bare null as the disable value", () => {
    expect(/status_line\s*=\s*null/.test(pack)).toBe(false);
  });
});

describe("the harness-config impact step has one source", () => {
  it("states it once, in SKILL.md", () => {
    const carrying = markdownFiles(metaHarness)
      .filter((f) => read(f).includes("before modify / disable / delete / rename"))
      .map((f) => relative(root, f).replace(/\\/g, "/"));
    expect(carrying).toEqual([".claude/skills/harness-config/SKILL.md"]);
  });
});

describe("one destination for a stack-specific lesson", () => {
  it("retro does not route a stack lesson into the core lessons skill", () => {
    expect(read(claude, "skills", "flow", "references", "06-retro.md")).not.toContain("lessons/references/");
  });

  it("retro names the private addon that lessons defines", () => {
    expect(read(claude, "skills", "flow", "references", "06-retro.md")).toContain("private addon");
  });
});

// Guard (green from the start, not a red test): `disable-model-invocation: true` sets
// "Claude can invoke: No" (code.claude.com/docs/en/skills, read 2026-09-11). A skill that
// always-loaded law orders the model to invoke must therefore stay listed, or the law
// becomes a dead reference. This is why the demotion lever is exhausted on this tree.
describe("no skill named by always-loaded law is hidden from the model", () => {
  const law = [join(root, "CLAUDE.md"), ...markdownFiles(join(claude, "rules"))]
    .map((f) => read(f))
    .join("\n");

  const isDemoted = (text: string) => /^disable-model-invocation:\s*true\s*$/m.test(text.split(/^---\s*$/m)[1] ?? "");
  const demoted = readdirSync(join(claude, "skills")).filter((s) => {
    try {
      return isDemoted(read(claude, "skills", s, "SKILL.md"));
    } catch {
      return false;
    }
  });

  it("detects a demoted skill from its frontmatter", () => {
    expect(isDemoted("---\nname: x\ndisable-model-invocation: true\n---\nbody")).toBe(true);
    expect(isDemoted("---\nname: x\ndisable-model-invocation: false\n---\nbody")).toBe(false);
  });

  it("none of them is named as a model-invoked step in CLAUDE.md or .claude/rules/", () => {
    expect(demoted.filter((s) => new RegExp(`\`${s}\``).test(law))).toEqual([]);
  });
});
