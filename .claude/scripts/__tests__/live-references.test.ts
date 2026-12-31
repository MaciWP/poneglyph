import { describe, expect, it, setDefaultTimeout } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { SPAWN_TEST_TIMEOUT_MS } from "../../hooks/__tests__/spawn-timeout";

setDefaultTimeout(SPAWN_TEST_TIMEOUT_MS);

// Nothing else stops the system from rotting: a component could
// be deleted and its name survive in live prose for weeks, telling the agent to read a file
// that is gone.
//
// Scope is deliberately narrow. A generic "every path in backticks must exist" sweep was
// tried first and produced 30+ hits that are NOT defects: test fixtures that name a missing
// file on purpose, host paths a reference pack documents for machines that are not this one
// (`.grok/config.toml`), and example paths inside prose. A CI gate that cries wolf is worse
// than no gate. What IS unambiguous is a retired name presented as live, so that is what
// this test locks. Add a name here whenever a component is removed.
const root = resolve(import.meta.dir, "..", "..", "..");

const RETIRED = [
  "post-compact.ts",
  "workspace-hint.ts",
  "anti-hallucination",
  "ultracode-audit",
  "workflows/flow-build.js",
  "token-trend",
  "meta-create",
  "meta-settings-cookbook",
  "lsp-operations",
  "knowledge-graph",
  // The feature lifecycle, its command, state helper and phase skills.
  "flow-lifecycle",
  "flow-state",
  "flow-contract",
  "auxiliary-skills-matrix",
  "skills/flow",
  "Skill(flow)",
  "plans/templates",
  "03-phase-questions",
  "flow-scope",
  "flow-plan",
  "flow-test-plan",
  "flow-build",
  "flow-review",
  "flow-retro",
  "choose-skills",
  "changes-explain",
  "orca-team",
  "orca-swarm",
  "sync-orca",
  "skill-routing",
  "rules/error-recovery",
  "graphify",
  "flow-build-review",
  "task-pipeline",
  ".claude/workflows",
  "Skill(troubleshooting)",
  "skills/troubleshooting",
  // The golden-prompt suite and its probes, and the validator of agents' claims.
  "evals/run.ts",
  "evals/compare.ts",
  "evals/field.ts",
  "evals/cases.jsonl",
  "probe-activation",
  "scripts/gate.ts",
  // Documents that copied their source or went stale.
  "system-inventory",
  "model-uplift-playbook",
  "playbook §4",
  "repository-migration",
  "test-policy",
  "docs/local-model",
  "docs/diagrams",
  "expert-role",
  // The mod that drew action buttons in the transcript.
  "plugins/dock",
  "mcp__dock__actions",
  "dock@poneglyph",
];

// A lessons row must keep naming what it is about, and tests name retired components on
// purpose: that is here.
const ALLOWED = /__tests__|lessons-learned\/(SKILL|references\/evidence)\.md$/;
// A sentence that says the thing is gone is documentation, not rot. Plans are written in Spanish too.
const RETIRED_NEARBY = /\b(cut|retired|removed|deleted|replaced by|no longer|gone|retirad[oa]s?|eliminad[oa]s?)\b/i;

function liveFiles(): string[] {
  return [...new Set(execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" }).split("\0"))]
    .filter((f) => /\.(md|ts|js|jsonl|json)$/.test(f) && !ALLOWED.test(f) && existsSync(join(root, f)));
}

// Word-boundary match, so a plan slug like `037-meta-create-harness` is not a mention of
// the `meta-create` skill.
function mentions(text: string, name: string): number[] {
  const re = new RegExp(`(^|[^\\w-])${name.replace(/[.()]/g, "\\$&")}($|[^\\w-])`, "g");
  return [...text.matchAll(re)].map((m) => m.index ?? 0);
}

describe("live files never present a retired component as current", () => {
  it("scans a real corpus", () => {
    expect(liveFiles().length).toBeGreaterThan(100);
  });

  it("names no retired component as current", () => {
    const hits: string[] = [];
    for (const f of liveFiles()) {
      const text = readFileSync(join(root, f), "utf8");
      for (const name of RETIRED) {
        for (const at of mentions(text, name)) {
          const around = text.slice(Math.max(0, at - 200), at + 200);
          if (!RETIRED_NEARBY.test(around)) hits.push(`${f} -> ${name}`);
        }
      }
    }
    expect([...new Set(hits)]).toEqual([]);
  });
});
