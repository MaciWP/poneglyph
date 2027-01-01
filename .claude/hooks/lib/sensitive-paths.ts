// The sensitive files that `permissions.deny` in settings.global.json keeps from Claude, for a host
// whose own file permissions take a path, not a pattern (agy). The test compares both lists.
import { realpathSync } from "node:fs";
import { basename, isAbsolute, relative, resolve } from "node:path";

function sensitiveName(path: string): boolean {
  const parts = path.replaceAll("\\", "/").toLowerCase().split("/").filter(Boolean);
  const name = parts.pop() ?? "";
  if (parts.includes("secrets") || parts.includes("credentials")) return true;
  if (name === ".env" || (name.startsWith(".env.") && name !== ".env.example")) return true;
  if (name.endsWith(".pem") || name.includes("credentials")) return true;
  return name.includes("secret") && !/\.(?:ts|py)$/.test(name);
}

const isSshKey = (file: string) => /[\\/]\.ssh[\\/]id_[^\\/]*$/i.test(file);

/** Folders above `cwd` do not count: a project may itself live under one named `secrets`. */
export function isSensitivePath(path: string, cwd: string): boolean {
  const full = resolve(cwd, path);
  // A link with an innocent name still opens the file it points to.
  let real = full;
  let realCwd = cwd;
  try { real = realpathSync(full); realCwd = realpathSync(cwd); } catch { /* a file not written yet */ }
  const inside = (file: string, root: string) => {
    const rel = relative(root, file);
    return rel.startsWith("..") || isAbsolute(rel) ? file : rel || basename(file);
  };
  return isSshKey(full) || isSshKey(real) || sensitiveName(inside(full, cwd)) || sensitiveName(inside(real, realCwd));
}
