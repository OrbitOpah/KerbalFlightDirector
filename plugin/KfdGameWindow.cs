// The game's own window on Windows: out of full screen into a window without a border that covers its monitor.
// A game in full screen minimises when another window is clicked, a window does not.

using System;
using System.Collections;
using System.Runtime.InteropServices;
using UnityEngine;

namespace KerbalFlightDirector
{
    public static class KfdGameWindow
    {
        // Seconds the game gets to leave full screen, and to settle after each change of its window.
        const float LEAVING_LONGEST = 5f;
        const float SETTLE = 0.5f;

        // The whole of the monitor the game is on, in pixels of the screen.
        static KfdPageWindow.Box room;

        /// <summary>True while a click on another window would minimise the game.</summary>
        public static bool InFullScreen
        {
            get { return Application.platform == RuntimePlatform.WindowsPlayer && Screen.fullScreen; }
        }

        /// <summary>A coroutine that ends when the game is a window without a border over its whole monitor.</summary>
        public static IEnumerator LeaveFullScreen()
        {
            IntPtr game = KfdPageWindow.GetActiveWindow();
            if (game == IntPtr.Zero)
            {
                Debug.LogWarning("[KFD] the game's window was not found, it stays in full screen");
                yield break;
            }

            Screen.fullScreen = false;
            float until = Time.realtimeSinceStartup + LEAVING_LONGEST;
            while (Screen.fullScreen && Time.realtimeSinceStartup < until) yield return null;
            yield return new WaitForSecondsRealtime(SETTLE);

            if (!FillMonitor(game)) yield break;
            yield return new WaitForSecondsRealtime(SETTLE);
            RemoveBorder(game);
        }

        // Asks the game for a picture as large as its monitor. The monitor is read only now: in full screen it can
        // run at another resolution than the desktop's. false = it could not be read.
        static bool FillMonitor(IntPtr game)
        {
            try
            {
                IntPtr monitor = KfdPageWindow.MonitorFromWindow(game, KfdPageWindow.MONITOR_NEAREST);
                room = KfdPageWindow.InfoOf(monitor).Whole;
                if (room.Width <= 0 || room.Height <= 0) return false;
                Screen.SetResolution(room.Width, room.Height, false);
                return true;
            }
            catch (Exception fault)
            {
                Debug.LogError("[KFD] the game's monitor could not be read, its window keeps its border: " + fault);
                return false;
            }
        }

        static void RemoveBorder(IntPtr game)
        {
            try
            {
                long style = GetWindowLongPtr(game, GWL_STYLE).ToInt64();
                SetWindowLongPtr(game, GWL_STYLE, new IntPtr(style & ~(WS_CAPTION | WS_THICKFRAME)));
                KfdPageWindow.SetWindowPos(game, IntPtr.Zero, room.Left, room.Top, room.Width, room.Height,
                    KfdPageWindow.SWP_NOZORDER | SWP_FRAMECHANGED);
                Debug.Log("[KFD] game out of full screen: a window without a border over its monitor");
            }
            catch (Exception fault)
            {
                Debug.LogError("[KFD] the border of the game's window could not be removed: " + fault);
            }
        }

        // Windows' own names and numbers, as its documentation gives them (user32.dll). The rest: plugin/KfdPageWindow.cs.

        const int GWL_STYLE = -16;
        const long WS_CAPTION = 0x00C00000L;
        const long WS_THICKFRAME = 0x00040000L;
        const uint SWP_FRAMECHANGED = 0x0020;

        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
        static extern IntPtr GetWindowLongPtr(IntPtr window, int index);

        [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")]
        static extern IntPtr SetWindowLongPtr(IntPtr window, int index, IntPtr value);
    }
}
