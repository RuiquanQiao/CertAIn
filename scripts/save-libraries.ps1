# Commit every library in $Dir to the private git repository it lives in, and
# push. Prints "saved" only when the history on the remote holds exactly what is
# in the folders now; anything else prints the reason, and update-app.ps1 then
# takes a raw copy of the database instead.
param([Parameter(Mandatory)][string]$Dir)
$ErrorActionPreference = 'Continue'   # git reports progress on stderr
$env:GIT_TERMINAL_PROMPT = '0'; $env:GCM_INTERACTIVE = 'never'
function Git-In { & git -c core.quotepath=false -C $Dir @args 2>$null }
if (-not (Test-Path (Join-Path $Dir '.git'))) { 'not a git repository'; return }
$libs = @(Get-ChildItem -LiteralPath $Dir -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'library.json') } | ForEach-Object Name)
if (-not $libs) { 'no library here'; return }
Git-In add -- $libs
Git-In diff --cached --quiet
if ($LASTEXITCODE -ne 0) {
  Git-In commit -q -m ('Libraries ' + (Get-Date -Format 'yyyy-MM-dd HH:mm')) | Out-Null
  if ($LASTEXITCODE -ne 0) { 'commit failed'; return }
}
$url = Git-In remote get-url origin
if (-not $url) { 'committed here; there is no remote'; return }
# Users write keys into notes. What is pushed cannot be taken back, so nothing
# goes out while any commit not yet on the remote holds something like a key.
$new = Git-In log -p --no-color --no-textconv HEAD --not --remotes=origin
if ($new -cmatch '^\+.*(\bsk-[A-Za-z0-9_-]{16}|\bre_[A-Za-z0-9]{16}|gh[pousr]_[A-Za-z0-9]{20}|github_pat_|AIza[A-Za-z0-9_-]{30}|AKIA[A-Z0-9]{16}|-----BEGIN [A-Z ]*PRIVATE KEY)') { 'committed here; not pushed: a note holds something like a key'; return }
Git-In push -q origin HEAD | Out-Null
if ($LASTEXITCODE -ne 0) { 'committed here; push failed'; return }
$here = Git-In rev-parse HEAD
$there = (Git-In ls-remote origin HEAD) -split '\s' | Select-Object -First 1
if ($here -ne $there -or (Git-In status --porcelain -- $libs)) { 'the remote does not hold everything'; return }
'saved'
