import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { realpath, readdir, lstat } from "node:fs/promises";
import { root, run, gitSnapshot, sha } from "./git.mjs";
import {
  atomic,
  excluded,
  jsonRead,
  projectConfig,
  readEvidence,
  validationConfig,
} from "./validation.mjs";

const SCRIPT = fileURLToPath(import.meta.url);
const dataHome = () =>
  process.env.WORKBOARD_HOME ||
  join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "workboard");
function localUrl(value) {
  const url = new URL(value);
  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "localhost", "agentic-os.localhost", "[::1]"].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw Error("Agentic OS must be a local HTTP origin");
  return url.origin;
}
async function aosRequest(origin, path) {
  const base = localUrl(origin);
  const response = await fetch(base + path, {
    headers: { origin: base },
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.detail || data.error || `Agentic OS HTTP ${response.status}`);
  return data;
}
export async function configure(cwd, raw, home) {
  cwd = await root(cwd);
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw Error("Configuration must be an object");
  const config = { cwd };
  if (raw.coverage) config.coverage = validationConfig(raw.coverage);
  if (raw.base !== undefined) {
    if (
      typeof raw.base !== "string" ||
      !raw.base ||
      raw.base.startsWith("-") ||
      /[\u0000-\u001f]/.test(raw.base)
    )
      throw Error("Invalid base");
    config.base = raw.base;
  }
  if (raw.ticket != null) {
    if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(raw.ticket)) throw Error("Invalid ticket");
    config.ticket = raw.ticket;
  }
  if (raw.linked !== undefined) {
    if (!Array.isArray(raw.linked) || raw.linked.length > 20)
      throw Error("At most 20 explicitly linked repositories");
    config.linked = await Promise.all(raw.linked.map((p) => root(p)));
  }
  const path = join(home, "projects", `${sha(cwd)}.json`);
  const old = await jsonRead(path, {});
  await atomic(path, { ...old, ...config });
  return { configured: cwd };
}
export async function githubSnapshot(cwd, branch, home, repo, runner = run) {
  const path = join(home, "github", `${sha(cwd + ":" + branch)}.json`);
  const previous = await jsonRead(path).catch(() => null);
  if (previous && Date.now() - previous.at < 60000) return previous.value;
  let value;
  try {
    const args = [
      "gh",
      "pr",
      "view",
      ...(branch ? [branch] : []),
      ...(repo ? ["--repo", repo] : []),
      "--json",
      "number,url,headRefOid,baseRefName,reviewDecision,statusCheckRollup,isDraft,state,mergeStateStatus",
    ];
    const result = await runner(args, cwd, { timeout: 8000 });
    if (result.code) {
      if (/no pull requests? found|no pull requests? associated/i.test(result.err))
        value = { state: "none", at: Date.now() };
      else throw Error(result.err.trim() || `gh exited ${result.code}`);
    } else {
      const p = JSON.parse(result.out);
      if (
        !Number.isSafeInteger(p.number) ||
        !/^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+$/.test(p.url) ||
        !/^[a-f0-9]{40,64}$/.test(p.headRefOid) ||
        !Array.isArray(p.statusCheckRollup)
      )
        throw Error("Invalid GitHub response");
      value = {
        state: "loaded",
        at: Date.now(),
        number: p.number,
        url: p.url,
        head: p.headRefOid,
        base: p.baseRefName,
        approval: p.reviewDecision || "UNKNOWN",
        draft: p.isDraft === true,
        prState: p.state,
        mergeState: p.mergeStateStatus,
        checks: p.statusCheckRollup.map((c) => ({
          name: String(c.name ?? c.context ?? "Check").slice(0, 200),
          state: c.conclusion || c.status || c.state || "UNKNOWN",
          url: /^https:\/\//.test(c.detailsUrl ?? c.targetUrl ?? "")
            ? (c.detailsUrl ?? c.targetUrl)
            : null,
        })),
      };
    }
  } catch (e) {
    value = {
      state: "error",
      error: e.message.slice(0, 1000),
      at: Date.now(),
      previous: previous?.value?.state === "loaded" ? previous.value : null,
    };
  }
  await atomic(path, { at: Date.now(), value });
  return value;
}
// A ticket environment folder (bjenv) is not a repository: it holds one checkout per repository.
async function childRepos(directory) {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  const found = [];
  for (const e of entries) {
    if (found.length === 20) break;
    if (!e.isDirectory() || e.name.startsWith(".")) continue;
    const path = join(directory, e.name);
    if (
      await lstat(join(path, ".git")).then(
        () => true,
        () => false,
      )
    )
      found.push(await realpath(path));
  }
  return found.sort();
}
export async function snapshot(directory, home, options = {}) {
  let cwd;
  let workspace = [];
  try {
    cwd = await root(directory);
  } catch (e) {
    workspace = await childRepos(directory);
    if (!workspace.length) throw e;
    cwd = await realpath(directory);
  }
  const config = await projectConfig(home, cwd);
  let current = workspace.length
    ? null
    : await gitSnapshot(cwd, config.base, config.coverage ? excluded(config.coverage) : []);
  const branch =
    current?.branch ??
    (workspace.length
      ? (await run(["git", "branch", "--show-current"], workspace[0])).out.trim()
      : "");
  const ticket =
    options.ticket ||
    config.ticket ||
    /(?:^|[^A-Za-z0-9])([A-Z][A-Z0-9_]*-\d+)(?![A-Za-z0-9])/i.exec(branch)?.[1]?.toUpperCase() ||
    null;
  let bridge = { state: "offline", error: null, sessions: [], published: [] };
  let candidates = [];
  if (options.aos) {
    try {
      const data = await aosRequest(
        options.aos,
        `/api/workboard/context?cwd=${encodeURIComponent(cwd)}${ticket ? "&ticket=" + encodeURIComponent(ticket) : ""}`,
      );
      if (
        data.version !== 1 ||
        !Array.isArray(data.context?.repos) ||
        !Array.isArray(data.context?.sessions) ||
        !Array.isArray(data.published)
      )
        throw Error("Incompatible Agentic OS workboard API");
      candidates = data.context.repos
        .filter((r) => typeof r.cwd === "string" && typeof r.location === "string")
        .slice(0, 20);
      bridge = {
        state: "connected",
        sessions: data.context.sessions,
        published: data.published,
        errors: data.context.errors ?? [],
      };
    } catch (e) {
      bridge.error = e.message.slice(0, 500);
    }
  }
  const candidatesByPath = new Map(
    (workspace.length ? workspace : [cwd]).map((p) => [
      p,
      { cwd: p, ...candidates.find((r) => r.cwd === p) },
    ]),
  );
  for (const c of candidates) candidatesByPath.set(c.cwd, c);
  for (const p of config.linked ?? []) candidatesByPath.set(p, { cwd: p });
  const candidatesList = [...candidatesByPath.values()];
  const repos = [];
  for (let offset = 0; offset < candidatesList.length; offset += 4) {
    const batch = await Promise.all(
      candidatesList.slice(offset, offset + 4).map(async (candidate) => {
        try {
          const cfg = candidate.cwd === cwd ? config : await projectConfig(home, candidate.cwd);
          let s =
            candidate.cwd === cwd
              ? current
              : await gitSnapshot(
                  candidate.cwd,
                  cfg.base,
                  cfg.coverage ? excluded(cfg.coverage) : [],
                );
          const pr = await githubSnapshot(s.cwd, s.branch, home, candidate.github);
          if (!cfg.base && pr.state === "loaded" && pr.base !== s.baseLabel)
            s = await gitSnapshot(s.cwd, pr.base, cfg.coverage ? excluded(cfg.coverage) : []);
          const coverage = await readEvidence(s.cwd, cfg.coverage, s);
          return {
            ...s,
            location: candidate.location ?? null,
            pr: { ...pr, appliesToLocal: pr.state === "loaded" && !s.dirty && pr.head === s.head },
            coverage,
          };
        } catch (e) {
          return {
            cwd: candidate.cwd,
            location: candidate.location ?? null,
            error: e.message.slice(0, 1000),
            files: [],
          };
        }
      }),
    );
    repos.push(...batch);
  }
  const changed = repos.filter((r) => r.error || r.files.length);
  return {
    version: 1,
    cwd,
    ticket,
    at: Date.now(),
    repos: changed.length
      ? changed
      : repos.filter((r) => r.cwd === cwd || workspace.includes(r.cwd)),
    allRepos: repos.map((r) => ({ cwd: r.cwd, location: r.location })),
    bridge,
  };
}
export async function main(argv) {
  const [command, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (!rest[i].startsWith("--") || rest[i + 1] === undefined)
      throw Error("Expected --name value");
    flags[rest[i].slice(2)] = rest[i + 1];
  }
  const cwd = flags.cwd || process.cwd();
  const home = dataHome();
  if (command === "configure") return configure(cwd, JSON.parse(flags.json), home);
  if (command === "snapshot") {
    const value = await snapshot(cwd, home, { aos: flags.aos, ticket: flags.ticket });
    // `--share <path>`: other sessions on the same cwd and ticket reuse this copy for 15 s. A
    // failed write costs them a spawn, never this snapshot.
    if (flags.share) await atomic(flags.share, value).catch(() => undefined);
    return value;
  }
  throw Error("Commands: snapshot [--share <path>], configure --json <object>; both take --cwd <path>");
}
if (
  process.argv[1] &&
  (await realpath(process.argv[1]).catch(() => "")) === (await realpath(SCRIPT))
) {
  main(process.argv.slice(2))
    .then((value) => console.log(JSON.stringify(value)))
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
}
