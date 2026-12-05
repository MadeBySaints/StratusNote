<#
  StratusNote foreground-app helper.

  Prints one JSON line describing the window that has focus:
    {"process":"outlook","title":"Re: launch plan"}

  Used by electron/dictation/per-app.cjs to match the writing app (mail,
  chat, docs). Only the process name and window title are read.
#>

$ErrorActionPreference = "Stop"

Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;

public static class StratusNoteForeground
{
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr handle, StringBuilder text, int count);

    [DllImport("user32.dll")]
    public static extern int GetWindowThreadProcessId(IntPtr handle, out int processId);
}
'@

$handle = [StratusNoteForeground]::GetForegroundWindow()
$title = New-Object System.Text.StringBuilder 512
[void][StratusNoteForeground]::GetWindowText($handle, $title, 512)
$processId = 0
[void][StratusNoteForeground]::GetWindowThreadProcessId($handle, [ref]$processId)

$name = ""
if ($processId -gt 0) {
  try { $name = (Get-Process -Id $processId -ErrorAction Stop).ProcessName } catch { $name = "" }
}

Write-Output (ConvertTo-Json -Compress -InputObject @{
  process = $name
  title = $title.ToString()
})
