import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withoutGitEnv } from "../../scripts/check-config";
import { type CaseRuns, badOptions, failures, fieldsOf, judge, kindOf, luck, nameOf, notGranted, previous, scored, today, usage, wordsOf, wrap } from "../prove";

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

test("failures keeps the whole reply and the reason of each failed check, on both sides", () => {
  const long = `${"x".repeat(2000)} the end`;
  const tracePath = file("trace.jsonl", `${JSON.stringify({ type: "result", result: long })}\n`);
  const check = (name: string, passed: boolean, scored = true) => ({ name, passed, scored, weight: 1, explanation: `about ${name}` });
  const ok = { score: 1, error: null, graders: [check("fine", true)], tracePath };
  const bad = { score: 0.5, error: null, graders: [check("fine", true), check("brief", false), check("skill-loaded", false, false)], tracePath };
  const text = failures([{ name: "a", on: [ok, bad], off: [bad] }], ["with", "before"]);
  expect(text.match(/^## .*/gm)).toEqual(["## a, with, run 2", "## a, before, run 1"]);
  expect(text).toContain("- brief: about brief");
  expect(text).not.toMatch(/about (fine|skill-loaded)/);
  expect(text).toContain("the end");
  expect(failures([{ name: "a", on: [ok], off: [{ score: 0, error: "timed out", graders: [] }] }], ["with", "before"])).toContain("run broke: timed out");
  expect(failures([{ name: "a", on: [ok], off: [ok] }], ["with", "before"])).toBe("");
  expect(failures([{ name: "a", on: [ok, bad], off: [bad] }], ["with", "before"], true).match(/^## .*/gm)).toEqual(["## a, with, run 1"]);
});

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
  test("two versions that both fail everything are not SAME: the cases say nothing", () => {
    expect(judge(cases([0, 0, 0], [0, 0, 0], 4), { now: 900, before: 1800 }).verdict).toBe("NOT PROVEN");
  });
  test("a case that got worse is never hidden by the others", () => {
    const drop = { name: "drop", on: runs([0, 0, 0]), off: runs([1, 1, 1]) };
    const gain = { name: "gain", on: runs([1, 1, 1]), off: runs([0, 0, 0]) };
    for (const rest of [[gain], cases([1, 1, 1], [1, 1, 1], 9)]) {
      expect(judge([drop, ...rest], { now: 900, before: 1800 })).toMatchObject({ verdict: "NOT PROVEN", why: expect.stringContaining("drop") });
    }
  });
  test("a small loss in every run of a case is not SAME", () => {
    const steady = { name: "steady", on: runs([0.67, 0.67, 0.67]), off: runs([1, 1, 1]) };
    expect(judge([...cases([1, 1, 1], [1, 1, 1], 3), steady], { now: 900, before: 1800 })).toMatchObject({ verdict: "NOT PROVEN", why: expect.stringContaining("steady") });
  });
  test("few right answers are not the same as none", () => {
    expect(judge([...cases([0, 0, 0], [0, 0, 0], 19), ...cases([1, 1, 1], [1, 1, 1], 1)], { now: 900, before: 1800 }).verdict).toBe("SAME");
  });
  test("a skill that never loaded gives no verdict, on either version", () => {
    const loaded = (score: number, passed: boolean) => ({ score, error: null, graders: [{ name: "skill-loaded", passed, scored: false, weight: 1 }] });
    const [yes, no] = [[loaded(1, true)], [loaded(1, false)]];
    const [good, bad] = [Array(3).fill(loaded(1, false)), Array(3).fill(loaded(0, false))];
    // A gain in cases where it never loaded is not its doing, even if it loaded in another one.
    expect(judge([{ name: "a", on: good, off: bad }, { name: "b", on: good, off: bad }, { name: "near-miss", on: yes, off: yes }]).verdict).toBe("INVALID");
    // Two versions can differ in whether they load: that gain and that loss are real.
    const fires = Array(3).fill(loaded(1, true));
    expect(judge([{ name: "a", on: fires, off: bad }, { name: "b", on: fires, off: bad }], { now: 900, before: 1800 }).verdict).toBe("HELPS");
    expect(judge([{ name: "a", on: bad, off: fires }, { name: "b", on: bad, off: fires }], { now: 900, before: 1800 }).verdict).toBe("WORSE");
    expect(judge([{ name: "a", on: no, off: runs([1]) }]).verdict).toBe("INVALID");
    expect(judge([{ name: "a", on: yes, off: no }], { now: 900, before: 1800 }).verdict).toBe("INVALID");
    // Without the piece there is nothing to load, and a near miss may rightly leave it unloaded.
    expect(judge([{ name: "a", on: yes, off: no }, { name: "near-miss", on: no, off: no }]).verdict).toBe("NOT NEEDED");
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

test("a case that only checks whether the skill loaded has no score", () => {
  expect(scored({ score: 1, error: null, graders: [{ name: "skill-loaded", passed: true, scored: true, weight: 1 }] }).error).toContain("no check");
});

test("a run the judge skipped for cost makes the trial invalid, not failed", () => {
  const skipped = scored({ score: 0, error: null, graders: [], skippedPaidGraders: true });
  expect(judge([{ name: "a", on: runs([1]), off: [skipped] }]).verdict).toBe("INVALID");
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
  test("a skill compared under another name takes that name, and its source is not touched", () => {
    wrap(join(root, "skills/demo"), "other", join(root, "renamed"));
    expect(readFileSync(join(root, "renamed/skills/other/SKILL.md"), "utf8")).toContain("name: other");
    expect(readFileSync(join(root, "skills/demo/SKILL.md"), "utf8")).toContain("name: demo");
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

test("an option that would run something else than asked is refused", () => {
  expect(badOptions(["x", "--runs", "3", "--model=claude-sonnet-5-5", "--against", "HEAD", "--load"])).toEqual([]);
  expect(badOptions(["x", "--laod", "--effort high --load"])).toEqual(["--laod: unknown", "--effort high --load: unknown"]);
  expect(badOptions(["x", "-dry-run", "--allow-tools", "Edit,", "Bash"])).toEqual(["-dry-run: unknown", "Bash: unknown"]);
  expect(badOptions(["x", "--max-cost", "--load", "--model=", "--against"])).toEqual(["--max-cost: no value", "--model=: no value", "--against: no value"]);
  expect(badOptions(["x", "--baseline", "--against", "HEAD"])).toEqual(["--baseline with --against: choose one"]);
});

test("a case that needs files or tools nobody granted is refused before it runs", () => {
  const dir = join(root, "granted");
  file("granted/plain/prompt.md", "---\nallowed_tools: [Read, Skill]\n---\nhi");
  file("granted/files/prompt.md", "---\nallowed_tools: [Read]\n---\nhi");
  file("granted/files/case.yaml", "name: files\ncontext:\n  scaffold_script: fixture.sh\n");
  file("granted/edits/prompt.md", "---\nallowed_tools:\n  - Read\n  - Edit\n  - Bash\n---\nhi");
  expect(notGranted(dir, ["plain"], false, [])).toEqual([]);
  expect(notGranted(dir, ["plain", "files"], false, [])).toEqual(["--scaffold (files)"]);
  expect(notGranted(dir, ["edits"], false, ["Bash(npm test *)"])).toEqual(["--allow-tools Edit (edits)"]);
  expect(notGranted(dir, ["files", "edits"], true, ["Edit", "Bash"])).toEqual([]);
});

test("names", () => {
  expect(nameOf("/x/CLAUDE.md")).toBe("claude");
});

test("the fields of a case come from both of its files, and prompt.md wins", () => {
  let n = 0;
  const fields = (prompt: string, yaml?: string) => {
    const dir = `fields/${n++}`;
    file(`${dir}/prompt.md`, prompt);
    if (yaml) file(`${dir}/case.yaml`, yaml);
    return fieldsOf(join(root, dir));
  };
  for (const tags of ["tags: [reserved]", "tags:\n  - slow\n  - reserved", "tags: slow, reserved"]) expect(fields(`---\n${tags}\n---\nhi`).tags).toContain("reserved");
  expect(fields("---\ntags: [slow]\ndescription: reserved\n---\ntags: reserved").tags).toEqual(["slow"]);
  expect(fields("hi", "tags: [reserved]\nexecution:\n  allowed_tools: [Edit]\ncontext:\n  scaffold_script: a.sh\n")).toEqual({ tags: ["reserved"], tools: ["Edit"], scaffold: true });
  expect(fields('---\nallowed_tools: ""\n---\nhi', "description: |\n  scaffold_script: x\nexecution:\n  allowed_tools: [Edit]\ncontext:\n  scaffold_script:\n")).toEqual({ tags: [], tools: [], scaffold: false });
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

describe("judge does not conclude more than the runs show", () => {
  const loaded = (scores: number[], fired: boolean) => scores.map((score) => ({ score, error: null, graders: [{ name: "skill-loaded", passed: fired, scored: false, weight: 1 }] }));
  const shorter = { now: 100, before: 200 };

  test("one run per side never shows that two versions are equal", () => {
    expect(judge([{ name: "a", on: runs([0.92]), off: runs([1]) }], shorter)).toMatchObject({ verdict: "NOT PROVEN", why: expect.stringContaining("one run") });
  });

  test("a loss is not blamed on a skill that neither version loaded", () => {
    const never = ["a", "b", "c"].map((name) => ({ name, on: loaded([0, 0, 0], false), off: loaded([1, 1, 1], false) }));
    expect(judge(never, shorter).verdict).toBe("INVALID");
  });

  test("one load among many wins does not make the skill the cause", () => {
    const wins = [true, false, false, false, false, false].map((fired, i) => ({ name: `c${i}`, on: loaded([1], fired), off: loaded([0], false) }));
    expect(judge(wins).verdict).toBe("INVALID");
    expect(judge(wins.map((c, i) => (i < 3 ? { ...c, on: loaded([1], true) } : c))).verdict).toBe("HELPS");
  });

  test("--baseline names the one case that fails", () => {
    expect(today([...cases([1], [], 19), { name: "the-one", on: runs([0]), off: [] }])).toContain("the-one");
    expect(today(cases([1], [], 20))).toContain("It already works");
  });

  test("NOT NEEDED names the case that fails without the piece", () => {
    const one = [...cases([1], [1], 19), { name: "the-one", on: runs([1]), off: runs([0]) }];
    expect(judge(one)).toMatchObject({ verdict: "NOT NEEDED", why: expect.stringContaining("the-one") });
  });

  test("a run without any check that counts has no score", () => {
    expect(scored({ score: 1, error: null, graders: [] }).error).toContain("no check");
    expect(scored({ score: 1, error: null, graders: [{ name: "a", passed: true, scored: true, weight: 0 }] }).error).toContain("no check");
  });
});
