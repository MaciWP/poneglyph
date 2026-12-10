#!/usr/bin/env bun
// Antigravity CLI (agy): the generated AGENTS.md, the core skills and the native hook group in
// ~/.gemini/config. The engine is shared with sync-freehand (lib/agents-md-host.ts).
import { AGY, runAgentsHostSync } from "./lib/agents-md-host";

if (import.meta.main) runAgentsHostSync(AGY);
