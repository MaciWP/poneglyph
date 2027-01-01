# Configuration source checks

`check-config.ts` checks the source in this repository. It says nothing about how an agent behaves or
whether an installation works.

```bash
bun run check:config                              # tracked files and non-ignored additions
bun run check:config --staged                     # exactly what is in the Git index
bun run check:config --root /path/to/private-addon
```

One implementation, [check-config.ts](../scripts/check-config.ts), used by the
[pre-commit hook](../scripts/pre-commit.ts), [doctor](../scripts/doctor.ts), [CI](../../.github/workflows/ci.yml) and,
through the root `action.yml`, the private addon's CI (`oriolmaciasdev/poneglyph@<reviewed-full-SHA>`).
It never changes the index, follows source links, starts hooks or MCP servers, or calls a model.

Exit codes: **0** no errors, **1** errors, **2** could not finish. An empty skill inventory is an error.
The pre-commit hook then runs the tests on the working files, not on the staged ones.

## What it blocks

| Surface | Rule | Basis |
|---|---|---|
| Skill | YAML mapping, name equal to its folder, description, non-empty body; core skills also need `## Definition of Done` and `## Quality Bar` with prose | [Agent Skills](https://agentskills.io/specification); the two headings are a [project convention](../skills/harness-config/references/skill.md) |
| Names | Lowercase kebab-case, 1-64 characters, no collision between skills and commands | Project convention |
| Description | 1-1024 Unicode code points after decoding the YAML | Agent Skills; for commands, project convention |
| Optional fields | Documented types | Agent Skills and [Claude fields](https://code.claude.com/docs/en/skills) |
| Links | Inline links `[text](path)` to local files resolve: skills and their references, commands, `.claude/docs`, rules and root files. In an addon, only skill entrypoints. Fenced and inline code is skipped, indented code is not. Not checked: plans, which are records, output styles, roles, plugins and reference-style links | Project |
| JSON, YAML, TOML | Known configuration files parse to a mapping | `smol-toml`, because Bun 1.3.14 accepts `[broken` |
| Hooks and settings | Registration shape, handler, timeout and async types, scripts that exist, value types. The project `settings.json` holds only `$schema` and `respectGitignore` | [Claude hooks](https://code.claude.com/docs/en/hooks) |
| MCP | A command or an HTTP(S) URL, not both; no credentials in URLs | Common subset |
| Plugin and marketplace | Name, version, skill paths, basic shape | [Plugins](https://code.claude.com/docs/en/plugins-reference) |
| Private addon | Only its own skills, memory, tests and manifests: no doctrine, agents, commands, hooks or MCP. The core never names it in its settings | Core and addon boundary |
| Source | No symlinks, case collisions, machine-private files, ignored skills or binary configuration | Privacy and Windows |

Warnings, not errors: a body of 500 lines or more, unknown metadata, a description the Claude listing may cut,
binary files, no privacy terms supplied.

**A new limit** needs evidence, a row here, a rule id, a fixture in `check-config.test.ts`, and a run against the current
catalog first: if something fails, ship a warning or fix those files in the same change.

## Privacy

- `.claude/doctor.local.json`, ignored by Git, holds `{ "privacyTerms": ["private marker"] }`. All tracked text and
  file names are searched, old plans included; findings do not print the match. A malformed file fails.
- It is **not a secret scanner**. CI also scans the whole Git history with Gitleaks. `.gitleaksignore` lists
  only reviewed synthetic fixtures, by commit, path, rule and line; inline `gitleaks:allow` is ignored.
- Never put private terms in a public workflow, or give secrets to code from an untrusted PR.

## What it does not prove

- Effective permissions, hook execution or trust, model access, or that a skill activates, on any host.
- That a merge is blocked: Husky can be skipped, and required checks are set on GitHub, not here.
- That removed content is gone from copies already published
  ([GitHub guide](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository)).
