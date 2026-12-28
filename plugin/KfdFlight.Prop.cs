// The group Prop of KfdFlight: engines, RCS, propellants and tanks for the Propulsion window, as the text of kfdp.prop.

using System.Collections.Generic;
using System.Globalization;
using System.Text;
using UnityEngine;

namespace KerbalFlightDirector
{
    public partial class KfdFlight
    {
        // Scratch for the text of kfdp.prop. Kept, so a sum makes no garbage but the text itself.
        readonly string[] propFields = new string[7];
        readonly StringBuilder tankText = new StringBuilder();
        // Scratch list for ReadPropellants. Kept, so a rebuild makes no garbage but the text itself.
        readonly List<string> propellantNames = new List<string>();
        string propellants = "";    // resource names with commas between, "" = no engine
        bool propellantsAreOld = true;
        int ignitedMark;            // which engines were ignited when the text was built, see SumProp

        // Adds up the engines and the tanks, checks the RCS and stores it all in KfdKeys as the one text of kfdp.prop:
        // thrust;thrustMax;ignited;flameout;rcs;propellants;tanks. Both thrusts in kN, two counts, rcs 1 or 0,
        // propellants as LiquidFuel,Oxidizer and tanks as Name:amount:capacity,Name:amount:capacity.
        // An empty field = no data for that one.
        void SumProp()
        {
            double thrust = 0;      // kN
            double thrustMax = 0;   // kN
            int ignited = 0;
            int flameout = 0;
            // One number that changes when another set of engines is ignited. A count alone misses
            // an action group that shuts one engine down and lights another in the same instant.
            int mark = 0;

            // Air pressure around the vessel in atm: 1 at sea level on Kerbin, 0 in space.
            float pressureAtm = (float)(vessel.staticPressurekPa * PhysicsGlobals.KpaToAtmospheres);

            for (int i = 0; i < engines.Count; i++)
            {
                ModuleEngines engine = engines[i];
                if (IsGone(engine)) continue;

                // kN. Seen in the game: a Skipper at full throttle on the pad read 569.96, and its stock sea-level thrust is 568.75.
                thrust += engine.finalThrust;

                if (!engine.EngineIgnited) continue;
                ignited++;
                // Overflow is fine: only "same as last time or not" matters.
                mark = unchecked(mark * 31 + i + 1);

                // A flamed-out engine gives nothing, so it stays out of thrustMax.
                if (engine.flameout)
                {
                    flameout++;
                    continue;
                }

                // Full-throttle thrust here = vacuum thrust (maxThrust, kN) x thrust limiter (0 to 100) x Isp here / Isp in vacuum:
                // atmosphereCurve gives Isp in s for a pressure in atm. Seen in the game: within 0.005 % of finalThrust on the pad.
                // FIXME: wrong for jets. Their thrust also moves with speed and air density.
                float ispVacuum = engine.atmosphereCurve.Evaluate(0f);
                float ispHere = engine.atmosphereCurve.Evaluate(pressureAtm);
                if (ispVacuum > 0f && ispHere > 0f)
                {
                    thrustMax += engine.maxThrust * (engine.thrustPercentage / 100f) * (ispHere / ispVacuum);
                }
            }

            bool rcsFiring = RcsFiring();

            // The text is rebuilt only when the engine list or the ignited set changed.
            if (propellantsAreOld || mark != ignitedMark)
            {
                ignitedMark = mark;
                ReadPropellants(ignited > 0);
            }

            // A thrust that is not a number takes all six engine fields with it. The tanks still go out.
            if (IsBad(thrust) || IsBad(thrustMax))
            {
                for (int i = 0; i < 6; i++) propFields[i] = "";
            }
            else
            {
                propFields[0] = Plain(thrust);
                propFields[1] = Plain(thrustMax);
                propFields[2] = ignited.ToString(CultureInfo.InvariantCulture);
                propFields[3] = flameout.ToString(CultureInfo.InvariantCulture);
                propFields[4] = rcsFiring ? "1" : "0";
                propFields[5] = propellants;
            }
            propFields[6] = SumTanks();
            KfdKeys.Store(KfdKeys.Group.Prop, string.Join(";", propFields));
        }

        // True while a nozzle pushes. rcs_active follows the RCS switch, not firing. thrustForces is the push of each nozzle:
        // 0 when cold, 0 with the monoprop gone. All seen in the game.
        bool RcsFiring()
        {
            for (int i = 0; i < thrusters.Count; i++)
            {
                ModuleRCS thruster = thrusters[i];
                if (IsGone(thruster)) continue;

                // RCS switched off: skip. Numbers left over from the last burn are not trusted.
                float[] forces = thruster.thrustForces;
                if (!thruster.rcs_active || forces == null) continue;

                for (int nozzle = 0; nozzle < forces.Length; nozzle++)
                {
                    if (forces[nozzle] > 0f) return true;
                }
            }
            return false;
        }

        // Amount and capacity of every resource the vessel holds, summed over all parts as the game counts them
        // (units, not kg): Name:amount:capacity with commas between. A resource no part holds has no entry.
        string SumTanks()
        {
            tankText.Length = 0;
            for (int i = 0; i < tankNames.Count; i++)
            {
                List<PartResource> list = tanks[i];
                double amount = 0;
                double capacity = 0;
                int held = 0;
                for (int t = 0; t < list.Count; t++)
                {
                    PartResource tank = list[t];
                    // Blown up, or gone with a dropped stage. Skip it and re-read the lists.
                    if (tank == null || tank.part == null || tank.part.vessel != vessel)
                    {
                        listIsOld = true;
                        continue;
                    }
                    amount += tank.amount;
                    capacity += tank.maxAmount;
                    held++;
                }
                // The last tank of its kind went with the stage. No entry: the page reads that as "no such tank".
                if (held == 0) continue;

                if (tankText.Length > 0) tankText.Append(',');
                tankText.Append(tankNames[i]).Append(':').Append(Plain(amount)).Append(':').Append(Plain(capacity));
            }
            return tankText.ToString();
        }

        // Builds the text of what the engines that count burn: the ignited ones, or with none
        // ignited the ones of the stage that fires next.
        void ReadPropellants(bool anyIgnited)
        {
            propellantsAreOld = false;

            // Nothing ignited: take the engines with the highest stage number. Staging counts down, so that stage fires next.
            // inverseStage is that stage number (seen in the game).
            int nextStage = -1;
            if (!anyIgnited)
            {
                for (int i = 0; i < engines.Count; i++)
                {
                    ModuleEngines engine = engines[i];
                    if (engine == null || engine.part == null || engine.vessel != vessel) continue;
                    if (engine.part.inverseStage > nextStage) nextStage = engine.part.inverseStage;
                }
            }

            propellantNames.Clear();
            for (int i = 0; i < engines.Count; i++)
            {
                ModuleEngines engine = engines[i];
                // An engine that left with a dropped stage sits in the list until the next re-read. It does not count.
                if (engine == null || engine.part == null || engine.vessel != vessel || engine.propellants == null) continue;

                // A flamed-out engine is still ignited and still counts: spent boosters that are
                // bolted on keep the tank on SolidFuel until something else lights or they are dropped.
                bool counts = anyIgnited ? engine.EngineIgnited : engine.part.inverseStage == nextStage;
                if (!counts) continue;

                // Jets list IntakeAir and ion engines ElectricCharge. They go out too, the page picks what it has a tank for.
                for (int p = 0; p < engine.propellants.Count; p++)
                {
                    string name = engine.propellants[p].name;
                    if (!propellantNames.Contains(name)) propellantNames.Add(name);
                }
            }

            // Sorted, so the same engines always give the same text whatever order the parts come in.
            propellantNames.Sort(string.CompareOrdinal);
            string text = string.Join(",", propellantNames.ToArray());

            // Logged only when it changes.
            if (text != propellants)
            {
                propellants = text;
                Debug.Log("[KFD] propellants: " + (text.Length > 0 ? text : "none"));
            }
        }
    }
}
