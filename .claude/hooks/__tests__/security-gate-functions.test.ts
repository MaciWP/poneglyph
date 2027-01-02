import { describe, test, expect, afterAll, setDefaultTimeout } from "bun:test";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { getModifiedFiles, hasTextExtension, isNaturalLabel, inGitRepo, isOrchestrationPath, isTranslationFile, scanFile, scanUnseen, translationLineHasSecret } from "../security-gate";
import { SPAWN_TEST_TIMEOUT_MS } from "./spawn-timeout";

setDefaultTimeout(SPAWN_TEST_TIMEOUT_MS);

// Integration coverage of the security-gate functions exported in-situ.
// Previously these were unexported → untestable by import; only the pure SECRET_PATTERN was covered.

const LONG = "x".repeat(20);
const created: string[] = [];

async function tmpFile(name: string, content: string): Promise<string> {
  const path = join(tmpdir(), `sg-test-${Date.now()}-${name}`);
  await Bun.write(path, content);
  created.push(path);
  return path;
}

afterAll(() => {
  for (const p of created) {
    try {
      unlinkSync(p);
    } catch {
      // best-effort cleanup
    }
  }
});

describe("scanFile (exported in-situ)", () => {
  test("flags a file containing a secret with path:line", async () => {
    const path = await tmpFile("secret.env", `HARMLESS=ok\nAPI_KEY = "${LONG}"\n`);
    const hits = await scanFile(path);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]).toContain(path);
    expect(hits[0]).toMatch(/:2$/); // secret is on line 2
  });

  test("returns empty for a clean file (env-var indirection)", async () => {
    const path = await tmpFile("clean.ts", "const key = process.env.API_KEY;\n");
    expect(await scanFile(path)).toEqual([]);
  });

  test("returns empty for a non-existent file (best-effort)", async () => {
    expect(await scanFile(join(tmpdir(), "sg-test-does-not-exist-xyz"))).toEqual([]);
  });

  // Regression, not a unit test: this is the exact shape of a work repo's OpenAPI
  // contract (openapi.yaml:95-110), the recurring false positive that motivated the fix.
  test("an OpenAPI contract's example placeholder is not reported", async () => {
    const spec = [
      "openapi: 3.0.3",
      "info:",
      "  title: Acme API",
      "paths:",
      "  /token/verify/:",
      "    post:",
      "      requestBody:",
      "        content:",
      "          application/json:",
      "            examples:",
      "              valid:",
      "                value:",
      "                  token: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
      "",
    ].join("\n");
    const path = await tmpFile("contract.yaml", spec);
    expect(await scanFile(path)).toEqual([]);
  });

  // The other half of the acceptance criterion: excluding specs must not blunt
  // the gate on the files where a real secret actually lives.
  test("a compose file with the same shape IS still reported", async () => {
    const compose = `services:\n  db:\n    environment:\n      POSTGRES_PASSWORD: ${LONG}\n`;
    const path = await tmpFile("compose.yaml", compose);
    const hits = await scanFile(path);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]).toMatch(/:4$/);
  });

  // types.gen.ts FP class: OpenAPI-generated property types must not fire; a
  // real literal in the same file still must.
  test("generated TS client type fields are not reported; real literals are", async () => {
    const body = [
      "export type TokenRequest = {",
      "  password: string;",
      "  old_password: string;",
      "};",
      `export const leaked = { API_KEY: "${LONG}" };`,
      "",
    ].join("\n");
    const path = await tmpFile("types.gen.ts", body);
    const hits = await scanFile(path);
    expect(hits.length).toBe(1);
    expect(hits[0]).toMatch(/:5$/); // only the API_KEY line
  });
});

// A session opened by a handoff has no human prompt, so the gate scans every uncommitted file and one
// invented value warns again in each. An invented value in code says so: "fake-…", "example-…".
test("no file of this repo trips the gate", async () => {
  const root = join(import.meta.dir, "..", "..", "..");
  const git = Bun.spawnSync(["git", "ls-files", "-z"], { cwd: root });
  const files = git.stdout.toString().split("\0").filter((f) => f && hasTextExtension(f) && !isOrchestrationPath(f));
  expect(files.length).toBeGreaterThan(0);
  expect((await Promise.all(files.map((f) => scanFile(join(root, f))))).flat()).toEqual([]);
});

describe("scanUnseen: one warning per session and line", () => {
  const line = `API_KEY = "${LONG}"\n`;
  async function setup(name: string, content: string) {
    const dir = mkdtempSync(join(tmpdir(), "sg-seen-"));
    const path = await tmpFile(name, content);
    return { path, scan: (session: unknown = "s1", continuation = false) => scanUnseen(continuation ? [] : [path], session, continuation, dir) };
  }

  test("a line warns once; a changed one, both copies of one and another session still warn", async () => {
    const { path, scan } = await setup("seen.py", line + line);
    expect(await scan()).toEqual([`${path}:1`, `${path}:2`]);
    expect(await scan()).toEqual([]);
    await Bun.write(path, `\n${line}PASSWORD = "${"z".repeat(20)}"\n`);
    expect(await scan()).toEqual([`${path}:3`]);
    expect(await scan("s2")).toEqual([`${path}:2`, `${path}:3`]);
  });

  test("one more copy, or a line removed after the warning and put back, warns again", async () => {
    const { path, scan } = await setup("back.py", line);
    await scan();
    await Bun.write(path, line + line);
    expect(await scan()).toEqual([`${path}:2`]);
    await Bun.write(path, "");
    expect(await scan("s1", true)).toEqual([]);
    await Bun.write(path, line);
    expect(await scan()).toEqual([`${path}:1`]);
  });

  test("without a session id nothing is remembered", async () => {
    const { path, scan } = await setup("anon.py", line);
    for (const session of [undefined, null, ""]) expect(await scanUnseen([path], session)).toEqual([`${path}:1`]);
    expect(await scan("s1", true)).toEqual([]);
    expect(await scan()).toEqual([`${path}:1`]);
  });

  test("a session whose folder was deleted has nothing to scan", async () => {
    expect(await inGitRepo(join(tmpdir(), "sg-gone", "x"))).toBe(false);
  });
});

describe("getModifiedFiles (exported in-situ)", () => {
  test("from a subfolder it names every modified file of the repo so that it can be opened", async () => {
    const root = mkdtempSync(join(tmpdir(), "modified-"));
    const git = (...args: string[]) => expect(Bun.spawnSync(["git", "-c", "core.hooksPath=/dev/null", ...args], { cwd: root }).exitCode).toBe(0);
    mkdirSync(join(root, "a"));
    git("init", "-q");
    for (const f of ["top.ts", "a/in.ts"]) writeFileSync(join(root, f), "one\n");
    git("add", ".");
    writeFileSync(join(root, "a", "in.ts"), "two\n");
    writeFileSync(join(root, "new.ts"), "new\n");
    const cwd = join(root, "a");
    const files = await getModifiedFiles(cwd);
    expect(files.map((f) => relative(root, join(cwd, f)).replaceAll("\\", "/")).sort()).toEqual(["a/in.ts", "new.ts", "top.ts"]);
  });

  test("one look at the repo finds what the three separate ones found, in two Git processes", async () => {
    const root = mkdtempSync(join(tmpdir(), "modified-"));
    const git = (...args: string[]) => {
      const run = Bun.spawnSync(["git", "-c", "core.hooksPath=/dev/null", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root });
      expect(run.exitCode).toBe(0);
      return run.stdout.toString().split("\0").filter(Boolean);
    };
    git("init", "-q");
    const names = ["same.ts", "moved.ts", "gone.ts", "staged.ts", "both.ts", "con espacio y ñ.ts"];
    for (const f of names) writeFileSync(join(root, f), `${f}\n`.repeat(20));
    git("add", ".");
    git("commit", "-qm", "base");
    git("mv", "moved.ts", "renamed.ts");
    git("rm", "-q", "gone.ts");
    for (const f of ["staged.ts", "both.ts"]) writeFileSync(join(root, f), "two\n");
    git("add", "staged.ts", "both.ts");
    writeFileSync(join(root, "both.ts"), "three\n");
    writeFileSync(join(root, "con espacio y ñ.ts"), "two\n");
    mkdirSync(join(root, "new", "deep"), { recursive: true });
    writeFileSync(join(root, "new", "deep", "a.ts"), "new\n");
    const before = new Set([
      ...git("diff", "--cached", "--name-only", "-z"),
      ...git("diff", "--name-only", "-z"),
      ...git("ls-files", "--others", "--exclude-standard", "-z"),
    ]);
    const trace = join(root, "trace.txt");
    process.env.GIT_TRACE2_EVENT = trace;
    const files = await getModifiedFiles(root).finally(() => delete process.env.GIT_TRACE2_EVENT);
    const onDisk = (list: Iterable<string>) => [...list].filter((f) => existsSync(join(root, f))).sort();
    expect(onDisk(files)).toEqual(onDisk(before));
    // A rename record would bring its old name without the state, cut by the three letters.
    expect(files.filter((f) => !existsSync(join(root, f))).sort()).toEqual(["gone.ts", "moved.ts"]);
    expect(onDisk(files)).toEqual(["both.ts", "con espacio y ñ.ts", "new/deep/a.ts", "renamed.ts", "staged.ts"]);
    expect(readFileSync(trace, "utf8").match(/"event":"start"/g)).toHaveLength(2);
  });

  test("a folder in no repository has none, and a broken repository is an error", async () => {
    const plain = mkdtempSync(join(tmpdir(), "no-repo-"));
    expect(await getModifiedFiles(plain)).toEqual([]);
    mkdirSync(join(plain, ".git"));
    expect(getModifiedFiles(plain)).rejects.toThrow("Cannot inspect");
  });

  test("returns an array of text-extension paths (no crash on real git state)", async () => {
    const files = await getModifiedFiles();
    expect(Array.isArray(files)).toBe(true);
    // every returned path must be non-empty (function contract)
    for (const f of files) {
      expect(f.length).toBeGreaterThan(0);
    }
  });
});

describe("hook stdin path end-to-end (readHookStdin)", () => {
  // Vehicle: instructions-loaded.ts (auto-approve.ts, the old vehicle, was cut
  // 2026-08-07). Payload without file_path → no log write, pure stdin exercise.
  const stdinHook = join(import.meta.dir, "..", "instructions-loaded.ts");

  async function runWithStdin(input: string): Promise<number> {
    const proc = Bun.spawn(["bun", stdinHook], {
      stdin: new TextEncoder().encode(input),
      stdout: "pipe",
      stderr: "pipe",
    });
    return await proc.exited;
  }

  test("valid JSON payload exits 0 (does not hang)", async () => {
    const code = await runWithStdin(JSON.stringify({ session_id: "s1", memory_type: "User" }));
    expect(code).toBe(0);
  });

  test("empty stdin exits 0 (no-op)", async () => {
    expect(await runWithStdin("")).toBe(0);
  });

  test("malformed JSON exits 0 (handled, no uncaught throw)", async () => {
    expect(await runWithStdin("not-json{{{")).toBe(0);
  });
});

// The Stop response must reach the MODEL (additionalContext),
// not only the user (systemMessage), CG-05.
import { buildStopResponse } from "../security-gate";

describe("buildStopResponse", () => {
  test("T4.1 hits → systemMessage AND hookSpecificOutput.additionalContext with locus + action", () => {
    const res = buildStopResponse(["src/config.ts:12", ".env.example:3"]);
    expect(res).not.toBeNull();
    expect(res!.systemMessage).toContain("src/config.ts:12");
    expect(res!.hookSpecificOutput.hookEventName).toBe("Stop");
    expect(res!.hookSpecificOutput.additionalContext).toContain("src/config.ts:12");
    expect(res!.hookSpecificOutput.additionalContext.toLowerCase()).toMatch(/verify|redact/);
  });

  test("T4.2 zero hits → null (clean silence, no additionalContext)", () => {
    expect(buildStopResponse([])).toBeNull();
  });
});

describe("translation files: UI labels are not credentials (plan 050, phase E)", () => {
  test("only .json under a locale folder or named by a language and region", () => {
    for (const p of ["src/locales/es.json", "public/i18n/es-ES.json", "locales/es/common.json", "messages/zh_Hant.json", "C:\\app\\locales\\en.json"]) expect(isTranslationFile(p)).toBe(true);
    // Paths an outside review (Codex, 2026-12-21) showed qualifying although they are config.
    for (const p of ["config/app.json", "es.json", "config/en-US.json", "config/messages/credentials.json", "C:\\app\\messages\\credentials.json", "src/locales/es.ts", ".env"]) expect(isTranslationFile(p)).toBe(false);
  });

  // Fake tokens, built at run time so no secret scanner reads one in the source.
  const SK = ["sk", "live", "4f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c"].join("-");
  const GHP = ["ghp", "1234567890abcdefghij1234567890abcd"].join("_");
  const AKIA = ["AKIA", "IOSFODNN7EXAMPLEKEY"].join("");

  test("a label reads as natural language; a token or a bare lowercase word does not", () => {
    for (const v of ["Contraseña", "Clave de la API", "Password", "Introduce {{count}} caracteres"]) expect(isNaturalLabel(v)).toBe(true);
    for (const v of ["hunter2hunter2", "correcthorsebattery", AKIA, SK, "a8f4c2d9ñ7b3e6f1", "Correcthorsebatterystaple", "Passw0rd"]) expect(isNaturalLabel(v)).toBe(false);
  });

  test("a real secret next to a label on one minified line still warns", () => {
    expect(translationLineHasSecret(`"password": "Contraseña",`)).toBe(false);
    expect(translationLineHasSecret(`  "showPassword": "Mostrar contraseña",`)).toBe(false);
    expect(translationLineHasSecret(`{"password":"Contraseña","secret":"${SK}"}`)).toBe(true);
    expect(translationLineHasSecret(`{"api_key":"Clave de la API","token":"${GHP}"}`)).toBe(true);
    expect(translationLineHasSecret(`"password": "hunter2hunter2",`)).toBe(true);
  });

  test("scanFile: a locale file of labels is clean; the same lines in any other .json still warn", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sg-i18n-"));
    const body = `{\n  "password": "Contraseña",\n  "api_key": "Clave de la API"\n}\n`;
    mkdirSync(join(dir, "locales"));
    writeFileSync(join(dir, "locales", "es.json"), body);
    writeFileSync(join(dir, "config.json"), body);
    expect(await scanFile(join(dir, "locales", "es.json"))).toEqual([]);
    expect(await scanFile(join(dir, "config.json"))).toHaveLength(2);
  });
});
