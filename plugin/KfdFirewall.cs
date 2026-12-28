// Whether Windows Firewall blocks this copy of the game: then no other device can open the page. Only reads the settings
// and the rules Windows keeps, which it does without admin rights.

using System;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32;
using UnityEngine;

namespace KerbalFlightDirector
{
    static class KfdFirewall
    {
        /// <summary>The two answers. ui/address.js knows the first one by its word.</summary>
        internal const string BLOCKED = "blocked";
        internal const string OPEN = "open";

        const string POLICY = @"SYSTEM\CurrentControlSet\Services\SharedAccess\Parameters\FirewallPolicy";
        // Under POLICY, a key per kind of network (Standard is a private one) with the switch of the firewall, 1 or 0.
        static readonly string[] PROFILES = { "DomainProfile", "StandardProfile", "PublicProfile" };
        const string SWITCH = "EnableFirewall";
        // Under POLICY. One value per rule, as "v2.10|Action=Block|Active=TRUE|Dir=In|Protocol=6|Profile=Private|App=C:\...|".
        const string RULES = "FirewallRules";
        const string TCP = "6";
        const int PATH_LONGEST = 1024;

        // The kinds of network a rule holds for, as flags. A rule that names none holds for all.
        const int DOMAIN = 1;
        const int PRIVATE = 2;
        const int PUBLIC = 4;
        const int ALL = DOMAIN | PRIVATE | PUBLIC;

        // The whole path of the game's program. null = not on Windows, or not known.
        static string program;
        static bool saidFault;

        /// <summary>Finds the path of the game. On the game's thread: State runs on one of the web server's.</summary>
        internal static void FindProgram()
        {
            if (Application.platform != RuntimePlatform.WindowsPlayer) return;
            StringBuilder path = new StringBuilder(PATH_LONGEST);
            uint length = GetModuleFileName(IntPtr.Zero, path, PATH_LONGEST);
            if (length > 0 && length < PATH_LONGEST) program = path.ToString();
        }

        /// <summary>BLOCKED, OPEN, or null where it cannot be told.</summary>
        internal static string State()
        {
            if (program == null) return null;
            try
            {
                using (RegistryKey policy = Registry.LocalMachine.OpenSubKey(POLICY))
                {
                    if (policy == null) return null;
                    if (IsOff(policy)) return OPEN;
                    using (RegistryKey rules = policy.OpenSubKey(RULES))
                    {
                        if (rules == null) return null;
                        return Blocks(rules) ? BLOCKED : OPEN;
                    }
                }
            }
            catch (Exception fault)
            {
                if (!saidFault) Debug.LogWarning("[KFD] the rules of Windows Firewall could not be read: " + fault);
                saidFault = true;
                return null;
            }
        }

        // Whether the firewall is switched off on a kind of network: there it keeps nobody out, whatever the rules say. One
        // is enough, as for an allow. A switch that is not there counts as on.
        static bool IsOff(RegistryKey policy)
        {
            foreach (string name in PROFILES)
            {
                using (RegistryKey profile = policy.OpenSubKey(name))
                {
                    object on = profile == null ? null : profile.GetValue(SWITCH);
                    if (on is int && (int)on == 0) return true;
                }
            }
            return false;
        }

        // Windows keeps others out unless a rule lets them in, and a block wins over an allow on the same kind of network. A
        // game that is allowed on one kind counts as open: which kind the PC is on is not read.
        static bool Blocks(RegistryKey rules)
        {
            int blocked = 0;
            int allowed = 0;
            // Without any rule for the game Windows has not asked yet, or the port was let in by hand.
            bool known = false;
            foreach (string name in rules.GetValueNames())
            {
                string rule = rules.GetValue(name) as string;
                if (rule == null) continue;
                bool active;
                bool block;
                int networks = NetworksOf(rule, out active, out block);
                if (networks == 0) continue;
                known = true;
                // A rule that is switched off lets nobody in: a game not ticked in Windows' list of allowed apps.
                if (!active) continue;
                if (block) blocked |= networks;
                else allowed |= networks;
            }
            return known && (allowed & ~blocked) == 0;
        }

        // The networks on which a rule lets others in to the game over TCP, or keeps them out. 0 = the rule is about
        // something else.
        static int NetworksOf(string rule, out bool active, out bool block)
        {
            active = false;
            block = false;
            bool inbound = false;
            bool ours = false;
            int networks = 0;
            foreach (string field in rule.Split('|'))
            {
                int at = field.IndexOf('=');
                if (at < 0) continue;
                string value = field.Substring(at + 1);
                switch (field.Substring(0, at))
                {
                    case "Action": block = value == "Block"; break;
                    case "Active": active = value == "TRUE"; break;
                    case "Dir": inbound = value == "In"; break;
                    case "Protocol":
                        if (value != TCP) return 0;
                        break;
                    case "App": ours = IsProgram(value); break;
                    case "Profile": networks |= NetworkOf(value); break;
                }
            }
            if (!inbound || !ours) return 0;
            return networks == 0 ? ALL : networks;
        }

        static int NetworkOf(string profile)
        {
            switch (profile)
            {
                case "Domain": return DOMAIN;
                case "Private": return PRIVATE;
                case "Public": return PUBLIC;
                default: return 0;
            }
        }

        // Windows writes the path in small letters, or with a folder as %ProgramFiles%.
        static bool IsProgram(string path)
        {
            return string.Equals(Environment.ExpandEnvironmentVariables(path), program, StringComparison.OrdinalIgnoreCase);
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        static extern uint GetModuleFileName(IntPtr module, StringBuilder path, int size);
    }
}
