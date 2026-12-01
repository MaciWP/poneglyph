import { expect, test } from "bun:test";
import { prose as logPose } from "../../../plugins/log-pose/hooks/core.ts";
import { prose as robin } from "../../../plugins/robin/hooks/core.ts";

// A mod cannot import another, so robin and log-pose each carry a copy of `prose()`.
test("the two copies of prose() are the same code", () => {
  expect(logPose.toString()).toBe(robin.toString());
});

test("and agree on fences, nested fences and an open fence", () => {
  const lines = ["a", "```ts", "x", "~~~", "y", "```", "b", "````", "```", "c"];
  expect(logPose(lines)).toEqual(robin(lines));
  expect(robin(lines)).toEqual([true, false, false, false, false, false, true, false, false, false]);
});
