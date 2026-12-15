[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$InstallDirectory,
  [Parameter(Mandatory)][string]$Icon,
  [Parameter(Mandatory)][string]$RollbackDirectory
)
$ErrorActionPreference='Stop'
$install=(Get-Item -LiteralPath $InstallDirectory).FullName
$exe=Join-Path $install 'AI-Video-Workbench.exe'
$iconFile=Get-Item -LiteralPath $Icon
if (!(Test-Path -LiteralPath $exe -PathType Leaf) -or $iconFile.Extension -ne '.ico') { throw 'Installed workbench or source ICO is missing.' }
$desktop=[Environment]::GetFolderPath('DesktopDirectory')
$shell=New-Object -ComObject WScript.Shell
$links=@(Get-ChildItem -LiteralPath $desktop -File -Filter '*.lnk' | Where-Object {
  $link=$shell.CreateShortcut($_.FullName)
  [string]::Equals($link.TargetPath,$exe,[StringComparison]::OrdinalIgnoreCase)
})
if ($links.Length -ne 1) { throw "Expected exactly one desktop shortcut referring to the installed workbench, found $($links.Length)." }
$original=$links[0]
$rollback=Join-Path $RollbackDirectory ('v23-shortcut-'+(Get-Date -Format 'yyyyMMdd-HHmmss')+'.lnk')
[IO.File]::Copy($original.FullName,$rollback,$false)
$destination=Join-Path $install 'icon.ico'
if (Test-Path -LiteralPath $destination -PathType Leaf) {
  [IO.File]::Copy($destination,([IO.Path]::ChangeExtension($rollback,'.ico')),$false)
}
Copy-Item -LiteralPath $iconFile.FullName -Destination $destination -Force
$shortcut=$shell.CreateShortcut($original.FullName)
$shortcut.IconLocation=$destination+',0'
$shortcut.Save()
$check=$shell.CreateShortcut($original.FullName)
if ($check.TargetPath -ne $exe -or !$check.IconLocation.StartsWith($destination,[StringComparison]::OrdinalIgnoreCase)) {
  [IO.File]::Copy($rollback,$original.FullName,$true)
  throw 'Desktop shortcut verification failed.'
}
[pscustomobject]@{ Shortcut=$original.FullName; Backup=$rollback; Icon=$destination }
