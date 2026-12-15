[CmdletBinding()]
param(
  [Parameter(Mandatory)][long]$Hwnd,
  [Parameter(Mandatory)][int]$WorkAreaWidth,
  [Parameter(Mandatory)][int]$WorkAreaHeight,
  [Parameter(Mandatory)][int]$ActorX,
  [Parameter(Mandatory)][int]$ActorY,
  [Parameter(Mandatory)][int]$ActorSize,
  [ValidateSet('Hit','Click','Drag','DragEdge')][string]$Action='Hit'
)
$ErrorActionPreference='Stop'
Add-Type @"
using System;
using System.Runtime.InteropServices;

public static class PetHit {
  [StructLayout(LayoutKind.Sequential)] public struct Pt { public int x, y; }
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int left, top, right, bottom; }
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr win);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr win, out Rect area);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out Pt point);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Pt point);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr win, uint flags);
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
}
"@
$null=[PetHit]::SetThreadDpiAwarenessContext([IntPtr]::new(-4))
$overlay=[IntPtr]::new($Hwnd)
if ($overlay -eq [IntPtr]::Zero -or ![PetHit]::IsWindowVisible($overlay)) { throw 'The visible desktop pet window was not found.' }
$native=[PetHit+Rect]::new()
if (![PetHit]::GetWindowRect($overlay,[ref]$native)) { throw 'Cannot read pixel bounds.' }
$original=[PetHit+Pt]::new()
if (![PetHit]::GetCursorPos([ref]$original)) { throw 'Cannot read cursor position.' }
$outside=[PetHit+Pt]::new()
$inside=[PetHit+Pt]::new()
$scaleX=($native.right-$native.left)/$WorkAreaWidth
$scaleY=($native.bottom-$native.top)/$WorkAreaHeight
$outside.x=$native.right-70
$outside.y=$native.top+90
$inside.x=$native.left+[int](($ActorX+$ActorSize/2)*$scaleX)
$inside.y=$native.top+[int](($ActorY+$ActorSize/2)*$scaleY)
try {
  $null=[PetHit]::SetCursorPos($inside.x,$inside.y)
  Start-Sleep -Milliseconds 300
  $hitActor=[PetHit]::GetAncestor([PetHit]::WindowFromPoint($inside),2)
  $hitOutside=[PetHit]::GetAncestor([PetHit]::WindowFromPoint($outside),2)
  if ($hitActor -ne $overlay) { throw "The painted pet did not receive native hit-testing at ($($inside.x),$($inside.y)). Hit $hitActor, expected $overlay." }
  if ($hitOutside -eq $overlay -or $hitOutside -eq [IntPtr]::Zero) { throw 'The background was not click-through.' }
  if ($Action -ne 'Hit') {
    [PetHit]::mouse_event(2,0,0,0,[UIntPtr]::Zero)
    Start-Sleep -Milliseconds 100
    if ($Action -eq 'Drag') {
      $null=[PetHit]::SetCursorPos($inside.x+93,$inside.y-40)
      Start-Sleep -Milliseconds 220
    } elseif ($Action -eq 'DragEdge') {
      $null=[PetHit]::SetCursorPos($native.right-5,$native.bottom-5)
      Start-Sleep -Milliseconds 400
    }
    [PetHit]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
    Start-Sleep -Milliseconds 250
  }
  'Native Windows pet input ' + $Action + ' passed.'
} finally {
  if ($Action -ne 'Hit') { [PetHit]::mouse_event(4,0,0,0,[UIntPtr]::Zero) }
  $null=[PetHit]::SetCursorPos($original.x,$original.y)
}
