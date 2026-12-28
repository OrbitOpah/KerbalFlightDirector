// The group Setup of KfdFlight: the text of kfdp.setup for the SETUP window, and its actions kfdp.setup.stop, which switches a
// stop of the time warp, and kfdp.setup.minutes, which sets how long before a burn its stop comes. The five stops and the
// minutes are kept in a file of the plugin's own, and the stops end a warp in every flight, page or no page.

using System;
using System.Globalization;
using System.Text;
using CommNet;
using UnityEngine;

namespace KerbalFlightDirector
{
    public partial class KfdFlight
    {
        // A stop that is seen coming has to be further away than this many s of real time at the rate of the warp, or the warp
        // goes down a rate. The game's alarm clock takes the same number (AlarmClockScenario, read in Assembly-CSharp.dll).
        const double STOP_LEAD_S = 1.2;
        // The rate a warp is taken down to ahead of a stop, as its place in the game's list: the first one over 1x.
        const int SLOW_RATE_INDEX = 1;
        // The name the minutes before a burn have in the file.
        const string BURN_MINUTES_KEY = "stop.burn.minutes";
        // "Target under 50 km", m.
        const double TARGET_NEAR_M = 50000.0;
        // The battery is low under this whole percent. POWER's caution has the same number, CAUTION_PERCENT in ui/charge.js.
        const double CHARGE_LOW_PERCENT = 20.0;
        // How long the line that says why a warp ended stands on the game's screen, s.
        const float STOP_MESSAGE_S = 5f;

        // The five stops, on or off, by KfdKeys.Stop. Static: they hold for every flight and every save.
        static readonly bool[] stops = new bool[KfdKeys.STOP_COUNT];
        // How long before the start of a burn the stop Burn ends a warp, whole minutes. Static and in the file, as the stops are.
        static int burnMinutes = KfdKeys.BURN_MINUTES_LEAST;
        // The game's own file for a plugin's settings: config.xml in PluginData/KerbalFlightDirector beside the DLL.
        // null = not read yet.
        static KSP.IO.PluginConfiguration stopFile;

        // Scratch for the text of kfdp.setup, kept for the reason propFields is.
        readonly StringBuilder setupText = new StringBuilder();
        bool saidSetupFault;
        bool saidStopFault;
        // What the last look of this warp saw, so a stop ends the warp once, when its line is crossed.
        // null = no look yet in this warp.
        bool? chargeWasLow;
        bool? targetWasNear;
        bool? burnWasAhead;
        // Set by the game's events between two sums.
        bool soiChanged;
        bool alarmWentOff;

        // What the SETUP window cannot get from Telemachus, stored in KfdKeys as the one text of kfdp.setup:
        // commNet;battery;soi;burn;target;alarm;minutes. commNet: 1 = the game runs CommNet. The five after it: 1 = that stop
        // of the time warp is on, in the order of KfdKeys.Stop. minutes: those before a burn. The same order is in ui/packs.js.
        void ReadSetup()
        {
            // Its own try/catch, for the reason ReadAscent has one: a fault in here must not take the other keys down.
            try
            {
                setupText.Length = 0;
                setupText.Append(CommNetScenario.CommNetEnabled ? '1' : '0');
                for (int i = 0; i < stops.Length; i++) setupText.Append(';').Append(stops[i] ? '1' : '0');
                setupText.Append(';').Append(burnMinutes.ToString(CultureInfo.InvariantCulture));
                KfdKeys.Store(KfdKeys.Group.Setup, setupText.ToString());
            }
            catch (Exception fault)
            {
                KfdKeys.Store(KfdKeys.Group.Setup, null);
                LogOnce(ref saidSetupFault, "the SETUP numbers failed", fault);
            }
        }

        // Reads the stops from their file, once per game start, and listens for the two stops the game has an event for.
        void StartStops()
        {
            ReadStops();
            GameEvents.onVesselSOIChanged.Add(SoiCame);
            GameEvents.onAlarmTriggered.Add(AlarmCame);
        }

        void EndStops()
        {
            GameEvents.onVesselSOIChanged.Remove(SoiCame);
            GameEvents.onAlarmTriggered.Remove(AlarmCame);
        }

        void SoiCame(GameEvents.HostedFromToAction<Vessel, CelestialBody> change)
        {
            if (change.host == vessel) soiChanged = true;
        }

        // Fired for every alarm of the game's alarm clock at the moment it goes off (AlarmTypeBase.TriggerAlarm, read in
        // Assembly-CSharp.dll).
        void AlarmCame(AlarmTypeBase alarm)
        {
            alarmWentOff = true;
        }

        // After this the next look of a stop ends no warp: it only notes what it sees.
        void ForgetStops()
        {
            chargeWasLow = null;
            targetWasNear = null;
            burnWasAhead = null;
        }

        // Without a file, or with one that cannot be read, all five are off and the burn has its least minutes.
        static void ReadStops()
        {
            if (stopFile != null) return;

            try
            {
                stopFile = KSP.IO.PluginConfiguration.CreateForType<KfdFlight>(null);
                stopFile.load();
                for (int i = 0; i < stops.Length; i++) stops[i] = stopFile.GetValue(FileKey(i), false);
                int kept = stopFile.GetValue(BURN_MINUTES_KEY, KfdKeys.BURN_MINUTES_LEAST);
                burnMinutes = Mathf.Clamp(kept, KfdKeys.BURN_MINUTES_LEAST, KfdKeys.BURN_MINUTES_MOST);
            }
            catch (Exception fault)
            {
                Debug.LogError("[KFD] the stops of the time warp could not be read, all are off: " + fault);
            }
        }

        // The name a stop has in the file.
        static string FileKey(int stop)
        {
            return "stop." + KfdKeys.STOP_WORDS[stop];
        }

        // Takes what kfdp.setup.stop and kfdp.setup.minutes asked for and writes the file when something changed.
        void SetStops()
        {
            bool changed = false;
            for (int i = 0; i < stops.Length; i++)
            {
                bool? wanted = KfdKeys.TakeStop(i);
                if (wanted == null || wanted.Value == stops[i]) continue;
                stops[i] = wanted.Value;
                changed = true;
                Debug.Log("[KFD] stop of the time warp " + KfdKeys.STOP_WORDS[i] + (stops[i] ? " on" : " off"));
            }

            int minutes = KfdKeys.TakeBurnMinutes();
            if (minutes != 0 && minutes != burnMinutes)
            {
                burnMinutes = minutes;
                changed = true;
                // The line of the stop has moved. A warp that runs must not end because the burn is behind the new line.
                burnWasAhead = null;
                string text = burnMinutes.ToString(CultureInfo.InvariantCulture);
                Debug.Log("[KFD] stop of the time warp " + text + " min before a burn");
            }
            if (!changed || stopFile == null) return;

            // Its own try/catch: a disk that refuses the file must not stop the sums. The stops then hold until the game closes.
            try
            {
                for (int i = 0; i < stops.Length; i++) stopFile.SetValue(FileKey(i), stops[i]);
                stopFile.SetValue(BURN_MINUTES_KEY, burnMinutes);
                stopFile.save();
            }
            catch (Exception fault)
            {
                Debug.LogError("[KFD] the stops of the time warp could not be saved: " + fault);
            }
        }

        // At every sum, page or no page: ends a warp for the stops that are on. Without a warp it only takes the asks.
        void FollowStops()
        {
            SetStops();
            bool soi = soiChanged;
            bool alarm = alarmWentOff;
            soiChanged = false;
            alarmWentOff = false;

            if (TimeWarp.fetch == null || TimeWarp.CurrentRateIndex == 0)
            {
                // The next warp starts without a memory: a line that is crossed already ends no warp.
                ForgetStops();
                return;
            }

            // Its own try/catch: a fault in the game's time warp must not stop the sums.
            try
            {
                double now = Planetarium.GetUniversalTime();
                if (soi && stops[(int)KfdKeys.Stop.Soi]) EndWarp("new SOI");
                if (stops[(int)KfdKeys.Stop.Alarm]) FollowAlarm(now, alarm);
                if (stops[(int)KfdKeys.Stop.Burn]) FollowBurn(now); else burnWasAhead = null;
                if (stops[(int)KfdKeys.Stop.Battery]) FollowCharge(); else chargeWasLow = null;
                if (stops[(int)KfdKeys.Stop.Target]) FollowTarget(now); else targetWasNear = null;
            }
            catch (Exception fault)
            {
                LogOnce(ref saidStopFault, "the stops of the time warp failed", fault);
            }
        }

        // "Alarm of the game": ends the warp when an alarm of the game's alarm clock went off, whatever that alarm does to a
        // warp by itself, and takes the warp down ahead of the next one.
        void FollowAlarm(double now, bool wentOff)
        {
            if (wentOff)
            {
                EndWarp("alarm");
                return;
            }

            AlarmClockScenario clock = AlarmClockScenario.Instance;
            if (clock == null) return;

            double next = double.PositiveInfinity;
            for (int i = 0; i < clock.alarms.Count; i++)
            {
                double at = clock.alarms.At(i).ut;
                if (at > now && at < next) next = at;
            }
            SlowDownFor(next - now);
        }

        // "Minutes before a burn": the burn of the next node starts at the navball's time to the burn, which only the
        // navball writes and only for that node (NavBallBurnVector.UpdateBurnUIText, read in Assembly-CSharp.dll).
        void FollowBurn(double now)
        {
            PatchedConicSolver solver = vessel.patchedConicSolver;
            if (solver == null || solver.maneuverNodes.Count == 0)
            {
                burnWasAhead = null;
                return;
            }

            ManeuverNode node = solver.maneuverNodes[0];
            // 0 = the navball has not written it yet: the node itself then. Under 0 the burn should have started already.
            double start = node.startBurnIn != 0.0 ? now + node.startBurnIn : node.UT;
            // UNVERIFIED: that the navball keeps startBurnIn fresh while it is hidden in the map view. An old one puts the
            // start later with every second: no burn starts after its node, so the node is the latest.
            if (start > node.UT) start = node.UT;

            double line = start - burnMinutes * 60.0;
            bool ahead = line > now;
            if (ahead) SlowDownFor(line - now);
            else if (burnWasAhead == true)
            {
                string unit = burnMinutes == 1 ? " minute" : " minutes";
                EndWarp(burnMinutes.ToString(CultureInfo.InvariantCulture) + unit + " to the burn");
            }
            burnWasAhead = ahead;
        }

        // "Battery low": the charge of the cells the vessel can draw from, as the game sums them.
        void FollowCharge()
        {
            double amount;
            double capacity;
            vessel.GetConnectedResourceTotals(PartResourceLibrary.ElectricityHashcode, out amount, out capacity, true);
            if (!(capacity > 0.0))
            {
                chargeWasLow = null;
                return;
            }

            // Rounded to the whole percent as the page rounds it, so the warp ends at the charge that turns POWER amber.
            bool low = Math.Floor(amount / capacity * 100.0 + 0.5) < CHARGE_LOW_PERCENT;
            if (low && chargeWasLow == false) EndWarp("battery low");
            chargeWasLow = low;
        }

        // "Target under 50 km": the range to the vessel that is the target, measured as Telemachus measures tar.distance
        // (read in Telemachus.dll), so the warp ends at the range RNDZ shows.
        void FollowTarget(double now)
        {
            ITargetable target = FlightGlobals.fetch.VesselTarget;
            // A docking port answers with the vessel it sits on, a body with null. Read in Assembly-CSharp.dll.
            Vessel there = target != null ? target.GetVessel() : null;
            if (there == null || there == vessel)
            {
                targetWasNear = null;
                return;
            }

            bool near = Vector3.Distance(target.GetTransform().position, vessel.GetTransform().position) < TARGET_NEAR_M;
            if (near && targetWasNear == false) EndWarp("target under 50 km");
            targetWasNear = near;

            // The look ahead needs both vessels on orbits round the same body: only there the two places are in one frame.
            int rate = TimeWarp.CurrentRateIndex;
            if (near || rate <= SLOW_RATE_INDEX) return;
            if (vessel.LandedOrSplashed || there.LandedOrSplashed || there.orbit.referenceBody != vessel.orbit.referenceBody) return;

            double then = now + RateAt(rate) * STOP_LEAD_S;
            double rangeThen = (there.orbit.getPositionAtUT(then) - vessel.orbit.getPositionAtUT(then)).magnitude;
            if (rangeThen < TARGET_NEAR_M) SetWarp(rate - 1);
        }

        // Takes the warp down ahead of a stop that is this many s of game time away: a rate at a time until the stop is more
        // than STOP_LEAD_S of real time away, and not under SLOW_RATE_INDEX. The step to 1x is EndWarp's, when the stop has come.
        static void SlowDownFor(double left)
        {
            int rate = TimeWarp.CurrentRateIndex;
            int wanted = rate;
            while (wanted > SLOW_RATE_INDEX && left < RateAt(wanted) * STOP_LEAD_S) wanted--;
            if (wanted < rate) SetWarp(wanted);
        }

        // The s of game time in one s of real time at a rate of the warp that runs. Physics warp has a list of its own.
        static double RateAt(int index)
        {
            TimeWarp warp = TimeWarp.fetch;
            float[] rates = TimeWarp.WarpMode == TimeWarp.Modes.HIGH ? warp.warpRates : warp.physicsWarpRates;
            return rates[Mathf.Clamp(index, 0, rates.Length - 1)];
        }

        // Sets the rate of the warp at once, as the game's alarm clock does (AlarmClockScenario.HandleWarpActions, read in
        // Assembly-CSharp.dll): a warp to a time is given up first, or it would set a rate of its own again.
        static void SetWarp(int index)
        {
            TimeWarp.fetch.CancelAutoWarp(-1, false);
            TimeWarp.SetRate(index, true, true);
        }

        // Ends the warp and says why on the game's screen. Two stops in one sum end it once.
        static void EndWarp(string why)
        {
            if (TimeWarp.CurrentRateIndex == 0) return;
            SetWarp(0);
            ScreenMessages.PostScreenMessage("Time warp stopped: " + why, STOP_MESSAGE_S, ScreenMessageStyle.UPPER_CENTER);
            Debug.Log("[KFD] time warp stopped: " + why);
        }
    }
}
