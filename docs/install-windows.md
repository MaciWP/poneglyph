# Install on Windows 11

For PowerShell, without admin rights. On macOS and Linux follow the [README](../README.md#install).

## 1. Bun (portable, no admin)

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

## 2. Git (PortableGit, no admin)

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

## 3. Clone + install deps

On Windows open a new PowerShell first: this one does not have the new PATH yet.

```powershell
git clone https://github.com/oriolmaciasdev/poneglyph.git
cd poneglyph
bun install --frozen-lockfile
```

## 4. ⚠️ settings.json PATH: the critical Windows gotcha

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

## 5. Verify

```powershell
bun --version
git --version
bun test ./.claude/hooks/   # -> 0 fail
```

If `bun` is "not found" inside Claude Code's Bash tool: you skipped the
**restart** in Step 4, or `env.PATH` doesn't include `…\.bun\bin`.

Then go on with [Global installation](../README.md#global-installation).
