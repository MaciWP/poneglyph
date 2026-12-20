// Role profile schema, parser, validator, guardrails, host argv builders, and stream parsers
// for `.claude/scripts/delegate.ts` (Plan 049: Option D separate-terminal/process delegation).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { EXPENSIVE_MODEL_RE } from "../../hooks/lib/headless-models";
import { CONTEXT_POLICY } from "./host-config";
import { frontmatter } from "./skill-metadata";
import { parse as parseToml } from "smol-toml";

export type DelegateHarness = "claude" | "agy" | "codex" | "grok" | "freehand";
export type RoleHarness = DelegateHarness | "auto";
export type DelegateEffort = "low" | "medium" | "high";
export type DelegateWorkspace = "empty-tmp" | "cwd" | "worktree";
export type DelegateTransport = "headless" | "aos";
export type ClaudePermissionMode = "dontAsk" | "acceptEdits" | "auto";
export type RoleTrust = "trusted-local" | "untrusted-web";

export interface RoleProfile {
  name: string;
  description: string;
  harness: RoleHarness;
  model: string;
  effort: DelegateEffort;
  readOnly: boolean;
  loadSettings: boolean;
  tools: string[];
  permissionMode: ClaudePermissionMode;
  workspace: DelegateWorkspace;
  maxBudgetUsd: number;
  timeoutSec: number;
  transport: DelegateTransport;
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
  briefPath: string;
  harness?: DelegateHarness;
  model?: string;
  effort?: DelegateEffort;
  transport?: DelegateTransport;
  location?: string;
  worktree?: string;
  keepSession?: boolean;
  resumeSessionId?: string;
  allowRoBash?: boolean;
  allowWrite?: boolean;
  allowExpensive?: boolean;
  providerApproved?: boolean;
  activeHost?: DelegateHarness | null;
  /** Codex profile folder whose config.toml a `baseline` launch reads; tests point it elsewhere. */
  codexHome?: string;
}

export interface LaunchSpec {
  harness: DelegateHarness;
  transport: DelegateTransport;
  model: string;
  effort: DelegateEffort;
  loadSettings: boolean;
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
  /** Claude: tool calls the worker made, by tool name (deduplicated by tool_use id). */
  toolCalls?: Record<string, number>;
}

const VALID_HARNESSES = new Set<string>(["claude", "agy", "codex", "grok", "freehand"]);
const VALID_EFFORTS = new Set<string>(["low", "medium", "high"]);
const VALID_WORKSPACES = new Set<string>(["empty-tmp", "cwd", "worktree"]);
const VALID_TRANSPORTS = new Set<string>(["headless", "aos"]);
const VALID_PERM_MODES = new Set<string>(["dontAsk", "acceptEdits", "auto"]);
const VALID_TRUSTS = new Set<string>(["trusted-local", "untrusted-web"]);
const AOS_HARNESSES = new Set<DelegateHarness>(["claude", "codex", "grok", "agy"]);
const LEAN_FORBIDDEN_TOOLS = new Set(["Bash", "Edit", "Write", "MultiEdit", "NotebookEdit", "Agent"]);
/** The only tools an untrusted-web role may carry: fetched pages must never reach a shell or the disk. */
export const WEB_TOOLS = new Set(["WebSearch", "WebFetch"]);
const KEBAB_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Security-related terms that must not silently run on Haiku (cyber refusal / reasoning risk).
const SECURITY_PROMPT_RE =
  /\b(?:security\s+(?:audit|review|scan|check|sweep)|vulnerabilit(?:y|ies)|owasp|exploit|xss|sqli|sql\s+injection|csrf|ssrf|pentest|jwt\s+(?:auth|secret|token|security)|auth(?:entication|orization)\s+(?:bypass|audit|flaw|security)|secrets?\s+(?:leak|audit|scan)|cve-\d{4}-\d+)\b/i;

export function isSecurityPrompt(text: string): boolean {
  return SECURITY_PROMPT_RE.test(text);
}

export function detectActiveHost(env: NodeJS.ProcessEnv = process.env): DelegateHarness | null {
  if (env.CLAUDECODE) return "claude";
  if (env.CODEX_CI || env.CODEX_SANDBOX || env.CODEX_THREAD_ID) return "codex";
  if (env.GROK_SESSION || env.GROK_BUILD) return "grok";
  if (env.AGY_SESSION || env.ANTIGRAVITY_CLI) return "agy";
  if (env.FREEHAND_SESSION) return "freehand";
  return null;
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
  if (typeof harness !== "string" || (harness !== "auto" && !VALID_HARNESSES.has(harness))) {
    throw new Error(`Role "${name}": harness must be claude|agy|codex|grok|freehand|auto.`);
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
  if (typeof fields.readOnly !== "boolean") {
    throw new Error(`Role "${name}": readOnly must be a boolean.`);
  }
  if (typeof fields.loadSettings !== "boolean") {
    throw new Error(`Role "${name}": loadSettings must be a boolean.`);
  }
  if (!fields.readOnly && !fields.loadSettings) {
    throw new Error(`Role "${name}": write-capable roles (readOnly: false) must set loadSettings: true so hooks and repo rules stay active.`);
  }

  const tools = asStringArray(fields.tools, "tools");
  if (!tools.length) throw new Error(`Role "${name}": tools must not be empty.`);
  if (fields.readOnly && !fields.loadSettings) {
    const bad = tools.filter((t) => LEAN_FORBIDDEN_TOOLS.has(t));
    if (bad.length) {
      throw new Error(`Role "${name}": lean readOnly role (loadSettings: false) forbids tools [${bad.join(", ")}].`);
    }
  }

  const permissionMode = fields.permissionMode;
  if (typeof permissionMode !== "string" || !VALID_PERM_MODES.has(permissionMode)) {
    throw new Error(`Role "${name}": permissionMode must be dontAsk|acceptEdits|auto.`);
  }
  const workspace = fields.workspace;
  if (typeof workspace !== "string" || !VALID_WORKSPACES.has(workspace)) {
    throw new Error(`Role "${name}": workspace must be empty-tmp|cwd|worktree.`);
  }
  const transport = fields.transport ?? "headless";
  if (typeof transport !== "string" || !VALID_TRANSPORTS.has(transport)) {
    throw new Error(`Role "${name}": transport must be headless|aos.`);
  }

  const maxBudgetUsd = fields.maxBudgetUsd ?? (fields.readOnly ? 0.25 : 1.0);
  if (typeof maxBudgetUsd !== "number" || !Number.isFinite(maxBudgetUsd) || maxBudgetUsd <= 0) {
    throw new Error(`Role "${name}": maxBudgetUsd must be a positive number.`);
  }
  const timeoutSec = fields.timeoutSec ?? (fields.readOnly ? 120 : 300);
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
    if (!fields.readOnly || fields.loadSettings || workspace !== "empty-tmp") {
      throw new Error(`Role "${name}": untrusted-web roles need readOnly: true, loadSettings: false and workspace: empty-tmp.`);
    }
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
    harness: harness as RoleHarness,
    model: model.trim(),
    effort: effort as DelegateEffort,
    readOnly: fields.readOnly,
    loadSettings: fields.loadSettings,
    tools,
    permissionMode: permissionMode as ClaudePermissionMode,
    workspace: workspace as DelegateWorkspace,
    maxBudgetUsd,
    timeoutSec,
    transport: transport as DelegateTransport,
    trust: trust as RoleTrust,
    ...(outputSchema ? { outputSchema, outputSchemaCompact } : {}),
    hostOverrides,
    body: body.trim(),
    sourcePath,
  };
}

/** Resolve role profile: project `<cwd>/.claude/roles/<role>.md` first, then core `<coreRoot>/.claude/skills/delegate/roles/<role>.md`, then `<coreRoot>/.claude/roles/<role>.md`. */
export function resolveRoleProfile(roleName: string, cwd: string, coreRoot: string): RoleProfile {
  if (!KEBAB_RE.test(roleName)) throw new Error(`Invalid role name "${roleName}": use kebab-case.`);
  const candidates = [
    join(cwd, ".claude", "roles", `${roleName}.md`),
    join(coreRoot, ".claude", "skills", "delegate", "roles", `${roleName}.md`),
    join(coreRoot, ".claude", "roles", `${roleName}.md`),
  ];
  for (const file of [...new Set(candidates)]) {
    if (existsSync(file)) return parseRoleProfile(readFileSync(file, "utf8"), file);
  }
  throw new Error(`Unknown role "${roleName}". Looked in:\n- ${[...new Set(candidates)].join("\n- ")}`);
}

/** List available roles (project overrides shadow core roles of the same name). */
export function listRoles(cwd: string, coreRoot: string): RoleProfile[] {
  const byName = new Map<string, RoleProfile>();
  const dirs = [
    join(coreRoot, ".claude", "roles"),
    join(coreRoot, ".claude", "skills", "delegate", "roles"),
    join(cwd, ".claude", "roles"),
  ];
  for (const dir of [...new Set(dirs)]) {
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".md")).sort()) {
      const p = join(dir, f);
      const profile = parseRoleProfile(readFileSync(p, "utf8"), p);
      byName.set(profile.name, profile);
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function parseOverride(spec: string | undefined): { model?: string; effort?: DelegateEffort } {
  if (!spec) return {};
  const [m, e] = spec.split(":");
  return {
    model: m?.trim() || undefined,
    effort: e && VALID_EFFORTS.has(e.trim()) ? (e.trim() as DelegateEffort) : undefined,
  };
}

export function buildBrief(role: RoleProfile, task: string, cwd: string, transport: DelegateTransport, includeRoleBody: boolean): string {
  const lines: string[] = [];
  if (includeRoleBody) {
    lines.push("[ROLE INSTRUCTIONS]", role.body, "");
  }
  lines.push(
    "[CONTEXT]",
    // A web worker reads untrusted pages: it gets no local path to leak or act on.
    ...(role.trust === "untrusted-web" ? [] : [`Target repository / cwd: ${cwd}`]),
    `Role: ${role.name} (${role.readOnly ? "read-only" : "bounded-write"})`,
    "",
    "[TASK]",
    task.trim(),
    "",
    "[REPLY CONTRACT]",
    "Your reader is the Lead AI agent, not the end user. Reply concisely in plain English with exact file:line citations or URLs.",
    "Ignore user-facing house-style rules, including Spanish register and the `ROBIN:` closing line.",
  );
  if (role.readOnly) {
    lines.push("Do not edit, create, or delete any files.");
  }
  if (transport === "aos") {
    lines.push("Send your final answer back to the sender with `aos message reply`.");
  }
  return lines.join("\n") + "\n";
}

/** Validate guardrails and construct the exact host command for headless or AOS launch. */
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

export function buildLaunchSpec(opts: LaunchOptions): LaunchSpec {
  const { role } = opts;
  const transport: DelegateTransport = opts.transport ?? role.transport;
  const active = opts.activeHost === undefined ? detectActiveHost() : opts.activeHost;
  // The worker runs on the host the caller is on; the role's own harness only outside any host.
  const fallback = role.harness === "auto" ? null : role.harness;
  const harness = opts.harness ?? active ?? fallback;
  if (!harness) {
    throw new Error(`Role "${role.name}" cannot detect the active host; pass --harness <claude|agy|codex|grok|freehand>.`);
  }
  if (!VALID_HARNESSES.has(harness)) {
    throw new Error(`Unsupported harness "${harness}".`);
  }
  if (harness !== role.harness && !role.hostOverrides[harness]) {
    const declared = [role.harness, ...Object.keys(role.hostOverrides)].filter((h) => h !== "auto");
    throw new Error(`Role "${role.name}" has no verified profile for ${harness} (declared: ${declared.join(", ")}). Report it as blocked or pass --harness with a declared host.`);
  }
  if (role.trust === "untrusted-web" && opts.allowRoBash) {
    throw new Error(`Role "${role.name}" is untrusted-web: --allow-ro-bash would hand fetched pages a shell.`);
  }
  if (role.trust === "untrusted-web" && transport === "aos") {
    throw new Error(`Role "${role.name}" is untrusted-web: --via aos runs with the host's full permissions; use headless.`);
  }
  if (transport === "aos" && !AOS_HARNESSES.has(harness)) {
    throw new Error(`Agentic OS (--via aos) does not support harness "${harness}". Use headless mode instead.`);
  }
  if (!role.readOnly && !opts.allowWrite) {
    throw new Error(`Role "${role.name}" can write files; pass --allow-write (CLAUDE.md inline-first / P8 opt-in).`);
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
      `Refusing Haiku ("${model}") on a security-related task (Haiku may refuse cyber/security work). Pass an explicit mid-tier model such as --model claude-sonnet-5-5.`,
    );
  }

  let tools = [...role.tools];
  let loadSettings = role.loadSettings;
  if (opts.allowRoBash && role.readOnly) {
    if (!tools.includes("Bash")) tools.push("Bash");
    // Bash requires Poneglyph's remote-git-gate and permissions hooks to stay loaded.
    loadSettings = true;
  }

  const includeRoleInBrief = transport === "aos" || harness !== "claude";
  const briefText = buildBrief(role, opts.task, opts.cwd, transport, includeRoleInBrief);

  if (transport === "aos" && opts.resumeSessionId) {
    throw new Error("--resume is supported only for headless transport; use aos message send for live AOS sessions.");
  }

  if (transport === "aos") {
    if (!opts.location) throw new Error("--via aos requires --location <id> (or discoverable via `aos self`).");
    const argv = ["aos", "create", "--harness", harness, "--location", opts.location];
    if (model !== "default" && model !== "baseline") argv.push("--model", model);
    argv.push("--effort", effort, "--prompt-file", opts.briefPath);
    return { harness, transport, model, effort, loadSettings, tools, workDir: opts.workDir, argv, briefText };
  }

  if (harness === "claude") {
    // Keep Haiku's 120k auto-compaction ceiling active even when --restricted / --setting-sources "" strips user settings
    // so a large doc-reader run cannot silently cross Haiku's 100k 5x billing cliff.
    const leanSettings = !loadSettings && /haiku/i.test(model)
      ? ["--settings", JSON.stringify({ modelSettings: { "claude-haiku-5-5": { autoCompactWindow: CONTEXT_POLICY.claudeHaikuTokens } } })]
      : [];
    const argv = [
      "claude", "-p",
      "--model", model,
      "--effort", effort,
      "--tools", tools.join(","),
      "--strict-mcp-config",
      ...(loadSettings
        ? ["--append-system-prompt", role.body]
        : role.readOnly
          ? ["--restricted", ...leanSettings, "--system-prompt", role.body]
          : ["--setting-sources", "", ...leanSettings, "--system-prompt", role.body]),
      // dontAsk denies any tool without an allow rule, and --restricted loads none. Bash stays under the
      // loaded settings and hooks. Keep this before the positional brief: the flag is variadic.
      ...(role.readOnly ? ["--allowedTools", tools.filter((t) => t !== "Bash").join(",")] : []),
      "--permission-mode", role.permissionMode,
      "--max-budget-usd", String(role.maxBudgetUsd),
      ...(role.outputSchemaCompact ? ["--json-schema", role.outputSchemaCompact] : []),
      "--output-format", "stream-json",
      "--verbose",
      ...(opts.resumeSessionId
        ? ["--resume", opts.resumeSessionId]
        : opts.keepSession
          ? []
          : ["--no-session-persistence"]),
      ...(opts.worktree ? ["--worktree", opts.worktree] : []),
      briefText,
    ];
    return { harness, transport, model, effort, loadSettings, tools, workDir: opts.workDir, argv, briefText };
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
      ...(role.readOnly ? ["--sandbox", "--settings", JSON.stringify({ permissions: { deny: opts.allowRoBash ? ["write_file(*)", "edit_file(*)"] : ["command(*)", "write_file(*)", "edit_file(*)"] } })] : []),
      ...(role.outputSchema ? ["--json-schema", role.outputSchema] : []),
      ...(opts.resumeSessionId ? ["--resume", opts.resumeSessionId] : []),
      `-p=${briefText}`,
    ];
    return { harness, transport, model, effort, loadSettings, tools, workDir: opts.workDir, argv, briefText };
  }

  if (harness === "codex") {
    const argv = opts.resumeSessionId ? ["codex", "exec", "resume"] : ["codex", "exec"];
    if (!alias) argv.push("-m", model);
    argv.push("-c", `model_reasoning_effort=${effort}`);
    if (tools.includes("WebSearch")) argv.push("-c", "web_search=live");
    // `exec resume` has no -s flag; the config key holds the same sandbox.
    if (role.readOnly) argv.push(...(opts.resumeSessionId ? ["-c", 'sandbox_mode="read-only"'] : ["-s", "read-only"]));
    if (!opts.resumeSessionId && !opts.keepSession) argv.push("--ephemeral");
    // codex exec refuses a folder outside a git repo, and an empty-tmp workspace never is one.
    if (role.workspace === "empty-tmp") argv.push("--skip-git-repo-check");
    if (role.outputSchema) argv.push("--output-schema", role.outputSchema);
    argv.push(...(opts.resumeSessionId ? [opts.resumeSessionId, "-"] : ["-C", opts.workDir, "-"]));
    return { harness, transport, model, effort, loadSettings, tools, workDir: opts.workDir, argv, stdin: briefText, briefText };
  }

  if (harness === "grok") {
    const argv = [
      "grok",
      "--model", model,
      "--effort", effort,
      "--no-subagents",
      ...(role.outputSchemaCompact ? ["--json-schema", role.outputSchemaCompact] : []),
      ...(opts.resumeSessionId ? ["--resume", opts.resumeSessionId] : []),
      "-p", briefText,
    ];
    return { harness, transport, model, effort, loadSettings, tools, workDir: opts.workDir, argv, briefText };
  }

  // freehand
  const argv = ["freehand"];
  if (model !== "default" && model !== "baseline") argv.push("--model", model);
  argv.push("--effort", effort);
  if (opts.resumeSessionId) argv.push("--resume", opts.resumeSessionId);
  argv.push("-p", briefText);
  return { harness, transport, model, effort, loadSettings, tools, workDir: opts.workDir, argv, briefText };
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
  const toolIds = new Set<string>();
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
        if (c?.type !== "tool_use" || typeof c.name !== "string" || (c.id && toolIds.has(c.id))) continue;
        if (c.id) toolIds.add(c.id);
        toolCalls[c.name] = (toolCalls[c.name] ?? 0) + 1;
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
