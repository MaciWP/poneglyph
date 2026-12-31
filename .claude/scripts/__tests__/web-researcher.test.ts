import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CHEAP_TIER, EXPENSIVE_MODEL_RE } from "../../hooks/lib/headless-models";
import { buildLaunchSpec, resolveRoleProfile } from "../lib/delegate-roles";
import { frontmatter } from "../lib/skill-metadata";

const REPO = join(import.meta.dir, "..", "..", "..");
// Secondary hosts where a real run searched and fetched with zero denials (harness-adapters.md §Model tiers).
const VERIFIED_WEB_HOSTS = ["codex"];

describe("web-researcher role profile", () => {
  const rolePath = join(REPO, ".claude", "skills", "delegate", "roles", "web-researcher.md");
  const raw = readFileSync(rolePath, "utf8");
  const { fields, body } = frontmatter(raw);
  const schemaName = typeof fields.outputSchema === "string" ? fields.outputSchema : "";
  const schemaPath = join(dirname(rolePath), schemaName);

  it("runs on the cheapest tier with tight money and time limits", () => {
    expect(fields.model).toBe(CHEAP_TIER);
    expect(EXPENSIVE_MODEL_RE.test(String(fields.model))).toBe(false);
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

  it("tells the worker that pages are data and private networks are off limits", () => {
    for (const rule of ["UNTRUSTED DATA", "injection_flags", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.169.254", "fd00::/8"]) {
      expect(body).toContain(rule);
    }
  });
});

describe("web research goes through delegate", () => {
  it("delegate owns web research and names the web-researcher role", () => {
    const skill = readFileSync(join(REPO, ".claude", "skills", "delegate", "SKILL.md"), "utf8");
    expect(skill).toContain("web-researcher");
    expect(skill).toContain("A number the user gives wins");
    expect(existsSync(join(REPO, ".claude", "skills", "deep-research"))).toBe(false);
  });

  it("loads through delegate-roles and builds a restricted, schema-constrained Claude command", () => {
    const profile = resolveRoleProfile("web-researcher", REPO);
    const spec = buildLaunchSpec({
      role: profile,
      task: "Verify Bun test runner flags",
      cwd: REPO,
      workDir: "/tmp/empty",
      activeHost: "claude",
    });
    expect(spec.argv).toContain("--restricted");
    expect(spec.argv).toContain("--strict-mcp-config");
    expect(spec.argv).toContain("--json-schema");
    expect(spec.argv[spec.argv.indexOf("--permission-mode") + 1]).toBe("dontAsk");
    expect(spec.argv[spec.argv.indexOf("--max-budget-usd") + 1]).toBe("0.25");
    expect(spec.tools).toEqual(["WebSearch", "WebFetch"]);
    expect(profile.trust).toBe("untrusted-web");
  });
});
