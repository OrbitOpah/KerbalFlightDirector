// Partless mode: lets Telemachus's partless mode (PARTLESS 1 in its config.xml) read a vessel without a Telemachus antenna.
// The plugin has no reference to Telemachus, so its classes and fields are found by name.

using System;
using System.Collections;
using System.Reflection;
using System.Runtime.Serialization;
using UnityEngine;

namespace KerbalFlightDirector
{
    // Made by the game at the start of every flight. Only the first one after a game start has work to do.
    [KSPAddon(KSPAddon.Startup.Flight, false)]
    public class KfdPartless : MonoBehaviour
    {
        const BindingFlags HIDDEN_STATIC = BindingFlags.Static | BindingFlags.NonPublic;

        // Static: Telemachus keeps its antenna list, and the stand-in on it, until the game closes.
        static bool tried;

        void Awake()
        {
            if (tried) return;
            tried = true;

            // The field names in AddStandIn are Telemachus's own, two of them private: a Telemachus that is built
            // differently inside throws in there.
            try
            {
                AddStandIn();
            }
            catch (Exception fault)
            {
                Debug.LogError("[KFD] partless mode not repaired, a vessel needs a Telemachus antenna: " + fault);
            }
        }

        // HACK: Telemachus 1.12.0 asks its antenna list for one with power before it looks at partless mode, so without an
        // antenna every antenna-gated key answers 2 (read in its source). One stand-in on that list lets the check pass.
        static void AddStandIn()
        {
            Type start = FindClass("Telemachus.TelemachusBehaviour");
            Type antenna = FindClass("Telemachus.TelemachusPowerDrain");
            if (start == null || antenna == null)
            {
                Debug.Log("[KFD] Telemachus not found, partless mode left alone");
                return;
            }

            bool partless = (bool)start.GetField("isPartless", HIDDEN_STATIC).GetValue(null);
            if (!partless)
            {
                Debug.Log("[KFD] Telemachus is not in partless mode, a vessel needs a Telemachus antenna");
                return;
            }

            // Telemachus reads these two fields of a list entry and nothing else (read in its source), so an object
            // made without its constructor is enough (seen in the game). Unity allows no constructor call for a MonoBehaviour.
            object standIn = FormatterServices.GetUninitializedObject(antenna);
            antenna.GetField("isActive").SetValue(standIn, true);
            antenna.GetField("activeToggle").SetValue(standIn, true);

            IList antennas = (IList)antenna.GetField("instances", HIDDEN_STATIC).GetValue(null);
            antennas.Add(standIn);
            Debug.Log("[KFD] partless mode repaired, no Telemachus antenna needed");
        }

        // The class of that full name in any mod the game has loaded. null = none has it. plugin/KfdAddress.cs uses it too.
        internal static Type FindClass(string name)
        {
            foreach (Assembly mod in AppDomain.CurrentDomain.GetAssemblies())
            {
                Type found = mod.GetType(name);
                if (found != null) return found;
            }
            return null;
        }
    }
}
