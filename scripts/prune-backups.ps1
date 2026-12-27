# Keep the newest $Keep data backups in $Dir and delete the older ones.
#
# Only folders named by update-app.ps1 (yyyy-MM-dd_HHmmss, optionally with a
# _label) are considered. Anything else in there, such as the git history
# bundle, is never touched.
param([Parameter(Mandatory)][string]$Dir, [int]$Keep = 5)
$ErrorActionPreference = 'Stop'
if ($Keep -lt 1) { throw 'Keep must be at least 1' }
$old = @(Get-ChildItem -LiteralPath $Dir -Directory |
  Where-Object { $_.Name -match '^\d{4}-\d{2}-\d{2}_\d{6}(_[\w-]+)?$' } |
  Sort-Object Name -Descending | Select-Object -Skip $Keep)
foreach ($d in $old) { Remove-Item -LiteralPath $d.FullName -Recurse -Force -Confirm:$false }
"pruned $($old.Count) old backup(s)"
