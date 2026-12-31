import { expect, test } from "bun:test";
import { changedLines, coverageFor, emptyReading, isCiDue, parseCoverage, parsePr, parseStatus, prFailure, signalsOf, type Pr } from "../hooks/signals.ts";

const status = (...rows: string[]) => ["# branch.oid abc", "# branch.head main", ...rows, ""].join("\0");

test("the status gives branch, commit, edits and new files, a rename's old path aside", () => {
  expect(parseStatus(status())).toEqual({ head: "abc", branch: "main", isDirty: false, untracked: [] });
  expect(parseStatus(status("2 R. N... 100644 100644 100644 a a R100 new name.ts", "? old.ts", "? src/a b.ts"))).toEqual({
    head: "abc",
    branch: "main",
    isDirty: true,
    untracked: ["src/a b.ts"],
  });
});

const rollup = (states: object[], head = "abc") => parsePr(JSON.stringify({ headRefOid: head, baseRefName: "dev", statusCheckRollup: states }));
const at = { branch: "main", head: "abc", at: 0 };
const of = (pr: Pr, git = parseStatus(status())) => signalsOf({ ...emptyReading(), git, pr, prOf: at });

test("CI counts the pull request's checks, in doubt over edits or another commit, and leaves with its branch", () => {
  const pr = rollup([{ status: "COMPLETED", conclusion: "SUCCESS" }, { conclusion: "SKIPPED" }, { status: "IN_PROGRESS", conclusion: "" }, { state: "FAILURE" }]);
  expect(of(pr).ci).toEqual({ passed: 2, total: 4, failed: 1, isDoubtful: false });
  expect(of(pr, parseStatus(status("? x.ts"))).ci?.isDoubtful).toBe(true);
  expect(of(rollup([{ state: "SUCCESS" }], "older")).ci?.isDoubtful).toBe(true);
  expect(of(pr, { ...parseStatus(status()), branch: "other" })).toEqual({});
  expect(of(rollup([])).ci).toBeUndefined();
  expect(() => parsePr("{}")).toThrow("Invalid GitHub response");
});

test("gh failing where it should answer is an outage; no pull request, no GitHub remote or no gh is no data", () => {
  const down = (error: string) => of(prFailure(error)).isGithubDown;
  for (const e of ["authentication required", "HTTP 502", "Could not resolve to a Repository", "process.run failed: timeout"]) expect(down(e)).toBe(true);
  for (const e of ['no pull requests found for branch "x"', "no git remotes found", "none of the git remotes configured for this repository point to a known GitHub host", "spawn gh ENOENT", "could not determine current branch: git: not on any branch"])
    expect(down(e)).toBeUndefined();
});

test("checks still running are asked again each minute until fifteen after the last turn", () => {
  const r = { ...emptyReading(), pr: rollup([{ status: "QUEUED" }]), prOf: at };
  expect([isCiDue(r, 59_000, 0), isCiDue(r, 60_000, 0), isCiDue(r, 15 * 60_000, 0)]).toEqual([false, true, false]);
  expect(isCiDue({ ...r, pr: rollup([{ state: "SUCCESS" }]) }, 60_000, 0)).toBe(false);
});

test("changed lines come from the added side of each hunk; deleted files and content that looks like a header do not count", () => {
  const diff = [
    "diff --git a/src/a b.py b/src/a b.py",
    "--- a/src/a b.py\t",
    "+++ b/src/a b.py\t",
    "@@ -1 +1,2 @@ def f():",
    "-x",
    "+y",
    "+++ b/fake.py",
    "@@ -9,2 +10,0 @@",
    "-gone",
    "-gone",
    "@@ -20,0 +19 @@",
    "+z",
    "diff --git a/dead.py b/dead.py",
    "--- a/dead.py",
    "+++ /dev/null",
    "@@ -1 +0,0 @@",
    "-x",
  ].join("\n");
  expect(changedLines(diff)).toEqual({ "src/a b.py": [1, 2, 19] });
});

const xml = (source: string, classes: string) => `<?xml version="1.0"?><coverage><sources>${source}</sources><packages>${classes}</packages></coverage>`;
const cls = (name: string, ...lines: [number, number][]) => `<class filename="${name}"><lines>${lines.map(([n, h]) => `<line number="${n}" hits="${h}"/>`).join("")}</lines></class>`;

test("Cobertura files resolve against their <source> inside the repository, and repeated lines keep their best count", () => {
  const files = (source: string, name = "a&amp;b.py", ...tracked: string[]) => Object.keys(parseCoverage(xml(source, cls(name, [1, 1])), "/repo", new Set(tracked)));
  expect(files("<source>/repo/src</source>")).toEqual(["src/a&b.py"]);
  expect(files("<source>/repo</source>")).toEqual(["a&b.py"]);
  expect(files("<source>src</source>")).toEqual(["src/a&b.py"]);
  expect(files("<source>.</source>")).toEqual(["a&b.py"]);
  // A report written elsewhere (CI, another Windows drive) keeps its names.
  expect(files("<source>/ci/build</source>")).toEqual(["a&b.py"]);
  expect(files("<source>D:\\ci</source>", "src\\a.py")).toEqual(["src/a.py"]);
  expect(files("", "/repo/src/a.py")).toEqual(["src/a.py"]);
  // Of several, the first that holds the file; the first of all when none does.
  const two = "<source>/repo/apps</source><source>/repo/tests</source>";
  expect(files(two, "x.py", "tests/x.py")).toEqual(["tests/x.py"]);
  expect(files(two, "x.py", "tests/x.py", "apps/x.py")).toEqual(["apps/x.py"]);
  expect(files(two, "x.py")).toEqual(["apps/x.py"]);
  const twice = parseCoverage(xml("", cls("a.py", [1, 0], [2, 0]) + cls("a.py", [1, 3])), "/repo", new Set());
  expect({ ...twice["a.py"] }).toEqual({ 1: 3, 2: 0 });
  expect(() => parseCoverage(xml("", '<class filename="a.py"><line number="1"/></class>'), "/repo", new Set())).toThrow("Invalid coverage line");
  expect(() => parseCoverage("<html>", "/repo", new Set())).toThrow("Invalid Cobertura XML");
  expect(() => parseCoverage("<!DOCTYPE x><coverage></coverage>", "/repo", new Set())).toThrow("Invalid Cobertura XML");
});

test("coverage is that of the changed lines, in doubt when a measured kind of file is missing or the report is old", () => {
  const report = parseCoverage(xml("", cls("a.py", [1, 1], [2, 0], [3, 1], [9, 0]) + cls("new.py", [1, 1], [2, 1])), "/repo", new Set());
  // Line 4 is not executable; line 9 did not change.
  expect(coverageFor(report, { "a.py": [1, 2, 3, 4] }, [], false)).toEqual({ percent: 67, isDoubtful: false });
  expect(coverageFor(report, { "a.py": [1, 2, 3] }, [], true)).toEqual({ percent: 67, isDoubtful: true });
  expect(coverageFor(report, { "a.py": [1, 2, 3], "b.py": [1] }, [], false)?.isDoubtful).toBe(true);
  // A new file counts whole; one the report never saw is missing, of another kind it is not.
  expect(coverageFor(report, { "a.py": [2] }, ["new.py", "notes.md"], false)).toEqual({ percent: 67, isDoubtful: false });
  expect(coverageFor(report, { "a.py": [2] }, ["other.py"], false)?.isDoubtful).toBe(true);
  expect(coverageFor(report, { "a.py": [4] }, [], false)).toBeUndefined();
});
