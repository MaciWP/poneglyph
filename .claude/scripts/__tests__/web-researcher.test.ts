import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { CHEAP_TIER, EXPENSIVE_MODEL_RE } from "../../hooks/lib/headless-models";
import { check } from "../check-config";
import { buildLaunchSpec, resolveRoleProfile } from "../lib/delegate-roles";
import { frontmatter } from "../lib/skill-metadata";

const REPO = join(import.meta.dir, "..", "..", "..");
// Secondary hosts where a real run searched and fetched with zero denials (harness-adapters.md §Model tiers).
const VERIFIED_WEB_HOSTS = ["codex"];

function resolveRolePath(): string {
  const canonical = join(REPO, ".claude", "skills", "delegate", "roles", "web-researcher.md");
  if (!existsSync(canonical)) {
    throw new Error(`web-researcher role not found at canonical path: ${canonical}`);
  }
  return canonical;
}

const FORBIDDEN_TOOLS = [
  "Bash",
  "Read",
  "Edit",
  "Write",
  "Grep",
  "Glob",
  "Agent",
  "Skill",
  "NotebookEdit",
];

describe("web-researcher role profile (Plan 047)", () => {
  const rolePath = resolveRolePath();
  const raw = readFileSync(rolePath, "utf8");
  const { fields, body } = frontmatter(raw);
  const schemaName = typeof fields.outputSchema === "string" ? fields.outputSchema : "";
  const schemaPath = join(dirname(rolePath), schemaName);

  it("satisfies Plan 049 role frontmatter contract and cheap-tier defaults", () => {
    expect(fields.name).toBe("web-researcher");
    expect(basename(rolePath, ".md")).toBe(String(fields.name));
    expect(typeof fields.description).toBe("string");
    expect((fields.description as string).length).toBeGreaterThan(40);
    expect(fields.harness).toBe("claude");
    expect(fields.model).toBe(CHEAP_TIER);
    expect(EXPENSIVE_MODEL_RE.test(String(fields.model))).toBe(false);
    expect(fields.effort).toBe("medium");
    expect(fields.readOnly).toBe(true);
    expect(fields.loadSettings).toBe(false);
    expect(fields.permissionMode).toBe("dontAsk");
    expect(fields.workspace).toBe("empty-tmp");
    expect(fields.transport).toBe("headless");
    expect(fields.trust).toBe("untrusted-web");
    expect(fields.outputSchema).toBe("web-researcher.schema.json");
    expect(typeof fields.maxBudgetUsd).toBe("number");
    expect(fields.maxBudgetUsd as number).toBeGreaterThan(0);
    expect(fields.maxBudgetUsd as number).toBeLessThanOrEqual(0.5);
    expect(typeof fields.timeoutSec).toBe("number");
    expect(Number.isInteger(fields.timeoutSec)).toBe(true);
    expect(fields.timeoutSec as number).toBeGreaterThan(0);
    expect(fields.timeoutSec as number).toBeLessThanOrEqual(180);
  });

  it("restricts tools strictly to WebSearch and WebFetch with no local, shell, or MCP access", () => {
    expect(Array.isArray(fields.tools)).toBe(true);
    const tools = fields.tools as string[];
    expect([...tools].sort()).toEqual(["WebFetch", "WebSearch"]);
    for (const forbidden of FORBIDDEN_TOOLS) {
      expect(tools).not.toContain(forbidden);
    }
    expect(tools.some((t) => t.startsWith("mcp__"))).toBe(false);
  });

  it("declares a cheap hostOverride only for secondary hosts a real web run verified", () => {
    const overrides = fields.hostOverrides as Record<string, unknown>;
    expect(overrides && typeof overrides === "object").toBe(true);
    expect(Object.keys(overrides).sort()).toEqual(VERIFIED_WEB_HOSTS);
    for (const host of VERIFIED_WEB_HOSTS) {
      expect(typeof overrides[host]).toBe("string");
      expect((overrides[host] as string).trim().length).toBeGreaterThan(0);
      // A `baseline` alias would run the host's configured (top) model.
      expect(overrides[host] as string).not.toMatch(/^(baseline|default)\b/);
      expect(EXPENSIVE_MODEL_RE.test(overrides[host] as string)).toBe(false);
    }
  });

  it("ships a strict sibling JSON schema for constrained decoding", () => {
    expect(existsSync(schemaPath)).toBe(true);
    const schema = JSON.parse(readFileSync(schemaPath, "utf8")) as Record<string, any>;
    expect(schema.$schema).toBeUndefined();
    expect(schema.type).toBe("object");
    expect(schema.additionalProperties).toBe(false);
    expect([...schema.required].sort()).toEqual([
      "answer",
      "counter_evidence",
      "gaps",
      "injection_flags",
      "sources",
    ]);
    expect(schema.properties.answer.type).toBe("string");
    expect(schema.properties.answer.maxLength).toBeLessThanOrEqual(2000);
    const sourceItem = schema.properties.sources.items;
    expect(sourceItem.type).toBe("object");
    expect(sourceItem.additionalProperties).toBe(false);
    expect([...sourceItem.required].sort()).toEqual([
      "claim",
      "confidence",
      "date",
      "quote",
      "tier",
      "url",
    ]);
    expect(sourceItem.properties.tier.enum).toEqual(["A", "B", "C", "D"]);
    expect(sourceItem.properties.confidence.enum).toEqual(["high", "medium", "low"]);
    expect(sourceItem.properties.quote.type).toEqual(["string", "null"]);
  });

  it("enforces untrusted-input, SSRF, memory-safety, rigor, and fallback-format rules in body", () => {
    expect(body).toContain("UNTRUSTED DATA");
    expect(body).toContain("injection_flags");
    expect(body).toContain("INJECTION-SUSPECTED");
    expect(body).toContain("10.0.0.0/8");
    expect(body).toContain("172.16.0.0/12");
    expect(body).toContain("192.168.0.0/16");
    expect(body).toContain("169.254.169.254");
    expect(body).toContain("fd00::/8");
    expect(body).toMatch(/localhost/i);
    expect(body).toMatch(/persistent memory/i);
    expect(body).toContain("research-rigor.md");
    for (const tier of ["`A`:", "`B`:", "`C`:", "`D`:"]) {
      expect(body).toContain(tier);
    }
    expect(body).toContain("EXCLUSION");
    expect(body).toContain("<= 8-10");
    expect(body).toContain("<= 25-word");
    expect(body).toContain("UNVERIFIED");
    expect(body).toMatch(/no house-style `ROBIN:`/i);
    for (const heading of ["## Answer", "## Sources", "## Counter-evidence", "## Gaps / Flags"]) {
      expect(body).toContain(heading);
    }
  });
});

describe("deep-research integration with web-researcher", () => {
  it("routes pure-web sweeps and finders to Skill(delegate) --role web-researcher", () => {
    const skill = readFileSync(join(REPO, ".claude", "skills", "deep-research", "SKILL.md"), "utf8");
    const escalation = readFileSync(
      join(REPO, ".claude", "skills", "deep-research", "references", "escalation.md"),
      "utf8",
    );
    expect(skill).toContain("Skill(delegate)");
    expect(skill).toContain("--role web-researcher");
    expect(skill).toContain("web-fetch");
    expect(escalation).toContain("Skill(delegate)");
    expect(escalation).toContain("--role web-researcher");
  });

  it("produces zero check-config errors on web-researcher and deep-research files", () => {
    const { report } = check(REPO);
    const relevantErrors = report.findings.filter(
      (f) =>
        f.severity === "error" &&
        (f.path.includes("web-researcher") || f.path.includes("deep-research")),
    );
    expect(relevantErrors).toEqual([]);
    // It scans the whole repository: over 5 s when the full suite runs alongside.
  }, 30_000);

  it("loads through delegate-roles and builds a restricted, schema-constrained Claude command", () => {
    const profile = resolveRoleProfile("web-researcher", REPO, REPO);
    const spec = buildLaunchSpec({
      role: profile,
      task: "Verify Bun test runner flags",
      cwd: REPO,
      workDir: "/tmp/empty",
      briefPath: "/tmp/brief.md",
      activeHost: "claude",
    });
    expect(spec.argv).toContain("--restricted");
    expect(spec.argv).toContain("--strict-mcp-config");
    expect(spec.argv).toContain("--json-schema");
    expect(spec.tools).toEqual(["WebSearch", "WebFetch"]);
    expect(profile.trust).toBe("untrusted-web");
  });
});
