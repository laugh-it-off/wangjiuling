using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        var dir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        var packagedExe = FindPackagedRuntime(dir);
        var devExe = Path.Combine(dir, ".cache", "electron-dev", "Wangjiuling.exe");
        var fallbackDevExe = Path.Combine(dir, "node_modules", "electron", "dist", "electron.exe");
        string exe;
        string arguments;
        if (packagedExe != null)
        {
            exe = packagedExe;
            arguments = "--no-sandbox";
        }
        else if (File.Exists(devExe))
        {
            exe = devExe;
            arguments = "--no-sandbox .";
        }
        else if (File.Exists(fallbackDevExe))
        {
            exe = fallbackDevExe;
            arguments = "--no-sandbox .";
        }
        else
        {
            MessageBox.Show(
                "找不到 Electron 运行环境：\n" + dir + "\n请重新安装，或确认版本文件夹完整。",
                "王久灵",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error
            );
            return;
        }
        var psi = new ProcessStartInfo(exe, arguments)
        {
            WorkingDirectory = dir,
            UseShellExecute = false,
            CreateNoWindow = true
        };
        try
        {
            Process.Start(psi);
        }
        catch (Exception e)
        {
            MessageBox.Show("启动失败：" + e.Message, "王久灵", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    private static string FindPackagedRuntime(string dir)
    {
        string versioned = null;
        Version bestVersion = null;
        string fallback = null;
        foreach (var sub in Directory.GetDirectories(dir))
        {
            var exe = Path.Combine(sub, "Wangjiuling.exe");
            if (!File.Exists(exe)) continue;
            var resources = Path.Combine(sub, "resources");
            if (!Directory.Exists(Path.Combine(resources, "app")) && !File.Exists(Path.Combine(resources, "app.asar"))) continue;
            if (fallback == null) fallback = exe;
            Version parsed;
            if (Version.TryParse(Path.GetFileName(sub), out parsed))
            {
                if (bestVersion == null || parsed > bestVersion)
                {
                    bestVersion = parsed;
                    versioned = exe;
                }
            }
        }
        return versioned ?? fallback;
    }
}
