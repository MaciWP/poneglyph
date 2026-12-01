/** What the session's plan and quality signals come to, already counted: a reader draws it and
 *  decides nothing. A field is absent when there is nothing to say of it. */
export type WorkboardSummary = {
  /** Leaf tasks. `isStale`: open tasks, no turn running, nothing published for ten minutes. */
  plan?: { done: number; total: number; open: number; isStale: boolean };
  /** The pull request's checks. In doubt when they ran on a head that is not the local one:
   *  the tree has edits or an unpushed commit. */
  ci?: { passed: number; total: number; failed: number; isDoubtful: boolean };
  /** The report's figure for the changed lines. In doubt when the changes are newer than the
   *  report or it does not measure all of them: nothing here runs the coverage to settle it. */
  coverage?: { percent: number; isDoubtful: boolean };
  /** The newest verdict of each local check run in the last hour: any failure wins. */
  local?: "passed" | "failed";
  /** gh failed where it should answer: not for a repository without a GitHub remote, nor for
   *  a machine without gh. */
  isGithubDown?: boolean;
};

export type Workboard = {
  /** This session's summary at `now` (`$.clock.now()`). Empty before a board exists. */
  summary: (input: { now: number }) => Promise<WorkboardSummary>;
};

declare module "claude-code" {
  interface EngineInterface {
    workboard: Workboard;
  }
}
