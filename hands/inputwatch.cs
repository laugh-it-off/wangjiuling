using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

internal static class InputWatch
{
    private const int WH_MOUSE_LL = 14;
    private const int WH_KEYBOARD_LL = 13;
    private const int WM_MOUSEMOVE = 0x0200;
    private const int WM_LBUTTONDOWN = 0x0201;
    private const int WM_RBUTTONDOWN = 0x0204;
    private const int WM_MBUTTONDOWN = 0x0207;
    private const int WM_MOUSEWHEEL = 0x020A;
    private const int WM_KEYDOWN = 0x0100;
    private const int WM_SYSKEYDOWN = 0x0104;

    private delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT { public int x; public int y; }

    [StructLayout(LayoutKind.Sequential)]
    private struct MSLLHOOKSTRUCT
    {
        public POINT pt;
        public uint mouseData;
        public uint flags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KBDLLHOOKSTRUCT
    {
        public uint vkCode;
        public uint scanCode;
        public uint flags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [DllImport("user32.dll")]
    private static extern IntPtr SetWindowsHookEx(int idHook, HookProc lpfn, IntPtr hMod, uint dwThreadId);

    [DllImport("user32.dll")]
    private static extern bool UnhookWindowsHookEx(IntPtr hhk);

    [DllImport("user32.dll")]
    private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetModuleHandle(string lpModuleName);

    [DllImport("user32.dll")]
    private static extern IntPtr WindowFromPoint(POINT pt);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);

    private static IntPtr mouseHook = IntPtr.Zero;
    private static IntPtr keyHook = IntPtr.Zero;
    private static HookProc mouseProc;
    private static HookProc keyProc;
    private static int lastEmit = -1000;
    private static int parentPid = 0;

    private static bool IsOwnWindow(IntPtr hwnd)
    {
        if (parentPid <= 0 || hwnd == IntPtr.Zero) return false;
        uint pid;
        GetWindowThreadProcessId(hwnd, out pid);
        return (int)pid == parentPid;
    }

    private static void Emit(string kind, int x = -1, int y = -1)
    {
        int now = Environment.TickCount;
        if (now - lastEmit < 250) return;
        lastEmit = now;
        try
        {
            Console.WriteLine("{\"input\":true,\"kind\":\"" + kind + "\",\"x\":" + x + ",\"y\":" + y + "}");
            Console.Out.Flush();
        }
        catch { }
    }

    private static IntPtr MouseProc(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0)
        {
            var data = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
            if ((data.flags & 0x1) == 0)
            {
                int msg = wParam.ToInt32();
                // 只认点击/滚轮，不认单纯移动：win-helper 的 SetCursorPos 不一定带 injected 标记
                if (msg == WM_LBUTTONDOWN || msg == WM_RBUTTONDOWN || msg == WM_MBUTTONDOWN || msg == WM_MOUSEWHEEL)
                {
                    // 点桌宠自己的控制台/气泡不算“接手”，否则点停止会被误判为暂停
                    if (!IsOwnWindow(WindowFromPoint(data.pt))) Emit("mouse-button", data.pt.x, data.pt.y);
                }
            }
        }
        return CallNextHookEx(mouseHook, nCode, wParam, lParam);
    }

    private static IntPtr KeyProc(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0)
        {
            var data = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(KBDLLHOOKSTRUCT));
            if ((data.flags & 0x10) == 0)
            {
                int msg = wParam.ToInt32();
                if (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN)
                {
                    // 物理键盘在任何前台应用里都算接手；不再按前台窗口进程过滤，
                    // 否则某些应用（含提升权限/特殊宿主）会漏掉暂停。
                    Emit("key");
                }
            }
        }
        return CallNextHookEx(keyHook, nCode, wParam, lParam);
    }

    [STAThread]
    private static void Main(string[] args)
    {
        if (args.Length > 0) int.TryParse(args[0], out parentPid);
        mouseProc = MouseProc;
        keyProc = KeyProc;
        var module = GetModuleHandle(null);
        mouseHook = SetWindowsHookEx(WH_MOUSE_LL, mouseProc, module, 0);
        keyHook = SetWindowsHookEx(WH_KEYBOARD_LL, keyProc, module, 0);
        if (mouseHook == IntPtr.Zero || keyHook == IntPtr.Zero)
        {
            Console.Error.WriteLine("hook failed");
            Environment.Exit(3);
        }
        try
        {
            Console.WriteLine("{\"ok\":true}");
            Console.Out.Flush();
            int lastParentCheck = Environment.TickCount;
            while (true)
            {
                int now = Environment.TickCount;
                if (now - lastParentCheck >= 500)
                {
                    lastParentCheck = now;
                    if (parentPid > 0)
                    {
                        try
                        {
                            if (Process.GetProcessById(parentPid).HasExited) break;
                        }
                        catch { break; }
                    }
                }
                // 低层钩子回调跑在这个线程；睡 20ms 会拖慢鼠标，改成 2ms + 持续泵消息
                Application.DoEvents();
                Thread.Sleep(2);
            }
        }
        finally
        {
            if (mouseHook != IntPtr.Zero) UnhookWindowsHookEx(mouseHook);
            if (keyHook != IntPtr.Zero) UnhookWindowsHookEx(keyHook);
        }
    }
}
