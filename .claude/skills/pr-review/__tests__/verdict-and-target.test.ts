import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const skill = resolve(import.meta.dir, "..");
const read = (...parts: string[]) => readFileSync(join(skill, ...parts), "utf8").replace(/\r\n/g, "\n");
const body = read("SKILL.md");
const section = (title: string) => body.split(`\n## ${title}\n`)[1]?.split("\n## ")[0] ?? "";
const verdictFor = (situation: RegExp) => section("Verdict").split("\n").filter((l) => l.startsWith("|") && situation.test(l)).map((l) => l.split("|")[2].trim());

// A review once approved, with 89 and 94 out of 100, a change that deleted user files without a
// backup, because the verdict counted findings instead of their consequences.
describe("the verdict follows the consequence", () => {
  it("data loss and security holes are never ready, however rare", () => {
    expect(verdictFor(/lose user data.*security hole.*however rare/)).toEqual(["Not ready"]);
  });

  it("an unmet criterion or a check the change turns red is not ready", () => {
    expect(verdictFor(/unmet criterion.*turns red/)).toEqual(["Not ready"]);
  });

  it("a required check that could not run is never reported as ready", () => {
    expect(verdictFor(/could not run/)).toEqual(["No blocker found, pending that step"]);
  });

  it("gives no score", () => {
    expect(body).not.toMatch(/\/\s*100\b/);
  });
});

// The old gather step diffed HEAD even when the target was a PR or another branch.
describe("the diff is taken against the resolved target", () => {
  it("compares with the merge base and uses no bare ..HEAD range", () => {
    expect(body).toMatch(/with the merge base, never the base tip/);
    expect(body).not.toMatch(/\.\.\.?HEAD\b/);
  });
});

describe("limits that protect the user", () => {
  it("never submits a review on GitHub", () => {
    expect(section("Comments on someone else's PR")).toMatch(/pending review, also when nobody mentioned comments[\s\S]*never submit it[\s\S]*Only in the chat[\s\S]*is theirs/);
  });

  it("does not run a stranger's code on the user's machine", () => {
    expect(section("Running it")).toMatch(/stranger or a fork does not run on the user's machine/);
  });
});
