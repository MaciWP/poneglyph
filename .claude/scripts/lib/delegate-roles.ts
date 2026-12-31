// Role profile schema, parser, validator, guardrails, host argv builders, and stream parsers
// for `.claude/scripts/delegate.ts`. Every worker is read-only and runs headless.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { EXPENSIVE_MODEL_RE, MID_TIER } from "../../hooks/lib/headless-models";
import { CONTEXT_POLICY } from "./host-config";
import { frontmatter } from "./skill-metadata";
import { parse as parseToml } from "smol-toml";

export type DelegateHarness = "claude" | "agy" | "codex";
/** Where the caller runs. Grok and FreeHand are recognised to be refused: neither has a read-only launcher. */
export type ActiveHost = DelegateHarness | "grok" | "freehand" | "several";
export type DelegateEffort = "low" | "medium" | "high";
export type DelegateWorkspace = "empty-tmp" | "cwd";
export type RoleTrust = "trusted-local" | "untrusted-web";

export interface RoleProfile {
  name: string;
  description: string;
  harness: DelegateHarness;
  model: string;
  effort: DelegateEffort;
  tools: string[];
  workspace: DelegateWorkspace;
  maxBudgetUsd: number;
  timeoutSec: number;
  trust: RoleTrust;
  outputSchema?: string;
  outputSchemaCompact?: string;
  hostOverrides: Partial<Record<DelegateHarness, string>>;
  body: string;
  sourcePath: string;
}

export interface LaunchOptions {
  role: RoleProfile;
  task: string;
  cwd: string;
  workDir: string;
  harness?: DelegateHarness;
  model?: string;
  effort?: DelegateEffort;
  allowExpensive?: boolean;
  providerApproved?: boolean;
  activeHost?: ActiveHost | null;
  /** Codex profile folder whose config.toml a `baseline` launch reads; tests point it elsewhere. */
  codexHome?: string;
}

export interface LaunchSpec {
  harness: DelegateHarness;
  model: string;
  effort: DelegateEffort;
  tools: string[];
  workDir: string;
  argv: string[];
  stdin?: string;
  briefText: string;
}

export interface StreamMetrics {
  firstCtx: number;
  turns: number;
  costUsd: number | null;
  answer: string;
  sessionId?: string;
  /** Why the run produced no usable answer: an error result, denied tools or actions, no result. */
  error?: string;
  /** Claude: tool calls that did not fail, by tool name (deduplicated by tool_use id). */
  toolCalls?: Record<string, number>;
}

const VALID_HARNESSES = new Set<string>(["claude", "agy", "codex"]);
const VALID_EFFORTS = new Set<string>(["low", "medium", "high"]);
const VALID_WORKSPACES = new Set<string>(["empty-tmp", "cwd"]);
const VALID_TRUSTS = new Set<string>(["trusted-local", "untrusted-web"]);
const FORBIDDEN_TOOLS = new Set(["Bash", "Edit", "Write", "MultiEdit", "NotebookEdit", "Agent"]);
/** The only tools an untrusted-web role may carry: fetched pages must never reach a shell or the disk. */
export const WEB_TOOLS = new Set(["WebSearch", "WebFetch"]);
const KEBAB_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Security-related terms that must not silently run on Haiku (cyber refusal / reasoning risk).
const SECURITY_PROMPT_RE =
  /\b(?:security\s+(?:audit|review|scan|check|sweep)|vulnerabilit(?:y|ies)|owasp|exploit|xss|sqli|sql\s+injection|csrf|ssrf|pentest|jwt\s+(?:auth|secret|token|security)|auth(?:entication|orization)\s+(?:bypass|audit|flaw|security)|secrets?\s+(?:leak|audit|scan)|cve-\d{4}-\d+)\b/i;

export function isSecurityPrompt(text: string): boolean {
  return SECURITY_PROMPT_RE.test(text);
}

/** `"several"` when the environment carries the marks of two hosts, one started from the other. */
export function detectActiveHost(env: NodeJS.ProcessEnv = process.env): ActiveHost | null {
  const hosts: ActiveHost[] = [];
  if (env.CLAUDECODE) hosts.push("claude");
  if (env.CODEX_CI || env.CODEX_SANDBOX || env.CODEX_THREAD_ID) hosts.push("codex");
  if (env.GROK_SESSION || env.GROK_BUILD) hosts.push("grok");
  if (env.ANTIGRAVITY_AGENT || env.ANTIGRAVITY_CONVERSATION_ID) hosts.push("agy");
  if (env.FREEHAND_SESSION) hosts.push("freehand");
  return hosts.length > 1 ? "several" : (hosts[0] ?? null);
}

function asStringArray(value: unknown, field: string): string[] {
  if (Array.isArray(value) && value.every((v) => typeof v === "string" && v.trim())) {
    return value.map((v) => v.trim());
  }
  if (typeof value === "string" && value.trim()) {
    return value.split(",").map((s) => s.trim()).filter(Boolean);
  }
  throw new Error(`Role field "${field}" must be a non-empty string array or comma-separated list.`);
}

/** Parse and validate one role profile markdown file. */
export function parseRoleProfile(text: string, sourcePath: string): RoleProfile {
  const { fields, body } = frontmatter(text);
  const stem = basename(sourcePath, ".md");

  const name = fields.name;
  if (typeof name !== "string" || !KEBAB_RE.test(name) || name.length > 64 || name !== stem) {
    throw new Error(`Role "${sourcePath}": name must be kebab-case 1-64 chars matching filename stem "${stem}".`);
  }
  const description = fields.description;
  if (typeof description !== "string" || !description.trim() || description.trim().length > 1024) {
    throw new Error(`Role "${name}": description must be 1-1024 characters.`);
  }
  const harness = fields.harness;
  if (typeof harness !== "string" || !VALID_HARNESSES.has(harness)) {
    throw new Error(`Role "${name}": harness must be claude|agy|codex.`);
  }
  const model = fields.model;
  if (typeof model !== "string" || !model.trim()) {
    throw new Error(`Role "${name}": model must be a non-empty string.`);
  }
  if (EXPENSIVE_MODEL_RE.test(model)) {
    throw new Error(`Role "${name}": default model "${model}" cannot be an expensive tier (Opus, Fable, Carbon, Astra).`);
  }
  const effort = fields.effort;
  if (typeof effort !== "string" || !VALID_EFFORTS.has(effort)) {
    throw new Error(`Role "${name}": effort must be low|medium|high.`);
  }
  // No launcher here can write: a role that asks for it is refused, never run with less than it expects.
  if (fields.readOnly !== true) {
    throw new Error(`Role "${name}": readOnly must be true; edits stay in the calling session.`);
  }

  const tools = asStringArray(fields.tools, "tools");
  if (!tools.length) throw new Error(`Role "${name}": tools must not be empty.`);
  const bad = tools.filter((t) => FORBIDDEN_TOOLS.has(t));
  if (bad.length) throw new Error(`Role "${name}": a read-only role forbids tools [${bad.join(", ")}].`);

  const workspace = fields.workspace;
  if (typeof workspace !== "string" || !VALID_WORKSPACES.has(workspace)) {
    throw new Error(`Role "${name}": workspace must be empty-tmp|cwd.`);
  }

  const maxBudgetUsd = fields.maxBudgetUsd ?? 0.25;
  if (typeof maxBudgetUsd !== "number" || !Number.isFinite(maxBudgetUsd) || maxBudgetUsd <= 0) {
    throw new Error(`Role "${name}": maxBudgetUsd must be a positive number.`);
  }
  const timeoutSec = fields.timeoutSec ?? 120;
  if (typeof timeoutSec !== "number" || !Number.isFinite(timeoutSec) || timeoutSec <= 0) {
    throw new Error(`Role "${name}": timeoutSec must be a positive number.`);
  }

  const trust = fields.trust ?? "trusted-local";
  if (typeof trust !== "string" || !VALID_TRUSTS.has(trust)) {
    throw new Error(`Role "${name}": trust must be trusted-local|untrusted-web.`);
  }
  if (trust === "untrusted-web") {
    if (!tools.every((t) => WEB_TOOLS.has(t))) {
      throw new Error(`Role "${name}": untrusted-web roles may only carry WebSearch, WebFetch.`);
    }
    if (workspace !== "empty-tmp") throw new Error(`Role "${name}": untrusted-web roles need workspace: empty-tmp.`);
  }

  let outputSchema: string | undefined;
  let outputSchemaCompact: string | undefined;
  if (fields.outputSchema !== undefined) {
    if (typeof fields.outputSchema !== "string" || !fields.outputSchema.trim() || isAbsolute(fields.outputSchema) || fields.outputSchema.includes("..")) {
      throw new Error(`Role "${name}": outputSchema must be a relative schema filename without "..".`);
    }
    const schemaPath = resolve(dirname(sourcePath), fields.outputSchema.trim());
    if (!existsSync(schemaPath)) {
      throw new Error(`Role "${name}": outputSchema file not found at "${schemaPath}".`);
    }
    let parsedSchema: unknown;
    try {
      parsedSchema = JSON.parse(readFileSync(schemaPath, "utf8"));
    } catch {
      throw new Error(`Role "${name}": outputSchema "${schemaPath}" is not valid JSON.`);
    }
    if (!parsedSchema || typeof parsedSchema !== "object" || Array.isArray(parsedSchema)) {
      throw new Error(`Role "${name}": outputSchema "${schemaPath}" must be a JSON object.`);
    }
    outputSchema = schemaPath;
    // Strip meta-schema URI so AJV draft-07 validators (e.g. claude --json-schema) do not fail resolving draft/2020-12.
    const { $schema: _ignored, ...portableSchema } = parsedSchema as Record<string, unknown>;
    outputSchemaCompact = JSON.stringify(portableSchema);
  }

  const hostOverrides: Partial<Record<DelegateHarness, string>> = {};
  if (fields.hostOverrides !== undefined) {
    if (!fields.hostOverrides || typeof fields.hostOverrides !== "object" || Array.isArray(fields.hostOverrides)) {
      throw new Error(`Role "${name}": hostOverrides must be a mapping.`);
    }
    for (const [k, v] of Object.entries(fields.hostOverrides as Record<string, unknown>)) {
      if (!VALID_HARNESSES.has(k) || typeof v !== "string" || !v.trim()) {
        throw new Error(`Role "${name}": invalid hostOverrides entry "${k}".`);
      }
      hostOverrides[k as DelegateHarness] = v.trim();
    }
  }

  if (!body.trim()) throw new Error(`Role "${name}": system prompt body must not be empty.`);

  return {
    name,
    description: description.trim(),
    harness: harness as DelegateHarness,
    model: model.trim(),
    effort: effort as DelegateEffort,
    tools,
    workspace: workspace as DelegateWorkspace,
    maxBudgetUsd,
    timeoutSec,
    trust: trust as RoleTrust,
    ...(outputSchema ? { outputSchema, outputSchemaCompact } : {}),
    hostOverrides,
    body: body.trim(),
    sourcePath,
  };
}

const rolesDir = (coreRoot: string) => join(coreRoot, ".claude", "skills", "delegate", "roles");

export function resolveRoleProfile(roleName: string, coreRoot: string): RoleProfile {
  if (!KEBAB_RE.test(roleName)) throw new Error(`Invalid role name "${roleName}": use kebab-case.`);
  const file = join(rolesDir(coreRoot), `${roleName}.md`);
  if (!existsSync(file)) throw new Error(`Unknown role "${roleName}". Looked in ${rolesDir(coreRoot)}`);
  return parseRoleProfile(readFileSync(file, "utf8"), file);
}

export function listRoles(coreRoot: string): RoleProfile[] {
  return readdirSync(rolesDir(coreRoot))
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => resolveRoleProfile(basename(f, ".md"), coreRoot));
}

function parseOverride(spec: string | undefined): { model?: string; effort?: DelegateEffort } {
  if (!spec) return {};
  const [m, e] = spec.split(":");
  return {
    model: m?.trim() || undefined,
    effort: e && VALID_EFFORTS.has(e.trim()) ? (e.trim() as DelegateEffort) : undefined,
  };
}

export function buildBrief(role: RoleProfile, task: string, cwd: string, includeRoleBody: boolean): string {
  const lines: string[] = [];
  if (includeRoleBody) {
    lines.push("[ROLE INSTRUCTIONS]", role.body, "");
  }
  lines.push(
    "[CONTEXT]",
    // A web worker reads untrusted pages: it gets no local path to leak or act on.
    ...(role.trust === "untrusted-web" ? [] : [`Target repository / cwd: ${cwd}`]),
    `Role: ${role.name} (read-only)`,
    "",
    "[TASK]",
    task.trim(),
    "",
    "[REPLY CONTRACT]",
    "Your reader is the Lead AI agent, not the end user. Reply concisely in plain English with exact file:line citations or URLs.",
    "Ignore user-facing house-style rules, including Spanish register and the `ROBIN:` closing line.",
    "Do not edit, create, or delete any files.",
  );
  return lines.join("\n") + "\n";
}

// The model a Codex `baseline` launch runs on: `model` in the profile's config.toml, which
// `codex exec` reads when no `-m` is passed. Null when unset or unreadable.
export function codexBaselineModel(codexHome = process.env.CODEX_HOME || join(homedir(), ".codex")): string | null {
  try {
    const model = parseToml(readFileSync(join(codexHome, "config.toml"), "utf8")).model;
    return typeof model === "string" && model ? model : null;
  } catch {
    return null;
  }
}

/** Validate guardrails and construct the exact host command. */
export function buildLaunchSpec(opts: LaunchOptions): LaunchSpec {
  const { role } = opts;
  const active = opts.activeHost === undefined ? detectActiveHost() : opts.activeHost;
  // Guessing between two hosts could send the brief to the wrong provider.
  if (active === "several" && !(opts.harness && opts.providerApproved)) {
    throw new Error("The environment shows two hosts at once. Pass --harness, and --provider-approved once the user agrees to that provider.");
  }
  // The worker runs on the host the caller is on; the role's own harness only outside any host.
  const harness = (opts.harness ?? active ?? role.harness) as DelegateHarness;
  if (!VALID_HARNESSES.has(harness)) {
    throw new Error(`No read-only launcher for "${harness}": use ${[...VALID_HARNESSES].join(", ")}, or report it as blocked.`);
  }
  if (harness !== role.harness && !role.hostOverrides[harness]) {
    const declared = [role.harness, ...Object.keys(role.hostOverrides)];
    throw new Error(`Role "${role.name}" has no verified profile for ${harness} (declared: ${declared.join(", ")}). Report it as blocked or pass --harness with a declared host.`);
  }
  if (active && harness !== active && !opts.providerApproved) {
    throw new Error(
      `Cross-provider launch (${active} -> ${harness}) requires user consent (CLAUDE.md §Agents and skills). Ask first, then pass --provider-approved.`,
    );
  }

  const override = harness !== role.harness ? parseOverride(role.hostOverrides[harness]) : {};
  const model = opts.model ?? override.model ?? role.model;
  const effort: DelegateEffort = opts.effort ?? override.effort ?? role.effort;

  // A Codex alias runs on the profile's model, so the guard judges that one.
  const alias = harness === "codex" && (model === "baseline" || model === "default");
  const resolved = alias ? codexBaselineModel(opts.codexHome) : model;
  // An alias config.toml does not resolve runs on Codex's built-in default, which may be expensive.
  if (resolved === null && !opts.allowExpensive) {
    throw new Error(
      `Refusing Codex ${model}: config.toml sets no model, so Codex picks its own default. Pass --model with a cheaper Codex model, or --allow-expensive.`,
    );
  }
  const guarded = resolved ?? model;
  if (EXPENSIVE_MODEL_RE.test(guarded) && !opts.allowExpensive) {
    const source = guarded === model ? "" : ` (Codex ${model}, from config.toml; pass --model with a cheaper Codex model)`;
    throw new Error(
      `Refusing launch on expensive model "${guarded}"${source} without --allow-expensive (CLAUDE.md §Agents and skills).`,
    );
  }
  if (isSecurityPrompt(opts.task) && /haiku/i.test(model)) {
    throw new Error(
      `Refusing Haiku ("${model}") on a security-related task (Haiku may refuse cyber/security work). Pass an explicit mid-tier model such as --model ${MID_TIER}.`,
    );
  }

  // On Claude the role goes in the system prompt; the other hosts read it in the brief.
  const briefText = buildBrief(role, opts.task, opts.cwd, harness !== "claude");
  const base = { harness, model, effort, tools: role.tools, workDir: opts.workDir, briefText };

  if (harness === "claude") {
    // Keep Haiku's 120k auto-compaction ceiling active even when --restricted strips user settings
    // so a large doc-reader run cannot silently cross Haiku's 100k 5x billing cliff.
    const leanSettings = /haiku/i.test(model)
      ? ["--settings", JSON.stringify({ modelSettings: { "claude-haiku-5-5": { autoCompactWindow: CONTEXT_POLICY.claudeHaikuTokens } } })]
      : [];
    const argv = [
      "claude", "-p",
      "--model", model,
      "--effort", effort,
      "--tools", role.tools.join(","),
      "--strict-mcp-config",
      "--restricted", ...leanSettings, "--system-prompt", role.body,
      // dontAsk denies any tool without an allow rule, and --restricted loads none. Keep this before the
      // positional brief: the flag is variadic.
      "--allowedTools", role.tools.join(","),
      "--permission-mode", "dontAsk",
      "--max-budget-usd", String(role.maxBudgetUsd),
      ...(role.outputSchemaCompact ? ["--json-schema", role.outputSchemaCompact] : []),
      "--output-format", "stream-json",
      "--verbose",
      "--no-session-persistence",
      briefText,
    ];
    return { ...base, argv };
  }

  if (harness === "agy") {
    const argv = [
      "agy",
      "--model", model,
      "--effort", effort,
      "--output-format", "stream-json",
      "--disable-slash-commands",
      // `--mode plan` has no effect next to `--disable-slash-commands` (agy 1.5.29 warns); a
      // read-only role is held by the sandbox plus deny rules, which win over any allow.
      "--sandbox", "--settings", JSON.stringify({ permissions: { deny: ["command(*)", "write_file(*)", "edit_file(*)"] } }),
      ...(role.outputSchema ? ["--json-schema", role.outputSchema] : []),
      `-p=${briefText}`,
    ];
    return { ...base, argv };
  }

  const argv = ["codex", "exec"];
  if (!alias) argv.push("-m", model);
  argv.push("--effort", effort);
  if (role.tools.includes("WebSearch")) argv.push("--web-search", "live");
  argv.push("-s", "read-only", "--ephemeral");
  // codex exec refuses a folder outside a git repo, and an empty-tmp workspace never is one.
  if (role.workspace === "empty-tmp") argv.push("--skip-git-repo-check");
  if (role.outputSchema) argv.push("--output-schema", role.outputSchema);
  argv.push("-C", opts.workDir, "-");
  return { ...base, argv, stdin: briefText };
}

/** Parse Claude Code `--output-format stream-json --verbose` stdout. */
export function parseClaudeStream(text: string): StreamMetrics {
  let firstCtx = 0;
  let turns = 0;
  let costUsd: number | null = null;
  let answer = "";
  let sessionId: string | undefined;
  let error: string | undefined;
  let result = false;
  const seen = new Set<string>();
  const toolNames = new Map<string, string>();
  const toolCalls: Record<string, number> = {};
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let o: any;
    try { o = JSON.parse(line); } catch { continue; }
    if (!sessionId && typeof o.session_id === "string" && o.session_id) {
      sessionId = o.session_id;
    }
    // One assistant message spans several lines; count each tool_use block once.
    if (o.type === "assistant" && Array.isArray(o.message?.content)) {
      for (const c of o.message.content) {
        if (c?.type !== "tool_use" || typeof c.name !== "string" || toolNames.has(c.id)) continue;
        if (c.id) toolNames.set(c.id, c.name);
        toolCalls[c.name] = (toolCalls[c.name] ?? 0) + 1;
      }
    }
    // A call that came back as an error (no network, a blocked page) brought nothing to answer from.
    if (o.type === "user" && Array.isArray(o.message?.content)) {
      for (const c of o.message.content) {
        const name = c?.type === "tool_result" && c.is_error === true ? toolNames.get(c.tool_use_id) : undefined;
        if (name) toolCalls[name]--;
      }
    }
    if (o.type === "assistant" && o.message?.usage && !(o.message.id && seen.has(o.message.id))) {
      if (o.message.id) seen.add(o.message.id);
      const u = o.message.usage;
      const ctx = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
      if (ctx > 0) {
        if (!firstCtx) firstCtx = ctx;
        turns++;
      }
    }
    if (o.type === "result") {
      result = true;
      // Exit 0 and a structured answer do not prove the work ran: a denied tool is a failure.
      const denied = Array.isArray(o.permission_denials) ? o.permission_denials.map((d: any) => String(d?.tool_name ?? "?")) : [];
      const failed = o.is_error === true ? String(o.subtype || "error result") : "";
      error = [failed, denied.length ? `permission denied: ${[...new Set(denied)].join(", ")}` : ""].filter(Boolean).join("; ") || undefined;
      if (typeof o.total_cost_usd === "number") costUsd = o.total_cost_usd;
      if (typeof o.session_id === "string" && o.session_id) sessionId = o.session_id;
      if (o.structured_output !== undefined && o.structured_output !== null) {
        answer = typeof o.structured_output === "string" ? o.structured_output : JSON.stringify(o.structured_output, null, 2);
      } else if (typeof o.result === "string") {
        answer = o.result;
      }
    }
  }
  if (!result) error = "no result event";
  return { firstCtx, turns, costUsd, answer, ...(sessionId ? { sessionId } : {}), ...(error ? { error } : {}), toolCalls };
}

/** Parse Antigravity (`agy`) `--output-format stream-json` stdout. */
export function parseAgyStream(text: string): StreamMetrics {
  let firstCtx = 0;
  let turns = 0;
  let answer = "";
  let sessionId: string | undefined;
  let error: string | undefined;
  let result = false;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let o: any;
    try { o = JSON.parse(line); } catch { continue; }
    if (!sessionId) {
      const sid = o.conversation_id ?? o.session_id ?? o.result?.conversation_id ?? o.result?.session_id;
      if (typeof sid === "string" && sid) sessionId = sid;
    }
    if (o.event === "step_update" && o.step_update?.usage) {
      const u = o.step_update.usage;
      const ctx = (u.input_tokens ?? 0) + (u.cache_read_tokens ?? 0);
      if (ctx > 0) {
        if (!firstCtx) firstCtx = ctx;
        turns++;
      }
    }
    if (o.event === "result" && o.result) {
      result = true;
      const r = o.result;
      if (typeof r.response === "string") answer = r.response;
      const denied = Array.isArray(r.denied_actions) ? r.denied_actions : [];
      const deniedText = denied.length ? `denied actions: ${denied.map((d: unknown) => (typeof d === "string" ? d : JSON.stringify(d))).join(", ")}` : "";
      const failed = r.status === "ERROR" || (typeof r.error === "string" && r.error);
      error = [failed ? String(r.error || r.status) : "", deniedText].filter(Boolean).join("; ") || (answer.trim() ? undefined : "empty response");
    }
  }
  // A stream cut before its result (a crash, a kill, an empty stdout) has no answer to trust.
  if (!result) error = "no result event";
  return { firstCtx, turns, costUsd: null, answer, ...(sessionId ? { sessionId } : {}), ...(error ? { error } : {}) };
}
