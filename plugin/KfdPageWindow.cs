// The window the page opens in on this PC: starts Edge or Chrome without tabs and address bar, puts the window where
// it stood last time and closes it with the game. On a Mac and on Linux it only opens the normal browser.

using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using UnityEngine;
using Debug = UnityEngine.Debug;

namespace KerbalFlightDirector
{
    public class KfdPageWindow
    {
        const string PAGE = "http://localhost:8085/telemachus/kfd/index.html";
        // The <title> of ui/index.html.
        const string TITLE = "Kerbal Flight Director";
        // The class Windows knows a window of Edge and of Chrome by. Other programs built on Chromium have it too.
        const string BROWSER_CLASS = "Chrome_WidgetWin_1";
        const int TITLE_LONGEST = 256;
        // More windows than this are not searched: a window that moves during the search could keep it going round.
        const int WINDOWS_MOST = 1000;

        // Pixels of the screen.
        const int FIRST_WIDTH = 1280;
        const int FIRST_HEIGHT = 720;

        // Seconds a browser gets to show its window, and seconds the window gets to stand where it is put.
        const float START_LONGEST = 20f;
        const float PLACING_LONGEST = 3f;
        const float MESSAGE_SECONDS = 5f;

        const string PLACE_FILE = "window.cfg";

        // The browsers that can open a page in a window of its own, the first one found is taken. Of each: its name in the
        // folder of its profile, its process, and its place under the folders programs are installed in.
        static readonly string[][] BROWSERS =
        {
            new string[] { "Edge", "msedge", @"Microsoft\Edge\Application\msedge.exe" },
            new string[] { "Chrome", "chrome", @"Google\Chrome\Application\chrome.exe" },
        };

        // Zero = no window known.
        IntPtr window;
        IntPtr gameWindow;
        // The process that was started, null before the first start.
        Process browser;
        // Time.realtimeSinceStartup until which the window is waited for, and put in its place. 0 = neither.
        float waitUntil;
        float placeUntil;

        // Where the window stood last as a plain window, neither full screen nor maximised. No width = not known yet.
        Box place;
        bool maximised;

        /// <summary>True while the window is waited for or put in its place.</summary>
        public bool Opening
        {
            get { return waitUntil > 0 || placeUntil > 0; }
        }

        /// <summary>Opens the page in one more window of its own. True = there is a window to look at from now on.</summary>
        public bool Open()
        {
            if (Application.platform != RuntimePlatform.WindowsPlayer)
            {
                OpenNormalBrowser();
                return false;
            }

            // A window that outlived the last game is found here too, and taken over.
            if (window == IntPtr.Zero || !IsWindow(window)) window = FindPage();
            if (window != IntPtr.Zero)
            {
                foreach (string[] one in BROWSERS)
                {
                    if (StartBrowser(one[0], one[2])) break;
                }
                return true;
            }
            if (waitUntil > 0) return true;

            gameWindow = GetActiveWindow();
            foreach (string[] one in BROWSERS)
            {
                if (!StartBrowser(one[0], one[2])) continue;
                waitUntil = Time.realtimeSinceStartup + START_LONGEST;
                return true;
            }
            OpenNormalBrowser();
            return false;
        }

        /// <summary>One look at the window: finds it, puts it in its place, or notes where it stands. False = it is gone.</summary>
        public bool Look()
        {
            if (window == IntPtr.Zero && !Arrived()) return waitUntil > 0;

            if (!IsWindow(window))
            {
                window = IntPtr.Zero;
                placeUntil = 0;
                WritePlace();
                return false;
            }

            if (placeUntil > 0) Put();
            else NotePlace();
            return true;
        }

        /// <summary>Notes where the window stands and closes it.</summary>
        public void Close()
        {
            if (window == IntPtr.Zero && waitUntil > 0) window = FindPage();
            if (window == IntPtr.Zero || !IsWindow(window)) return;

            if (!Opening) NotePlace();
            WritePlace();
            PostMessage(window, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
        }

        static void OpenNormalBrowser()
        {
            Application.OpenURL(PAGE);
            ScreenMessages.PostScreenMessage("Kerbal Flight Director opened in your browser", MESSAGE_SECONDS,
                ScreenMessageStyle.UPPER_CENTER);
            Debug.Log("[KFD] page opened in the normal browser");
        }

        // Starts the browser with a profile folder of its own. false = it is not installed or did not start.
        bool StartBrowser(string name, string program)
        {
            string path = FindProgram(program);
            if (path == null) return false;

            string appData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string profile = Path.Combine(appData, "KerbalFlightDirector", name);
            ProcessStartInfo start = new ProcessStartInfo(path,
                "--app=" + PAGE + " --user-data-dir=\"" + profile + "\" --no-first-run");
            // Started by Windows' shell, the browser does not inherit the game's open sockets. With them it would keep
            // Telemachus's port taken after the game is gone.
            start.UseShellExecute = true;
            try
            {
                Process begun = Process.Start(start);
                // While a browser with this profile runs, a second start only hands the page over to it and ends.
                if (browser == null || browser.HasExited) browser = begun;
                Debug.Log("[KFD] page opened in " + name);
                return true;
            }
            catch (Exception fault)
            {
                Debug.LogError("[KFD] " + name + " did not start: " + fault);
                return false;
            }
        }

        // The whole path of a program, null = not installed.
        static string FindProgram(string program)
        {
            string[] folders =
            {
                Environment.GetEnvironmentVariable("ProgramFiles(x86)"),
                Environment.GetEnvironmentVariable("ProgramFiles"),
                Environment.GetEnvironmentVariable("LocalAppData"),
            };
            foreach (string folder in folders)
            {
                if (string.IsNullOrEmpty(folder)) continue;
                string path = Path.Combine(folder, program);
                if (File.Exists(path)) return path;
            }
            return null;
        }

        // Looks for the window that was started. false = not there yet, or given up: waitUntil is 0 then.
        bool Arrived()
        {
            window = FindPage();
            float now = Time.realtimeSinceStartup;
            if (window == IntPtr.Zero)
            {
                if (now < waitUntil) return false;
                if (waitUntil > 0) Debug.LogWarning("[KFD] the page's window was not found, its place is not kept");
                waitUntil = 0;
                return false;
            }

            waitUntil = 0;
            placeUntil = now + PLACING_LONGEST;
            ReadPlace();
            if (place.Width <= 0 || MonitorFromRect(ref place, MONITOR_NONE) == IntPtr.Zero)
            {
                place = FirstPlace(MonitorFromWindow(gameWindow, MONITOR_PRIMARY));
                maximised = false;
            }
            return true;
        }

        static IntPtr NextWindow(IntPtr after)
        {
            return FindWindowEx(IntPtr.Zero, after, BROWSER_CLASS, null);
        }

        // Zero = none.
        IntPtr FindPage()
        {
            IntPtr next = NextWindow(IntPtr.Zero);
            for (int i = 0; i < WINDOWS_MOST && next != IntPtr.Zero; i++)
            {
                if (IsPage(next)) return next;
                next = NextWindow(next);
            }
            return IntPtr.Zero;
        }

        // The window of the process that was started, whatever its title: it has the page's only once the page is loaded.
        // Any other one is known by the page's title: Edge adds nothing to it in a window without tabs (seen).
        bool IsPage(IntPtr one)
        {
            if (!IsWindowVisible(one)) return false;
            StringBuilder title = new StringBuilder(TITLE_LONGEST);
            GetWindowText(one, title, TITLE_LONGEST);
            if (title.Length == 0) return false;

            uint owner;
            GetWindowThreadProcessId(one, out owner);
            if (browser != null && !browser.HasExited && browser.Id == (int)owner) return true;
            return title.ToString() == TITLE && IsBrowser((int)owner);
        }

        static bool IsBrowser(int id)
        {
            try
            {
                using (Process owner = Process.GetProcessById(id))
                {
                    foreach (string[] one in BROWSERS)
                    {
                        if (string.Equals(owner.ProcessName, one[1], StringComparison.OrdinalIgnoreCase)) return true;
                    }
                }
            }
            catch (Exception)
            {
                // The process ended between the two calls, or Windows does not show it to the game.
            }
            return false;
        }

        // Asks for the place until the window stands there: Edge sets a size of its own while it starts, and a monitor
        // with another scale changes the size on arrival. Every call is one that does not wait for the browser.
        void Put()
        {
            Box now;
            GetWindowRect(window, out now);
            if (IsZoomed(window))
            {
                ShowWindowAsync(window, SW_RESTORE);
            }
            else if (!now.Same(place))
            {
                SetWindowPos(window, IntPtr.Zero, place.Left, place.Top, place.Width, place.Height,
                    SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
            }
            else
            {
                placeUntil = 0;
            }

            if (Time.realtimeSinceStartup > placeUntil) placeUntil = 0;
            if (placeUntil == 0 && maximised) ShowWindowAsync(window, SW_MAXIMIZE);
        }

        // Full screen and maximised are no place to come back to. Of those only the monitor counts.
        void NotePlace()
        {
            if (IsIconic(window)) return;

            Box now;
            if (!GetWindowRect(window, out now)) return;
            IntPtr monitor = MonitorFromWindow(window, MONITOR_NEAREST);
            bool fullScreen = now.Same(InfoOf(monitor).Whole);
            maximised = IsZoomed(window) && !fullScreen;
            if (!fullScreen && !maximised) place = now;
            else if (MonitorFromRect(ref place, MONITOR_NONE) != monitor) place = FirstPlace(monitor);
        }

        // In the middle of the monitor, clear of the taskbar, and no larger than the room there is.
        static Box FirstPlace(IntPtr monitor)
        {
            Box room = InfoOf(monitor).Work;
            int width = Math.Min(FIRST_WIDTH, room.Width);
            int height = Math.Min(FIRST_HEIGHT, room.Height);
            Box first = new Box();
            first.Left = room.Left + (room.Width - width) / 2;
            first.Top = room.Top + (room.Height - height) / 2;
            first.Right = first.Left + width;
            first.Bottom = first.Top + height;
            return first;
        }

        internal static MonitorInfo InfoOf(IntPtr monitor)
        {
            MonitorInfo info = new MonitorInfo();
            info.Size = Marshal.SizeOf(typeof(MonitorInfo));
            GetMonitorInfo(monitor, ref info);
            return info;
        }

        // Beside the plugin's config.xml, and a file of its own: KfdFlight.Setup.cs writes that one whole.
        static string PlacePath()
        {
            return KSP.IO.IOUtils.GetFilePathFor(typeof(KfdPageWindow), PLACE_FILE, null);
        }

        // Without a file, or with one that cannot be read, the place stays as it is.
        void ReadPlace()
        {
            try
            {
                string path = PlacePath();
                if (!File.Exists(path)) return;
                ConfigNode kept = ConfigNode.Load(path);
                Box read = new Box();
                bool whole = kept.TryGetValue("left", ref read.Left) && kept.TryGetValue("top", ref read.Top)
                    && kept.TryGetValue("right", ref read.Right) && kept.TryGetValue("bottom", ref read.Bottom);
                if (!whole || read.Width <= 0 || read.Height <= 0) return;
                place = read;
                kept.TryGetValue("maximised", ref maximised);
            }
            catch (Exception fault)
            {
                Debug.LogError("[KFD] the place of the page's window could not be read: " + fault);
            }
        }

        void WritePlace()
        {
            if (place.Width <= 0) return;
            try
            {
                string path = PlacePath();
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                ConfigNode kept = new ConfigNode();
                kept.AddValue("left", place.Left.ToString(CultureInfo.InvariantCulture));
                kept.AddValue("top", place.Top.ToString(CultureInfo.InvariantCulture));
                kept.AddValue("right", place.Right.ToString(CultureInfo.InvariantCulture));
                kept.AddValue("bottom", place.Bottom.ToString(CultureInfo.InvariantCulture));
                kept.AddValue("maximised", maximised.ToString());
                kept.Save(path);
            }
            catch (Exception fault)
            {
                Debug.LogError("[KFD] the place of the page's window could not be written: " + fault);
            }
        }

        // From here on: Windows' own names, numbers and structures, as its documentation gives them (user32.dll).
        // What is marked internal, plugin/KfdGameWindow.cs uses too.

        const uint WM_CLOSE = 0x0010;
        const int SW_MAXIMIZE = 3;
        const int SW_RESTORE = 9;
        internal const uint SWP_NOZORDER = 0x0004;
        const uint SWP_NOACTIVATE = 0x0010;
        const uint SWP_ASYNCWINDOWPOS = 0x4000;
        // What MonitorFromRect and MonitorFromWindow answer when nothing of it is on a monitor.
        const uint MONITOR_NONE = 0;
        const uint MONITOR_PRIMARY = 1;
        internal const uint MONITOR_NEAREST = 2;

        // RECT: the edges in pixels, over all monitors together, so an edge can be negative.
        [StructLayout(LayoutKind.Sequential)]
        internal struct Box
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;

            public int Width { get { return Right - Left; } }
            public int Height { get { return Bottom - Top; } }

            public bool Same(Box other)
            {
                return Left == other.Left && Top == other.Top && Right == other.Right && Bottom == other.Bottom;
            }
        }

        // MONITORINFO: Work is Whole without the taskbar. Size is the structure's own, set before the call.
        [StructLayout(LayoutKind.Sequential)]
        internal struct MonitorInfo
        {
            public int Size;
            public Box Whole;
            public Box Work;
            public uint Flags;
        }

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string className, string title);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        static extern int GetWindowText(IntPtr window, StringBuilder text, int longest);

        [DllImport("user32.dll")]
        static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);

        [DllImport("user32.dll")]
        internal static extern IntPtr GetActiveWindow();

        [DllImport("user32.dll")]
        static extern bool SetForegroundWindow(IntPtr window);

        [DllImport("user32.dll")]
        static extern bool IsWindow(IntPtr window);

        [DllImport("user32.dll")]
        static extern bool IsWindowVisible(IntPtr window);

        // Iconic = minimised, zoomed = maximised.
        [DllImport("user32.dll")]
        static extern bool IsIconic(IntPtr window);

        [DllImport("user32.dll")]
        static extern bool IsZoomed(IntPtr window);

        [DllImport("user32.dll")]
        static extern bool GetWindowRect(IntPtr window, out Box box);

        [DllImport("user32.dll")]
        internal static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);

        [DllImport("user32.dll")]
        static extern bool ShowWindowAsync(IntPtr window, int how);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        internal static extern IntPtr MonitorFromWindow(IntPtr window, uint otherwise);

        [DllImport("user32.dll")]
        static extern IntPtr MonitorFromRect(ref Box box, uint otherwise);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);
    }
}
