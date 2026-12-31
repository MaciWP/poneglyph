import { describe, expect, it, setDefaultTimeout } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { parse as parseToml } from "smol-toml";
import { buildCodexLinks, codexBudgetVerdict, CODEX_DOC_BUDGET, generatedContent, linkMethodFor, linkStatus, coreSkillNames, removeStaleSkillLinks, staleSkillLinks, staleWrappers } from "../sync-codex.ts";
import { SPAWN_TEST_TIMEOUT_MS } from "../../hooks/__tests__/spawn-timeout";

setDefaultTimeout(SPAWN_TEST_TIMEOUT_MS);

// A deleted core skill leaves its junction in every Codex profile (2026-09-17: the six flow
// skills left twelve). The sync must prune only links that point into OUR skills directory.
describe("stale skill links", () => {
  function estate() {
    const root = mkdtempSync(path.join(tmpdir(), "codex-root-"));
    const skills = path.join(root, ".claude", "skills");
    const home = mkdtempSync(path.join(tmpdir(), "codex-home-"));
    const foreign = mkdtempSync(path.join(tmpdir(), "codex-foreign-"));
    for (const d of [path.join(skills, "gone"), path.join(skills, "kept"), path.join(home, "skills"), path.join(foreign, "theirs")]) mkdirSync(d, { recursive: true });
    const type = process.platform === "win32" ? "junction" : "dir";
    symlinkSync(path.join(skills, "gone"), path.join(home, "skills", "gone"), type);
    symlinkSync(path.join(skills, "kept"), path.join(home, "skills", "kept"), type);
    symlinkSync(path.join(foreign, "theirs"), path.join(home, "skills", "theirs"), type);
    mkdirSync(path.join(home, "skills", "local-real")); // a real directory, never a candidate
    rmSync(path.join(skills, "gone"), { recursive: true });
    rmSync(path.join(foreign, "theirs"), { recursive: true });
    return { root, home };
  }

  it("lists only a Poneglyph link whose source is gone; a live link, a foreign dangling one and a real directory stay", () => {
    const { root, home } = estate();
    expect(staleSkillLinks(home, root)).toEqual([path.join(home, "skills", "gone")]);
  });

  it("removes the stale link itself and nothing else", () => {
    const { root, home } = estate();
    expect(removeStaleSkillLinks(home, root)).toEqual([path.join(home, "skills", "gone")]);
    expect(readdirSync(path.join(home, "skills")).sort()).toEqual(["kept", "local-real", "theirs"]);
    expect(lstatSync(path.join(home, "skills", "theirs")).isSymbolicLink()).toBe(true);
    expect(existsSync(path.join(root, ".claude", "skills", "kept"))).toBe(true);
  });

  it("is silent when the profile has no skills directory", () => {
    expect(staleSkillLinks(mkdtempSync(path.join(tmpdir(), "codex-empty-")), mkdtempSync(path.join(tmpdir(), "codex-root-")))).toEqual([]);
  });
});

describe("codex 32KiB budget guard", () => {
  it("ok below 90%, warn at 90%+, over past the budget", () => {
    expect(codexBudgetVerdict(20_000)).toBe("ok");
    expect(codexBudgetVerdict(CODEX_DOC_BUDGET * 0.9)).toBe("warn");
    expect(codexBudgetVerdict(CODEX_DOC_BUDGET)).toBe("warn");
    expect(codexBudgetVerdict(CODEX_DOC_BUDGET + 1)).toBe("over");
  });
});

describe("Codex adapter topology", () => {
  const root = path.resolve(import.meta.dir, "../../..");
  const links = buildCodexLinks(root, "/home/oriol");

  it("generates the doctrine+system-prompt AGENTS.md and links the portable skill allowlist", () => {
    // path.join on every entry: the implementation joins natively, so literal
    // "/"-separated strings only matched on POSIX (Windows suite).
    expect(links[0].source).toBe(path.join(root, "CLAUDE.md"));
    expect(links[0].dest).toBe(path.join("/home/oriol", ".codex", "AGENTS.md"));
    const sourceSkills = readdirSync(path.join(root, ".claude", "skills"), { withFileTypes: true })
      .filter(entry => entry.isDirectory() && existsSync(path.join(root, ".claude", "skills", entry.name, "SKILL.md")));
    expect(links.filter(link => link.type === "directory").map(link => path.basename(link.source)).sort()).toEqual(sourceSkills.map(entry => entry.name).sort());
  });

  it("uses generated command entrypoints that refer to the shared source", () => {
    const commands = links.filter(link => link.content !== undefined);
    expect(commands).toHaveLength(1);
    for (const link of commands) {
      expect(link.content).toContain(link.source.replaceAll("\\", "/"));
      expect(link.content).toContain("$ARGUMENTS");
      expect(link.content).not.toContain("# Sync Poneglyph");
    }
  });

  it("installs an isolated CODEX_HOME, merges the context policy and preserves foreign config", () => {
    const profile = mkdtempSync(path.join(tmpdir(), "codex-profile-"));
    const config = path.join(profile, "config.toml");
    // A foreign, account-owned key that the policy must not touch.
    writeFileSync(config, 'model = "gpt-6-astra"\nmodel_context_window = 872000\n');
    const foreignHooks = { hooks: { SessionStart: [{ hooks: [{ type: "command", command: "existing-integration" }] }] } };
    writeFileSync(path.join(profile, "hooks.json"), JSON.stringify(foreignHooks));
    const script = path.resolve(import.meta.dir, "../sync-codex.ts");
    const env = { ...process.env, CODEX_HOME: profile, LOCALAPPDATA: path.join(profile, "backups") };
    const installed = Bun.spawnSync([process.execPath, script, "--execute", "--backup", "--force"], { env });
    expect(installed.exitCode).toBe(0);
    const written = parseToml(readFileSync(config, "utf8")) as Record<string, unknown>;
    expect(written.model).toBe("gpt-6-astra");            // foreign keys survive the merge
    expect(written.model_context_window).toBe(872000);
    expect(written.model_reasoning_effort).toBe("high");  // the shared policy is applied
    expect(written.plan_mode_reasoning_effort).toBe("xhigh");
    expect(written.model_auto_compact_token_limit).toBe(300000);
    expect(readFileSync(path.join(profile, "AGENTS.md"), "utf8")).toStartWith("<!-- generated by sync-codex");
    for (const name of coreSkillNames(path.resolve(import.meta.dir, "../../.."))) expect(existsSync(path.join(profile, "skills", name, "SKILL.md"))).toBe(true);
    expect(existsSync(path.join(profile, "hooks"))).toBe(false);
    expect(JSON.parse(readFileSync(path.join(profile, "hooks.json"), "utf8")).hooks.SessionStart).toEqual(foreignHooks.hooks.SessionStart);
    const status = Bun.spawnSync([process.execPath, script, "--status"], { env });
    expect(status.exitCode).toBe(0);
    // links + hooks.json + config.toml, all linked once the policy is satisfied.
    expect(status.stdout.toString().split(/\r?\n/).filter(line => line.startsWith("linked"))).toHaveLength(links.length + 2);
    const repeated = Bun.spawnSync([process.execPath, script, "--execute", "--backup", "--force"], { env });
    expect(repeated.exitCode).toBe(0);
    expect(repeated.stdout.toString()).not.toContain("backup:"); // config already satisfies the policy, no rewrite
  });

  it("preflights a collision before creating doctrine or replacing unrelated skills", () => {
    const profile = mkdtempSync(path.join(tmpdir(), "codex-collision-"));
    const custom = path.join(profile, "skills", "ideas");
    mkdirSync(custom, { recursive: true });
    writeFileSync(path.join(custom, "SKILL.md"), "custom content");
    const result = Bun.spawnSync([process.execPath, path.resolve(import.meta.dir, "../sync-codex.ts"), "--execute", "--force"], { env: { ...process.env, CODEX_HOME: profile } });
    expect(result.exitCode).toBe(1);
    expect(existsSync(path.join(profile, "AGENTS.md"))).toBe(false);
    expect(readFileSync(path.join(custom, "SKILL.md"), "utf8")).toBe("custom content");
  });
});

describe("Windows install fallback", () => {
  it("maps install method by platform: symlink on POSIX, junction/copy on win32", () => {
    expect(linkMethodFor("file", "darwin")).toBe("symlink");
    expect(linkMethodFor("directory", "linux")).toBe("symlink");
    expect(linkMethodFor("directory", "win32")).toBe("junction");
    expect(linkMethodFor("file", "win32")).toBe("copy");
  });

  it("treats a content-equal doctrine copy as linked on win32, local elsewhere", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "codex-copy-"));
    const link = {
      source: path.join(dir, "CLAUDE.md"),
      dest: path.join(dir, "AGENTS.md"),
      type: "file" as const,
    };
    writeFileSync(link.source, "doctrine body\n");
    writeFileSync(link.dest, "doctrine body\n");
    expect(linkStatus(link, "win32")).toBe("linked");
    expect(linkStatus(link, "darwin")).toBe("local");
  });

  it("flags a stale copy as local on win32 (needs re-sync, not silence)", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "codex-stale-"));
    const link = {
      source: path.join(dir, "CLAUDE.md"),
      dest: path.join(dir, "AGENTS.md"),
      type: "file" as const,
    };
    writeFileSync(link.source, "doctrine v2\n");
    writeFileSync(link.dest, "doctrine v1\n");
    expect(linkStatus(link, "win32")).toBe("local");
  });
});

describe("generated AGENTS.md (doctrine + system prompt)", () => {
  function makeLink() {
    const dir = mkdtempSync(path.join(tmpdir(), "codex-gen-"));
    const link = {
      source: path.join(dir, "CLAUDE.md"),
      dest: path.join(dir, "AGENTS.md"),
      type: "file" as const,
      concatSources: [path.join(dir, "poneglyph-sp.md")],
    };
    writeFileSync(link.source, "doctrine body\n");
    writeFileSync(link.concatSources[0], "system prompt body\n");
    return link;
  }

  it("concatenates all sources with a provenance header", () => {
    const link = makeLink();
    const content = generatedContent(link)!;
    expect(content).toStartWith("<!-- generated by sync-codex");
    expect(content).toContain("doctrine body");
    expect(content).toContain("system prompt body");
    expect(content.indexOf("doctrine body")).toBeLessThan(content.indexOf("system prompt body"));
  });

  it("drops a line that is only a Claude @ import, and keeps an @ inside prose", () => {
    const link = makeLink();
    writeFileSync(link.source, "doctrine body, see @mention\n\n@~/.claude/memory-global/MEMORY.md\n");
    const content = generatedContent(link)!;
    expect(content).not.toContain("memory-global");
    expect(content).toContain("doctrine body, see @mention");
  });

  it("content-equal generated file is linked; edited sources make it stale", () => {
    const link = makeLink();
    writeFileSync(link.dest, generatedContent(link)!);
    expect(linkStatus(link, "darwin")).toBe("linked");
    writeFileSync(link.concatSources[0], "system prompt body v2\n");
    expect(linkStatus(link, "darwin")).toBe("stale");
  });

  it("a pre-generated symlink install is a conflict; a hand-made file is local", () => {
    const link = makeLink();
    symlinkSync(link.source, link.dest);
    expect(linkStatus(link, "darwin")).toBe("conflict");
    const link2 = makeLink();
    writeFileSync(link2.dest, "hand-made content\n");
    expect(linkStatus(link2, "darwin")).toBe("local");
  });

  it("preserves an account link to matching shared generated doctrine", () => {
    const link = makeLink();
    const shared = path.join(path.dirname(link.dest), "shared-AGENTS.md");
    writeFileSync(shared, generatedContent(link)!);
    symlinkSync(shared, link.dest);
    expect(linkStatus(link)).toBe("linked");
    expect(lstatSync(link.dest).isSymbolicLink()).toBe(true);
    expect(readlinkSync(link.dest)).toBe(shared);
    writeFileSync(shared, "outdated shared doctrine\n");
    expect(linkStatus(link)).toBe("conflict");
  });
});

describe("staleWrappers (generated entrypoints of removed commands)", () => {
  it("lists only generated wrappers whose command is gone; foreign and current skills stay", () => {
    const projectRoot = path.resolve(import.meta.dir, "../../..");
    const codexHome = mkdtempSync(path.join(tmpdir(), "codex-stale-"));
    const links = buildCodexLinks(projectRoot, path.dirname(codexHome), codexHome);
    const gone = path.join(codexHome, "skills", "sync-claude", "SKILL.md");
    mkdirSync(path.dirname(gone), { recursive: true });
    writeFileSync(gone, "---\nname: sync-claude\n---\n\n<!-- generated by sync-codex; edit the shared command source -->\n\nRead x\n");
    const foreign = path.join(codexHome, "skills", "foreign-jira-tickets", "SKILL.md");
    mkdirSync(path.dirname(foreign), { recursive: true });
    writeFileSync(foreign, "---\nname: foreign-jira-tickets\n---\nhand-made\n");
    const current = links.find((l) => l.content !== undefined)!;
    mkdirSync(path.dirname(current.dest), { recursive: true });
    writeFileSync(current.dest, current.content!);
    expect(staleWrappers(codexHome, links)).toEqual([gone]);
    expect(staleWrappers(path.join(codexHome, "nope"), links)).toEqual([]);
  });

  // A core skill installs as a directory junction on
  // Windows and a symlink elsewhere, so `skills/<name>/SKILL.md` resolves to the file
  // inside the repository. The only guard was the content marker, which no source
  // SKILL.md carries today -- but a wrapper text committed into a source skill would
  // make removeStaleWrappers delete the source. The prune must never follow a link.
  it("never reaches a source SKILL.md through a linked skill directory", () => {
    const projectRoot = path.resolve(import.meta.dir, "../../..");
    const codexHome = mkdtempSync(path.join(tmpdir(), "codex-linked-"));
    const links = buildCodexLinks(projectRoot, path.dirname(codexHome), codexHome);
    const source = path.join(codexHome, "source-of-truth");
    mkdirSync(source, { recursive: true });
    writeFileSync(path.join(source, "SKILL.md"), `---\nname: source-of-truth\n---\n\n<!-- generated by sync-codex; edit the shared command source -->\n`);
    const linked = path.join(codexHome, "skills", "source-of-truth");
    mkdirSync(path.dirname(linked), { recursive: true });
    symlinkSync(source, linked, process.platform === "win32" ? "junction" : "dir");
    expect(lstatSync(linked).isSymbolicLink()).toBe(true);
    expect(staleWrappers(codexHome, links)).toEqual([]);
  });
});
