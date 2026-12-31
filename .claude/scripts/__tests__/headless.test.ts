import { describe, expect, it } from "bun:test";
import { ExpensiveModelRefused, resolveHeadlessModel } from "../lib/headless";
import { EXPENSIVE_MODEL_RE } from "../../hooks/lib/headless-models";

describe("resolveHeadlessModel (never an expensive tier by default)", () => {
  it("defaults to the mid tier", () => {
    expect(resolveHeadlessModel([]).model).toBe("claude-sonnet-5-6");
    expect(EXPENSIVE_MODEL_RE.test(resolveHeadlessModel([]).model)).toBe(false);
  });

  it("honours an explicit cheap --model", () => {
    const r = resolveHeadlessModel(["--model", "claude-haiku-5-5"]);
    expect(r).toEqual({ model: "claude-haiku-5-5", dryRun: false });
  });

  it("refuses Fable and Opus without --allow-expensive, by family not by dated id", () => {
    expect(() => resolveHeadlessModel(["--model", "claude-fable-5-1"])).toThrow(ExpensiveModelRefused);
    expect(() => resolveHeadlessModel(["--model", "claude-opus-5"])).toThrow(/never the default/);
    expect(() => resolveHeadlessModel(["--model", "opus"])).toThrow(ExpensiveModelRefused);
    expect(() => resolveHeadlessModel(["--model", "claude-fable-6"])).toThrow(ExpensiveModelRefused);
  });

  it("allows an expensive tier only with --allow-expensive, and reports dry-run", () => {
    const r = resolveHeadlessModel(["--model", "claude-fable-5-1", "--allow-expensive", "--dry-run"]);
    expect(r).toEqual({ model: "claude-fable-5-1", dryRun: true });
  });

  // The refusal once read only the space-separated form, so `--model=X` walked past it.
  it("reads the model written with an equals sign", () => {
    expect(() => resolveHeadlessModel(["--model=claude-opus-5"])).toThrow(ExpensiveModelRefused);
    expect(resolveHeadlessModel(["--model=claude-haiku-5-5"]).model).toBe("claude-haiku-5-5");
  });
});
