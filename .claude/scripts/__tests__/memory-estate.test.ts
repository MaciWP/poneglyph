import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bundle, estateMetrics, GLOBAL_INDEX_MAX, globalIndexOver, HOOK_MAX_CHARS, lintEstate, nearDuplicates, slugOf, summarizeEstate, VOLATILE_SHAPE, VOLATILE_STATUS } from "../lib/memory-estate";
import { loadEstates } from "../memory-audit";

const good = (name: string, extra = "") =>
  `---\nname: ${name}\ndescription: Why the thing is the way it is\nmetadata:\n  type: project\n---\n\nBody.${extra}\n`;

const index = (...stems: string[]) => stems.map((s) => `- [${s}](${s}.md) — a hook`).join("\n") + "\n";

const errors = (r: { findings: { level: string; message: string; file: string }[] }) => r.findings.filter((f) => f.level === "error");

describe("lintEstate, the invariants a grader can actually prove", () => {
  it("passes a conforming estate and counts the index in UTF-8 bytes", () => {
    const report = lintEstate(index("alpha", "beta"), [
      { name: "alpha.md", text: good("alpha") },
      { name: "beta.md", text: good("beta") },
    ]);
    expect(report.findings).toEqual([]);
    expect(report.entries).toBe(2);
    expect(summarizeEstate(report).status).toBe("🟢");

    // Multibyte: an em dash is 3 bytes, so a length in characters would under-report.
    const oneLine = "- [alpha](alpha.md) — a hook\n";
    expect(lintEstate(oneLine, [{ name: "alpha.md", text: good("alpha") }]).indexBytes).toBe(Buffer.byteLength(oneLine, "utf8"));
    expect(Buffer.byteLength(oneLine, "utf8")).toBeGreaterThan(oneLine.length);
  });

  it("catches both directions of the index/file bijection, and duplicate entries", () => {
    const orphanFile = lintEstate(index("alpha"), [
      { name: "alpha.md", text: good("alpha") },
      { name: "beta.md", text: good("beta") },
    ]);
    expect(orphanFile.findings).toContainEqual({ level: "error", file: "beta.md", message: "file has no entry in MEMORY.md" });

    const orphanEntry = lintEstate(index("alpha", "ghost"), [{ name: "alpha.md", text: good("alpha") }]);
    expect(orphanEntry.findings.some((f) => f.message.includes("missing file: ghost.md"))).toBe(true);

    // Two entries for one file is not a bijection, and a Set used to swallow it.
    const twice = `- [alpha](alpha.md) — a hook\n- [Alpha again](alpha.md) — another hook\n`;
    expect(errors(lintEstate(twice, [{ name: "alpha.md", text: good("alpha") }])).some((f) => f.message.includes("2 entries point at"))).toBe(true);

    // A target that drops the extension resolved by accident before.
    const noExt = `- [alpha](alpha) — a hook\n`;
    expect(errors(lintEstate(noExt, [{ name: "alpha.md", text: good("alpha") }])).some((f) => f.message.includes("missing file: alpha"))).toBe(true);
  });

  it("catches a wikilink that resolves to no file, and one that is malformed", () => {
    const dangling = lintEstate(index("alpha"), [{ name: "alpha.md", text: good("alpha", " See [[removed-file]].") }]);
    expect(dangling.findings).toContainEqual({ level: "error", file: "alpha.md", message: "[[removed-file]] resolves to no file" });

    // These matched no slug pattern and used to vanish from the analysis entirely.
    for (const bad of ["Missing", "missing_file"]) {
      const report = lintEstate(index("alpha"), [{ name: "alpha.md", text: good("alpha", ` See [[${bad}]].`) }]);
      expect(report.findings).toContainEqual({ level: "error", file: "alpha.md", message: `[[${bad}]] is not a valid memory slug` });
    }
  });

  it("does not mistake prose about links for links, in either fence style", () => {
    const text = good("alpha", " Checks that every `[[link]]` resolves.\n\n```\n[[fenced-example]]\n```\n\n~~~\n[[tilde-example]]\n~~~\n");
    expect(lintEstate(index("alpha"), [{ name: "alpha.md", text }]).findings).toEqual([]);
  });

  it("rejects a name that does not match its file, and a type outside the enum", () => {
    const renamed = lintEstate(index("alpha"), [{ name: "alpha.md", text: good("older-slug") }]);
    expect(renamed.findings.some((f) => f.message.includes("does not match the file name"))).toBe(true);

    const badType = good("alpha").replace("type: project", "type: journal");
    expect(lintEstate(index("alpha"), [{ name: "alpha.md", text: badType }]).findings.some((f) => f.message.includes('type "journal" is not one of'))).toBe(true);
  });

  it("errors on tokens that name a moment, and only warns on status words", () => {
    // Each of these rotted in the real estate.
    for (const shape of ["2026-09-10", "PR #12", "d7fad55", "D:/PYTHON/poneglyph-main", "/home/oriol/project/config"]) {
      expect(VOLATILE_SHAPE.test(shape)).toBe(true);
    }
    // Shapes that look volatile and are not. A `reference` memory exists to carry links, so a
    // URL flagged as a Windows path would have made the contract unusable for its own type.
    for (const safe of [
      "Where the platform documentation lives: https://docs.example.com/memory",
      "the dashboard at http://localhost:3000",
      "the old value was effaced by the rewrite",
      "Why consult stays the routing layer over the vendor bridges",
    ]) {
      expect(VOLATILE_SHAPE.test(safe)).toBe(false);
    }

    // Status words are ambiguous: a subject can contain one, so they never block.
    expect(VOLATILE_STATUS.test("Handling closed connections")).toBe(true);
    const withStatus = good("alpha").replace("Why the thing is the way it is", "Handling closed connections");
    const report = lintEstate(index("alpha"), [{ name: "alpha.md", text: withStatus }]);
    expect(errors(report)).toEqual([]);
    expect(report.findings).toContainEqual({ level: "warn", file: "alpha.md", message: "description may be asserting a status" });

    const inDescription = good("alpha").replace("Why the thing is the way it is", "Served from D:/PYTHON/poneglyph-main");
    expect(lintEstate(index("alpha"), [{ name: "alpha.md", text: inDescription }]).findings).toContainEqual({
      level: "error",
      file: "alpha.md",
      message: "description carries a token that names a moment",
    });
  });

  it("accepts the keys the memory harness writes and warns on a truly unknown one, never as an error", () => {
    // `node_type` / `originSessionId` are stamped by Claude Code's memory harness on most files
    // (13 of 15 on 2026-09-18); flagging them made the row permanently 🟡 for nothing we own.
    const harness = good("alpha").replace("  type: project", "  node_type: memory\n  type: project\n  originSessionId: abc");
    expect(lintEstate(index("alpha"), [{ name: "alpha.md", text: harness }]).findings).toEqual([]);

    const legacy = good("alpha").replace("  type: project", "  type: project\n  confidence: high");
    const report = lintEstate(index("alpha"), [{ name: "alpha.md", text: legacy }]);
    expect(report.findings.every((f) => f.level === "warn")).toBe(true);
    expect(report.findings.map((f) => f.message)).toEqual(['unknown metadata key "confidence"']);
    expect(summarizeEstate(report).status).toBe("🟡");
  });

  it("keeps analysing the files after one with unreadable frontmatter", () => {
    // The earlier version of this test passed even if the lint stopped at the bad file, because
    // it only asserted that `beta` produced nothing. `beta` now carries its own defect.
    const report = lintEstate(index("alpha", "beta"), [
      { name: "alpha.md", text: "no frontmatter here\n" },
      { name: "beta.md", text: good("beta", " See [[gone]].") },
    ]);
    expect(report.findings).toContainEqual({ level: "error", file: "beta.md", message: "[[gone]] resolves to no file" });
    expect(report.findings.some((f) => f.file === "alpha.md" && f.message.startsWith("frontmatter unreadable"))).toBe(true);
  });
});

describe("the global estate", () => {
  it("lets a repository note link a global slug, and nothing else outside its estate", () => {
    const files = [{ name: "alpha.md", text: good("alpha", " See [[shared-rule]] and [[gone]].") }];
    const report = lintEstate(index("alpha"), files, new Set(["shared-rule"]));
    expect(report.findings).toEqual([{ level: "error", file: "alpha.md", message: "[[gone]] resolves to no file" }]);
  });

  it("flags a global index over its line or byte ceiling", () => {
    expect(globalIndexOver({ entries: GLOBAL_INDEX_MAX.lines, indexBytes: GLOBAL_INDEX_MAX.bytes })).toBeNull();
    expect(globalIndexOver({ entries: GLOBAL_INDEX_MAX.lines + 1, indexBytes: 10 })).toContain(`${GLOBAL_INDEX_MAX.lines + 1} entries`);
    expect(globalIndexOver({ entries: 1, indexBytes: GLOBAL_INDEX_MAX.bytes + 1 })).toContain(`${GLOBAL_INDEX_MAX.bytes + 1} B`);
  });

  it("loadEstates audits the global estate and resolves repository links into it", () => {
    const root = mkdtempSync(join(tmpdir(), "estates-"));
    const shared = join(root, "memory-global");
    const repo = join(root, "projects", "-r", "memory");
    mkdirSync(shared, { recursive: true });
    mkdirSync(repo, { recursive: true });
    writeFileSync(join(shared, "MEMORY.md"), index("shared-rule"));
    writeFileSync(join(shared, "shared-rule.md"), good("shared-rule"));
    writeFileSync(join(repo, "MEMORY.md"), index("alpha"));
    writeFileSync(join(repo, "alpha.md"), good("alpha", " See [[shared-rule]]."));
    const rows = loadEstates(join(root, "projects"), shared).map((e) => e.row);
    expect(rows.map((r) => [r.slug, r.errors, r.orphan])).toEqual([["memory-global", 0, false], ["-r", 0, false]]);
  });
});

describe("memory-audit helpers", () => {
  const note = (body: string) => `---\nname: x\ndescription: d\nmetadata:\n  type: project\n---\n\n${body}\n`;

  it("slugOf matches the host's project-dir naming", () => {
    expect(slugOf("/Users/a/Desktop/REPO/poneglyph")).toBe("-Users-a-Desktop-REPO-poneglyph");
    expect(slugOf("C:\\work\\repo")).toBe("C--work-repo");
  });

  it("estateMetrics counts long hooks, the startup cost, separately from body bytes", () => {
    const long = `- [a](a.md) — ${"x".repeat(HOOK_MAX_CHARS)}`;
    const m = estateMetrics(`${long}\n- [b](b.md) — short\n`, [
      { name: "a.md", text: "aaaa" },
      { name: "b.md", text: "bb" },
    ]);
    expect(m.indexLines).toBe(2);
    expect(m.longLines).toBe(1);
    expect(m.bodyBytes).toBe(6);
    expect(m.largest[0]).toEqual({ name: "a.md", bytes: 4 });
  });

  it("nearDuplicates pairs paraphrases of one fact through their rare terms, and ignores unrelated notes", () => {
    const docs = [
      { id: "x/tailscale.md", text: note("Tailscale serve holds port 443 so the proxy returns unauthorized; stop ipnextension first.") },
      { id: "y/https-blocked.md", text: note("HTTPS env blocked: the ipnextension of tailscale grabs 443, proxies answer unauthorized.") },
      { id: "z/pnpm.md", text: note("pnpm ranges need braces escaped in dependabot config for astrojs packages.") },
      { id: "w/other.md", text: note("pnpm ranges and dependabot keep astrojs current with braces handled.") },
    ];
    const pairs = nearDuplicates(docs);
    const ids = pairs.map((p) => [p.a, p.b].sort().join("|"));
    expect(ids).toContain("x/tailscale.md|y/https-blocked.md");
    expect(ids.some((s) => s.includes("tailscale") && s.includes("pnpm"))).toBe(false);
    // Frontmatter is shared boilerplate, never evidence of a duplicate.
    expect(pairs.every((p) => !p.shared.includes("metadata"))).toBe(true);
  });

  it("bundle keeps every file whole and under a header, splitting only between files", () => {
    const files = [
      { name: "a.md", text: "A".repeat(40) },
      { name: "b.md", text: "B".repeat(40) },
      { name: "c.md", text: "C".repeat(40) },
    ];
    const parts = bundle(files, 100);
    expect(parts.length).toBeGreaterThan(1);
    const joined = parts.join("");
    for (const f of files) expect(joined).toContain(`===== FILE: ${f.name} =====\n${f.text}`);
  });
});
