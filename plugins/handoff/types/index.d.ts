/** What the mod remembers of the running session, left for the copy a reload loads. Private:
 *  `Memory` in hooks/register.ts gives its shape. */
export type HandoffMemory = Record<string, unknown>;

declare module "claude-code" {
  interface PluginState {
    handoff: { memory: HandoffMemory | null };
  }
}
