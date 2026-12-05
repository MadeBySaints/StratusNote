<#
  StratusNote text insertion helper.

  Called by electron/dictation/insert.cjs after the main process has put the
  transcript on the clipboard. Sends Ctrl+V with SendInput, checks whether the
  focused control refused the paste (or is a password field) and falls back to
  SendInput keystroke-by-keystroke with KEYEVENTF_UNICODE.

  Prints one JSON line on stdout: {"mode":"paste"|"type","ok":true}
#>
param(
  [ValidateSet("auto", "paste", "type", "copy")]
  [string]$Mode = "auto",
  [string]$TextFile,
  [switch]$DryRun,
  [switch]$Probe
)

$ErrorActionPreference = "Stop"

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class StratusNoteInput
{
    [StructLayout(LayoutKind.Sequential)]
    private struct KEYBDINPUT
    {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    // Windows sizes INPUT from its largest union member (MOUSEINPUT), which is
    // 40 bytes on x64 and 28 on x86. Declaring only KEYBDINPUT yields 32 on
    // x64, and SendInput then rejects every call with ERROR_INVALID_PARAMETER
    // (87) no matter which app has focus.
    [StructLayout(LayoutKind.Sequential)]
    private struct MOUSEINPUT
    {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct INPUT
    {
        [FieldOffset(0)] public uint type;
        [FieldOffset(8)] public KEYBDINPUT ki;
        // Never sent: present so the union (and therefore INPUT) is full size.
        [FieldOffset(8)] public MOUSEINPUT mi;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    public static int InputSize()
    {
        return Marshal.SizeOf(typeof(INPUT));
    }

    private static int lastError;
    public static int LastError { get { return lastError; } }

    private const uint INPUT_KEYBOARD = 1;
    private const uint KEYEVENTF_KEYUP = 0x0002;
    private const uint KEYEVENTF_UNICODE = 0x0004;
    private const ushort VK_CONTROL = 0x11;
    private const ushort VK_V = 0x56;
    private const ushort VK_C = 0x43;
    private const ushort VK_RETURN = 0x0D;
    private const ushort VK_TAB = 0x09;

    private static INPUT Direct(ushort vk, bool up)
    {
        INPUT input = new INPUT();
        input.type = INPUT_KEYBOARD;
        input.ki.wVk = vk;
        if (up) input.ki.dwFlags = KEYEVENTF_KEYUP;
        return input;
    }

    private static INPUT Unicode(ushort unit, bool up)
    {
        INPUT input = new INPUT();
        input.type = INPUT_KEYBOARD;
        input.ki.wScan = unit;
        input.ki.dwFlags = KEYEVENTF_UNICODE | (up ? KEYEVENTF_KEYUP : 0);
        return input;
    }

    private static bool Send(INPUT[] batch)
    {
        lastError = 0;
        if (SendInput((uint)batch.Length, batch, Marshal.SizeOf(typeof(INPUT))) == batch.Length) return true;
        lastError = Marshal.GetLastWin32Error();
        return false;
    }

    public static bool SendCtrlV()
    {
        return Send(new INPUT[]
        {
            Direct(VK_CONTROL, false),
            Direct(VK_V, false),
            Direct(VK_V, true),
            Direct(VK_CONTROL, true),
        });
    }

    public static bool SendCtrlC()
    {
        return Send(new INPUT[]
        {
            Direct(VK_CONTROL, false),
            Direct(VK_C, false),
            Direct(VK_C, true),
            Direct(VK_CONTROL, true),
        });
    }

    public static bool TypeText(string text)
    {
        foreach (char ch in text)
        {
            if (ch == '\r') continue;
            INPUT[] pair;
            if (ch == '\n' || ch == '\t')
            {
                ushort virtualKey = ch == '\n' ? VK_RETURN : VK_TAB;
                pair = new INPUT[] { Direct(virtualKey, false), Direct(virtualKey, true) };
            }
            else
            {
                pair = new INPUT[] { Unicode((ushort)ch, false), Unicode((ushort)ch, true) };
            }
            if (!Send(pair)) return false;
            System.Threading.Thread.Sleep(2);
        }
        return true;
    }
}
'@

if ($Probe) {
  $size = [StratusNoteInput]::InputSize()
  $expected = if ([IntPtr]::Size -eq 8) { 40 } else { 28 }
  Write-Output (ConvertTo-Json -Compress -InputObject @{ probe = $true; inputSize = $size; expected = $expected; ok = ($size -eq $expected) })
  exit 0
}

if ($Mode -eq "copy") {
  Write-Output (ConvertTo-Json -Compress -InputObject @{ mode = "copy"; ok = [StratusNoteInput]::SendCtrlC(); error = [StratusNoteInput]::LastError })
  exit 0
}

$text = ""
if ($TextFile -and (Test-Path -LiteralPath $TextFile)) {
  $text = [System.IO.File]::ReadAllText($TextFile, [System.Text.Encoding]::UTF8)
}

if (-not $text) {
  Write-Output (ConvertTo-Json -Compress -InputObject @{ mode = "none"; ok = $false; reason = "empty" })
  exit 0
}

if ($DryRun) {
  Write-Output (ConvertTo-Json -Compress -InputObject @{ mode = $Mode; ok = $true; dryRun = $true; length = $text.Length })
  exit 0
}

function Get-FocusedElement {
  try { return [System.Windows.Automation.AutomationElement]::FocusedElement } catch { return $null }
}

function Get-ValuePattern($element) {
  if ($null -eq $element) { return $null }
  try { return $element.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern) } catch { return $null }
}

$element = Get-FocusedElement
$pattern = Get-ValuePattern $element
$resolved = $Mode

if ($resolved -eq "auto") {
  $isPassword = $false
  if ($null -ne $pattern) {
    try { $isPassword = [bool]$pattern.Current.IsPassword } catch { $isPassword = $false }
  }
  $resolved = if ($isPassword) { "type" } else { "paste" }
}

$pasted = $false
if ($resolved -eq "paste") {
  $pasted = [StratusNoteInput]::SendCtrlV()
  Start-Sleep -Milliseconds 140

  # Verify the paste landed when the focused control exposes its value. A
  # control that does not support ValuePattern (most browsers, terminals)
  # cannot be checked, so it is trusted.
  if ($pasted -and $null -ne $pattern) {
    try {
      $current = [string]$pattern.Current.Value
      $probe = $text.Trim()
      if ($probe.Length -gt 24) { $probe = $probe.Substring(0, 24) }
      if ($probe.Length -ge 3 -and -not $current.Contains($probe)) {
        # Chromium/React fields can report the pre-paste value for a moment;
        # check once more before typing the whole transcript a second time.
        Start-Sleep -Milliseconds 180
        $current = [string]$pattern.Current.Value
        if (-not $current.Contains($probe)) { $resolved = "type" }
      }
    } catch {
      # Reading the value can fail on cross-process providers; trust the paste.
    }
  }
  if (-not $pasted) { $resolved = "type" }
}

$typed = $false
if ($resolved -eq "type") {
  $typed = [StratusNoteInput]::TypeText($text)
}

$ok = $pasted -or $typed
$errorCode = [StratusNoteInput]::LastError
$reason = ""
if (-not $ok) {
  $reason = if ($errorCode -ne 0) { "Paste failed (error $errorCode)" } else { "Paste failed (no error code)" }
}
Write-Output (ConvertTo-Json -Compress -InputObject @{
  mode = $resolved
  ok = $ok
  typed = $typed
  length = $text.Length
  error = $errorCode
  reason = $reason
})
