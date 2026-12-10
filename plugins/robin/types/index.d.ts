export type RobinStatus = {
  sessionId: string;
  streak: number;
  lost: boolean;
  lastVerdict: "ok" | "miss" | "wait" | "skip" | null;
  lastLang: "es" | "en" | "none" | null;
  lastPromptLang: "es" | "en" | "none" | null;
  lastWords: number;
  lastEn: number;
  lastEs: number;
  lastTurnId: string | null;
  updatedAt: number;
};

export type Robin = {
  /** Current session's canary and per-answer language verdict. Pass `sessionId` to avoid
   *  reading stale state immediately after `/clear` before Robin's next turn completes. */
  status: (input?: { sessionId?: string }) => Promise<RobinStatus>;
};

declare module "claude-code" {
  interface EngineInterface {
    robin: Robin;
  }
}
