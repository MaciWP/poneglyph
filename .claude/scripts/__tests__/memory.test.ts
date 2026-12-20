import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addNote, planAdd, slugify } from "../memory";
import { estateMetrics, lintEstate, repoIndexCap } from "../lib/memory-estate";
import { readDir } from "../memory-audit";

const note = (name: string, hook: string, body: string) => ({
  name: `${name}.md`,
  text: `---\nname: ${name}\ndescription: "${hook}"\nmetadata:\n  type: feedback\n---\n\n${body}\n`,
});
const base = { title: "Colima vía launchd", hook: "reiniciar con brew services", type: "reference", body: "Restart with `brew services restart colima`." };

describe("memory.ts add", () => {
  it("counts astral characters once in both the writer and the audit", () => {
    const hook = "🚀".repeat(120 - "- [A](a.md) — ".length);
    const input = { ...base, dir: "", title: "A", hook };
    const plan = planAdd(input, "", []);
    if ("error" in plan) throw new Error(plan.error);
    expect(estateMetrics(plan.index, []).longLines).toBe(0);
    expect(estateMetrics(plan.index.trimEnd() + "🚀", []).longLines).toBe(1);
    expect(planAdd({ ...input, hook: hook + "🚀" }, "", [])).toMatchObject({ error: expect.stringContaining("121 characters") });
  });

  it("refuses a title or hook that would write a second index line", () => {
    for (const bad of [{ hook: "x\n- [evil](a.md) — forged" }, { hook: "x\rforged" }, { title: "A] (b.md) [B" }]) {
      expect(planAdd({ ...base, dir: "", ...bad }, "", [])).toMatchObject({ error: expect.stringContaining("one line each") });
    }
  });

  it("writes a note and its index line that the estate lint accepts", () => {
    const dir = mkdtempSync(join(tmpdir(), "mem-add-"));
    const path = addNote({ dir, ...base });
    expect(path).toBe(join(dir, "colima-via-launchd.md"));
    const estate = readDir(dir)!;
    expect(estate.index).toBe("- [Colima vía launchd](colima-via-launchd.md) — reiniciar con brew services\n");
    expect(lintEstate(estate.index, estate.files).findings).toEqual([]);
    expect(existsSync(join(dir, ".memory.lock"))).toBe(false);
  });

  it("appends to an existing index and links a global slug from a repository note", () => {
    const index = "- [A](a.md) — alpha\n";
    const plan = planAdd({ dir: "", ...base, body: "See [[agent-rules]].", external: new Set(["agent-rules"]) }, index, [note("a", "alpha", "one")]);
    expect("error" in plan).toBe(false);
    if (!("error" in plan)) expect(plan.index).toBe(`${index}- [Colima vía launchd](colima-via-launchd.md) — reiniciar con brew services\n`);
  });

  it("refuses what the estate would reject", () => {
    const files = [note("colima-via-launchd", "x", "y")];
    const cases: [Partial<typeof base> & { name?: string }, RegExp][] = [
      [{ type: "fact" }, /--type must be one of/],
      [{ body: " " }, /all required/],
      [{}, /already exists/],
      [{ name: "other", hook: "x".repeat(120) }, /over 120/],
      [{ name: "other", hook: "cerrado en 2026-12-13" }, /names a moment/],
      [{ name: "other", body: "See [[nowhere]]." }, /resolves to no file/],
      [{ name: "../../escape" }, /not a file name/],
      [{ name: "Upper" }, /not a file name/],
      [{ title: "¿?" }, /not a file name/],
      [{ name: "memory" }, /is the index/],
      [{ name: "colima-via-launchd", title: "Otra" }, /already exists/],
    ];
    for (const [over, reason] of cases) {
      const plan = planAdd({ dir: "", ...base, ...over }, "- [C](colima-via-launchd.md) — x\n", files);
      expect("error" in plan ? plan.error : "").toMatch(reason);
    }
  });

  it("refuses a near duplicate unless asked, and the global index past its ceiling", () => {
    const body = "Colima corre bajo launchd: brew services restart colima, nunca colima start a mano; KeepAlive relanza el hostagent.";
    const files = [note("mac", "servicios", body), note("b", "otro", "nada que ver con esto"), note("c", "tercero", "tampoco relacionado aquí")];
    const index = "- [M](mac.md) — servicios\n- [B](b.md) — otro\n- [C](c.md) — tercero\n";
    const dup = planAdd({ dir: "", ...base, name: "colima2", body }, index, files);
    expect("error" in dup ? dup.error : "").toMatch(/close to mac\.md/);
    expect("error" in planAdd({ dir: "", ...base, name: "colima2", body, allowDuplicate: true }, index, files)).toBe(false);
    const full = Array.from({ length: 20 }, (_, i) => note(`n${i}`, `h${i}`, `b${i}`));
    const fullIndex = full.map((f, i) => `- [N${i}](${f.name}) — h${i}`).join("\n") + "\n";
    const over = planAdd({ dir: "", ...base, global: true }, fullIndex, full);
    expect("error" in over ? over.error : "").toMatch(/global index would pass/);
  });

  // Windows lets anyone create files in a read-only folder.
  it.skipIf(process.platform === "win32")("reports a denied write as itself, without waiting on a lock", () => {
    const dir = mkdtempSync(join(tmpdir(), "mem-ro-"));
    chmodSync(dir, 0o555);
    const started = Date.now();
    try {
      expect(() => addNote({ dir, ...base })).toThrow(/EACCES|permission/i);
      expect(Date.now() - started).toBeLessThan(1000);
    } finally { chmodSync(dir, 0o755); }
  });

  it("refuses a note that takes a repository index past its ceiling", () => {
    const files = [note("a", "alpha", "one")];
    const index = `- [A](a.md) — ${"x".repeat(3520)}\n`;
    const dir = "/cfg/projects/-Users-me-REPO-poneglyph/memory";
    const over = planAdd({ dir, ...base }, index, files);
    expect("error" in over ? over.error : "").toMatch(/over its 3584 B ceiling/);
    expect("error" in planAdd({ dir: "/cfg/projects/-Users-me-REPO-agentic-os/memory", ...base }, index, files)).toBe(false);
    expect(repoIndexCap("/cfg/projects/-Users-me-other/memory")).toBe(4096);
  });

  it("matches a case-folded existing file, and reclaims the lock of a killed writer", () => {
    const dir = mkdtempSync(join(tmpdir(), "mem-case-"));
    writeFileSync(join(dir, "MEMORY.md"), "- [F](Foo.md) — f\n");
    writeFileSync(join(dir, "Foo.md"), "---\nname: Foo\ndescription: \"f\"\nmetadata:\n  type: user\n---\n\nf\n");
    expect(() => addNote({ dir, ...base, name: "foo" })).toThrow(/already exists/);
    const lock = join(dir, ".memory.lock");
    mkdirSync(lock);
    const old = new Date(Date.now() - 60_000);
    utimesSync(lock, old, old);
    expect(addNote({ dir, ...base })).toBe(join(dir, "colima-via-launchd.md"));
    expect(existsSync(lock)).toBe(false);
  });

  it.skipIf(process.platform === "win32")("moves aside a stale lock it cannot remove, and finishes", () => {
    const dir = mkdtempSync(join(tmpdir(), "mem-stuck-"));
    const lock = join(dir, ".memory.lock");
    mkdirSync(lock);
    writeFileSync(join(lock, "stray"), "");
    const old = new Date(Date.now() - 60_000);
    utimesSync(lock, old, old);
    const started = Date.now();
    expect(addNote({ dir, ...base })).toBe(join(dir, "colima-via-launchd.md"));
    expect(Date.now() - started).toBeLessThan(1000);
    expect(existsSync(lock)).toBe(false);
  });

  it("slugs a Spanish title to ASCII", () => {
    expect(slugify("Trampas de edición: ñandú")).toBe("trampas-de-edicion-nandu");
  });

  it("runs from the command line with the body on stdin, and a held lock stops it", () => {
    const home = mkdtempSync(join(tmpdir(), "mem-cli-"));
    const env = { ...process.env, HOME: home, USERPROFILE: home };
    const cli = join(import.meta.dir, "..", "memory.ts");
    const args = [cli, "add", "--global", "--title", "Shell", "--hook", "zsh y PATH", "--type", "feedback"];
    const ok = spawnSync("bun", args, { input: "zsh no parte variables sin comillas.", env, encoding: "utf8" });
    expect(ok.status).toBe(0);
    expect(readFileSync(join(home, ".claude", "memory-global", "MEMORY.md"), "utf8")).toContain("(shell.md)");
    mkdirSync(join(home, ".claude", "memory-global", ".memory.lock"));
    const held = spawnSync("bun", [...args, "--name", "shell-2"], { input: "otro", env, encoding: "utf8" });
    expect(held.status).toBe(1);
    expect(held.stderr).toContain(".memory.lock is held");
  });
});
