import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "log-pose-v3-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const write = (name: string, rows: object[]) => writeFileSync(join(dir, name), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
const labels = { difficulty: "normal", uncertainty: "clear", continuity: "new" };
const gold = (id: string, skills: string[]) => ({ id, ...labels, skills, process: [], fixes: [], changedCourse: false });
const answer = (id: string, skills: string[]) => ({ id, outcome: "ok", ms: 1000, labels, skills: skills.map((name) => ({ name })), fixes: [], input: 10, read: 0, output: 10 });

describe("log-pose-v3-score", () => {
  it("leaves a case whose gold names a retired skill out of the skill metrics, not out of effort", () => {
    mkdirSync(join(dir, "arms"));
    write("sample.jsonl", ["live", "stale"].map((id) => ({ id, text: "x", split: "test", facts: {} })));
    write("judge-opus.jsonl", [gold("live", ["pr-review"]), gold("stale", ["skill-that-is-gone"])]);
    write("arms/s-v2-1.jsonl", [answer("live", ["pr-review"]), { ...answer("stale", ["handoff"]), labels: { ...labels, difficulty: "easy" } }]);
    const out = join(dir, "report.json");
    const proc = Bun.spawnSync([process.execPath, join(import.meta.dir, "..", "log-pose-v3-score.ts"), "--json", out], { env: { ...process.env, LOG_POSE_V3_DIR: dir } });
    expect(proc.stderr.toString()).toBe("");
    const report = JSON.parse(readFileSync(out, "utf8"));
    const metrics = report.arms["s-v2"].metrics;
    expect(report.staleSkills).toBe(1);
    expect(metrics["hit@3"].v).toBe(1);
    expect(metrics["skills P"].v).toBe(1);
    expect(metrics["skills R"].v).toBe(1);
    expect(metrics["skills P"].ci).toEqual([1, 1]);
    expect(metrics["skills F1"].ci).toEqual([1, 1]);
    expect(metrics.effort.v).toBe(0.5); // the stale case still counts, and its effort is wrong
    expect(report.arms["s-v2"].labelled).toBe(2);
  });
});
