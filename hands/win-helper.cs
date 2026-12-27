// 肥鱼桌宠 4.0 - Windows hands helper (precompiled with system csc, no Add-Type at runtime)
// Protocol: one JSON per line on stdin, one JSON per line on stdout.
// Source stays ASCII-only (csc reads non-BOM as ANSI).

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Automation;

class WinHelper
{
    // ---------- Win32 ----------
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern void mouse_event(uint flags, int dx, int dy, uint data, UIntPtr extra);
    [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool QueryFullProcessImageName(IntPtr h, int flags, StringBuilder sb, ref int size);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);

    delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);

    [StructLayout(LayoutKind.Sequential)]
    struct RECT { public int Left, Top, Right, Bottom; }

    const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    const uint MOUSEEVENTF_LEFTUP = 0x0004;
    const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    const uint MOUSEEVENTF_RIGHTUP = 0x0010;
    const uint MOUSEEVENTF_WHEEL = 0x0800;
    const uint KEYEVENTF_KEYUP = 0x0002;

    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 64 * 1024 * 1024 };

    [STAThread]
    static void Main()
    {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { try { SetProcessDPIAware(); } catch { } }

        var stdin = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
        var stdout = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };

        Emit(stdout, Dict("ok", true, "ready", true, "pid", Process.GetCurrentProcess().Id));

        string line;
        while ((line = stdin.ReadLine()) != null)
        {
            line = line.Trim();
            if (line.Length == 0) continue;
            Dictionary<string, object> req;
            try { req = Json.Deserialize<Dictionary<string, object>>(line); }
            catch (Exception e) { Emit(stdout, Dict("ok", false, "error", "bad json: " + e.Message)); continue; }

            string cmd = Str(req, "cmd");
            try
            {
                switch (cmd)
                {
                    case "ping": Emit(stdout, Dict("ok", true, "pong", true)); break;
                    case "windows": CmdWindows(stdout); break;
                    case "trayClick": CmdTrayClick(stdout, req); break;
                    case "foreground": CmdForeground(stdout); break;
                    case "activate": CmdActivate(stdout, req); break;
                    case "screenshot": CmdScreenshot(stdout, req); break;
                    case "elements": CmdElements(stdout, req); break;
                    case "find": CmdFind(stdout, req); break;
                    case "click": CmdClick(stdout, req); break;
                    case "scroll": CmdScroll(stdout, req); break;
                    case "drag": CmdDrag(stdout, req); break;
                    case "diff": CmdDiff(stdout, req); break;
                    case "desktopIcons": CmdDesktopIcons(stdout, req); break;
                    case "desktopIconsUia": CmdDesktopIconsUia(stdout, req); break;
                    case "openDesktopIcon": CmdOpenDesktopIcon(stdout, req); break;
                    case "openDesktopShell": CmdOpenDesktopShell(stdout, req); break;
                    case "clipboard": CmdClipboard(stdout, req); break;
                    case "launch": CmdLaunch(stdout, req); break;
                    case "move": CmdMove(stdout, req); break;
                    case "dialogs": CmdDialogs(stdout); break;
                    case "clickElement": CmdClickElement(stdout, req); break;
                    case "setValue": CmdSetValue(stdout, req); break;
                    case "getValue": CmdGetValue(stdout, req); break;
                    case "windowState": CmdWindowState(stdout, req); break;
                    case "mouseState": CmdMouseState(stdout, req); break;
                    case "closeWindow": CmdCloseWindow(stdout, req); break;
                    case "activateApp": CmdActivateApp(stdout, req); break;
                    case "highlightRow": CmdHighlightRow(stdout, req); break;
                    case "appWindows": CmdAppWindows(stdout, req); break;
                    case "type": CmdType(stdout, req); break;
                    case "key": CmdKey(stdout, req); break;
                    default: Emit(stdout, Dict("ok", false, "error", "unknown cmd: " + cmd)); break;
                }
            }
            catch (Exception e)
            {
                Emit(stdout, Dict("ok", false, "error", e.Message));
            }
        }
    }

    // ---------- helpers ----------
    static Dictionary<string, object> Dict(params object[] kv)
    {
        var d = new Dictionary<string, object>();
        for (int i = 0; i + 1 < kv.Length; i += 2) d[Convert.ToString(kv[i])] = kv[i + 1];
        return d;
    }

    static string Str(Dictionary<string, object> d, string k, string def = "")
    {
        object v;
        return d.TryGetValue(k, out v) && v != null ? Convert.ToString(v) : def;
    }

    static int Num(Dictionary<string, object> d, string k, int def = 0)
    {
        object v;
        if (!d.TryGetValue(k, out v) || v == null) return def;
        try { return Convert.ToInt32(v); } catch { return def; }
    }

    static long NumL(Dictionary<string, object> d, string k, long def = 0)
    {
        object v;
        if (!d.TryGetValue(k, out v) || v == null) return def;
        try { return Convert.ToInt64(v); } catch { return def; }
    }

    static void Emit(StreamWriter o, object obj)
    {
        o.WriteLine(Json.Serialize(obj));
    }

    static IntPtr Hwnd(Dictionary<string, object> req)
    {
        long h = NumL(req, "hwnd", 0);
        return h != 0 ? new IntPtr(h) : GetForegroundWindow();
    }

    static string Title(IntPtr h)
    {
        int n = GetWindowTextLength(h);
        if (n <= 0) return "";
        var sb = new StringBuilder(n + 2);
        GetWindowText(h, sb, sb.Capacity);
        return sb.ToString();
    }

    static string ClassName(IntPtr h)
    {
        var sb = new StringBuilder(256);
        GetClassName(h, sb, sb.Capacity);
        return sb.ToString();
    }


    static string ProcName(IntPtr h)
    {
        uint pid;
        GetWindowThreadProcessId(h, out pid);
        try { return Process.GetProcessById((int)pid).ProcessName; }
        catch { }
        // fallback: PROCESS_QUERY_LIMITED_INFORMATION works for elevated/other-user processes
        IntPtr hp = OpenProcess(0x1000, false, pid);
        if (hp == IntPtr.Zero) return "";
        try
        {
            var sb = new StringBuilder(1024);
            int size = sb.Capacity;
            if (QueryFullProcessImageName(hp, 0, sb, ref size))
                return Path.GetFileNameWithoutExtension(sb.ToString());
        }
        catch { }
        finally { CloseHandle(hp); }
        return "";
    }

    static Dictionary<string, object> WindowInfo(IntPtr h)
    {
        RECT r;
        GetWindowRect(h, out r);
        return Dict(
            "hwnd", h.ToInt64(),
            "title", Title(h),
            "process", ProcName(h),
            "class", ClassName(h),
            "minimized", IsIconic(h),
            "rect", Dict("x", r.Left, "y", r.Top, "w", r.Right - r.Left, "h", r.Bottom - r.Top));
    }

    // ---------- commands ----------
    static void CmdWindows(StreamWriter o)
    {
        var list = new List<object>();
        EnumWindows((h, l) =>
        {
            if (!IsWindowVisible(h)) return true;
            if (GetWindowTextLength(h) <= 0) return true;
            RECT r;
            GetWindowRect(h, out r);
            if (r.Right - r.Left <= 0) return true;
            list.Add(WindowInfo(h));
            return true;
        }, IntPtr.Zero);
        Emit(o, Dict("ok", true, "windows", list));
    }

    static AutomationElement FindNamedElement(AutomationElement root, string name)
    {
        if (root == null || string.IsNullOrEmpty(name)) return null;
        foreach (AutomationElement e in root.FindAll(TreeScope.Descendants, Condition.TrueCondition))
        {
            string n = e.Current.Name ?? "";
            if (n.IndexOf(name, StringComparison.OrdinalIgnoreCase) < 0) continue;
            var r = e.Current.BoundingRectangle;
            if (r.Width > 0 && r.Height > 0) return e;
        }
        return null;
    }

    static AutomationElement FindOverflowHost()
    {
        try
        {
            var root = AutomationElement.RootElement;
            var cond = new PropertyCondition(AutomationElement.ClassNameProperty, "TopLevelWindowForOverflowXamlIsland");
            return root.FindFirst(TreeScope.Children, cond);
        }
        catch { return null; }
    }

    static void ClickElementCenter(AutomationElement e)
    {
        var r = e.Current.BoundingRectangle;
        ClickAt((int)(r.X + r.Width / 2), (int)(r.Y + r.Height / 2), "left", 1);
    }

    static void CmdTrayClick(StreamWriter o, Dictionary<string, object> req)
    {
        string name = Str(req, "name");
        if (name == "") { Emit(o, Dict("ok", false, "error", "no name")); return; }
        string stage = Str(req, "stage", "both").ToLowerInvariant();
        bool searchTaskbar = stage != "tray";
        bool searchTray = stage != "taskbar";
        try
        {
            var root = AutomationElement.RootElement;
            var taskbar = root.FindFirst(
                TreeScope.Children,
                new PropertyCondition(AutomationElement.ClassNameProperty, "Shell_TrayWnd"));
            if (taskbar == null) { Emit(o, Dict("ok", false, "error", "taskbar not found")); return; }

            AutomationElement hit = null;
            if (searchTaskbar)
            {
                hit = FindNamedElement(taskbar, name);
                if (hit != null)
                {
                    ClickElementCenter(hit);
                    Emit(o, Dict("ok", true, "via", "taskbar", "name", hit.Current.Name, "stage", stage));
                    return;
                }
            }
            if (!searchTray) { Emit(o, Dict("ok", false, "error", "taskbar icon not found", "stage", stage)); return; }

            var overflow = FindOverflowHost();
            if (overflow == null)
            {
                var show = FindNamedElement(taskbar, "显示隐藏的图标");
                if (show == null) show = FindNamedElement(taskbar, "Show hidden icons");
                if (show == null)
                {
                    foreach (AutomationElement e in taskbar.FindAll(TreeScope.Descendants, Condition.TrueCondition))
                    {
                        if (e.Current.AutomationId == "SystemTrayIcon")
                        {
                            var rr = e.Current.BoundingRectangle;
                            if (rr.Width > 0 && rr.Height > 0) { show = e; break; }
                        }
                    }
                }
                if (show == null) { Emit(o, Dict("ok", false, "error", "tray overflow button not found")); return; }
                ClickElementCenter(show);
                System.Threading.Thread.Sleep(700);
                overflow = FindOverflowHost();
            }
            if (overflow == null) { Emit(o, Dict("ok", false, "error", "tray overflow not open")); return; }

            hit = FindNamedElement(overflow, name);
            if (hit == null) { Emit(o, Dict("ok", false, "error", "tray icon not found")); return; }
            ClickElementCenter(hit);
            Emit(o, Dict("ok", true, "via", "overflow", "name", hit.Current.Name));
        }
        catch (Exception e)
        {
            Emit(o, Dict("ok", false, "error", e.Message));
        }
    }

    static void CmdForeground(StreamWriter o)
    {
        var info = WindowInfo(GetForegroundWindow());
        info["ok"] = true;
        Emit(o, info);
    }

    // Tray-restored Qt windows (WeChat) can become visible but non-interactive after a direct ShowWindow restore.
    // Reproduce the user's normal minimize/restore cycle before trying to take foreground.
    static void RestoreForActivation(IntPtr h)
    {
        bool hidden = !IsWindowVisible(h);
        bool iconic = IsIconic(h);
        if (!hidden && !iconic) return;
        // Restore once only: restore/minimize/restore makes taskbar apps flash twice.
        ShowWindow(h, 9);
        System.Threading.Thread.Sleep(80);
    }

    static void CmdActivate(StreamWriter o, Dictionary<string, object> req)
    {
        IntPtr h = Hwnd(req);
        RestoreForActivation(h);
        SetForegroundWindow(h);
        if (GetForegroundWindow() != h)
        {
            // Foreground lock: attach the current foreground thread so SetForegroundWindow is allowed to switch.
            IntPtr fgWindow = GetForegroundWindow();
            uint fgPid = 0, targetPid = 0;
            uint fgThread = fgWindow != IntPtr.Zero ? GetWindowThreadProcessId(fgWindow, out fgPid) : 0;
            uint targetThread = GetWindowThreadProcessId(h, out targetPid);
            bool attached = false;
            if (fgThread != 0 && targetThread != 0 && fgThread != targetThread)
                attached = AttachThreadInput(fgThread, targetThread, true);
            try
            {
                ShowWindow(h, 9);
                BringWindowToTop(h);
                SetForegroundWindow(h);
            }
            finally
            {
                if (attached) AttachThreadInput(fgThread, targetThread, false);
            }
        }
        if (GetForegroundWindow() != h)
        {
            // Fallback for foreground lock: a real synthetic click on the title bar can activate the window.
            RECT r;
            if (GetWindowRect(h, out r))
            {
                int cx = r.Left + (r.Right - r.Left) / 2;
                int cy = r.Top + Math.Min(24, Math.Max(8, (r.Bottom - r.Top) / 10));
                ClickAt(cx, cy, "left", 1);
                System.Threading.Thread.Sleep(120);
            }
        }
        System.Threading.Thread.Sleep(120);
        var fg = GetForegroundWindow();
        Emit(o, Dict("ok", fg == h, "hwnd", h.ToInt64(), "foreground", fg.ToInt64(), "title", Title(fg)));
    }

    static void CmdScreenshot(StreamWriter o, Dictionary<string, object> req)
    {
        IntPtr h = Hwnd(req);
        string path = Str(req, "path", "");
        if (path == "")
        {
            // 默认落到项目 .tmp，不往 C 盘 Temp 写
            string dir = Environment.GetEnvironmentVariable("WANGJIULING_TMP");
            if (string.IsNullOrEmpty(dir))
            {
                try { dir = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "..", ".tmp")); }
                catch { dir = Path.GetTempPath(); }
            }
            try { Directory.CreateDirectory(dir); } catch { dir = Path.GetTempPath(); }
            // 截图统一落 .tmp\shots\，并只保留最近 40 张，避免越攒越多
            dir = Path.Combine(dir, "shots");
            try
            {
                Directory.CreateDirectory(dir);
                var olds = Directory.GetFiles(dir, "feiyu-shot-*.png");
                if (olds.Length > 40)
                {
                    Array.Sort(olds, (a, b) => File.GetLastWriteTime(a).CompareTo(File.GetLastWriteTime(b)));
                    for (int i = 0; i < olds.Length - 40; i++) { try { File.Delete(olds[i]); } catch { } }
                }
            }
            catch { }
            path = Path.Combine(dir, "feiyu-shot-" + Guid.NewGuid().ToString("N") + ".png");
        }

        // region: 绝对屏幕坐标裁一块（区域 OCR / 局部比对用）
        var region = req.ContainsKey("region") ? req["region"] as Dictionary<string, object> : null;
        int rx, ry, w, ht;
        if (region != null)
        {
            rx = Num(region, "x");
            ry = Num(region, "y");
            w = Num(region, "w");
            ht = Num(region, "h");
        }
        else
        {
            RECT r;
            GetWindowRect(h, out r);
            rx = r.Left;
            ry = r.Top;
            w = r.Right - r.Left;
            ht = r.Bottom - r.Top;
        }
        if (w <= 0 || ht <= 0) { Emit(o, Dict("ok", false, "error", "empty rect")); return; }

        using (var bmp = new Bitmap(w, ht))
        {
            using (var g = Graphics.FromImage(bmp))
            {
                bool windowMode = Str(req, "window") == "true" || Str(req, "window") == "True";
                if (windowMode && region == null)
                {
                    IntPtr hdc = g.GetHdc();
                    try { PrintWindow(h, hdc, 2); } finally { g.ReleaseHdc(hdc); }
                }
                else
                {
                    g.CopyFromScreen(rx, ry, 0, 0, new Size(w, ht));
                }
            }
            bmp.Save(path, ImageFormat.Png);
        }
        Emit(o, Dict("ok", true, "path", path, "width", w, "height", ht, "x", rx, "y", ry, "hwnd", h.ToInt64()));
    }

    static List<AutomationElement> FindElements(IntPtr h, int limit)
    {
        var outList = new List<AutomationElement>();
        AutomationElement root = AutomationElement.FromHandle(h);
        if (root == null) return outList;
        var all = root.FindAll(TreeScope.Descendants, Condition.TrueCondition);
        foreach (AutomationElement el in all)
        {
            if (outList.Count >= limit) break;
            try
            {
                var rect = el.Current.BoundingRectangle;
                if (rect.Width <= 1 || rect.Height <= 1) continue;
                string name = el.Current.Name ?? "";
                string role = (el.Current.ControlType.ProgrammaticName ?? "").Replace("ControlType.", "");
                if (name.Length == 0 && role != "Edit") continue;
                outList.Add(el);
            }
            catch { }
        }
        return outList;
    }

    static Dictionary<string, object> ElementDict(AutomationElement el)
    {
        var rect = el.Current.BoundingRectangle;
        string name = el.Current.Name ?? "";
        string role = (el.Current.ControlType.ProgrammaticName ?? "").Replace("ControlType.", "");
        bool offscreen = false;
        try { offscreen = el.Current.IsOffscreen; } catch { }
        return Dict(
            "name", name,
            "role", role,
            "automationId", el.Current.AutomationId ?? "",
            "className", el.Current.ClassName ?? "",
            "enabled", el.Current.IsEnabled,
            "offscreen", offscreen,
            "rect", Dict("x", (int)rect.X, "y", (int)rect.Y, "w", (int)rect.Width, "h", (int)rect.Height));
    }

    static void CmdElements(StreamWriter o, Dictionary<string, object> req)
    {
        IntPtr h = Hwnd(req);
        int limit = Num(req, "limit", 200);
        var els = FindElements(h, limit);
        var list = new List<object>();
        var documents = new List<AutomationElement>();
        var edits = new List<AutomationElement>();
        foreach (var el in els)
        {
            var item = ElementDict(el);
            list.Add(item);
            string role = item.ContainsKey("role") ? Convert.ToString(item["role"]) : "";
            if (role == "Document") documents.Add(el);
            else if (role == "Edit") edits.Add(el);
        }
        string windowValue = "";
        string windowValueVia = "";
        var candidates = new List<AutomationElement>();
        candidates.AddRange(documents);
        candidates.AddRange(edits);
        foreach (var el in candidates)
        {
            string via;
            string v = ReadElementValue(el, out via);
            if (v.Length > 0)
            {
                windowValue = v;
                windowValueVia = via;
                break;
            }
        }
        Emit(o, Dict("ok", true, "hwnd", h.ToInt64(), "title", Title(h), "count", list.Count, "elements", list, "windowValue", windowValue, "windowValueVia", windowValueVia));
    }

    static string ReadElementValue(AutomationElement el, out string via)
    {
        via = "";
        try
        {
            object pattern;
            if (el.TryGetCurrentPattern(ValuePattern.Pattern, out pattern))
            {
                string v = ((ValuePattern)pattern).Current.Value ?? "";
                if (v.Length > 0) { via = "Value"; return v; }
            }
            if (el.TryGetCurrentPattern(TextPattern.Pattern, out pattern))
            {
                var tp = (TextPattern)pattern;
                string v = tp.DocumentRange.GetText(-1) ?? "";
                if (v.Length > 0) { via = "Text"; return v; }
            }
        }
        catch {}
        return "";
    }

    static List<AutomationElement> MatchElements(IntPtr h, Dictionary<string, object> req, int limit)
    {
        string name = Str(req, "name");
        string nameContains = Str(req, "nameContains");
        string role = Str(req, "role");
        var all = FindElements(h, 400);
        var matched = new List<AutomationElement>();
        foreach (var el in all)
        {
            if (matched.Count >= limit) break;
            string elName, elRole;
            try { elName = el.Current.Name ?? ""; elRole = (el.Current.ControlType.ProgrammaticName ?? "").Replace("ControlType.", ""); }
            catch { continue; }
            if (name.Length > 0 && elName != name) continue;
            if (nameContains.Length > 0 && elName.IndexOf(nameContains, StringComparison.OrdinalIgnoreCase) < 0) continue;
            if (role.Length > 0 && elRole != role) continue;
            matched.Add(el);
        }
        return matched;
    }

    static List<Dictionary<string, object>> Match(IntPtr h, Dictionary<string, object> req, int limit)
    {
        var matched = new List<Dictionary<string, object>>();
        foreach (var el in MatchElements(h, req, limit)) matched.Add(ElementDict(el));
        return matched;
    }

    // 直接写值（ValuePattern），比 ctrl+a + 粘贴稳，不会把旧内容追加进去
    static void CmdSetValue(StreamWriter o, Dictionary<string, object> req)
    {
        IntPtr h = Hwnd(req);
        string value = Str(req, "value");
        var els = MatchElements(h, req, 5);
        if (els.Count == 0) { Emit(o, Dict("ok", false, "error", "not found", "hwnd", h.ToInt64())); return; }
        foreach (var el in els)
        {
            try
            {
                object pattern;
                if (el.TryGetCurrentPattern(ValuePattern.Pattern, out pattern))
                {
                    ((ValuePattern)pattern).SetValue(value);
                    Emit(o, Dict("ok", true, "method", "ValuePattern", "value", value, "element", ElementDict(el)));
                    return;
                }
            }
            catch (Exception e)
            {
                Emit(o, Dict("ok", false, "error", e.Message));
                return;
            }
        }
        Emit(o, Dict("ok", false, "error", "no ValuePattern"));
    }

    static void CmdFind(StreamWriter o, Dictionary<string, object> req)
    {
        IntPtr h = Hwnd(req);
        var m = Match(h, req, 50);
        if (m.Count == 0) { Emit(o, Dict("ok", false, "found", false, "error", "not found", "hwnd", h.ToInt64())); return; }
        Emit(o, Dict("ok", true, "found", true, "count", m.Count, "elements", m));
    }


    [StructLayout(LayoutKind.Sequential)]
    struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }

    [StructLayout(LayoutKind.Sequential)]
    struct INPUT { public uint type; public MOUSEINPUT mi; }

    [DllImport("user32.dll", SetLastError = true)]
    static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    [DllImport("user32.dll")]
    static extern int GetSystemMetrics(int index);

    [DllImport("user32.dll")]
    static extern short GetAsyncKeyState(int vKey);

    [DllImport("user32.dll")]
    static extern bool GetCursorPos(out POINT p);
    static void ClickAt(int x, int y, string button, int times = 1)
    {
        // 原子点击：移动 + 按下 + 抬起 一次 SendInput 下发。
        // 拆开发会在"按下→抬起"之间被注入移动事件，微信会当成拖拽，把聊天拖成独立窗口。
        int sw = Math.Max(1, GetSystemMetrics(0));
        int sh = Math.Max(1, GetSystemMetrics(1));
        int absX = (int)Math.Round(x * 65535.0 / (sw - 1));
        int absY = (int)Math.Round(y * 65535.0 / (sh - 1));
        uint down = button == "right" ? 0x0008u : 0x0002u;
        uint up = button == "right" ? 0x0010u : 0x0004u;

        for (int i = 0; i < Math.Max(1, times); i++)
        {
            // 4 个事件一批下发：先补一次"抬起"（清掉可能残留的按下状态），再移动/按下/抬起。
            // 残留按下 + 移动 = 微信眼里的拖拽 → 会把聊天拖成独立窗口。
            var inputs = new INPUT[4];
            inputs[0].type = 0;
            inputs[0].mi.dwFlags = 0x0004u; // LEFTUP（不移动，只清状态）
            inputs[1].type = 0;
            inputs[1].mi.dx = absX;
            inputs[1].mi.dy = absY;
            inputs[1].mi.dwFlags = 0x0001u | 0x8000u; // MOVE | ABSOLUTE
            inputs[2].type = 0;
            inputs[2].mi.dwFlags = down;
            inputs[3].type = 0;
            inputs[3].mi.dwFlags = up;
            uint sent = SendInput(4, inputs, Marshal.SizeOf(typeof(INPUT)));
            lastClickVia = sent > 0 ? "SendInput" : "fallback";
            if (sent == 0)
            {
                SetCursorPos(x, y);
                System.Threading.Thread.Sleep(40);
                mouse_event(down, 0, 0, 0, UIntPtr.Zero);
                System.Threading.Thread.Sleep(30);
                mouse_event(up, 0, 0, 0, UIntPtr.Zero);
            }
            System.Threading.Thread.Sleep(60);
        }
    }

    static string lastClickVia = "";

    static void CmdClick(StreamWriter o, Dictionary<string, object> req)
    {
        int x = Num(req, "x"), y = Num(req, "y");
        ClickAt(x, y, Str(req, "button", "left"), Num(req, "times", 1));
        Emit(o, Dict("ok", true, "x", x, "y", y, "via", lastClickVia));
    }

    // 滚轮：up=true 向上，amount 为格数
    static void CmdScroll(StreamWriter o, Dictionary<string, object> req)
    {
        int amount = Num(req, "amount", 3);
        if (amount <= 0) amount = 3;
        bool up = Str(req, "up") == "true" || Str(req, "up") == "True";
        int delta = up ? 120 * amount : -120 * amount;
        mouse_event(MOUSEEVENTF_WHEEL, 0, 0, unchecked((uint)delta), UIntPtr.Zero);
        Emit(o, Dict("ok", true, "up", up, "amount", amount));
    }

    // 拖拽：绝对坐标，分步移动，避免被当成点击
    static void CmdDrag(StreamWriter o, Dictionary<string, object> req)
    {
        int x1 = Num(req, "x1"), y1 = Num(req, "y1");
        int x2 = Num(req, "x2"), y2 = Num(req, "y2");
        int ms = Num(req, "ms", 500);
        if (ms < 120) ms = 120;
        int steps = Math.Max(8, ms / 20);

        SetCursorPos(x1, y1);
        System.Threading.Thread.Sleep(60);
        mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
        System.Threading.Thread.Sleep(40);
        for (int i = 1; i <= steps; i++)
        {
            int x = x1 + (x2 - x1) * i / steps;
            int y = y1 + (y2 - y1) * i / steps;
            SetCursorPos(x, y);
            System.Threading.Thread.Sleep(Math.Max(8, ms / steps));
        }
        System.Threading.Thread.Sleep(60);
        mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
        Emit(o, Dict("ok", true, "from", Dict("x", x1, "y", y1), "to", Dict("x", x2, "y", y2)));
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string cls, string win);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder buf, int n);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc cb, IntPtr l);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr hWnd, ref POINT p);
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr VirtualAllocEx(IntPtr proc, IntPtr addr, UIntPtr size, uint type, uint protect);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool VirtualFreeEx(IntPtr proc, IntPtr addr, UIntPtr size, uint type);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool ReadProcessMemory(IntPtr proc, IntPtr addr, byte[] buf, UIntPtr size, out UIntPtr read);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool WriteProcessMemory(IntPtr proc, IntPtr addr, byte[] buf, UIntPtr size, out UIntPtr written);

    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }

    const uint LVM_FIRST = 0x1000;
    const uint LVM_GETITEMCOUNT = LVM_FIRST + 4;
    const uint LVM_GETITEMPOSITION = LVM_FIRST + 16;
    const uint LVM_GETITEMTEXTW = LVM_FIRST + 115;
    const uint LVM_GETITEMSPACING = LVM_FIRST + 51;

    static IntPtr FindChildByClass(IntPtr parent, string cls)
    {
        IntPtr found = IntPtr.Zero;
        if (parent == IntPtr.Zero) return found;
        EnumChildWindows(parent, (h, l) =>
        {
            var sb = new StringBuilder(256);
            GetClassName(h, sb, sb.Capacity);
            if (string.Equals(sb.ToString(), cls, StringComparison.OrdinalIgnoreCase))
            {
                found = h;
                return false;
            }
            return true;
        }, IntPtr.Zero);
        return found;
    }

    // 桌面图标在 Progman / WorkerW 下的 SHELLDLL_DefView\SysListView32 里
    static IntPtr FindDesktopListView()
    {
        IntPtr progman = FindWindow("Progman", null);
        IntPtr defView = FindChildByClass(progman, "SHELLDLL_DefView");
        if (defView == IntPtr.Zero)
        {
            EnumWindows((h, l) =>
            {
                var v = FindChildByClass(h, "SHELLDLL_DefView");
                if (v != IntPtr.Zero)
                {
                    defView = v;
                    return false;
                }
                return true;
            }, IntPtr.Zero);
        }
        return defView == IntPtr.Zero ? IntPtr.Zero : FindChildByClass(defView, "SysListView32");
    }

    static string ReadRemoteUnicode(IntPtr proc, IntPtr addr, int chars)
    {
        var buf = new byte[chars * 2];
        UIntPtr read;
        if (!ReadProcessMemory(proc, addr, buf, (UIntPtr)(uint)buf.Length, out read)) return "";
        var s = Encoding.Unicode.GetString(buf);
        int z = s.IndexOf('\0');
        return z >= 0 ? s.Substring(0, z) : s;
    }

    static void CmdDesktopIcons(StreamWriter o, Dictionary<string, object> req)
    {
        IntPtr lv = FindDesktopListView();
        if (lv == IntPtr.Zero) { Emit(o, Dict("ok", false, "error", "desktop listview not found")); return; }

        uint pid;
        GetWindowThreadProcessId(lv, out pid);
        IntPtr proc = OpenProcess(0x8 | 0x10 | 0x20 | 0x400, false, pid);
        if (proc == IntPtr.Zero) { Emit(o, Dict("ok", false, "error", "open process failed")); return; }

        var items = new List<object>();
        int cellW = 75, cellH = 75;
        IntPtr posPtr = IntPtr.Zero, itemPtr = IntPtr.Zero, textPtr = IntPtr.Zero;
        try
        {
            int count = (int)SendMessage(lv, LVM_GETITEMCOUNT, IntPtr.Zero, IntPtr.Zero);
            long spacing = (long)SendMessage(lv, LVM_GETITEMSPACING, IntPtr.Zero, IntPtr.Zero);
            cellW = (int)(spacing & 0xFFFF);
            cellH = (int)((spacing >> 16) & 0xFFFF);
            if (cellW <= 0) cellW = 75;
            if (cellH <= 0) cellH = 75;
            int limit = Math.Min(count, Num(req, "limit", 200));

            posPtr = VirtualAllocEx(proc, IntPtr.Zero, (UIntPtr)16, 0x1000 | 0x2000, 0x04);
            // 88 字节的 LVITEMW，够用
            itemPtr = VirtualAllocEx(proc, IntPtr.Zero, (UIntPtr)128, 0x1000 | 0x2000, 0x04);
            textPtr = VirtualAllocEx(proc, IntPtr.Zero, (UIntPtr)(260 * 2), 0x1000 | 0x2000, 0x04);

            for (int i = 0; i < limit; i++)
            {
                // 位置
                UIntPtr dummy;
                var zero = new byte[16];
                WriteProcessMemory(proc, posPtr, zero, (UIntPtr)16, out dummy);
                SendMessage(lv, LVM_GETITEMPOSITION, (IntPtr)i, posPtr);
                var posBuf = new byte[8];
                ReadProcessMemory(proc, posPtr, posBuf, (UIntPtr)8, out dummy);
                int ix = BitConverter.ToInt32(posBuf, 0);
                int iy = BitConverter.ToInt32(posBuf, 4);

                // 文本
                var lvItem = new byte[88];
                BitConverter.GetBytes(1).CopyTo(lvItem, 0);      // mask = LVIF_TEXT
                BitConverter.GetBytes(i).CopyTo(lvItem, 4);      // iItem
                BitConverter.GetBytes(0).CopyTo(lvItem, 8);      // iSubItem
                BitConverter.GetBytes(textPtr.ToInt64()).CopyTo(lvItem, 24); // pszText
                BitConverter.GetBytes(260).CopyTo(lvItem, 32);   // cchTextMax
                WriteProcessMemory(proc, itemPtr, lvItem, (UIntPtr)88, out dummy);
                SendMessage(lv, LVM_GETITEMTEXTW, (IntPtr)i, itemPtr);
                string name = ReadRemoteUnicode(proc, textPtr, 260);

                // 客户区坐标 -> 屏幕坐标
                var pt = new POINT { X = ix, Y = iy };
                ClientToScreen(lv, ref pt);

                items.Add(Dict("name", name, "x", pt.X, "y", pt.Y));
            }

        }
        finally
        {
            if (posPtr != IntPtr.Zero) VirtualFreeEx(proc, posPtr, UIntPtr.Zero, 0x8000);
            if (itemPtr != IntPtr.Zero) VirtualFreeEx(proc, itemPtr, UIntPtr.Zero, 0x8000);
            if (textPtr != IntPtr.Zero) VirtualFreeEx(proc, textPtr, UIntPtr.Zero, 0x8000);
            CloseHandle(proc);
        }

        Emit(o, Dict("ok", true, "count", items.Count, "cellW", cellW, "cellH", cellH, "icons", items));
    }

    // 通过 UIA 直接触发桌面图标，不依赖桌面未被窗口遮挡，也不移动真实鼠标。
    static void CmdOpenDesktopIcon(StreamWriter o, Dictionary<string, object> req)
    {
        string want = Str(req, "name");
        if (want == "") { Emit(o, Dict("ok", false, "error", "no name")); return; }
        try
        {
            IntPtr lv = FindDesktopListView();
            if (lv == IntPtr.Zero) { Emit(o, Dict("ok", false, "error", "desktop listview not found")); return; }
            var root = AutomationElement.FromHandle(lv);
            AutomationElement hit = null;
            foreach (AutomationElement item in root.FindAll(TreeScope.Children, Condition.TrueCondition))
            {
                string n = "";
                try { n = item.Current.Name ?? ""; } catch { continue; }
                if (n == want) { hit = item; break; }
                if (hit == null && n.IndexOf(want, StringComparison.OrdinalIgnoreCase) >= 0) hit = item;
            }
            if (hit == null) { Emit(o, Dict("ok", false, "error", "desktop icon not found")); return; }
            string via = "";
            try
            {
                var inv = hit.GetCurrentPattern(InvokePattern.Pattern) as InvokePattern;
                if (inv != null) { inv.Invoke(); via = "invoke"; }
            } catch { }
            if (via == "")
            {
                try
                {
                    var sel = hit.GetCurrentPattern(SelectionItemPattern.Pattern) as SelectionItemPattern;
                    if (sel != null) { sel.Select(); via = "select"; }
                } catch { }
            }
            if (via == "") { Emit(o, Dict("ok", false, "error", "no invoke pattern")); return; }
            Emit(o, Dict("ok", true, "via", via, "name", hit.Current.Name));
        }
        catch (Exception e)
        {
            Emit(o, Dict("ok", false, "error", e.Message));
        }
    }

    // UIA 版桌面图标枚举：不依赖 OpenProcess，权限不一致导致读不到 Explorer 内存时用这个。
    static void CmdDesktopIconsUia(StreamWriter o, Dictionary<string, object> req)
    {
        try
        {
            IntPtr lv = FindDesktopListView();
            if (lv == IntPtr.Zero) { Emit(o, Dict("ok", false, "error", "desktop listview not found")); return; }
            var root = AutomationElement.FromHandle(lv);
            var items = new List<object>();
            int limit = Num(req, "limit", 200);
            foreach (AutomationElement item in root.FindAll(TreeScope.Children, Condition.TrueCondition))
            {
                if (items.Count >= limit) break;
                string name = "";
                try { name = item.Current.Name ?? ""; } catch { continue; }
                if (name == "") continue;
                var r = item.Current.BoundingRectangle;
                items.Add(Dict("name", name, "x", (int)r.X, "y", (int)r.Y, "w", (int)r.Width, "h", (int)r.Height));
            }
            Emit(o, Dict("ok", true, "count", items.Count, "cellW", 75, "cellH", 75, "icons", items));
        }
        catch (Exception e)
        {
            Emit(o, Dict("ok", false, "error", e.Message));
        }
    }

    // 用 Shell.Application 打开桌面项目；桌面 ListView 枚举不到或 UIA 不生效时兜底。
    static void CmdOpenDesktopShell(StreamWriter o, Dictionary<string, object> req)
    {
        string name = Str(req, "name");
        if (name == "") { Emit(o, Dict("ok", false, "error", "no name")); return; }
        try
        {
            Type shellType = Type.GetTypeFromProgID("Shell.Application");
            if (shellType == null) { Emit(o, Dict("ok", false, "error", "Shell.Application unavailable")); return; }
            object shell = Activator.CreateInstance(shellType);
            object ns = shellType.InvokeMember("NameSpace", BindingFlags.InvokeMethod, null, shell, new object[] { 0 });
            if (ns == null) { Emit(o, Dict("ok", false, "error", "desktop namespace unavailable")); return; }
            object item = ns.GetType().InvokeMember("ParseName", BindingFlags.InvokeMethod, null, ns, new object[] { name });
            if (item == null && !name.EndsWith(".lnk", StringComparison.OrdinalIgnoreCase))
                item = ns.GetType().InvokeMember("ParseName", BindingFlags.InvokeMethod, null, ns, new object[] { name + ".lnk" });
            if (item == null) { Emit(o, Dict("ok", false, "error", "desktop item not found")); return; }
            item.GetType().InvokeMember("InvokeVerb", BindingFlags.InvokeMethod, null, item, new object[] { "open" });
            Emit(o, Dict("ok", true, "name", name));
        }
        catch (Exception e)
        {
            Emit(o, Dict("ok", false, "error", e.Message));
        }
    }

    // 列出某个进程的所有顶层窗口（含隐藏/最小化），用来分辨主窗口 vs 登录/托盘窗口
    static void CmdAppWindows(StreamWriter o, Dictionary<string, object> req)
    {
        string want = (Str(req, "process") ?? "").ToLowerInvariant();
        var list = new List<object>();
        if (want != "")
        {
            var pids = new HashSet<uint>();
            try
            {
                foreach (var p in Process.GetProcessesByName(want))
                {
                    pids.Add((uint)p.Id);
                    try { p.Dispose(); } catch { }
                }
            }
            catch { }
            EnumWindows((h, l) =>
            {
                uint pid;
                GetWindowThreadProcessId(h, out pid);
                if (!pids.Contains(pid)) return true;
                RECT r;
                GetWindowRect(h, out r);
                list.Add(Dict(
                    "hwnd", h.ToInt64(),
                    "title", Title(h),
                    "class", ClassName(h),
                    "visible", IsWindowVisible(h),
                    "minimized", IsIconic(h),
                    "rect", Dict("x", r.Left, "y", r.Top, "w", r.Right - r.Left, "h", r.Bottom - r.Top)));
                return true;
            }, IntPtr.Zero);
        }
        Emit(o, Dict("ok", true, "count", list.Count, "windows", list));
    }

    // 把已经在运行的进程窗口叫回来（最小化/托盘），避免重复启动出新实例
    static void CmdActivateApp(StreamWriter o, Dictionary<string, object> req)
    {
        string want = (Str(req, "process") ?? "").ToLowerInvariant();
        string hint = Str(req, "title") ?? "";
        if (want == "") { Emit(o, Dict("ok", false, "error", "no process")); return; }

        IntPtr best = IntPtr.Zero;
        int bestArea = 0;
        string bestTitle = "";
        var pids = new HashSet<uint>();
        try
        {
            foreach (var p in Process.GetProcessesByName(want))
            {
                pids.Add((uint)p.Id);
                try { p.Dispose(); } catch { }
            }
        }
        catch { }
        EnumWindows((h, l) =>
        {
            uint pid;
            GetWindowThreadProcessId(h, out pid);
            if (!pids.Contains(pid)) return true;
            string cls = ClassName(h);
            // 跳过托盘气泡、消息窗、输入法窗
            string[] bad = { "Tool", "Tray", "Message", "Notify", "IME" };
            bool skip = false;
            foreach (var b in bad)
            {
                if (cls.IndexOf(b, StringComparison.OrdinalIgnoreCase) >= 0) { skip = true; break; }
            }
            if (skip) return true;
            RECT r;
            GetWindowRect(h, out r);
            int w = r.Right - r.Left, ht = r.Bottom - r.Top;
            bool minimized = IsIconic(h);
            // 最小化窗口的 rect 不可靠，不按尺寸过滤
            if (!minimized && (w < 300 || ht < 200)) return true;
            string t = Title(h);
            // 标题为空或等于进程名（"Weixin"/"WeChat"）的都是辅助窗口
            if (t.Length == 0) return true;
            if (string.Equals(t, want, StringComparison.OrdinalIgnoreCase)) return true;
            bool hintHit = hint != "" && t.IndexOf(hint, StringComparison.OrdinalIgnoreCase) >= 0;
            int area = (hintHit ? 2000000 : 0) + (minimized ? 1000000 : 0) + Math.Max(0, w) * Math.Max(0, ht);
            if (area > bestArea)
            {
                best = h;
                bestArea = area;
                bestTitle = t;
            }
            return true;
        }, IntPtr.Zero);

        if (best == IntPtr.Zero)
        {
            Emit(o, Dict("ok", false, "error", "window not found", "process", want));
            return;
        }
        RestoreForActivation(best);
        SetForegroundWindow(best);
        Emit(o, Dict("ok", true, "hwnd", best.ToInt64(), "title", bestTitle, "process", want));
    }

    // 找绿色高亮行（微信搜索里选中的那条），返回它的中心坐标。
    // OCR 读不出高亮行，只能靠像素颜色定位。
    static void CmdHighlightRow(StreamWriter o, Dictionary<string, object> req)
    {
        var region = req.ContainsKey("region") ? req["region"] as Dictionary<string, object> : null;
        if (region == null) { Emit(o, Dict("ok", false, "error", "no region")); return; }
        int rx = Num(region, "x"), ry = Num(region, "y");
        int rw = Num(region, "w"), rh = Num(region, "h");
        if (rw <= 0 || rh <= 0) { Emit(o, Dict("ok", false, "error", "empty region")); return; }

        using (var bmp = new Bitmap(rw, rh))
        {
            using (var g = Graphics.FromImage(bmp)) g.CopyFromScreen(rx, ry, 0, 0, new Size(rw, rh));
            var data = bmp.LockBits(new Rectangle(0, 0, rw, rh), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
            var bytes = new byte[data.Stride * rh];
            System.Runtime.InteropServices.Marshal.Copy(data.Scan0, bytes, 0, bytes.Length);
            bmp.UnlockBits(data);

            var counts = new int[rh];
            for (int y = 0; y < rh; y++)
            {
                int row = y * data.Stride;
                int c = 0;
                for (int x = 0; x < rw; x += 2) // 隔像素采样，够用且快
                {
                    int i = row + x * 4;
                    int b = bytes[i], gr = bytes[i + 1], r = bytes[i + 2];
                    if (gr > r + 6 && gr > b + 4) c++;
                }
                counts[y] = c;
            }

            // 找最长的连续"偏绿"带（宽度占比 > 30%）
            int need = Math.Max(8, (rw / 2) * 3 / 10);
            int bestTop = -1, bestLen = 0, top = -1;
            for (int y = 0; y <= rh; y++)
            {
                bool hit = y < rh && counts[y] >= need;
                if (hit && top < 0) top = y;
                if (!hit && top >= 0)
                {
                    int len = y - top;
                    if (len > bestLen) { bestLen = len; bestTop = top; }
                    top = -1;
                }
            }

            if (bestTop < 0 || bestLen < 20 || bestLen > 260)
            {
                Emit(o, Dict("ok", false, "error", "no highlight row", "maxRun", bestLen));
                return;
            }
            int cx = rx + rw / 2;
            int cy = ry + bestTop + bestLen / 2;
            Emit(o, Dict("ok", true, "x", cx, "y", cy, "top", ry + bestTop, "height", bestLen));
        }
    }

    // 直接给窗口发 WM_CLOSE（不依赖前台焦点）
    static void CmdCloseWindow(StreamWriter o, Dictionary<string, object> req)
    {
        IntPtr h = Hwnd(req);
        if (h == IntPtr.Zero) { Emit(o, Dict("ok", false, "error", "no hwnd")); return; }
        bool ok = PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero); // WM_CLOSE
        Emit(o, Dict("ok", ok, "hwnd", h.ToInt64(), "title", Title(h)));
    }

    // 窗口最大化 / 最小化 / 还原
    static void CmdWindowState(StreamWriter o, Dictionary<string, object> req)
    {
        IntPtr h = Hwnd(req);
        string state = Str(req, "state", "normal");
        int cmd = state == "max" ? 3 : state == "min" ? 6 : 9; // SW_MAXIMIZE / SW_MINIMIZE / SW_RESTORE
        bool ok = ShowWindow(h, cmd);
        Emit(o, Dict("ok", true, "hwnd", h.ToInt64(), "state", state, "changed", ok));
    }

    // 读控件当前值（输入框/文本框），比 OCR 可靠
    static void CmdGetValue(StreamWriter o, Dictionary<string, object> req)
    {
        IntPtr h = Hwnd(req);
        var els = MatchElements(h, req, 5);
        if (els.Count == 0) { Emit(o, Dict("ok", false, "error", "not found", "hwnd", h.ToInt64())); return; }
        foreach (var el in els)
        {
            try
            {
                object pattern;
                if (el.TryGetCurrentPattern(ValuePattern.Pattern, out pattern))
                {
                    string v = ((ValuePattern)pattern).Current.Value ?? "";
                    // 有些容器里存在隐藏的空 Edit，跳过空的取第一个有内容的
                    if (v.Length == 0) continue;
                    Emit(o, Dict("ok", true, "via", "Value", "value", v));
                    return;
                }
                if (el.TryGetCurrentPattern(TextPattern.Pattern, out pattern))
                {
                    var tp = (TextPattern)pattern;
                    string v = tp.DocumentRange.GetText(-1) ?? "";
                    if (v.Length == 0) continue;
                    Emit(o, Dict("ok", true, "via", "Text", "value", v));
                    return;
                }
            }
            catch (Exception e)
            {
                Emit(o, Dict("ok", false, "error", e.Message));
                return;
            }
        }
        // 全空也返回 ok，让调用方按"空值"处理
        Emit(o, Dict("ok", true, "via", "Value", "value", ""));
    }

    // 启动程序 / 打开文件（ShellExecute）
    static void CmdLaunch(StreamWriter o, Dictionary<string, object> req)
    {
        string target = Str(req, "target");
        if (target == "") { Emit(o, Dict("ok", false, "error", "no target")); return; }
        try
        {
            var psi = new ProcessStartInfo(target) { UseShellExecute = true, WindowStyle = ProcessWindowStyle.Normal };
            try { psi.WorkingDirectory = System.IO.Path.GetDirectoryName(target) ?? ""; } catch { }
            var p = Process.Start(psi);
            Emit(o, Dict("ok", true, "target", target, "pid", p != null ? p.Id : 0));
        }
        catch (Exception e)
        {
            Emit(o, Dict("ok", false, "error", e.Message));
        }
    }

    // 剪贴板读写（读：技能拿到用户复制的内容；写：type 内部也用）
    static void CmdClipboard(StreamWriter o, Dictionary<string, object> req)
    {
        string action = Str(req, "action", "get");
        try
        {
            if (action == "set")
            {
                System.Windows.Forms.Clipboard.SetText(Str(req, "text"));
                Emit(o, Dict("ok", true, "action", "set"));
                return;
            }
            string text = "";
            if (System.Windows.Forms.Clipboard.ContainsText()) text = System.Windows.Forms.Clipboard.GetText();
            Emit(o, Dict("ok", true, "action", "get", "text", text, "length", text.Length));
        }
        catch (Exception e)
        {
            Emit(o, Dict("ok", false, "error", e.Message));
        }
    }

    // 鼠标移动（hover 才能出菜单的界面）
    static void CmdMove(StreamWriter o, Dictionary<string, object> req)
    {
        int x = Num(req, "x"), y = Num(req, "y");
        SetCursorPos(x, y);
        Emit(o, Dict("ok", true, "x", x, "y", y, "via", lastClickVia));
    }

    // 找系统对话框（打开/保存 都是 #32770）
    static void CmdDialogs(StreamWriter o)
    {
        var list = new List<object>();
        EnumWindows((h, l) =>
        {
            if (!IsWindowVisible(h)) return true;
            if (!string.Equals(ClassName(h), "#32770", StringComparison.Ordinal)) return true;
            list.Add(WindowInfo(h));
            return true;
        }, IntPtr.Zero);
        Emit(o, Dict("ok", true, "count", list.Count, "dialogs", list));
    }

    // 比较两张 PNG：返回差异比例与差异区域（抽样，够用且快）
    static void CmdDiff(StreamWriter o, Dictionary<string, object> req)
    {
        string aPath = Str(req, "a");
        string bPath = Str(req, "b");
        int step = Num(req, "step", 4);
        if (step < 1) step = 1;
        if (!File.Exists(aPath) || !File.Exists(bPath))
        {
            Emit(o, Dict("ok", false, "error", "file not found"));
            return;
        }

        using (var a = new Bitmap(aPath))
        using (var b = new Bitmap(bPath))
        {
            if (a.Width != b.Width || a.Height != b.Height)
            {
                Emit(o, Dict("ok", true, "changed", true, "ratio", 1.0, "reason", "size"));
                return;
            }
            long total = 0, diff = 0;
            int minX = int.MaxValue, minY = int.MaxValue, maxX = -1, maxY = -1;
            for (int y = 0; y < a.Height; y += step)
            {
                for (int x = 0; x < a.Width; x += step)
                {
                    total++;
                    var pa = a.GetPixel(x, y);
                    var pb = b.GetPixel(x, y);
                    int d = Math.Abs(pa.R - pb.R) + Math.Abs(pa.G - pb.G) + Math.Abs(pa.B - pb.B);
                    if (d > 24)
                    {
                        diff++;
                        if (x < minX) minX = x;
                        if (y < minY) minY = y;
                        if (x > maxX) maxX = x;
                        if (y > maxY) maxY = y;
                    }
                }
            }
            double ratio = total == 0 ? 0 : (double)diff / total;
            object box = maxX >= 0
                ? (object)Dict("x", minX, "y", minY, "w", maxX - minX + step, "h", maxY - minY + step)
                : null;
            Emit(o, Dict("ok", true, "changed", ratio > 0.002, "ratio", Math.Round(ratio, 5), "box", box));
        }
    }

    static void CmdClickElement(StreamWriter o, Dictionary<string, object> req)
    {
        IntPtr h = Hwnd(req);
        var m = Match(h, req, 50);
        if (m.Count == 0) { Emit(o, Dict("ok", false, "error", "not found", "hwnd", h.ToInt64())); return; }
        int idx = Num(req, "index", 0);
        if (idx >= m.Count) { Emit(o, Dict("ok", false, "error", "index out of range", "count", m.Count)); return; }
        var rect = (Dictionary<string, object>)m[idx]["rect"];
        int cx = Convert.ToInt32(rect["x"]) + Convert.ToInt32(rect["w"]) / 2;
        int cy = Convert.ToInt32(rect["y"]) + Convert.ToInt32(rect["h"]) / 2;
        ClickAt(cx, cy, Str(req, "button", "left"), Num(req, "times", 1));
        Emit(o, Dict("ok", true, "x", cx, "y", cy, "count", m.Count, "element", m[idx]));
    }

    static void SendCombo(string combo)
    {
        var parts = combo.Split('+');
        var keys = new List<byte>();
        foreach (var p in parts)
        {
            byte vk = Vk(p.Trim());
            if (vk == 0) throw new Exception("unknown key: " + p);
            keys.Add(vk);
        }
        foreach (var k in keys) { keybd_event(k, 0, 0, UIntPtr.Zero); System.Threading.Thread.Sleep(20); }
        for (int i = keys.Count - 1; i >= 0; i--) { keybd_event(keys[i], 0, KEYEVENTF_KEYUP, UIntPtr.Zero); System.Threading.Thread.Sleep(20); }
    }

    static byte Vk(string name)
    {
        string k = name.ToLowerInvariant();
        switch (k)
        {
            case "ctrl": case "control": return 0x11;
            case "alt": return 0x12;
            case "shift": return 0x10;
            case "win": return 0x5B;
            case "enter": case "return": return 0x0D;
            case "tab": return 0x09;
            case "esc": case "escape": return 0x1B;
            case "space": return 0x20;
            case "backspace": return 0x08;
            case "delete": case "del": return 0x2E;
            case "up": return 0x26;
            case "down": return 0x28;
            case "left": return 0x25;
            case "right": return 0x27;
            case "home": return 0x24;
            case "end": return 0x23;
            case "pageup": return 0x21;
            case "pagedown": return 0x22;
        }
        if (k.Length == 1)
        {
            char c = k[0];
            if (c >= 'a' && c <= 'z') return (byte)(0x41 + (c - 'a'));
            if (c >= '0' && c <= '9') return (byte)(0x30 + (c - '0'));
        }
        if (k.Length >= 2 && k[0] == 'f')
        {
            int n;
            if (int.TryParse(k.Substring(1), out n) && n >= 1 && n <= 12) return (byte)(0x70 + n - 1);
        }
        return 0;
    }


    // 检测/释放左键：防止上一次点击的"抬起"丢失，导致后续移动被当成拖拽
    static bool IsLeftDown() { return (GetAsyncKeyState(0x01) & 0x8000) != 0; }

    static void ReleaseLeftIfDown()
    {
        if (!IsLeftDown()) return;
        var up = new INPUT[1];
        up[0].type = 0;
        up[0].mi.dwFlags = 0x0004u; // LEFTUP
        SendInput(1, up, Marshal.SizeOf(typeof(INPUT)));
        System.Threading.Thread.Sleep(40);
    }

    static void CmdMouseState(StreamWriter o, Dictionary<string, object> req)
    {
        POINT pt;
        GetCursorPos(out pt);
        Emit(o, Dict("ok", true, "leftDown", IsLeftDown(), "x", pt.X, "y", pt.Y));
    }
    static void CmdType(StreamWriter o, Dictionary<string, object> req)
    {
        string text = Str(req, "text");
        if (text.Length == 0) { Emit(o, Dict("ok", true, "typed", 0)); return; }
        // Chinese must go through clipboard (SendInput gets eaten by IME)
        ReleaseLeftIfDown();
        System.Windows.Forms.Clipboard.SetText(text);
        System.Threading.Thread.Sleep(60);
        SendCombo("ctrl+v");
        Emit(o, Dict("ok", true, "typed", text.Length, "method", "clipboard"));
    }

    static void CmdKey(StreamWriter o, Dictionary<string, object> req)
    {
        string keys = Str(req, "keys");
        SendCombo(keys);
        Emit(o, Dict("ok", true, "keys", keys));
    }
}
