import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { projectNote } from "../lib/project-note";

function project(files: Record<string, string>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "project-note-")));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}

const FULL = {
  "CLAUDE.md": "# App\nUse uv.\n",
  ".claude/rules/naming.md": "# Naming\n",
  ".claude/rules/api/views.md": '---\npaths:\n  - "apps/**/*.py"\n---\n# Views\n',
  ".claude/skills/release/SKILL.md": "---\nname: release\ndescription: Cut a release.\n---\n",
  ".claude/skills/hidden/SKILL.md": "---\nname: hidden\ndescription: Only by name.\ndisable-model-invocation: true\n---\n",
  ".claude/commands/deploy.md": "Deploy.\n",
};

describe("projectNote", () => {
  it("names by path what each host does not load", () => {
    const root = project(FULL);
    const agy = projectNote("agy", root)!;
    expect(agy).toContain(`The project in ${root} keeps`);
    expect(agy).toContain("\n- CLAUDE.md\n");
    expect(agy).toContain("- .claude/rules/naming.md, always");
    expect(agy).toContain("- .claude/rules/api/views.md, for apps/**/*.py");
    expect(agy).toContain("- .claude/skills/release/SKILL.md: Cut a release.");
    expect(agy).toContain("- .claude/commands/deploy.md");
    expect(agy).not.toContain("hidden");
    // Paths, never the content.
    expect(agy).not.toContain("Use uv");
    for (const host of ["codex", "freehand"]) {
      expect(projectNote(host, root)).not.toContain("- CLAUDE.md");
      expect(projectNote(host, root)).toContain("naming.md, always");
    }
    expect(projectNote("grok", root)).toBeNull();
  });

  it("names CLAUDE.md where an AGENTS.md hides it, unless it only imports that file", () => {
    const both = project({ "AGENTS.md": "a\n", "CLAUDE.md": "@AGENTS.md\nAnd use uv.\n", ".claude/CLAUDE.md": "@../AGENTS.md\n" });
    expect(projectNote("codex", both)).toContain("\n- CLAUDE.md\n");
    expect(projectNote("codex", both)).not.toContain(".claude/CLAUDE.md");
    expect(projectNote("agy", project({ "AGENTS.md": "a\n", "CLAUDE.md": "@AGENTS.md\n" }))).toBeNull();
    expect(projectNote("codex", project({ "CLAUDE.local.md": "mine\n" }))).toContain("- CLAUDE.local.md");
  });

  it("leaves out the global CLAUDE.md in the repository it is linked from", () => {
    const root = project({ "CLAUDE.md": "doctrine\n" });
    const saved = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "project-config-"));
    try {
      expect(projectNote("agy", root)).toContain("- CLAUDE.md");
      symlinkSync(join(root, "CLAUDE.md"), join(process.env.CLAUDE_CONFIG_DIR, "CLAUDE.md"));
      expect(projectNote("agy", root)).toBeNull();
    } finally {
      if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = saved;
    }
  });

  it("says nothing in a project with nothing to add, and skips a skill the host already has", () => {
    expect(projectNote("agy", project({ "README.md": "x" }))).toBeNull();
    expect(projectNote("codex", project({ ".claude/skills/a/SKILL.md": FULL[".claude/skills/release/SKILL.md"], ".agents/skills/a/SKILL.md": "x" }))).toBeNull();
  });

  it("cuts a long list and says how many it left out", () => {
    const many = Object.fromEntries(Array.from({ length: 45 }, (_, i) => [`.claude/rules/r${String(i).padStart(2, "0")}.md`, "x\n"]));
    const note = projectNote("codex", project(many))!;
    expect(note).toContain("- and 5 more in the same folder");
    expect(note.match(/^- \.claude/gm)?.length).toBe(40);
  });
});
