import { afterEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { parseCoverage, coverageFor, changedLines } from "../scripts/coverage.mjs";
import { gitSnapshot } from "../scripts/git.mjs";
import { readEvidence } from "../scripts/validation.mjs";

const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});
async function repo() {
  const dir = await mkdtemp(join(tmpdir(), "workboard-test-"));
  dirs.push(dir);
  execFileSync("git", ["init", "-q", "-b", "main", dir]);
  return dir;
}
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd }).toString();
test("changed-line coverage ignores old uncovered lines and never treats a missing file as covered", () => {
  const files = parseCoverage("TN:\nSF:src/a.ts\nDA:1,0\nDA:2,1\nDA:3,0\nend_of_record\n", "lcov");
  const result = coverageFor(files, { "src/a.ts": [2], "src/missing.ts": [1] });
  expect(result.files[0]).toMatchObject({ path: "src/a.ts", covered: 1, total: 1 });
  expect(result.files[0].filePercent).toBeCloseTo(100 / 3, 10);
  expect(result.missing).toEqual(["src/missing.ts"]);
  expect(result.percent).toBeNull();
  expect(result.knownPercent).toBe(100);
});
test("Cobertura coalesces repeated class lines, handles attributes and XML entities", () => {
  const xml =
    '<coverage><packages><package><classes><class filename="src/a&amp;b.py"><lines><line hits="0" number="1"/><line number="2" hits="1"/></lines></class><class filename="src/a&amp;b.py"><lines><line number="1" hits="2"/></lines></class></classes></package></packages></coverage>';
  expect(coverageFor(parseCoverage(xml, "cobertura"), { "src/a&b.py": [1, 2] }).percent).toBe(100);
  expect(() =>
    parseCoverage('<!DOCTYPE x SYSTEM "file:///etc/passwd"><coverage/>', "cobertura"),
  ).toThrow();
  expect(() => parseCoverage("SF:a\nDA:nope,1\nend_of_record", "lcov")).toThrow();
});
test("diff hunks exclude deleted lines and track added line positions", () => {
  expect(
    changedLines("@@ -2,2 +2,3 @@\n-old\n+new\n+extra\n keep\n@@ -9 +10 @@\n-a\n+b\n"),
  ).toEqual([2, 3, 10]);
});
test("unborn checkout, staged plus unstaged changes and filenames with spaces", async () => {
  const cwd = await repo();
  await writeFile(join(cwd, "first file.ts"), "one\ntwo\n");
  const first = await gitSnapshot(cwd);
  expect(first.head).toBeNull();
  expect(first.files[0]).toMatchObject({ path: "first file.ts", kind: "untracked", lines: [1, 2] });
  git(cwd, "add", ".");
  git(
    cwd,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-qm",
    "base",
  );
  git(cwd, "checkout", "-qb", "TEST-123");
  await writeFile(join(cwd, "first file.ts"), "one\nchanged\n");
  git(cwd, "add", ".");
  await writeFile(join(cwd, "first file.ts"), "one\nchanged\nthree\n");
  const next = await gitSnapshot(cwd, "main");
  expect(next.files[0]).toMatchObject({ staged: true, unstaged: true, lines: [2, 3] });
});
test("committed ticket changes survive a clean working tree and base is a commit", async () => {
  const cwd = await repo();
  await writeFile(join(cwd, "a"), "old\n");
  git(cwd, "add", ".");
  git(
    cwd,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-qm",
    "base",
  );
  git(cwd, "checkout", "-qb", "TEST-1");
  await writeFile(join(cwd, "a"), "new\n");
  git(cwd, "add", ".");
  git(
    cwd,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-qm",
    "change",
  );
  const s = await gitSnapshot(cwd, "main");
  expect(s.files.map((f: { path: string }) => f.path)).toEqual(["a"]);
  expect(s.dirty).toBe(false);
  expect(s.base).toMatch(/^[a-f0-9]{40,64}$/);
});
test("coverage exclusions hide the report, never its neighbouring source; missing XML hits are refused", async () => {
  const cwd = await repo();
  await mkdir(join(cwd, "src"));
  await writeFile(join(cwd, "src/a.ts"), "before\n");
  await writeFile(join(cwd, "src/lcov.info"), "SF:src/a.ts\nDA:1,1\nend_of_record\n");
  const config = { report: "src/lcov.info", format: "lcov" };
  const { excluded, validationConfig } = await import("../scripts/validation.mjs");
  const s = await gitSnapshot(cwd, undefined, excluded(config));
  expect(s.files.map((f: { path: string }) => f.path)).toEqual(["src/a.ts"]);
  expect(() => validationConfig({ ...config, exclude: ["./"] })).toThrow();
  expect(() =>
    parseCoverage(
      '<coverage><class filename="a"><line number="1"/></class></coverage>',
      "cobertura",
    ),
  ).toThrow();
});

test("missing base keeps local evidence and Git pathspec-looking names are literal", async () => {
  const cwd = await repo();
  // Windows allows neither ":" nor "*" in a file name; brackets are a pathspec pattern too.
  const magic = process.platform === "win32" ? "[o]ther.ts" : ":(glob)*.ts";
  await writeFile(join(cwd, magic), "old\n");
  await writeFile(join(cwd, "other.ts"), "old\n");
  git(cwd, "add", ".");
  git(
    cwd,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-qm",
    "base",
  );
  await writeFile(join(cwd, magic), "new\n");
  await writeFile(join(cwd, "other.ts"), "old\nsecond\n");
  const s = await gitSnapshot(cwd, "not-fetched");
  expect(s.base).toBeNull();
  expect(s.baseError).toBeTruthy();
  expect(s.files.find((f: { path: string }) => f.path === magic).lines).toEqual([1]);
});

test("GitHub separates no PR, provider failure and missing approval; it preserves the published head", async () => {
  const { githubSnapshot } = await import("../scripts/workboard.mjs");
  const home = await mkdtemp(join(tmpdir(), "workboard-gh-"));
  dirs.push(home);
  const none = await githubSnapshot("/repo", "no-pr", home, null, async () => ({
    code: 1,
    err: "no pull requests found for branch",
    out: "",
  }));
  expect(none.state).toBe("none");
  const denied = await githubSnapshot("/repo", "no-auth", home, null, async () => ({
    code: 1,
    err: "authentication required",
    out: "",
  }));
  expect(denied.state).toBe("error");
  const loaded = await githubSnapshot("/repo", "pr", home, null, async () => ({
    code: 0,
    err: "",
    out: JSON.stringify({
      number: 7,
      url: "https://github.com/example/repo/pull/7",
      headRefOid: "a".repeat(40),
      baseRefName: "main",
      reviewDecision: "",
      statusCheckRollup: [{ name: "Tests", conclusion: "FAILURE" }],
    }),
  }));
  expect(loaded.approval).toBe("UNKNOWN");
  expect(loaded.head).toBe("a".repeat(40));
  expect(loaded.checks[0].state).toBe("FAILURE");
});

test("ticket scope shows changed linked repositories, then current checkout when none changed", async () => {
  const { configure, githubSnapshot, snapshot } = await import("../scripts/workboard.mjs");
  const { root } = await import("../scripts/git.mjs");
  const home = await mkdtemp(join(tmpdir(), "workboard-scope-"));
  dirs.push(home);
  const current = await root(await repo()),
    linked = await root(await repo());
  for (const cwd of [current, linked]) {
    await writeFile(join(cwd, "a.ts"), "old\n");
    git(cwd, "add", ".");
    git(
      cwd,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-qm",
      "base",
    );
    await githubSnapshot(cwd, "main", home, null, async () => ({
      code: 1,
      err: "no pull requests found",
      out: "",
    }));
  }
  await configure(current, { linked: [linked], ticket: "ABC-12" }, home);
  expect((await snapshot(current, home)).repos.map((r: { cwd: string }) => r.cwd)).toEqual([
    current,
  ]);
  await writeFile(join(linked, "a.ts"), "changed\n");
  const active = await snapshot(current, home);
  expect(active.repos.map((r: { cwd: string }) => r.cwd)).toEqual([linked]);
  expect(active.ticket).toBe("ABC-12");
  expect(active.bridge.state).toBe("offline");
});

test("a ticket environment folder shows its checkouts instead of failing as a non-repository", async () => {
  const { githubSnapshot, snapshot } = await import("../scripts/workboard.mjs");
  const { realpath } = await import("node:fs/promises");
  const home = await mkdtemp(join(tmpdir(), "workboard-env-home-"));
  const env = await realpath(await mkdtemp(join(tmpdir(), "workboard-env-")));
  dirs.push(home, env);
  await mkdir(join(env, ".claude"));
  await mkdir(join(env, "notes"));
  const repos = ["backend", "contract"].map((name) => join(env, name));
  for (const cwd of repos) {
    execFileSync("git", ["init", "-q", "-b", "feature/abc-7-disconnect", cwd]);
    await writeFile(join(cwd, "a.ts"), "old\n");
    git(cwd, "add", ".");
    git(
      cwd,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-qm",
      "base",
    );
    await githubSnapshot(cwd, "feature/abc-7-disconnect", home, null, async () => ({
      code: 1,
      err: "no pull requests found",
      out: "",
    }));
  }
  const clean = await snapshot(env, home);
  expect(clean.cwd).toBe(env);
  expect(clean.ticket).toBe("ABC-7");
  expect(clean.repos.map((r: { cwd: string }) => r.cwd)).toEqual(repos);
  await writeFile(join(repos[1], "a.ts"), "changed\n");
  const active = await snapshot(env, home);
  expect(
    active.repos.map((r: { cwd: string; files: unknown[] }) => [r.cwd, r.files.length]),
  ).toEqual([[repos[1], 1]]);
  await expect(snapshot(join(env, "notes"), home)).rejects.toThrow(/not a git repository/);
});

test("legacy gaps do not lower changed-line coverage; a baseline declared by an older configuration is accepted and its report stays out of the changes", async () => {
  const cwd = await repo();
  await writeFile(join(cwd, "a.ts"), "legacy\nold\n");
  git(cwd, "add", ".");
  git(
    cwd,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-qm",
    "base",
  );
  const revision = git(cwd, "rev-parse", "HEAD").trim();
  git(cwd, "checkout", "-qb", "ABC-12");
  await writeFile(join(cwd, "a.ts"), "legacy\nnew\n");
  await writeFile(join(cwd, "before.info"), "SF:a.ts\nDA:1,0\nDA:2,1\nend_of_record\n");
  const config = {
    report: "lcov.info",
    format: "lcov",
    baseline: { report: "before.info", revision },
  };
  await writeFile(join(cwd, "lcov.info"), "SF:a.ts\nDA:1,0\nDA:2,1\nend_of_record\n");
  const evidence = await readEvidence(cwd, config);
  expect(evidence.coverage.percent).toBe(100);
  expect(evidence.coverage.files[0].filePercent).toBe(50);
  expect(evidence.coverage.files.map((f: { path: string }) => f.path)).toEqual(["a.ts"]);
});

test("pytest-cov writing XML is detected from pytest's own option files", async () => {
  const { detectCoverage } = await import("../scripts/validation.mjs");
  const dir = await mkdtemp(join(tmpdir(), "workboard-detect-"));
  dirs.push(dir);
  expect(await detectCoverage(dir)).toBeNull();
  await writeFile(join(dir, "pytest.ini"), "[pytest]\naddopts = --cov=apps --cov-report=xml -q\n");
  expect(await detectCoverage(dir)).toEqual({ report: "coverage.xml", format: "cobertura" });
  await writeFile(
    join(dir, "pytest.ini"),
    "[pytest]\naddopts = --cov=apps\n[other]\nx = --cov-report=xml\n",
  );
  expect(await detectCoverage(dir)).toBeNull();
  await rm(join(dir, "pytest.ini"));
  await writeFile(
    join(dir, "pyproject.toml"),
    '[project]\nname = "x"\n\n[tool.pytest.ini_options]\naddopts = [\n  "--cov=src",\n  "--cov-report=xml:out/cov.xml",\n]\n',
  );
  expect((await detectCoverage(dir))?.report).toBe("out/cov.xml");
  await writeFile(
    join(dir, "pyproject.toml"),
    '[tool.pytest.ini_options]\naddopts = "--cov-report=xml:/tmp/abs.xml"\n',
  );
  expect(await detectCoverage(dir)).toBeNull();
});

test("Cobertura filenames resolve against their <source> directories inside the repository", async () => {
  const dir = await mkdtemp(join(tmpdir(), "workboard-sources-"));
  dirs.push(dir);
  await mkdir(join(dir, "apps", "assets"), { recursive: true });
  await mkdir(join(dir, "tests_app"), { recursive: true });
  await writeFile(join(dir, "apps", "assets", "models.py"), "");
  await writeFile(join(dir, "tests_app", "test_models.py"), "");
  const xml = (sources: string[], names: string[]) =>
    `<coverage><sources>${sources.map((s) => `<source>${s}</source>`).join("")}</sources><packages><package><classes>${names
      .map((n) => `<class filename="${n}"><lines><line number="1" hits="1"/></lines></class>`)
      .join("")}</classes></package></packages></coverage>`;
  const report = parseCoverage(
    xml([join(dir, "apps"), join(dir, "tests_app")], ["assets/models.py", "test_models.py"]),
    "cobertura",
    dir,
  );
  expect(Object.keys(report).sort()).toEqual(["apps/assets/models.py", "tests_app/test_models.py"]);
  // A source outside the repository is ignored; an absolute filename outside it is refused.
  expect(Object.keys(parseCoverage(xml(["/elsewhere"], ["a.py"]), "cobertura", dir))).toEqual([
    "a.py",
  ]);
  expect(() => parseCoverage(xml([], ["/elsewhere/a.py"]), "cobertura", dir)).toThrow(
    "Coverage path outside repository",
  );
});

test("changed files of a kind the report never measures do not block the total", () => {
  const report = parseCoverage("TN:\nSF:app/a.py\nDA:1,1\nDA:2,0\nend_of_record\n", "lcov");
  const result = coverageFor(report, {
    "app/a.py": [1],
    "fixtures/data.json": [3],
    "locale/es.po": [1],
    "conftest.py": [1],
  });
  expect(result.missing).toEqual(["conftest.py"]);
  expect(result.knownPercent).toBe(100);
  expect(result.percent).toBeNull();
});

test("a report older than a changed file is stale, with its time and the changes after it; a newer one is read", async () => {
  const { utimes } = await import("node:fs/promises");
  const cwd = await repo();
  await writeFile(join(cwd, "a.py"), "x = 1\n");
  git(cwd, "add", ".");
  git(
    cwd,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-qm",
    "base",
  );
  await writeFile(join(cwd, "a.py"), "x = 1\ny = 2\n");
  await writeFile(
    join(cwd, "coverage.xml"),
    '<coverage><packages><package><classes><class filename="a.py"><lines><line number="2" hits="1"/></lines></class></classes></package></packages></coverage>',
  );
  const old = new Date(Date.now() - 60_000);
  await utimes(join(cwd, "coverage.xml"), old, old);
  const config = { report: "coverage.xml", format: "cobertura", exclude: ["coverage.xml"] };
  const evidence = await readEvidence(cwd, config);
  expect(evidence.state).toBe("stale");
  expect(evidence.coverage.percent).toBe(100);
  const later = new Date(Date.now() + 60_000);
  await utimes(join(cwd, "coverage.xml"), later, later);
  expect((await readEvidence(cwd, config)).state).toBe("read");
  expect(await readEvidence(cwd, null)).toEqual({ state: "missing", coverage: null });
  expect((await readEvidence(cwd, { ...config, report: "nope.xml" })).state).toBe("missing");
  await writeFile(join(cwd, "coverage.xml"), "<not coverage");
  expect((await readEvidence(cwd, config)).state).toBe("error");
});

test("snapshot --share writes the same snapshot it prints; a failed write fails nothing", async () => {
  const { main } = await import("../scripts/workboard.mjs");
  const { readFile } = await import("node:fs/promises");
  const cwd = await repo();
  const home = await mkdtemp(join(tmpdir(), "workboard-share-home-"));
  dirs.push(home);
  const saved = process.env.WORKBOARD_HOME;
  process.env.WORKBOARD_HOME = home;
  try {
    const path = join(home, "shared.json");
    const value = await main(["snapshot", "--cwd", cwd, "--share", path]);
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual(value);
    await writeFile(join(home, "file"), "");
    const again = await main(["snapshot", "--cwd", cwd, "--share", join(home, "file", "shared.json")]);
    expect(again.version).toBe(1);
  } finally {
    if (saved === undefined) delete process.env.WORKBOARD_HOME;
    else process.env.WORKBOARD_HOME = saved;
  }
});
