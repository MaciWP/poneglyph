// One resolver for every headless `claude -p` the repo launches.
//
// 2026-09-03: 82 headless sessions in a day, 44 on Opus because a script passed no
// `--model` (the print default is not the cheap tier) and 29 on Fable by explicit choice.
// From now on a script never inherits the host default: it runs on the mid tier, and
// an expensive one needs `--allow-expensive` on top of Oriol's permission.
import { EXPENSIVE_MODEL_RE, MID_TIER } from "../../hooks/lib/headless-models";

export class ExpensiveModelRefused extends Error {}

// Pure. `argv` is the script's own argv (without bun/script). `--model X` overrides the
// default; X matching /fable|opus/ throws unless `--allow-expensive` is present too.
export function resolveHeadlessModel(argv: string[]): { model: string; dryRun: boolean } {
  // Both spellings are the same flag to every CLI that accepts it. Reading only the
  // space-separated form let `--model=claude-opus-5` walk past the expensive-tier refusal
  // and silently run on the cheap default instead.
  const equals = argv.find((a) => a.startsWith("--model="))?.slice("--model=".length);
  const i = argv.indexOf("--model");
  const model = equals ?? (i >= 0 ? argv[i + 1] : undefined) ?? MID_TIER;
  if (EXPENSIVE_MODEL_RE.test(model) && !argv.includes("--allow-expensive")) {
    throw new ExpensiveModelRefused(
      `refusing headless run on "${model}": Fable/Opus cost several times the cheap tiers and are never the default. ` +
        `Use the default (${MID_TIER}) or pass --allow-expensive together with the user's this-turn permission.`,
    );
  }
  return { model, dryRun: argv.includes("--dry-run") };
}
