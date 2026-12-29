# CI only: the interface font, as it is on a Windows 11 PC. Without it every width measured is another font's.
$ErrorActionPreference = 'Stop'
$file = 'C:\Windows\Fonts\NotoSansSC-VF.ttf'
if (-not (Test-Path $file)) {
  $src = Join-Path $env:RUNNER_TEMP 'NotoSansSC-VF.ttf'
  Invoke-WebRequest 'https://raw.githubusercontent.com/google/fonts/main/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf' -OutFile $src
  Copy-Item $src $file
}
New-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts' -Name 'Noto Sans SC (TrueType)' -Value 'NotoSansSC-VF.ttf' -PropertyType String -Force | Out-Null
Restart-Service FontCache -ErrorAction SilentlyContinue
Add-Type -Name F -Namespace N -MemberDefinition '[DllImport("gdi32.dll", CharSet=CharSet.Unicode)] public static extern int AddFontResource(string f);'
"fonts added: $([N.F]::AddFontResource($file)), $((Get-Item $file).Length) bytes"
