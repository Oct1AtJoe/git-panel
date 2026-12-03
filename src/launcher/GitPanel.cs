using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Management;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace GitPanelLauncher {
    internal static class Program {
        internal const string AppId = "Oct1AtJoe.GitPanel";
        internal const string DisplayName = "Git Panel";
        private static readonly Guid FmtAppUserModel = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3");
        private static readonly Guid IidPropertyStore = new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99");

        [STAThread]
        private static int Main(string[] args) {
            try {
                if (args.Length >= 2 && args[0] == "--create-shortcut") {
                    return CreateShortcut(args[1], args.Length >= 3 ? args[2] : null);
                }
                if (args.Length >= 2 && args[0] == "--bind-window") {
                    int pid;
                    int.TryParse(args[1], out pid);
                    string profileDir = args.Length >= 3 ? args[2] : "";
                    return BindEdgeWindow(pid, profileDir);
                }
                if (args.Length >= 2 && args[0] == "--inspect-window") {
                    long hwndVal;
                    if (!long.TryParse(args[1], out hwndVal)) return 1;
                    string id = ReadWindowAppId(new IntPtr(hwndVal));
                    Console.WriteLine(id ?? "");
                    return 0;
                }
                return LaunchApp(args);
            } catch (Exception ex) {
                Console.Error.WriteLine(ex.ToString());
                if (args.Length == 0 || !args[0].StartsWith("--")) {
                    MessageBox.Show(ex.Message, DisplayName, MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
                return 1;
            }
        }

        private static string GetBinDir() {
            return Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location) ?? AppDomain.CurrentDomain.BaseDirectory;
        }

        private static string FindNodeExe() {
            string fromEnv = Environment.GetEnvironmentVariable("GIT_PANEL_NODE");
            if (!string.IsNullOrEmpty(fromEnv) && File.Exists(fromEnv)) return fromEnv;

            string[] known = new[] {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".local", "bin", "nodejs24", "node.exe"),
                @"C:\Program Files\nodejs\node.exe",
            };
            foreach (string candidate in known) {
                if (File.Exists(candidate)) return candidate;
            }

            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (string dir in pathEnv.Split(';')) {
                if (string.IsNullOrWhiteSpace(dir)) continue;
                try {
                    string candidate = Path.Combine(dir.Trim(), "node.exe");
                    if (File.Exists(candidate)) return candidate;
                } catch { }
            }
            return null;
        }

        private static int LaunchApp(string[] args) {
            string nodeExe = FindNodeExe();
            if (nodeExe == null) {
                MessageBox.Show("未找到 node.exe，请安装 Node.js 或设置 GIT_PANEL_NODE 环境变量。", DisplayName, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }

            string binDir = GetBinDir();
            string scriptPath = Path.Combine(binDir, "git-panel.mjs");
            if (!File.Exists(scriptPath)) {
                MessageBox.Show("未找到启动脚本：" + scriptPath, DisplayName, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }

            StringBuilder argBuilder = new StringBuilder();
            argBuilder.Append('"').Append(scriptPath).Append('"');
            foreach (string arg in args) {
                argBuilder.Append(' ').Append(QuoteArg(arg));
            }

            string cmdLine = "\"" + nodeExe + "\" " + argBuilder.ToString();
            if (!SpawnDetachedHidden(nodeExe, cmdLine)) {
                int err = Marshal.GetLastWin32Error();
                MessageBox.Show("启动 Git Panel 失败，Win32 错误码：" + err, DisplayName, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }
            return 0;
        }

        private static bool SpawnDetachedHidden(string appPath, string commandLine) {
            STARTUPINFO si = new STARTUPINFO();
            si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
            si.dwFlags = 0x00000001; // STARTF_USESHOWWINDOW
            si.wShowWindow = 0;      // SW_HIDE

            const uint CREATE_NO_WINDOW = 0x08000000;
            const uint CREATE_NEW_PROCESS_GROUP = 0x00000200;
            const uint CREATE_BREAKAWAY_FROM_JOB = 0x01000000;
            const uint DETACHED_FLAGS = CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP;

            PROCESS_INFORMATION pi;
            bool ok = CreateProcessW(appPath, commandLine, IntPtr.Zero, IntPtr.Zero, false, DETACHED_FLAGS | CREATE_BREAKAWAY_FROM_JOB, IntPtr.Zero, null, ref si, out pi);
            if (!ok) {
                ok = CreateProcessW(appPath, commandLine, IntPtr.Zero, IntPtr.Zero, false, DETACHED_FLAGS, IntPtr.Zero, null, ref si, out pi);
            }
            if (ok) {
                if (pi.hThread != IntPtr.Zero) CloseHandle(pi.hThread);
                if (pi.hProcess != IntPtr.Zero) CloseHandle(pi.hProcess);
            }
            return ok;
        }

        private static string QuoteArg(string arg) {
            if (string.IsNullOrEmpty(arg)) return "\"\"";
            if (arg.IndexOfAny(new[] { ' ', '\t', '"' }) < 0) return arg;
            return "\"" + arg.Replace("\"", "\\\"") + "\"";
        }

        private static int CreateShortcut(string lnkPath, string workDir) {
            string exePath = Assembly.GetExecutingAssembly().Location;
            string binDir = Path.GetDirectoryName(exePath) ?? "";
            string rootDir = Path.GetDirectoryName(binDir) ?? binDir;
            string icoPath = Path.Combine(binDir, "git-panel.ico");

            IShellLinkW link = (IShellLinkW)new ShellLink();
            link.SetPath(exePath);
            link.SetDescription(DisplayName);
            link.SetWorkingDirectory(string.IsNullOrEmpty(workDir) ? rootDir : workDir);
            if (File.Exists(icoPath)) {
                link.SetIconLocation(icoPath, 0);
            } else {
                link.SetIconLocation(exePath, 0);
            }

            IPropertyStore store = (IPropertyStore)link;
            SetPropString(store, 5, AppId);
            store.Commit();

            string parent = Path.GetDirectoryName(lnkPath);
            if (!string.IsNullOrEmpty(parent) && !Directory.Exists(parent)) {
                Directory.CreateDirectory(parent);
            }
            IPersistFile persist = (IPersistFile)link;
            persist.Save(lnkPath, true);
            Marshal.ReleaseComObject(persist);
            return 0;
        }

        private static int BindEdgeWindow(int launchedPid, string profileDir) {
            string exePath = Assembly.GetExecutingAssembly().Location;
            string binDir = Path.GetDirectoryName(exePath) ?? "";
            string icoPath = Path.Combine(binDir, "git-panel.ico");
            string iconLoc = File.Exists(icoPath) ? (icoPath + ",0") : (exePath + ",0");

            List<IntPtr> foundHwnds = new List<IntPtr>();
            Stopwatch sw = Stopwatch.StartNew();

            while (sw.ElapsedMilliseconds < 12000) {
                foundHwnds = FindTargetEdgeWindows(launchedPid, profileDir);
                if (foundHwnds.Count > 0) break;
                Thread.Sleep(sw.ElapsedMilliseconds < 2500 ? 100 : 250);
            }

            if (foundHwnds.Count == 0) return 2;

            foreach (IntPtr hwnd in foundHwnds) {
                ApplyWindowProps(hwnd, exePath, iconLoc);
            }
            // Edge 窗口首次渲染阶段可能重刷窗口属性，随后复查确保所有匹配窗口 AUMID 稳定保留
            for (int i = 0; i < 3; i++) {
                Thread.Sleep(450);
                foreach (IntPtr hwnd in FindTargetEdgeWindows(launchedPid, profileDir)) {
                    if (!IsWindow(hwnd)) continue;
                    if (ReadWindowAppId(hwnd) != AppId) {
                        ApplyWindowProps(hwnd, exePath, iconLoc);
                    }
                }
            }
            return 0;
        }

        private static List<IntPtr> FindTargetEdgeWindows(int launchedPid, string profileDir) {
            List<IntPtr> matched = new List<IntPtr>();
            HashSet<uint> targetPids = new HashSet<uint>();
            if (launchedPid > 0) targetPids.Add((uint)launchedPid);

            if (!string.IsNullOrEmpty(profileDir)) {
                string normalizedProfile = profileDir.Replace('/', '\\').TrimEnd('\\').ToLowerInvariant();
                try {
                    using (ManagementObjectSearcher searcher = new ManagementObjectSearcher(
                        "SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name='msedge.exe' OR Name='chrome.exe'"
                    )) {
                        foreach (ManagementObject obj in searcher.Get()) {
                            object cmdObj = obj["CommandLine"];
                            if (cmdObj == null) continue;
                            string cmd = cmdObj.ToString().Replace('/', '\\').ToLowerInvariant();
                            if (cmd.Contains(normalizedProfile) && cmd.Contains("--app=")) {
                                uint pid = Convert.ToUInt32(obj["ProcessId"]);
                                targetPids.Add(pid);
                            }
                        }
                    }
                } catch { }
            }

            if (targetPids.Count == 0) return matched;

            EnumWindows(delegate(IntPtr hwnd, IntPtr lParam) {
                if (!IsWindowVisible(hwnd)) return true;
                if (GetWindow(hwnd, GW_OWNER) != IntPtr.Zero) return true;
                if (GetWindowTextLength(hwnd) <= 0) return true;

                uint winPid;
                GetWindowThreadProcessId(hwnd, out winPid);
                if (!targetPids.Contains(winPid)) return true;

                StringBuilder cls = new StringBuilder(64);
                GetClassName(hwnd, cls, cls.Capacity);
                if (cls.ToString() != "Chrome_WidgetWin_1") return true;

                RECT rect;
                if (!GetWindowRect(hwnd, out rect)) return true;
                if ((rect.Right - rect.Left) < 200 || (rect.Bottom - rect.Top) < 150) return true;

                matched.Add(hwnd);
                return true;
            }, IntPtr.Zero);

            return matched;
        }

        private static void ApplyWindowProps(IntPtr hwnd, string exePath, string iconLoc) {
            object obj;
            Guid iid = IidPropertyStore;
            int hr = SHGetPropertyStoreForWindow(hwnd, ref iid, out obj);
            if (hr != 0 || obj == null) return;
            IPropertyStore store = (IPropertyStore)obj;
            try {
                SetPropString(store, 5, AppId);
                SetPropString(store, 2, exePath);
                SetPropString(store, 3, iconLoc);
                SetPropString(store, 4, DisplayName);
                store.Commit();
            } finally {
                Marshal.ReleaseComObject(store);
            }
        }

        private static string ReadWindowAppId(IntPtr hwnd) {
            object obj;
            Guid iid = IidPropertyStore;
            int hr = SHGetPropertyStoreForWindow(hwnd, ref iid, out obj);
            if (hr != 0 || obj == null) return null;
            IPropertyStore store = (IPropertyStore)obj;
            try {
                PROPERTYKEY key = new PROPERTYKEY { fmtid = FmtAppUserModel, pid = 5 };
                PROPVARIANT pv;
                store.GetValue(ref key, out pv);
                try {
                    if (pv.vt == 31 && pv.p != IntPtr.Zero) {
                        return Marshal.PtrToStringUni(pv.p);
                    }
                    return null;
                } finally {
                    PropVariantClear(ref pv);
                }
            } finally {
                Marshal.ReleaseComObject(store);
            }
        }

        private static void SetPropString(IPropertyStore store, uint pid, string value) {
            PROPERTYKEY key = new PROPERTYKEY { fmtid = FmtAppUserModel, pid = pid };
            PROPVARIANT pv = new PROPVARIANT {
                vt = 31, // VT_LPWSTR
                p = Marshal.StringToCoTaskMemUni(value),
            };
            try {
                store.SetValue(ref key, ref pv);
            } finally {
                PropVariantClear(ref pv);
            }
        }

        private const uint GW_OWNER = 4;
        private delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowTextLength(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("shell32.dll")]
        private static extern int SHGetPropertyStoreForWindow(IntPtr hwnd, ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out object ppv);

        [DllImport("ole32.dll")]
        private static extern int PropVariantClear(ref PROPVARIANT pvar);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool CreateProcessW(
            string lpApplicationName,
            string lpCommandLine,
            IntPtr lpProcessAttributes,
            IntPtr lpThreadAttributes,
            bool bInheritHandles,
            uint dwCreationFlags,
            IntPtr lpEnvironment,
            string lpCurrentDirectory,
            ref STARTUPINFO lpStartupInfo,
            out PROCESS_INFORMATION lpProcessInformation
        );

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr hObject);

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct STARTUPINFO {
            public int cb;
            public string lpReserved;
            public string lpDesktop;
            public string lpTitle;
            public int dwX;
            public int dwY;
            public int dwXSize;
            public int dwYSize;
            public int dwXCountChars;
            public int dwYCountChars;
            public int dwFillAttribute;
            public int dwFlags;
            public short wShowWindow;
            public short cbReserved2;
            public IntPtr lpReserved2;
            public IntPtr hStdInput;
            public IntPtr hStdOutput;
            public IntPtr hStdError;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct PROCESS_INFORMATION {
            public IntPtr hProcess;
            public IntPtr hThread;
            public int dwProcessId;
            public int dwThreadId;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential, Pack = 4)]
        private struct PROPERTYKEY {
            public Guid fmtid;
            public uint pid;
        }

        [StructLayout(LayoutKind.Explicit, Size = 24)]
        private struct PROPVARIANT {
            [FieldOffset(0)] public ushort vt;
            [FieldOffset(8)] public IntPtr p;
            [FieldOffset(16)] public IntPtr p2;
        }

        [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
        private class ShellLink { }

        [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
        private interface IShellLinkW {
            void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cchMaxPath, IntPtr pfd, int fFlags);
            void GetIDList(out IntPtr ppidl);
            void SetIDList(IntPtr pidl);
            void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, int cchMaxName);
            void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
            void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszDir, int cchMaxPath);
            void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
            void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszArgs, int cchMaxPath);
            void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
            void GetHotkey(out short pwHotkey);
            void SetHotkey(short wHotkey);
            void GetShowCmd(out int piShowCmd);
            void SetShowCmd(int iShowCmd);
            void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszIconPath, int cchIconPath, out int piIcon);
            void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
            void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, int dwReserved);
            void Resolve(IntPtr hwnd, int fFlags);
            void SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
        }

        [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
        private interface IPropertyStore {
            void GetCount(out uint cProps);
            void GetAt(uint iProp, out PROPERTYKEY pkey);
            void GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
            void SetValue(ref PROPERTYKEY key, ref PROPVARIANT pv);
            void Commit();
        }

        [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("0000010b-0000-0000-C000-000000000046")]
        private interface IPersistFile {
            void GetClassID(out Guid pClassID);
            [PreserveSig] int IsDirty();
            void Load([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, uint dwMode);
            void Save([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, [MarshalAs(UnmanagedType.Bool)] bool fRemember);
            void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string pszFileName);
            void GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string ppszFileName);
        }
    }
}
