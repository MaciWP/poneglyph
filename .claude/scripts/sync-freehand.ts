#!/usr/bin/env bun
// Microsoft FreeHand: the generated AGENTS.md, the core skills, the shared commands and the
// native pre_bash hook in ~/.freehand. The engine is shared with sync-agy (lib/agents-md-host.ts).
import { FREEHAND, runAgentsHostSync } from "./lib/agents-md-host";

if (import.meta.main) runAgentsHostSync(FREEHAND);
