import { describe, expect, it } from "bun:test";
import { mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isSensitivePath } from "../lib/sensitive-paths";

describe("isSensitivePath", () => {
  it("agrees with every Read and Edit pattern of Claude's own deny list", async () => {
    const settings = await Bun.file(resolve(import.meta.dir, "../../settings.global.json")).json();
    const patterns = (settings.permissions.deny as string[]).flatMap((rule) => /^(?:Read|Edit)\((.+)\)$/.exec(rule)?.[1] ?? []);
    expect(patterns.length).toBeGreaterThan(10);
    for (const pattern of patterns) {
      const sample = pattern.replace(/^!/, "").replace(/^\.\//, "").replaceAll("**", "a/b.json").replaceAll("*", "x");
      expect([pattern, isSensitivePath(sample, "/w")]).toEqual([pattern, !pattern.startsWith("!")]);
    }
  });

  it("reads absolute, nested and upper-case names, and lets ordinary files through", () => {
    for (const path of ["/w/.env", "/w/apps/api/.env.local", "/w/certs/Key.PEM", "/other/.aws/credentials", "../secrets/a.json", "client_secret.json"]) expect(isSensitivePath(path, "/w")).toBe(true);
    for (const path of ["src/app.ts", "/w/.envrc", "environment.py", "src/client_secret.ts", "docs/.env.example"]) expect(isSensitivePath(path, "/w")).toBe(false);
    // An SSH key counts from inside its folder too; the rest of `.ssh` stays readable.
    expect(isSensitivePath("id_ed25519", "/home/me/.ssh")).toBe(true);
    for (const path of ["/home/me/.ssh/config", "/home/me/.ssh/known_hosts", "src/id_map.ts"]) expect(isSensitivePath(path, "/w")).toBe(false);
    // A project that lives under a folder with such a name is not itself sensitive.
    expect(isSensitivePath("/home/secrets/app/src/a.ts", "/home/secrets/app")).toBe(false);
  });

  it.skipIf(process.platform === "win32")("follows a link to the file it opens", () => {
    const dir = mkdtempSync(join(tmpdir(), "sensitive-"));
    writeFileSync(join(dir, ".env"), "A=1");
    symlinkSync(join(dir, ".env"), join(dir, "notes.txt"));
    expect(isSensitivePath("notes.txt", dir)).toBe(true);
  });
});
