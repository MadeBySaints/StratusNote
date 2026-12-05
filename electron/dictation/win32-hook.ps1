<#
  StratusNote keyboard watcher.

  Installs a WH_KEYBOARD_LL hook and prints one JSON object per line on
  stdout: {"type":"ready"}, then "down"/"up" for the configured hotkey and
  "escape" for Esc. Escape is observed passively and always passed on to the
  app that has focus; the hotkey itself is swallowed only when the user asked
  for that, so it does not also trigger shortcuts in the foreground app.

  Run by electron/dictation/hotkey.cjs with:
    powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File win32-hook.ps1 ^
      -Vk 32 -Ctrl 1 -Alt 0 -Shift 1 -Win 0 -Swallow 1
#>
param(
  [int]$Vk = 32,
  [int]$Ctrl = 1,
  [int]$Alt = 0,
  [int]$Shift = 1,
  [int]$Win = 0,
  [int]$Swallow = 1,
  [int]$WatchEscape = 1
)

$ErrorActionPreference = "Stop"

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class StratusNoteHook
{
    private delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    private struct KBDLLHOOKSTRUCT
    {
        public uint vkCode;
        public uint scanCode;
        public uint flags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MSG
    {
        public IntPtr hwnd;
        public uint message;
        public IntPtr wParam;
        public IntPtr lParam;
        public uint time;
        public int ptX;
        public int ptY;
        public uint lPrivate;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, HookProc callback, IntPtr hMod, uint threadId);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool UnhookWindowsHookEx(IntPtr hook);
    [DllImport("user32.dll")]
    private static extern IntPtr CallNextHookEx(IntPtr hook, int nCode, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll", CharSet = CharSet.Auto)]
    private static extern IntPtr GetModuleHandle(string name);
    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int vk);
    [DllImport("user32.dll")]
    private static extern int GetMessage(out MSG msg, IntPtr hwnd, uint min, uint max);
    [DllImport("user32.dll")]
    private static extern bool PostThreadMessage(uint threadId, uint msg, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();

    private const int WH_KEYBOARD_LL = 13;
    private const int WM_KEYDOWN = 0x0100;
    private const int WM_KEYUP = 0x0101;
    private const int WM_SYSKEYDOWN = 0x0104;
    private const int WM_SYSKEYUP = 0x0105;
    private const int WM_QUIT = 0x0012;
    private const int VK_ESCAPE = 0x1B;

    private static readonly HookProc Callback = Hook;
    private static IntPtr hook = IntPtr.Zero;
    private static int hotkeyVk;
    private static bool wantCtrl;
    private static bool wantAlt;
    private static bool wantShift;
    private static bool wantWin;
    private static bool swallow;
    private static bool watchEscape;
    private static bool engaged;

    private static bool Down(int vk)
    {
        return (GetAsyncKeyState(vk) & 0x8000) != 0;
    }

    private static bool ModifiersMatch()
    {
        bool winDown = Down(0x5B) || Down(0x5C);
        return Down(0x11) == wantCtrl
            && Down(0x12) == wantAlt
            && Down(0x10) == wantShift
            && winDown == wantWin;
    }

    private static void Emit(string type)
    {
        Console.Out.WriteLine("{\"type\":\"" + type + "\",\"at\":" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + "}");
        Console.Out.Flush();
    }

    private static IntPtr Hook(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode < 0) return CallNextHookEx(hook, nCode, wParam, lParam);

        int message = (int)wParam;
        bool down = message == WM_KEYDOWN || message == WM_SYSKEYDOWN;
        bool up = message == WM_KEYUP || message == WM_SYSKEYUP;
        if (!down && !up) return CallNextHookEx(hook, nCode, wParam, lParam);

        KBDLLHOOKSTRUCT info = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(KBDLLHOOKSTRUCT));
        int code = (int)info.vkCode;

        if (code == hotkeyVk)
        {
            if (down && !engaged)
            {
                if (!ModifiersMatch()) return CallNextHookEx(hook, nCode, wParam, lParam);
                engaged = true;
                Emit("down");
                return swallow ? (IntPtr)1 : CallNextHookEx(hook, nCode, wParam, lParam);
            }
            // Auto-repeat while the hotkey is held stays quiet, and stays
            // swallowed so apps never see a stray key press.
            if (down && engaged) return swallow ? (IntPtr)1 : CallNextHookEx(hook, nCode, wParam, lParam);
            if (up && engaged)
            {
                // Modifiers are often released before the key itself, so the
                // release is matched against the engaged flag, not the chord.
                engaged = false;
                Emit("up");
                return swallow ? (IntPtr)1 : CallNextHookEx(hook, nCode, wParam, lParam);
            }
        }
        else if (watchEscape && code == VK_ESCAPE && down)
        {
            Emit("escape");
        }

        return CallNextHookEx(hook, nCode, wParam, lParam);
    }

    public static void Run(int vk, bool ctrl, bool alt, bool shift, bool win, bool doSwallow, bool escape)
    {
        hotkeyVk = vk;
        wantCtrl = ctrl;
        wantAlt = alt;
        wantShift = shift;
        wantWin = win;
        swallow = doSwallow;
        watchEscape = escape;

        hook = SetWindowsHookEx(WH_KEYBOARD_LL, Callback, GetModuleHandle(null), 0);
        if (hook == IntPtr.Zero)
        {
            Console.Error.WriteLine("hook-failed:" + Marshal.GetLastWin32Error());
            return;
        }

        Emit("ready");

        uint threadId = GetCurrentThreadId();
        Console.CancelKeyPress += delegate
        {
            PostThreadMessage(threadId, WM_QUIT, IntPtr.Zero, IntPtr.Zero);
        };

        MSG msg;
        while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) { }
        UnhookWindowsHookEx(hook);
    }
}
'@

[StratusNoteHook]::Run($Vk, ($Ctrl -eq 1), ($Alt -eq 1), ($Shift -eq 1), ($Win -eq 1), ($Swallow -eq 1), ($WatchEscape -eq 1))
