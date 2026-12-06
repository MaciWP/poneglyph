import { mkdir, readFile, writeFile, rename, stat } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { randomUUID } from "node:crypto";
import { contained, gitSnapshot, safeRelative, sha } from "./git.mjs";
import { parseCoverage, coverageFor } from "./coverage.mjs";

export async function jsonRead(path, fallback = null) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return fallback;
    throw e;
  }
}
export async function atomic(path, value) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${randomUUID()}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  await rename(tmp, path);
}
export const excluded = (config) => [
  ...new Set([config.report, config.baseline?.report, ...(config.exclude ?? [])].filter(Boolean)),
];
// `command` and `baseline` are still accepted so a saved configuration keeps loading: nothing
// runs the command or compares against the baseline, whose report only stays out of the changes.
export function validationConfig(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw Error("Configure a coverage report first");
  const report = safeRelative(raw.report);
  if (!["lcov", "cobertura"].includes(raw.format)) throw Error("Format must be lcov or cobertura");
  if (
    raw.command !== undefined &&
    (!Array.isArray(raw.command) ||
      raw.command.length === 0 ||
      raw.command.length > 100 ||
      raw.command.some((x) => typeof x !== "string" || !x || x.includes("\0") || x.length > 8000))
  )
    throw Error("Command must be an argv array");
  if (
    raw.baseline &&
    (typeof raw.baseline.revision !== "string" || !/^[a-f0-9]{40,64}$/.test(raw.baseline.revision))
  )
    throw Error("Baseline needs its exact commit SHA");
  if (raw.baseline) {
    safeRelative(raw.baseline.report);
    if (!["lcov", "cobertura"].includes(raw.baseline.format ?? raw.format))
      throw Error("Invalid baseline format");
  }
  if (
    raw.exclude !== undefined &&
    (!Array.isArray(raw.exclude) ||
      raw.exclude.length > 30 ||
      raw.exclude.some((p) => {
        safeRelative(p);
        return p.replaceAll("./", "").replaceAll("/", "") === "";
      }))
  )
    throw Error("Exclude must contain explicit output paths");
  return {
    report,
    format: raw.format,
    ...(raw.exclude ? { exclude: raw.exclude } : {}),
    ...(raw.command ? { command: raw.command } : {}),
    ...(raw.baseline
      ? {
          baseline: {
            report: raw.baseline.report,
            revision: raw.baseline.revision,
            format: raw.baseline.format ?? raw.format,
          },
        }
      : {}),
  };
}
// pytest-cov writing Cobertura XML, read from where pytest reads its options.
const PYTEST_FILES = [
  ["pytest.ini", "pytest"],
  ["pyproject.toml", "tool.pytest.ini_options"],
  ["setup.cfg", "tool:pytest"],
  ["tox.ini", "pytest"],
];
export async function detectCoverage(cwd) {
  for (const [file, section] of PYTEST_FILES) {
    const raw = await readFile(join(cwd, file), "utf8").catch(() => null);
    const header = raw?.match(
      new RegExp(`^\\[${section.replace(/[.:]/g, "\\$&")}\\][^\\n]*$`, "m"),
    );
    if (!raw || !header) continue;
    const rest = raw.slice(header.index + header[0].length);
    const end = rest.search(/^\[/m);
    const options = end < 0 ? rest : rest.slice(0, end);
    const m = /--cov-report[= ]["']?xml(?::([^\s"',\]]+))?/.exec(options);
    if (!m || (m[1] && isAbsolute(m[1]))) return null;
    return { report: m[1] ?? "coverage.xml", format: "cobertura" };
  }
  return null;
}
// The repository's saved configuration; without a coverage entry, the detected one.
export async function projectConfig(home, cwd) {
  const config = await jsonRead(join(home, "projects", `${sha(cwd)}.json`), {});
  if (config.coverage) return config;
  const coverage = await detectCoverage(cwd);
  return coverage ? { ...config, coverage } : config;
}
async function readReport(cwd, config) {
  const path = await contained(cwd, config.report);
  const s = await stat(path);
  if (s.size > 32 * 1024 * 1024) throw Error("Coverage report too large");
  const content = await readFile(path, "utf8");
  return { report: parseCoverage(content, config.format, cwd), mtime: s.mtimeMs };
}
// How many changed files were written after the report: nothing here runs the coverage, so
// the report's age against the changes is all that says whether its figure is still theirs.
async function changedAfter(cwd, files, mtime) {
  const newer = await Promise.all(
    files
      .filter((f) => f.kind !== "deleted")
      .slice(0, 100)
      .map((f) =>
        stat(join(cwd, f.path)).then(
          (x) => x.mtimeMs > mtime,
          () => false,
        ),
      ),
  );
  return newer.filter(Boolean).length;
}
export async function readEvidence(cwd, config, snapshot) {
  if (!config) return { state: "missing", coverage: null };
  config = validationConfig(config);
  const s = snapshot ?? (await gitSnapshot(cwd, undefined, excluded(config)));
  let parsed;
  try {
    parsed = await readReport(cwd, config);
  } catch (e) {
    return { state: e.code === "ENOENT" ? "missing" : "error", detail: e.message, coverage: null };
  }
  const coverage = coverageFor(
    parsed.report,
    Object.fromEntries(
      s.files.filter((f) => !f.binary && f.kind !== "deleted").map((f) => [f.path, f.lines]),
    ),
  );
  return { state: (await changedAfter(cwd, s.files, parsed.mtime)) ? "stale" : "read", coverage };
}
