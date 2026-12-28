Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public struct WinRect { public int Left, Top, Right, Bottom; }
public class Win32 {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out WinRect rect);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@ | Out-Null

$p = Get-Process paige-desktop -EA SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $p) { Write-Host "no windowed paige-desktop process"; exit 1 }

[void][Win32]::SetForegroundWindow($p.MainWindowHandle)
Start-Sleep -Seconds 4
[void][Win32]::SetForegroundWindow($p.MainWindowHandle)
Start-Sleep -Seconds 2
$r = New-Object WinRect
[void][Win32]::GetWindowRect($p.MainWindowHandle, [ref]$r)
$w = $r.Right - $r.Left
$h = $r.Bottom - $r.Top
Write-Host "window: ${w}x${h} at $($r.Left),$($r.Top)"

$bmp = New-Object System.Drawing.Bitmap $w, $h
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($r.Left, $r.Top, 0, 0, $bmp.Size)
$out = "C:\Users\tonig\paige\custody\RC10-launch-$(Get-Date -Format 'HHmmss').png"
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Host "captured: $out"
