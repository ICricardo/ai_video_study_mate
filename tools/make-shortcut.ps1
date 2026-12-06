param(
  [Parameter(Mandatory = $true)][string]$Target,
  [string]$WorkDir = ""
)
# 在桌面和开始菜单建 AiMate 快捷方式
$ErrorActionPreference = "Stop"
$shell = New-Object -ComObject WScript.Shell

if (-not $WorkDir) { $WorkDir = Split-Path -Parent $Target }

$targets = @(
  (Join-Path ([Environment]::GetFolderPath('Desktop')) 'AiMate.lnk'),
  (Join-Path ([Environment]::GetFolderPath('StartMenu')) 'Programs\AiMate.lnk')
)

foreach ($lnkPath in $targets) {
  $dir = Split-Path -Parent $lnkPath
  if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  $lnk = $shell.CreateShortcut($lnkPath)
  $lnk.TargetPath = $Target
  $lnk.WorkingDirectory = $WorkDir
  $lnk.IconLocation = "$Target,0"
  $lnk.Description = "AiMate - AI 伴学"
  $lnk.Save()
  Write-Output "shortcut -> $lnkPath"
}
