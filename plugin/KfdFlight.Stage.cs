// The group Stage of KfdFlight: the stages as the game's delta-v sums plan them, what every press of the stage key does, and
// what burns and what falls at the next one, for the STAGE window, as the text of kfdp.stage.

using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

namespace KerbalFlightDirector
{
    public partial class KfdFlight
    {
        // What a module does when its stage fires. kfdp.stage writes one letter of FIRES_LETTERS for each, in this order.
        enum Fires { Ignite, Separate, Fairing, Chutes, Clamps }
        const string FIRES_LETTERS = "isfcl";

        // Numbers kept per stage in stageNumbers: dvNow, dvVac, twr, burn, m0, m1.
        const int STAGE_NUMBERS = 6;

        // The id of the lock the game sets and clears on Alt+L (FlightInputHandler.Update, read in Assembly-CSharp.dll).
        const string MANUAL_STAGE_LOCK = "manualStageLock";

        // One entry per module that does one of the five things when its stage fires. Made at the part walk.
        readonly List<Stager> stagers = new List<Stager>();
        // The resource ids of everything an engine of the vessel burns. Made at the part walk.
        readonly List<int> burnt = new List<int>();
        // The short name of every engine type that came up, by its entry in the game's part catalogue.
        readonly Dictionary<AvailablePart, string> engineNames = new Dictionary<AvailablePart, string>();

        // Scratch of ReadStage: what kfdp.stage is made of, as GatherStage read it. Kept, so a sum makes no garbage.
        int stageCounter;           // the game's stage counter. The next press fires the stage one under it, 0 = none is left
        bool stageLocked;
        // The stages of the game's list, the highest number first: stageNs has the number, stageNumbers STAGE_NUMBERS numbers
        // for each, fuelCounts how many names of fuelNames are its own.
        readonly List<int> stageNs = new List<int>();
        readonly List<float> stageNumbers = new List<float>();
        readonly List<int> fuelCounts = new List<int>();
        readonly List<string> fuelNames = new List<string>();
        // What each press to come does, by its stage number: one bit per Fires, bit 0 = Ignite.
        readonly List<int> pressBits = new List<int>();
        readonly EngineTally litEngines = new EngineTally();
        readonly EngineTally afterEngines = new EngineTally();
        readonly EngineTally fallEngines = new EngineTally();
        int fallTanks;

        readonly StringBuilder stageText = new StringBuilder();
        string stagePack;           // the text of kfdp.stage as it was last made. null = not made yet
        long stageMark;             // StageMark() of the scratch stagePack was made from
        bool saidStageFault;

        struct Stager
        {
            public PartModule module;
            public Fires fires;
        }

        // Engines counted by name, the strongest first.
        class EngineTally
        {
            public readonly List<string> names = new List<string>();
            public readonly List<int> counts = new List<int>();
            readonly List<float> thrusts = new List<float>();   // kN in vacuum, of one engine of the name

            public void Clear()
            {
                names.Clear();
                counts.Clear();
                thrusts.Clear();
            }

            public void Add(string name, float thrust)
            {
                int at = names.IndexOf(name);
                if (at >= 0)
                {
                    counts[at]++;
                    return;
                }
                at = 0;
                while (at < names.Count && thrusts[at] >= thrust) at++;
                names.Insert(at, name);
                counts.Insert(at, 1);
                thrusts.Insert(at, thrust);
            }
        }

        // Adds the part's modules that fire with a stage to stagers, and what its engines burn to burnt.
        void KeepStagers(Part part)
        {
            PartModuleList modules = part.Modules;
            for (int i = 0; i < modules.Count; i++)
            {
                PartModule module = modules[i];
                Fires? fires = FiresOf(module);
                if (fires == null) continue;
                stagers.Add(new Stager { module = module, fires = fires.Value });

                ModuleEngines engine = module as ModuleEngines;
                if (engine == null || engine.propellants == null) continue;
                for (int p = 0; p < engine.propellants.Count; p++)
                {
                    if (!burnt.Contains(engine.propellants[p].id)) burnt.Add(engine.propellants[p].id);
                }
            }
        }

        // What a module does when its stage fires. null = none of the five.
        static Fires? FiresOf(PartModule module)
        {
            if (module is ModuleEngines) return Fires.Ignite;
            // A docking port can be staged too, and then lets go of the part on its node (read in Assembly-CSharp.dll).
            if (module is ModuleDecouplerBase || module is ModuleDockingNode) return Fires.Separate;
            if (module is ModuleProceduralFairing) return Fires.Fairing;
            if (module is ModuleParachute) return Fires.Chutes;
            if (module is LaunchClamp) return Fires.Clamps;
            return null;
        }

        // The stages, the presses of the stage key and the engines for the STAGE window, stored in KfdKeys as the one text of
        // kfdp.stage: counter;locked;stages;presses;lit;after;falls. An empty field = none, or no data.
        // counter: the game's stage counter. The next press fires the stage one under it, 0 = nothing is left to fire.
        // locked: 1 while staging is locked, else 0.
        // stages: n:dvNow:dvVac:twr:burn:m0:m1:fuel for every stage of the game's delta-v list, a comma between two, the highest
        // number first: that is the one that burns, when one does. dvNow in m/s and twr: in the air the vessel is in now.
        // dvVac in m/s: in vacuum. burn in s. m0 and m1 in t: the vessel at the start and at the end of the stage's burn.
        // fuel: what the engines of the stage burn, by the game's resource names with + between two.
        // presses: n:kinds for every press to come, the next one first. kinds has a letter for each thing the press does:
        // i lights an engine, s separates, f throws off a fairing, c opens a chute, l lets go of the launch clamps.
        // lit: name:count for the engines lit now. after: the same for those the game plans to burn after the next press.
        // The strongest comes first. name: the word the part's title has in quotes, else the title.
        // falls: kind:name:count for what falls at the next press. kind is engine, or tank, which has no name.
        // stages, after and falls come from the game's delta-v sums and are empty while it has none.
        void ReadStage()
        {
            // Its own try/catch, for the reason ReadAscent has one.
            try
            {
                GatherStage();
                // Writing a number as text is the garbage of a sum, so the text is made again only when something in it changed.
                long mark = StageMark();
                if (stagePack == null || mark != stageMark)
                {
                    stageMark = mark;
                    stagePack = StageText();
                }
                KfdKeys.Store(KfdKeys.Group.Stage, stagePack);
            }
            catch (Exception fault)
            {
                stagePack = null;
                KfdKeys.Store(KfdKeys.Group.Stage, null);
                LogOnce(ref saidStageFault, "the STAGE numbers failed", fault);
            }
        }

        // Reads everything kfdp.stage is made of into the scratch fields. Makes no text.
        void GatherStage()
        {
            stageCounter = vessel.currentStage;
            // Only Alt+L's lock: the game also locks staging whenever its window loses focus, as at every click on the page
            // (FlightDriver.OnApplicationFocus), and in map view. Its own staging light counts those too.
            stageLocked = (InputLockManager.GetControlLock(MANUAL_STAGE_LOCK) & ControlTypes.STAGING) != 0;
            GatherPresses();

            litEngines.Clear();
            for (int i = 0; i < engines.Count; i++)
            {
                ModuleEngines engine = engines[i];
                // A flamed-out engine is still ignited and still counts, as in SumProp.
                if (IsGone(engine) || !engine.EngineIgnited) continue;
                litEngines.Add(EngineName(engine.part), engine.maxThrust);
            }

            stageNs.Clear();
            stageNumbers.Clear();
            fuelCounts.Clear();
            fuelNames.Clear();
            afterEngines.Clear();
            fallEngines.Clear();
            fallTanks = 0;

            VesselDeltaV deltaV = vessel.VesselDeltaV;
            // IsReady: the first sums of a flight are done. DoStockSimulation is false with delta-v switched off in the game's
            // settings, and the lists then stand still (VesselDeltaV.CheckDirtyAndRun, read in Assembly-CSharp.dll).
            if (deltaV == null || !deltaV.IsReady || !deltaV.DoStockSimulation) return;

            // OperatingStageInfo makes a new list at every ask (read in Assembly-CSharp.dll): asked once per sum.
            List<DeltaVStageInfo> list = deltaV.OperatingStageInfo;
            if (list == null) return;
            for (int n = stageCounter; n >= 0; n--)
            {
                DeltaVStageInfo stage = null;
                for (int i = 0; i < list.Count && stage == null; i++)
                {
                    if (list[i] != null && list[i].stage == n) stage = list[i];
                }
                if (stage == null) continue;

                GatherStageNumbers(stage);
                // The stage the next press starts, with the engines the game has burning in it.
                if (n == stageCounter - 1) GatherAfter(stage);
            }
            GatherFalls(deltaV.PartInfo, stageCounter - 1);
        }

        // What each press to come does: one entry of pressBits per stage number under the counter.
        void GatherPresses()
        {
            pressBits.Clear();
            for (int n = 0; n < stageCounter; n++) pressBits.Add(0);

            for (int i = 0; i < stagers.Count; i++)
            {
                Stager one = stagers[i];
                if (IsGone(one.module)) continue;
                // A part fires with the stage of its inverseStage (Part.activate, read in Assembly-CSharp.dll). The player can
                // move it to another stage in flight, so the number is read at every sum.
                int n = one.module.part.inverseStage;
                if (n < 0 || n >= stageCounter || !StillFires(one)) continue;
                pressBits[n] |= 1 << (int)one.fires;
            }
        }

        // True while the module does its thing when its stage fires. Each case is the test of the module's own OnActive, and
        // stagingEnabled the one of Part.ModulesOnActivate (all read in Assembly-CSharp.dll).
        static bool StillFires(Stager one)
        {
            if (!one.module.stagingEnabled) return false;

            switch (one.fires)
            {
                case Fires.Ignite:
                    ModuleEngines engine = (ModuleEngines)one.module;
                    return !engine.EngineIgnited && !engine.manuallyOverridden && !engine.staged;
                case Fires.Separate:
                    ModuleDecouplerBase decoupler = one.module as ModuleDecouplerBase;
                    if (decoupler != null) return decoupler.staged && !decoupler.isDecoupled;
                    ModuleDockingNode port = (ModuleDockingNode)one.module;
                    return port.staged && port.referenceNode != null && port.referenceNode.attachedPart != null;
                case Fires.Fairing:
                    // CanMove is true until the fairing is thrown off. A base without panels has nothing to throw off.
                    ModuleProceduralFairing fairing = (ModuleProceduralFairing)one.module;
                    return fairing.CanMove && fairing.xSections != null && fairing.xSections.Count > 0;
                case Fires.Chutes:
                    // An armed chute is past its press: a second one changes nothing.
                    return ((ModuleParachute)one.module).deploymentState == ModuleParachute.deploymentStates.STOWED;
                default:
                    return true;
            }
        }

        // Adds one stage of the game's list to the scratch: its number, its STAGE_NUMBERS numbers and what its engines burn.
        void GatherStageNumbers(DeltaVStageInfo stage)
        {
            stageNs.Add(stage.stage);
            stageNumbers.Add(stage.deltaVActual);
            stageNumbers.Add(stage.deltaVinVac);
            stageNumbers.Add(stage.TWRActual);
            stageNumbers.Add((float)stage.stageBurnTime);
            stageNumbers.Add(stage.startMass);
            stageNumbers.Add(stage.endMass);

            int first = fuelNames.Count;
            List<DeltaVEngineInfo> burning = stage.enginesActiveInStage;
            for (int i = 0; burning != null && i < burning.Count; i++)
            {
                ModuleEngines engine = burning[i] != null ? burning[i].engine : null;
                if (engine == null || engine.propellants == null) continue;
                for (int p = 0; p < engine.propellants.Count; p++)
                {
                    string name = engine.propellants[p].name;
                    if (fuelNames.IndexOf(name, first) < 0) fuelNames.Add(name);
                }
            }
            // Sorted, so the same engines always give the same text whatever order they come in.
            fuelNames.Sort(first, fuelNames.Count - first, StringComparer.Ordinal);
            fuelCounts.Add(fuelNames.Count - first);
        }

        // The engines the game has burning in the stage the next press starts: those that are lit by then and still aboard.
        void GatherAfter(DeltaVStageInfo stage)
        {
            List<DeltaVEngineInfo> burning = stage.enginesActiveInStage;
            for (int i = 0; burning != null && i < burning.Count; i++)
            {
                ModuleEngines engine = burning[i] != null ? burning[i].engine : null;
                if (engine == null || engine.part == null) continue;
                afterEngines.Add(EngineName(engine.part), engine.maxThrust);
            }
        }

        // What falls when the stage of that number fires: the game gives every part the stage it leaves the vessel in,
        // decoupleStage, and takes its mass off the vessel there (DeltaVStageInfo.GetStageMass, read in Assembly-CSharp.dll).
        void GatherFalls(List<DeltaVPartInfo> parts, int stage)
        {
            if (parts == null || stage < 0) return;

            for (int i = 0; i < parts.Count; i++)
            {
                DeltaVPartInfo one = parts[i];
                if (one == null || one.decoupleStage != stage || one.part == null || one.part.vessel != vessel) continue;

                if (one.isEngine)
                {
                    bool known = one.engines != null && one.engines.Count > 0 && one.engines[0] != null;
                    fallEngines.Add(EngineName(one.part), known ? one.engines[0].maxThrust : 0f);
                }
                // An air intake holds the air a jet burns, and is no tank.
                else if (!one.isIntake && HoldsFuel(one.part)) fallTanks++;
            }
        }

        // True for a part that holds something with mass that an engine of the vessel burns. Electric charge has no mass.
        bool HoldsFuel(Part part)
        {
            PartResourceList held = part.Resources;
            for (int i = 0; i < held.Count; i++)
            {
                PartResource one = held[i];
                if (one.maxAmount > 0.0 && one.info != null && one.info.density > 0f && burnt.Contains(one.info.id)) return true;
            }
            return false;
        }

        // The short name of an engine: the word its title has in quotes, as Swivel in LV-T45 "Swivel" Liquid Fuel Engine,
        // else the whole title. Made once per engine type.
        string EngineName(Part part)
        {
            AvailablePart info = part.partInfo;
            if (info == null || info.title == null) return "Engine";

            string name;
            if (engineNames.TryGetValue(info, out name)) return name;

            int open = info.title.IndexOf('"');
            int close = open < 0 ? -1 : info.title.IndexOf('"', open + 1);
            name = close > open + 1 ? info.title.Substring(open + 1, close - open - 1) : info.title;
            name = PackSafe(name).Trim();
            engineNames.Add(info, name);
            return name;
        }

        // One number that changes when anything in the scratch does.
        long StageMark()
        {
            long mark = Mix(stageCounter, stageLocked ? 1 : 0);
            for (int i = 0; i < stageNs.Count; i++) mark = Mix(mark, stageNs[i]);
            // The hash of a float is its bits.
            for (int i = 0; i < stageNumbers.Count; i++) mark = Mix(mark, stageNumbers[i].GetHashCode());
            for (int i = 0; i < fuelCounts.Count; i++) mark = Mix(mark, fuelCounts[i]);
            for (int i = 0; i < fuelNames.Count; i++) mark = Mix(mark, fuelNames[i].GetHashCode());
            for (int i = 0; i < pressBits.Count; i++) mark = Mix(mark, pressBits[i]);
            mark = MixTally(mark, litEngines);
            mark = MixTally(mark, afterEngines);
            mark = MixTally(mark, fallEngines);
            return Mix(mark, fallTanks);
        }

        static long MixTally(long mark, EngineTally tally)
        {
            mark = Mix(mark, tally.names.Count);
            for (int i = 0; i < tally.names.Count; i++) mark = Mix(Mix(mark, tally.names[i].GetHashCode()), tally.counts[i]);
            return mark;
        }

        // Overflow is fine: only "same as last time or not" matters.
        static long Mix(long mark, int value)
        {
            return unchecked(mark * 1000003L + value);
        }

        // The text of kfdp.stage from the scratch, see ReadStage.
        string StageText()
        {
            stageText.Length = 0;
            stageText.Append(Whole(stageCounter)).Append(';').Append(stageLocked ? '1' : '0').Append(';');

            int fuelAt = 0;
            for (int s = 0; s < stageNs.Count; s++)
            {
                if (s > 0) stageText.Append(',');
                stageText.Append(Whole(stageNs[s]));
                for (int i = 0; i < STAGE_NUMBERS; i++) stageText.Append(':').Append(Few(stageNumbers[s * STAGE_NUMBERS + i]));
                stageText.Append(':');
                for (int f = 0; f < fuelCounts[s]; f++)
                {
                    if (f > 0) stageText.Append('+');
                    stageText.Append(fuelNames[fuelAt++]);
                }
            }
            stageText.Append(';');

            for (int n = pressBits.Count - 1; n >= 0; n--)
            {
                if (n < pressBits.Count - 1) stageText.Append(',');
                stageText.Append(Whole(n)).Append(':');
                for (int bit = 0; bit < FIRES_LETTERS.Length; bit++)
                {
                    if ((pressBits[n] & (1 << bit)) != 0) stageText.Append(FIRES_LETTERS[bit]);
                }
            }
            stageText.Append(';');
            AppendTally(litEngines, "");
            stageText.Append(';');
            AppendTally(afterEngines, "");
            stageText.Append(';');
            AppendTally(fallEngines, "engine:");
            if (fallTanks > 0)
            {
                if (fallEngines.names.Count > 0) stageText.Append(',');
                stageText.Append("tank::").Append(Whole(fallTanks));
            }
            return stageText.ToString();
        }

        // Adds the engines of a tally to stageText as name:count with commas between, each behind lead.
        void AppendTally(EngineTally tally, string lead)
        {
            for (int i = 0; i < tally.names.Count; i++)
            {
                if (i > 0) stageText.Append(',');
                stageText.Append(lead).Append(tally.names[i]).Append(':').Append(Whole(tally.counts[i]));
            }
        }

        static string Whole(int number)
        {
            return number.ToString(CultureInfo.InvariantCulture);
        }

        // A float as text with the digits a float has: Plain would write the fifteen of the double it becomes.
        // NaN and Infinity come out as an empty field: no data.
        static string Few(float number)
        {
            return float.IsNaN(number) || float.IsInfinity(number) ? "" : number.ToString("R", CultureInfo.InvariantCulture);
        }
    }
}
