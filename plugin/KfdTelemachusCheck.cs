// Says in KSP.log whether Telemachus Reborn is there, new enough and running: without it the page cannot open.
// The plugin has no reference to Telemachus or its web library, so their classes and members are found by name.

using System;
using System.IO;
using System.Reflection;
using System.Text.RegularExpressions;
using UnityEngine;

namespace KerbalFlightDirector
{
    // Made by the game once, at the first main menu: Telemachus starts its web server before that, while the parts load.
    [KSPAddon(KSPAddon.Startup.MainMenu, true)]
    public class KfdTelemachusCheck : MonoBehaviour
    {
        const BindingFlags HIDDEN_STATIC = BindingFlags.Static | BindingFlags.NonPublic;

        static readonly Version NEEDED = new Version(1, 12, 0);
        const string DOWNLOAD = "https://github.com/TeaGuild/Telemachus-1/releases";

        // Under the game's folder. Telemachus ships it since 1.8.0.
        const string VERSION_FILE = "GameData/Telemachus/TelemachusReborn.version";
        // The file also has KSP_VERSION, two like it: the quote in front of VERSION tells them apart.
        const string VERSION_FORM =
            "\"VERSION\"\\s*:\\s*\\{\\s*\"MAJOR\"\\s*:\\s*(\\d+)\\s*,\\s*\"MINOR\"\\s*:\\s*(\\d+)\\s*," +
            "\\s*\"PATCH\"\\s*:\\s*(\\d+)";

        /// <summary>Why the page cannot be used with what is installed, as the log says it. null = nothing wrong.</summary>
        public static string Trouble { get; private set; }

        void Awake()
        {
            try
            {
                Check();
            }
            catch (Exception fault)
            {
                Debug.LogError("[KFD] the version of Telemachus Reborn could not be checked: " + fault);
            }
        }

        static void Check()
        {
            Type start = KfdPartless.FindClass("Telemachus.TelemachusBehaviour");
            if (start == null)
            {
                Trouble = "[KFD] Telemachus Reborn was not found, the page cannot open. Install version " + NEEDED +
                    " or newer: " + DOWNLOAD;
                Debug.LogError(Trouble);
                return;
            }

            bool newEnough = IsNewEnough(start);
            string version = VersionName(newEnough);
            if (!newEnough)
            {
                Trouble = "[KFD] wrong version of Telemachus Reborn: " + version + ". Kerbal Flight Director needs " +
                    NEEDED + " or newer: " + DOWNLOAD;
                Debug.LogError(Trouble);
                return;
            }

            Debug.Log("[KFD] Telemachus Reborn " + version + " found");
            if (!IsRunning(start))
            {
                Debug.LogError("[KFD] the web server of Telemachus Reborn is not running, the page cannot open. " +
                    "Another program may have port 8085, or the folder GameData/Telemachus/Parts is missing");
            }
        }

        // Telemachus.dll gives its version as 1.7.0 from 1.8.0 to 1.12.0. AllowedOrigins came with 1.12.0, and
        // plugin/KfdCallerGuard.cs needs it (both read in the Telemachus source).
        static bool IsNewEnough(Type start)
        {
            FieldInfo config = start.GetField("serverConfig", HIDDEN_STATIC);
            return config != null && config.FieldType.GetProperty("AllowedOrigins") != null;
        }

        // The file can be left over from another version than the DLL. Its number counts only where the two agree.
        static string VersionName(bool newEnough)
        {
            Version written = WrittenVersion();
            if (written != null && written >= NEEDED == newEnough) return written.ToString();
            return newEnough ? NEEDED + " or newer" : "older than " + NEEDED;
        }

        // null = no file, or none that can be read.
        static Version WrittenVersion()
        {
            try
            {
                string path = Path.Combine(KSPUtil.ApplicationRootPath, VERSION_FILE);
                if (!File.Exists(path)) return null;
                Match found = Regex.Match(File.ReadAllText(path), VERSION_FORM);
                if (!found.Success) return null;
                return new Version(int.Parse(found.Groups[1].Value), int.Parse(found.Groups[2].Value),
                    int.Parse(found.Groups[3].Value));
            }
            catch (Exception)
            {
                return null;
            }
        }

        // The field is null when Telemachus never made its server. A server that could not take its port stays in the field
        // and does not listen (read in the Telemachus source and in that of its web library).
        static bool IsRunning(Type start)
        {
            object server = start.GetField("webServer", HIDDEN_STATIC).GetValue(null);
            return server != null && (bool)server.GetType().GetProperty("IsListening").GetValue(server, null);
        }
    }
}
