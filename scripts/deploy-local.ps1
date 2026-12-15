[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string] $Artifact,
  [Parameter(Mandatory = $true)][string] $InstallDirectory,
  [switch] $Restart
)

$ErrorActionPreference = 'Stop'
$install = Get-Item -LiteralPath $InstallDirectory
$source = Get-Item -LiteralPath $Artifact
$exe = Get-Item -LiteralPath (Join-Path $install.FullName 'AI-Video-Workbench.exe')
$resources = Get-Item -LiteralPath (Join-Path $install.FullName 'resources')
$current = Get-Item -LiteralPath (Join-Path $resources.FullName 'app.asar')
foreach ($entry in @($install, $resources, $exe, $current, $source)) {
  if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Symbolic link: $($entry.FullName)" }
}
if ($source.PSIsContainer -or $source.Extension -ne '.asar' -or $source.Length -lt 100000 -or $source.FullName -eq $current.FullName) {
  throw 'Select a complete candidate or backup ASAR.'
}
$open = @(Get-Process -Name 'AI-Video-Workbench' -ErrorAction SilentlyContinue | Where-Object Path -eq $exe.FullName)
if ($open.Count) { throw 'Close the installed workbench before replacing app.asar.' }

$root = Split-Path -Parent $PSScriptRoot
$rollback = Join-Path $root 'rollback'
New-Item -ItemType Directory -Path $rollback -Force | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$nonce = [Guid]::NewGuid().ToString('N')
$backup = Join-Path $rollback ('app-' + $stamp + '-' + $nonce.Substring(0, 8) + '.asar')
$staged = Join-Path $resources.FullName ('app.asar.' + $nonce)
$desired = (Get-FileHash -Algorithm SHA256 -LiteralPath $source.FullName).Hash
$original = (Get-FileHash -Algorithm SHA256 -LiteralPath $current.FullName).Hash
function Write-InPlace([string]$InputFile, [string]$Destination) {
  $sourceStream = [IO.File]::Open($InputFile, 'Open', 'Read', 'Read')
  try {
    $targetStream = [IO.File]::Open($Destination, 'Open', 'Write', ([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
    try {
      $sourceStream.CopyTo($targetStream)
      $targetStream.SetLength($sourceStream.Length)
      $targetStream.Flush($true)
    } finally { $targetStream.Dispose() }
  } finally { $sourceStream.Dispose() }
}
try {
  [IO.File]::Copy($source.FullName, $staged, $false)
  if ((Get-FileHash -Algorithm SHA256 -LiteralPath $staged).Hash -ne $desired) { throw 'Staged ASAR failed SHA-256 verification.' }
  try { [IO.File]::Replace($staged, $current.FullName, $backup) }
  catch {
    $reason = $_.Exception
    while ($reason.InnerException) { $reason = $reason.InnerException }
    if (($reason.HResult -band 65535) -notin @(32,33) -or !(Test-Path -LiteralPath $current.FullName) -or !(Test-Path -LiteralPath $staged)) { throw }
    Write-Warning '检测到其他进程持有 ASAR 句柄。先保存并校验回滚文件，再尝试原地写入。'
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $current.FullName).Hash -ne $original) { throw 'ASAR changed before the write fallback.' }
    if (!(Test-Path -LiteralPath $backup)) { [IO.File]::Copy($current.FullName,$backup,$false) }
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $backup).Hash -ne $original) { throw 'ASAR backup failed SHA-256 verification.' }
    try {
      Write-InPlace $staged $current.FullName
      if ((Get-FileHash -Algorithm SHA256 -LiteralPath $current.FullName).Hash -ne $desired) { throw 'In-place ASAR failed SHA-256 verification.' }
    } catch {
      $failure = $_
      try {
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath $current.FullName).Hash -ne $original) { Write-InPlace $backup $current.FullName }
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath $current.FullName).Hash -ne $original) { throw 'Restore failed verification.' }
      } catch { throw "写入或恢复被占用阻挡。回滚备份已保留在 $backup。" }
      throw $failure
    }
  }
  if ((Get-FileHash -Algorithm SHA256 -LiteralPath $current.FullName).Hash -ne $desired) { throw 'Installed ASAR failed SHA-256 verification.' }
  [pscustomobject]@{ Installed = $current.FullName; Backup = $backup; SHA256 = $desired }
} finally { if (Test-Path -LiteralPath $staged -PathType Leaf) { Remove-Item -LiteralPath $staged -Force } }
if ($Restart) { Start-Process -FilePath $exe.FullName }

