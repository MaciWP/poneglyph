import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withoutGitEnv } from "../../scripts/check-config";
import { type CaseRuns, isReserved, judge, kindOf, luck, nameOf, previous, scored, unknownFlags, usage, wordsOf, wrap } from "../prove";

const root = mkdtempSync(join(tmpdir(), "prove-test-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const file = (path: string, text: string) => {
  const full = join(root, path);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, text);
  return full;
};
const runs = (scores: number[], error: string | null = null) => scores.map((score) => ({ score, error, graders: [] }));
const cases = (on: number[], off: number[], n = 3): CaseRuns[] => Array.from({ length: n }, (_, i) => ({ name: `c${i}`, on: runs(on), off: runs(off) }));

describe("judge", () => {
  test("a clear gain helps and a clear loss is worse", () => {
    expect(judge(cases([1, 1, 1], [0, 0, 0])).verdict).toBe("HELPS");
    expect(judge(cases([0, 0, 0], [1, 1, 1])).verdict).toBe("WORSE");
  });
  test("what already works without the piece is not needed", () => {
    expect(judge(cases([1, 1, 1], [1, 1, 1])).verdict).toBe("NOT NEEDED");
  });
  test("a small difference or a single case proves nothing", () => {
    expect(judge(cases([1, 0, 1], [1, 0, 0])).verdict).toBe("NOT PROVEN");
    expect(judge(cases([1, 1, 1], [0, 0, 0], 1)).verdict).toBe("NOT PROVEN");
  });
  test("a gain names the case that got worse", () => {
    const mixed = [...cases([1, 1, 1], [0, 0, 0], 4), { name: "near-miss", on: runs([0, 0, 0]), off: runs([1, 1, 1]) }];
    expect(judge(mixed)).toMatchObject({ verdict: "HELPS", why: expect.stringContaining("near-miss") });
  });
  test("a broken run or an empty arm gives no verdict", () => {
    expect(judge([{ name: "a", on: runs([1]), off: runs([0], "timed out after 300s") }]).verdict).toBe("INVALID");
    expect(judge([{ name: "a", on: runs([1]), off: [] }]).verdict).toBe("INVALID");
    expect(judge([]).verdict).toBe("INVALID");
  });
  test("against a previous version, no loss is SAME and keeps the shorter one", () => {
    const same = cases([1, 1, 1], [1, 1, 1], 4);
    expect(judge(same, { now: 900, before: 1800 })).toMatchObject({ verdict: "SAME", why: expect.stringContaining("keep the new one") });
    expect(judge(same, { now: 1800, before: 900 })).toMatchObject({ verdict: "SAME", why: expect.stringContaining("keep the previous one") });
    expect(judge(same, { now: 900, before: 900 })).toMatchObject({ verdict: "SAME", why: expect.stringContaining("keep the previous one") });
  });
  test("against a previous version, a loss that could be real is never SAME", () => {
    const oneDrop = [...cases([1, 1, 1], [1, 1, 1], 3), { name: "drop", on: runs([1, 1, 0]), off: runs([1, 1, 1]) }];
    expect(judge(oneDrop, { now: 900, before: 1800 })).toMatchObject({ verdict: "NOT PROVEN", why: expect.stringContaining("loss") });
    expect(judge(cases([0, 0, 0], [1, 1, 1]), { now: 900, before: 1800 }).verdict).toBe("WORSE");
  });
  test("the same results always give the same odds", () => {
    const c = [{ on: [1, 0, 1], off: [0, 0, 1] }];
    expect(luck(c)).toBe(luck(c));
  });
});

test("whether the skill loaded is shown but never scored", () => {
  const grader = (name: string, passed: boolean, weight = 1) => ({ name, passed, scored: true, weight });
  expect(scored({ score: 0.5, error: null, graders: [grader("result", false), grader("skill-loaded", true)] }).score).toBe(0);
  expect(scored({ score: 0, error: null, graders: [grader("a", true, 3), grader("b", false)] }).score).toBe(0.75);
});

test("what each side spends is averaged per run, and a run without a trace is left out", () => {
  const trace = (name: string, out: number) => file(name, `{"type":"system"}\n${JSON.stringify({ type: "result", result: "one two three", duration_ms: 2000, total_cost_usd: 0.5, usage: { input_tokens: 10, cache_creation_input_tokens: 20, cache_read_input_tokens: 30, output_tokens: out } })}\n`);
  const [a, b] = [trace("t1.jsonl", 100), trace("t2.jsonl", 300)];
  const run = (tracePath?: string) => ({ score: 1, error: null, graders: [], tracePath });
  expect(usage([run(a), run(b), run()])).toEqual({ input: 60, output: 200, seconds: 2, usd: 0.5, words: 3 });
  expect(usage([run()])).toBeNull();
});

test("the size of a piece counts what the model reads, not its tests", () => {
  file("skills/sized/SKILL.md", "one two");
  file("skills/sized/references/a.md", "three");
  file("skills/sized/__tests__/b.md", "four five six");
  expect(wordsOf(join(root, "skills/sized"))).toBe(3);
  expect(wordsOf(file("rules/sized.md", "a b c d"))).toBe(4);
});

describe("wrap", () => {
  test("a skill keeps its references and leaves its tests out", () => {
    file("skills/demo/SKILL.md", "---\nname: demo\n---\nx");
    file("skills/demo/references/a.md", "a");
    file("skills/demo/__tests__/a.test.ts", "");
    wrap(join(root, "skills/demo"), "demo", join(root, "out1"));
    expect(existsSync(join(root, "out1/skills/demo/references/a.md"))).toBe(true);
    expect(existsSync(join(root, "out1/skills/demo/__tests__"))).toBe(false);
  });
  test("a skill is only announced when asked, so its own activation can still be measured", () => {
    const skill = join(root, "skills/demo");
    file("skills/demo/SKILL.md", "---\nname: demo\n---\nx");
    wrap(skill, "demo", join(root, "quiet"));
    wrap(skill, "demo", join(root, "loaded"), true);
    expect(existsSync(join(root, "quiet/hooks/hooks.json"))).toBe(false);
    expect(readFileSync(join(root, "loaded/hooks/hooks.json"), "utf8")).toContain("Skill(prove:demo)");
  });
  test("a style is forced on once", () => {
    wrap(file("output-styles/s.md", "---\nname: S\nforce-for-plugin: false\n---\nbody"), "s", join(root, "out2"));
    const text = readFileSync(join(root, "out2/output-styles/s.md"), "utf8");
    expect(text.match(/force-for-plugin/g)).toHaveLength(1);
    expect(text).toContain("force-for-plugin: true");
  });
  test("a rule loads as text, without its frontmatter", () => {
    wrap(file("rules/r.md", "---\npaths: ['**/*.ts']\n---\nUse tabs."), "r", join(root, "out3"));
    expect(readFileSync(join(root, "out3/context.md"), "utf8")).toBe("Use tabs.");
  });
  test("code is refused with the right alternative", () => {
    expect(() => kindOf(file("hooks/h.ts", ""))).toThrow("claude plugin test");
  });
});

test("a mistyped or glued option is refused", () => {
  expect(unknownFlags(["x", "--runs", "3", "--model=claude-sonnet-5-5", "--load"])).toEqual([]);
  expect(unknownFlags(["x", "--laod", "--effort high --load"])).toEqual(["--laod", "--effort high --load"]);
});

test("names and reserved cases", () => {
  expect(nameOf("/x/CLAUDE.md")).toBe("claude");
  expect(isReserved("---\ntags: [reserved]\n---\nhi")).toBe(true);
  expect(isReserved("---\nruns: 3\n---\ntags: reserved")).toBe(false);
});

describe("previous", () => {
  // A tree instead of a commit: no identity needed and no hook runs.
  const git = (...args: string[]) => {
    const r = Bun.spawnSync(["git", "-C", join(root, "other"), ...args], { env: withoutGitEnv(process.env) });
    if (r.exitCode !== 0) throw new Error(r.stderr.toString());
    return r.stdout.toString().trim();
  };
  test("reads the old version from the repo of the piece, also through a link", async () => {
    const rule = file("other/.claude/rules/r.md", "old");
    git("init", "-q");
    git("add", ".");
    const tree = git("write-tree");
    writeFileSync(rule, "new");
    symlinkSync(join(root, "other/.claude/rules"), join(root, "linked"));
    for (const [i, piece] of [rule, join(root, "linked/r.md")].entries()) {
      const tmp = join(root, `tmp${i}`);
      mkdirSync(tmp);
      expect(readFileSync(await previous(piece, tree, tmp), "utf8")).toBe("old");
    }
  });
  test("a ref that does not exist says so", async () => {
    const tmp = join(root, "tmp-bad");
    mkdirSync(tmp);
    await expect(previous(join(root, "other/.claude/rules/r.md"), "nope", tmp)).rejects.toThrow("--against nope");
  });
});
