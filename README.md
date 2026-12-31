# Poneglyph

Personal orchestration layer for Claude Code, Codex, Grok Build, Antigravity (`agy`)
and FreeHand. The adapters share doctrine, skills, command sources and quality checks. Native
entrypoints adapt each host's contracts; model behavior, permissions and
authentication remain host-specific. Grok reuses Claude discovery with inherited
Claude hooks disabled, then adds the native Poneglyph hook.

> **This file is the single source of truth for installation.**
> The steps below are for **Windows 11 (PowerShell, no admin)**. On macOS and Linux install Bun and
> Git your usual way, do step 3 and go to [Global installation](#global-installation).

The repositories before this one are private, and one had this same name: never merge, mirror or publish their
Git history. Before pushing from an old copy, check that its remote is the private one.

---

## How Poneglyph works

Poneglyph gives coding agents a shared working method. You provide goals and
decisions; the agent uses instructions, tools, and evidence to carry out the work.
`/sync-poneglyph` installs it. Skills provide task-specific instructions.

| Layer | When it applies | Benefit | Cost or limit |
|---|---|---|---|
| **Poneglyph** | Across projects and supported hosts | Reuse one maintained set of working principles and skills | Context and maintenance costs; host behavior still differs |
| **`dev-workflow`** | A job too big for one sitting, or split between sessions | Another session can go on from the plan; no file has two owners | Writing and updating the plan |

Shared instructions travel through host adapters. Permissions and authentication
remain native. Skills and hook hints support the agent; they do not guarantee
that every instruction is followed.

### Working on code

Small and medium changes follow [`CLAUDE.md`](CLAUDE.md) and need no skill: look for what
exists, make the smallest change, check it for real.
Work of several parts or sessions uses the [`dev-workflow`](.claude/skills/dev-workflow/SKILL.md)
skill: a plan whose parts each have a check, one owner per file when it is split, and how to
resume it another day. High-impact work waits for approval at any size.
Closing a task does not authorize a commit, push, or merge.

---

## What you need

| Tool | Why | Required? |
|------|-----|-----------|
| **Bun** ≥ 1.3 | Runs every hook (`.ts`) and the test suite (`bun test`) | **Yes** |
| **Git** (PortableGit) | Version control | **Yes** |

---

## Install: step by step

### 1. Bun (portable, no admin)

```powershell
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ProgressPreference = 'SilentlyContinue'
$rel   = Invoke-RestMethod "https://api.github.com/repos/oven-sh/bun/releases/latest" -Headers @{ "User-Agent" = "ps" }
$asset = $rel.assets | Where-Object { $_.name -eq 'bun-windows-x64.zip' } | Select-Object -First 1
$zip   = "$env:TEMP\bun-windows-x64.zip"
Invoke-WebRequest $asset.browser_download_url -OutFile $zip -UseBasicParsing
$tmp = "$env:TEMP\bun-extract"; Expand-Archive $zip -DestinationPath $tmp -Force
$bunExe = Get-ChildItem $tmp -Recurse -Filter bun.exe | Select-Object -First 1
$binDir = "$env:USERPROFILE\.bun\bin"; New-Item -ItemType Directory -Force $binDir | Out-Null
Copy-Item $bunExe.FullName "$binDir\bun.exe" -Force
# Persist on User PATH
$userPath = [Environment]::GetEnvironmentVariable("Path","User")
if ($userPath -notlike "*$binDir*") { [Environment]::SetEnvironmentVariable("Path", "$userPath;$binDir", "User") }
& "$binDir\bun.exe" --version
```

> **Do NOT** use `irm bun.sh/install.ps1 | iex`: remote-script execution is the
> exact risk class the repo blocks in `permissions.deny` (`curl * | sh`).

Uninstall: remove `%USERPROFILE%\.bun` and strip `…\.bun\bin` from the user PATH.

### 2. Git (PortableGit, no admin)

```powershell
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$rel = Invoke-RestMethod "https://api.github.com/repos/git-for-windows/git/releases/latest" -Headers @{ "User-Agent" = "ps" }
$asset = $rel.assets | Where-Object { $_.name -match 'MinGit-.*-64-bit\.zip' -and $_.name -notmatch 'busybox' } | Select-Object -First 1
$ProgressPreference = 'SilentlyContinue'
$zip = "$env:TEMP\MinGit.zip"; $dest = "$env:LOCALAPPDATA\Programs\PortableGit"
Invoke-WebRequest $asset.browser_download_url -OutFile $zip -UseBasicParsing
Expand-Archive $zip -DestinationPath $dest -Force
# Persist on User PATH
$gitCmd = "$dest\cmd"; $userPath = [Environment]::GetEnvironmentVariable("Path","User")
if ($userPath -notlike "*$gitCmd*") { [Environment]::SetEnvironmentVariable("Path", "$userPath;$gitCmd", "User") }
# Set your own identity: git config --global user.name / user.email
git config --global core.autocrlf true
git config --global init.defaultBranch main
git config --global pull.rebase false
```

### 3. Clone + install deps

On Windows open a new PowerShell first: this one does not have the new PATH yet.

```powershell
git clone https://github.com/MaciWP/poneglyph.git
cd poneglyph
bun install --frozen-lockfile
```

### 4. ⚠️ settings.json PATH: the critical Windows gotcha

Claude Code **does not expand** `${HOME}` / `${PATH}` inside `settings.json`
`env` (GitHub issue [#4276](https://github.com/anthropics/claude-code/issues/4276)),
and on Windows it **replaces** the process PATH with the literal `env.PATH`
string. A Unix-style value (`${HOME}/.bun/bin:...`) therefore wipes `bun`, `git`
and everything else from PATH → hooks and `bun test` fail.

This repo's `.claude/settings.global.json` ships the global profile. Its ignored
machine overlay supplies the **explicit Windows `env.PATH`**
(absolute dirs, `;`-separated, `bun\bin` first). If your username or tool
locations differ, regenerate it:

```powershell
$bun  = "$env:USERPROFILE\.bun\bin"
$git  = "$env:LOCALAPPDATA\Programs\PortableGit\cmd"
$real = "$bun;$git;" + [Environment]::GetEnvironmentVariable("PATH","Machine") + ";" + [Environment]::GetEnvironmentVariable("PATH","User")
# Put $real (backslashes escaped as \\) into .claude/settings.machine.json -> env.PATH
```

> **Restart Claude Code after editing `settings.json`**: `env` is injected at
> startup; a running session keeps the old PATH.

### 5. Verify

```powershell
bun --version
git --version
bun test ./.claude/hooks/   # -> 0 fail
```

If `bun` is "not found" inside Claude Code's Bash tool: you skipped the
**restart** in Step 4, or `env.PATH` doesn't include `…\.bun\bin`.

---

## How global hooks resolve

Hooks run from the synced **user** layer through `$HOME/.claude/hooks/`. This
keeps them available in every project:

```json
"command": "bun \"$HOME/.claude/hooks/security-gate.ts\""
```

The Poneglyph repository itself intentionally declares no hooks in its project
`settings.json`; Claude loads user and project settings together, so duplicating
the registrations there would execute each hook twice.

Which hook runs on which event, and what each one does: [`.claude/rules/paths/hooks.md`](.claude/rules/paths/hooks.md).

---

## Global installation

Poneglyph applies across projects through the configuration folder of each host. The
Claude synchronizer owns links plus the generated user settings profile; it does
not copy those hooks into the project scope.

```bash
bun .claude/commands/sync-poneglyph.ts --execute --backup --force
```

`/sync-poneglyph` finds which hosts are installed, shows them, asks once (not with `--force`) and installs each one. Options:
`--help`. How to read the result: [`.claude/commands/sync-poneglyph.md`](.claude/commands/sync-poneglyph.md).
Review new hooks in Codex `/hooks` before they can run.

After a configuration change run `bun run doctor` (`doctor:fast` skips the tests): sync status, native
validation, tests, always-loaded size and privacy terms from the ignored `.claude/doctor.local.json`.

The current bridge topology and verification commands live in
[`.claude/docs/harness-adapters.md`](./.claude/docs/harness-adapters.md).

---

## Layout

| Path | What |
|------|------|
| `CLAUDE.md` | Global doctrine: linked into `~/.claude/` (copied on Windows), and the source of the `AGENTS.md` generated for Codex, Antigravity and FreeHand |
| `AGENTS.md` | Repository addendum read by Claude (via `.claude/CLAUDE.md`) and Codex; avoids repeating the global doctrine |
| `.claude/settings.global.json` | Claude user profile source, including global hooks |
| `.claude/settings.json` | Hook-free project profile |
| `.claude/skills/` | Shared core skill source; linked directories retain their supporting resources |
| `.claude/hooks/` | Shared hook logic, native event adapters and tests |
| `.claude/commands/` | `/sync-poneglyph` |
| `.claude/plans/` | Open plans (`{NNN}-{slug}/`) |
| `.claude/docs/` | On-demand references: adapters, validator, factory mode, long commands |

---

## Troubleshooting

| Symptom | Cause | Fix |
|---------|-------|-----|
| `bun: command not found` in Bash tool | `env.PATH` wrong, or no restart | Fix Step 4 + restart Claude Code |
| Claude hook fires twice in Poneglyph | hook registered in both user and project settings | Keep hooks only in `settings.global.json`; rerun sync |
| Codex lacks Poneglyph behavior | Codex adapter not installed | Run `sync-codex.ts --execute --backup --force` |
| `bun test` fails to find files | wrong cwd | run from repo root |

## License

[MIT](LICENSE). Built by [Oriol Macias](https://oriolmacias.dev).
