/** What the session's plan and quality signals come to, already counted: a reader draws it and
 *  decides nothing. A field is absent when there is nothing to say of it. */
export type WorkboardSummary = {
  /** Leaf tasks. `isStale`: open tasks, no turn running, nothing published for ten minutes. */
  plan?: { done: number; total: number; open: number; isStale: boolean };
  /** The pull request's checks. In doubt when they ran on a head that is not the local one:
   *  the tree has edits or an unpushed commit. */
  ci?: { passed: number; total: number; failed: number; isDoubtful: boolean };
  /** The figure of the repository's coverage.xml for the changed lines. In doubt when the changes are newer than the
   *  report or it does not measure all of them: nothing here runs the coverage to settle it. */
  coverage?: { percent: number; isDoubtful: boolean };
  /** The verdicts of the local checks run in the last hour: any failure wins, and `stale` is a
   *  pass on other code than the one on disk. */
  local?: "passed" | "failed" | "stale";
  /** gh failed where it should answer: not for a repository without a GitHub remote, nor for
   *  a machine without gh. */
  isGithubDown?: boolean;
};

export type WorkboardTask = {
  id: string;
  title: string;
  state: "pending" | "running" | "blocked" | "completed" | "failed";
  parent?: string;
};

export type WorkboardCheck = {
  title: string;
  state: "passed" | "failed";
  tool: string;
  at: number;
};

export type WorkboardPlan = {
  sessionId: string;
  ticket: string | null;
  tasks: WorkboardTask[];
  checks: WorkboardCheck[];
  /** Always null; kept for a reader that still names it. */
  failure: null;
  /** Increments when `replace: true` switches a non-empty plan to a disjoint non-empty plan. */
  planSwitchSeq: number;
  /** Increments when a non-empty plan transitions to all tasks completed. */
  planCompletedSeq: number;
  open: number;
  total: number;
};

export type WorkboardRestoreInput = {
  sessionId: string;
  ticket?: string | null;
  tasks: WorkboardTask[];
};

export type WorkboardRestoreResult = {
  restored: boolean;
  count: number;
  reason?: string;
};

export type Workboard = {
  /** This session's summary at `now` (`$.clock.now()`). Empty before a board exists. */
  summary: (input: { now: number }) => Promise<WorkboardSummary>;
  /** Full plan snapshot and transition counters. Pass `sessionId` to avoid stale state after `/clear`. */
  plan: (input?: { sessionId?: string }) => Promise<WorkboardPlan>;
  /** Restores a non-empty plan into a new session (e.g. right after `/clear`) without bumping `planSwitchSeq`. */
  restore: (input: WorkboardRestoreInput) => Promise<WorkboardRestoreResult>;
};

declare module "claude-code" {
  interface EngineInterface {
    workboard: Workboard;
  }
}
