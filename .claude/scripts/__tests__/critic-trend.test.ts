import { describe, expect, it } from "bun:test";
import { isFollowUp, type TrendRun, trendRun, weekOf, weekRows } from "../critic-trend";

const line = (o: object) => JSON.stringify(o);
const transcript = (brief: string, reply: string, model = "claude-opus-5-5") => [
  line({ type: "user", timestamp: "2026-11-25T10:00:00Z", message: { content: brief } }),
  line({ type: "assistant", timestamp: "2026-11-25T10:05:00Z", message: { id: "m1", model, usage: { input_tokens: 0, cache_creation_input_tokens: 1000, cache_read_input_tokens: 0, output_tokens: 100 }, content: [{ type: "tool_use", id: "t1" }, { type: "tool_use", id: "t2" }] } }),
  line({ type: "assistant", timestamp: "2026-11-25T10:09:00Z", message: { id: "m2", model, usage: { output_tokens: 10 }, content: [{ type: "text", text: reply }] } }),
  line({ type: "assistant", message: { id: "m3", model: "<synthetic>", content: [{ type: "text", text: "" }] } }),
];

describe("trendRun", () => {
  it("reads mode, PRIOR, artefact, verdict, severities and calls, ignoring synthetic messages", () => {
    const r = trendRun(transcript("MODE: feature\nGOAL: x\nARTEFACT: a.ts, src/b.ts (untracked)\nPRIOR: feature-1a2b3c4", "REVIEW-ID: feature-1a2b3c4\nVERDICT: REVISE\nH1 [major] [correctness] a\nH2 [blocker] [safety] b\nH3 [minor] [style] c\n  H1 [major] [correctness] a restated"), "s1")!;
    expect(r).toMatchObject({ session: "s1", mode: "feature", prior: true, artefact: ["a.ts", "src/b.ts"], verdict: "REVISE", severe: 2, minor: 1, calls: 2 });
    expect(r.tEnd - r.t).toBe(9 * 60_000);
    expect(r.cost).toBeGreaterThan(0);
  });
  it("leaves verdict null for a run still going or cut short, and ignores a VERDICT mid-line", () => {
    expect(trendRun(transcript("MODE: plan\nGOAL: x\nARTEFACT: p.md", "Reading the plan; VERDICT: BLOCK later."), "s1")!.verdict).toBeNull();
  });
});

const run = (t: string, o: Partial<TrendRun> = {}): TrendRun => ({ t: Date.parse(t), tEnd: Date.parse(t) + 600_000, session: "s1", cost: 1, calls: 20, mode: "feature", prior: false, artefact: ["a.ts"], verdict: "REVISE", severe: 2, minor: 1, ...o });

describe("isFollowUp", () => {
  const first = run("2026-11-24T10:00:00Z");
  it("counts a PRIOR run, or the same session, mode and artefact within 45 minutes of the earlier end", () => {
    expect(isFollowUp(run("2026-11-24T12:00:00Z", { prior: true }), [first])).toBe(true);
    expect(isFollowUp(run("2026-11-24T10:50:00Z"), [first])).toBe(true);
  });
  it("keeps apart the first review, another session, mode or artefact, and a gap of 45 minutes or more", () => {
    expect(isFollowUp(first, [first])).toBe(false);
    expect(isFollowUp(run("2026-11-24T10:20:00Z", { session: "s2" }), [first])).toBe(false);
    expect(isFollowUp(run("2026-11-24T10:20:00Z", { mode: "plan" }), [first])).toBe(false);
    expect(isFollowUp(run("2026-11-24T10:20:00Z", { artefact: ["b.ts"] }), [first])).toBe(false);
    expect(isFollowUp(run("2026-11-24T10:55:00Z"), [first])).toBe(false);
  });
});

describe("weekRows", () => {
  it("groups by ISO week, prices each blocker or major and counts runs cut with no verdict apart", () => {
    const rows = weekRows([run("2026-11-24T10:00:00Z"), run("2026-11-24T10:20:00Z", { prior: true, calls: 50 }), run("2026-11-25T09:00:00Z", { verdict: null, cost: 2 }), run("2026-12-01T09:00:00Z", { verdict: null })], null);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ week: "2026-11-23", reviews: 2, usdPerReview: "1.00", usdPerSevere: "0.50", overBudget: "50 %", followUps: "50 %", withPrior: "1/1", cut: "1 / 2.0" });
  });
  it("keeps one mode apart", () => {
    expect(weekRows([run("2026-11-24T10:00:00Z", { mode: "plan" })], "feature")).toEqual([]);
  });
});

describe("weekOf", () => {
  it("returns the ISO Monday in UTC", () => {
    expect(weekOf(Date.parse("2026-11-29T23:00:00Z"))).toBe("2026-11-23");
    expect(weekOf(Date.parse("2026-11-30T00:00:00Z"))).toBe("2026-11-30");
  });
});
