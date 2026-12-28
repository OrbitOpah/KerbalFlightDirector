// Flight add-on: registers the kfdp. keys with Telemachus and reads the active vessel for them. A group is read only while
// Telemachus asks for its key: no page, no part walks, but for the event log's when the vessel changed and SCI's while its
// AUTO is on. This file runs the sums and keeps the part lists. Each group's reads and kfdp. actions: KfdFlight.<Group>.cs.

using System;
using System.Collections.Generic;
using System.Globalization;
using UnityEngine;

namespace KerbalFlightDirector
{
    // One instance per flight, made and destroyed by the game.
    [KSPAddon(KSPAddon.Startup.Flight, false)]
    public partial class KfdFlight : MonoBehaviour
    {
        // At game load Telemachus scans every mod for a public static property with exactly this name and type, still null,
        // and puts its register function in it (read in the Telemachus source). Renamed, retyped or assigned, it is not found.
        public static Action<object> TelemachusPluginRegister { get; set; }

        // 0.1 s between sums. The page asks every 100 ms, so an answer is never older than one update.
        const float SUM_EVERY_S = 0.1f;

        // A group nobody asked for in 3 s goes to sleep: no sums, and its key answers no data.
        // 3 s and not less: a page on the Telemachus default of 500 ms must not nod off between two updates.
        const float AWAKE_FOR_S = 3f;

        // 10 s into a flight without Telemachus asking: one log line, then keep waiting.
        const float WAIT_FOR_TELEMACHUS_S = 10f;

        // Static: Telemachus keeps a registration until the game closes, and takes the same plugin twice.
        static bool keysHandedOver;
        bool handOverFailed;        // Telemachus threw. No retry this flight.
        bool saidNoTelemachus;
        float flightStartedAt;      // game time, s

        Vessel vessel;              // the active vessel as of the last sum
        float nextSumAt;            // game time, s
        // When each group was last asked for, game time, s. One per KfdKeys.Group. Minus infinity = never, so asleep.
        readonly float[] askedAt = new float[KfdKeys.GROUP_COUNT];

        // One entry per engine module. A two-mode engine like the RAPIER has two.
        readonly List<ModuleEngines> engines = new List<ModuleEngines>();
        // One entry per RCS block. Vernor engines are RCS modules too.
        readonly List<ModuleRCS> thrusters = new List<ModuleRCS>();
        // One entry per wing, fin and control surface. Their lift and drag are kept apart from the part's own drag.
        readonly List<ModuleLiftingSurface> wings = new List<ModuleLiftingSurface>();
        // One list of tanks per resource the vessel holds, in the order of tankNames. Mod resources too.
        readonly List<string> tankNames = new List<string>();
        readonly List<List<PartResource>> tanks = new List<List<PartResource>>();
        bool listIsOld = true;      // re-read the part lists before the next sum
        int enginesInLog = -1;      // count in the last log line, -1 = none yet

        void Awake()
        {
            KfdKeys.Forget();
            for (int i = 0; i < askedAt.Length; i++) askedAt[i] = float.NegativeInfinity;
            flightStartedAt = Time.time;
            Debug.Log("[KFD] flight part started");

            // Register here, before the vessel exists. A key the page asks for before Telemachus
            // knows it comes back "unknown", and the page then drops it until a reload.
            HandKeysOver();
        }

        void Start()
        {
            // Anything that can change the part set marks the part lists as old.
            // Reading it means walking every part, and a big vessel has hundreds.
            GameEvents.onVesselChange.Add(OnVesselEvent);
            GameEvents.onVesselWasModified.Add(OnVesselEvent);
            GameEvents.onStageActivate.Add(OnStage);
            StartLog();
            StartStops();
            StartSci();
        }

        void OnDestroy()
        {
            // Every Add needs its Remove. Miss one and the game keeps calling a dead object,
            // and KSP.log fills up with NullReferenceException.
            GameEvents.onVesselChange.Remove(OnVesselEvent);
            GameEvents.onVesselWasModified.Remove(OnVesselEvent);
            GameEvents.onStageActivate.Remove(OnStage);
            StopLog();
            EndStops();
            StopSci();
            KfdKeys.Forget();
        }

        // Only a flag: a vessel breaking up fires this many times, and it still costs one re-read.
        void OnVesselEvent(Vessel changed)
        {
            listIsOld = true;
            entryIsOld = true;
            looksAreOld = true;
            listsAreOld = true;
            sciIsOld = true;
        }

        void OnStage(int stage)
        {
            listIsOld = true;
            entryIsOld = true;
            looksAreOld = true;
            listsAreOld = true;
            sciIsOld = true;
        }

        void Update()
        {
            HandKeysOver();

            // Time.time stands still in a pause: no sums, and the keys keep the last texts.
            if (Time.time < nextSumAt) return;
            nextSumAt = Time.time + SUM_EVERY_S;

            Vessel active = FlightGlobals.ActiveVessel;
            if (!FlightGlobals.ready || active == null)
            {
                KfdKeys.Forget();
                // Forget() wiped the body numbers too. Read them again when the vessel is back.
                body = null;
                // And no vessel to make a slope grid for.
                gridRow = -1;
                // Nor one to read TRACK's ground for: a grid in the making waits.
                SleepTrack();
                // Forget() wiped SCI's two texts too. They are stored again when the vessel is back.
                SleepSci();
                return;
            }

            if (active != vessel)
            {
                vessel = active;
                listIsOld = true;
                enginesInLog = -1;
                // Another vessel has another liftoff point, and this one may never have been seen on the ground.
                groundLat = double.NaN;
                groundLon = double.NaN;
                groundAlt = double.NaN;
                // And another plan: the patches kept for kfdp.plan are the old vessel's.
                nextPatchesAt = 0f;
                wasInAir = null;
                waitingPanels.Clear();
                // And another place: the slope grid and the last speed of kfdp.land are the old vessel's.
                SleepLand();
                // And another fall: the entry that was seen and the table of kfdp.entry.table are the old vessel's.
                ForgetEntry();
                // And another memory of what was flamed out, broken, empty and linked: the log's looks start over.
                ForgetLooks();
                // And another crew, other broken parts and other keys: the text of kfdp.status.lists is the old vessel's.
                listsAreOld = true;
                // And another vessel to leave out of TRACK's lists: they are made again at this sum.
                nextTrackListsAt = 0f;
                // And another charge, target and node: the stops of the time warp start their looks over.
                ForgetStops();
                // And other experiments and results: what SCI kept of them, a run and a transmission included, is the old vessel's.
                ForgetSci();
            }
            // Asked for or not: ASCENT opened in mid-air still wants the liftoff point. Four numbers, no part walk.
            FollowGround();
            // The same for ENTRY and the place the vessel came into the air at.
            FollowEntry();
            // Before the reads, so the kfdp.plan of this sum is already the plan that was asked for.
            SetPlan();
            SetPower();
            SetChutes();
            SetJudge();
            SetTrack();
            // Asked for or not: AUTO ATM has to act with the page closed. One comparison while nothing is crossed.
            FollowAir();
            // Asked for or not: the event log must not have holes. One comparison, and once a second a look at short lists.
            FollowLog();
            // Asked for or not: a stop of the time warp has to act with the page closed. Five flags while no warp runs.
            FollowStops();
            // Asked for or not: AUTO and AUTO SEND of SCI have to act with the page closed. A few comparisons while both
            // are off and nothing is on its way out.
            FollowSci();

            bool prop = IsAwake(KfdKeys.Group.Prop);
            bool ascent = IsAwake(KfdKeys.Group.Ascent);
            bool power = IsAwake(KfdKeys.Group.Power);
            bool land = IsAwake(KfdKeys.Group.Land);
            bool staging = IsAwake(KfdKeys.Group.Stage);

            // The part walk feeds all five. With none awake the lists stay old until one wakes up.
            if (listIsOld && (prop || ascent || power || land || staging)) ReadPartLists();
            // A group that sleeps answers no data. Old numbers would be the first thing a window shows when it opens.
            if (prop) SumProp(); else KfdKeys.Store(KfdKeys.Group.Prop, null);
            if (ascent) ReadAscent(); else KfdKeys.Store(KfdKeys.Group.Ascent, null);
            if (IsAwake(KfdKeys.Group.Aim)) ReadAim(); else KfdKeys.Store(KfdKeys.Group.Aim, null);
            if (IsAwake(KfdKeys.Group.Rndz)) ReadRndz(); else KfdKeys.Store(KfdKeys.Group.Rndz, null);
            if (IsAwake(KfdKeys.Group.Dock)) ReadDock(); else KfdKeys.Store(KfdKeys.Group.Dock, null);
            if (IsAwake(KfdKeys.Group.Plan)) ReadPlan(); else KfdKeys.Store(KfdKeys.Group.Plan, null);
            if (power) ReadPower(); else KfdKeys.Store(KfdKeys.Group.Power, null);
            if (land) ReadLand(); else SleepLand();
            if (IsAwake(KfdKeys.Group.Xfer)) ReadXfer(); else KfdKeys.Store(KfdKeys.Group.Xfer, null);
            if (IsAwake(KfdKeys.Group.Entry)) ReadEntry(); else SleepEntry();
            if (staging) ReadStage(); else KfdKeys.Store(KfdKeys.Group.Stage, null);
            if (IsAwake(KfdKeys.Group.Status)) ReadStatus(); else SleepStatus();
            if (IsAwake(KfdKeys.Group.Track)) ReadTrack(); else SleepTrack();
            if (IsAwake(KfdKeys.Group.Setup)) ReadSetup(); else KfdKeys.Store(KfdKeys.Group.Setup, null);
            if (IsAwake(KfdKeys.Group.Sci)) ReadSci(); else SleepSci();
            FollowBody(IsAwake(KfdKeys.Group.Body));
            MakeNode();
            WarpToNode();
            WarpToTime();
            SetAlarm();
            SetBodyTarget();
        }

        // The slope grid of kfdp.land does not wait for the sums: one row of it per physics step, so a grid is whole after 14
        // steps and no step pays for more than 14 terrain heights. One comparison while no grid is in the making.
        void FixedUpdate()
        {
            if (gridRow >= 0) ReadGridRow();
            // The ground of kfdp.track.ground the same way, at the pace the page named, and only while TRACK is asked for.
            if (terrainAt >= 0 && trackAwake) ReadTerrainHeights();
        }

        // True while Telemachus keeps asking for a key of the group. Once per sum and group: it takes the mark.
        bool IsAwake(KfdKeys.Group group)
        {
            if (KfdKeys.WasAsked(group)) askedAt[(int)group] = Time.time;
            return Time.time - askedAt[(int)group] < AWAKE_FOR_S;
        }

        // Registers the keys with Telemachus, once per game start. Retried every frame until it works.
        void HandKeysOver()
        {
            if (keysHandedOver || handOverFailed) return;

            Action<object> register = TelemachusPluginRegister;
            if (register == null)
            {
                if (!saidNoTelemachus && Time.time - flightStartedAt > WAIT_FOR_TELEMACHUS_S)
                {
                    saidNoTelemachus = true;
                    Debug.Log("[KFD] Telemachus has not asked for my keys. Is Telemachus installed?");
                }
                return;
            }

            // An exception left loose in here would kill Update on every frame.
            try
            {
                register(new KfdKeys());
                keysHandedOver = true;
                Debug.Log("[KFD] keys handed to Telemachus: kfdp.prop, kfdp.ascent, kfdp.body.atmo, kfdp.body.peak, kfdp.aim.dirs, kfdp.rndz, " +
                    "kfdp.dock, kfdp.plan, kfdp.power, kfdp.land, kfdp.xfer, kfdp.entry, kfdp.entry.table, kfdp.stage, " +
                    "kfdp.status, kfdp.status.log, kfdp.status.lists, kfdp.track, kfdp.track.sky, kfdp.track.places, " +
                    "kfdp.track.ground, kfdp.setup, kfdp.sci, kfdp.sci.kinds, kfdp.sci.results, kfdp.node, " +
                    "kfdp.plan.set, kfdp.plan.warp, kfdp.power.set, kfdp.land.range, kfdp.xfer.warp, kfdp.xfer.alarm, kfdp.xfer.target, " +
                    "kfdp.entry.chutes, kfdp.entry.judge, kfdp.track.grid, kfdp.track.biome, kfdp.track.target, " +
                    "kfdp.track.waypoint.add, kfdp.track.waypoint.remove, kfdp.setup.stop, kfdp.sci.run, kfdp.sci.send, " +
                    "kfdp.sci.all, kfdp.sci.switch, kfdp.sci.auto, kfdp.sci.then");
            }
            catch (Exception fault)
            {
                handOverFailed = true;
                Debug.LogError("[KFD] Telemachus did not take my keys: " + fault);
            }
        }

        // Walks every part of the vessel once and keeps its engine, RCS and wing modules, its tanks, what gives or takes charge,
        // its landing legs and what fires with a stage.
        void ReadPartLists()
        {
            legs.Clear();
            legMovers.Clear();
            legDamage.Clear();
            engines.Clear();
            thrusters.Clear();
            wings.Clear();
            tankNames.Clear();
            tanks.Clear();
            chargeUsers.Clear();
            chargeTypes.Clear();
            partTypes.Clear();
            panels.Clear();
            antennas.Clear();
            stagers.Clear();
            burnt.Clear();

            List<Part> parts = vessel.parts;
            if (parts == null) return;      // listIsOld stays true: retry at the next sum

            // ModuleEngines covers every stock engine, solid boosters and jets included.
            for (int i = 0; i < parts.Count; i++)
            {
                engines.AddRange(parts[i].FindModulesImplementing<ModuleEngines>());
                thrusters.AddRange(parts[i].FindModulesImplementing<ModuleRCS>());
                // Control surfaces are lifting surfaces too (ModuleControlSurface is built on this one).
                wings.AddRange(parts[i].FindModulesImplementing<ModuleLiftingSurface>());

                // Every resource a part holds is a tank here: fuel, monoprop, electric charge, ablator.
                // A part that grows a new resource in mid-flight (a mod could) is not seen until the next re-read.
                foreach (PartResource tank in parts[i].Resources)
                {
                    int at = tankNames.IndexOf(tank.resourceName);
                    if (at < 0)
                    {
                        at = tankNames.Count;
                        tankNames.Add(tank.resourceName);
                        tanks.Add(new List<PartResource>());
                    }
                    tanks[at].Add(tank);
                }
                KeepChargeUsers(parts[i]);
                KeepLegs(parts[i]);
                KeepStagers(parts[i]);
            }
            // A part type must not keep a part that is gone from being collected.
            for (int i = 0; i < partTypes.Count; i++) partTypes[i].last = null;
            listIsOld = false;
            propellantsAreOld = true;
            legsAreOld = true;

            // Logged only when the count changes, so a staging shows up in KSP.log.
            if (engines.Count != enginesInLog)
            {
                enginesInLog = engines.Count;
                Debug.Log("[KFD] engine list read: " + engines.Count + " engine modules, " + thrusters.Count + " RCS modules on " + vessel.vesselName);
            }
        }

        // True for a module that blew up or left with a dropped stage. It is skipped, and the part lists are read again.
        bool IsGone(PartModule module)
        {
            if (module != null && module.vessel == vessel) return false;
            listIsOld = true;
            return true;
        }

        static double Degrees(double radians)
        {
            return radians * 180.0 / Math.PI;
        }

        // The bearing of a direction in degrees from north through east, 0 to 360. Its part along up does not count.
        static double Bearing(Vector3d direction, Vector3d north, Vector3d east)
        {
            double bearing = Degrees(Math.Atan2(Vector3d.Dot(direction, east), Vector3d.Dot(direction, north)));
            return bearing < 0.0 ? bearing + 360.0 : bearing;
        }

        // "R" = every digit the number has. InvariantCulture: a point as decimal mark, whatever Windows is set to: the fields
        // are split on ; , and : so a decimal comma would wreck them. NaN and Infinity come out as an empty field: no data.
        static string Plain(double number)
        {
            return IsBad(number) ? "" : number.ToString("R", CultureInfo.InvariantCulture);
        }

        static bool IsBad(double number)
        {
            return double.IsNaN(number) || double.IsInfinity(number);
        }

        // A fault that repeats 10 times a second gets one line in KSP.log, the first time. said = the flag of that kind of fault.
        static void LogOnce(ref bool said, string what, Exception fault)
        {
            if (said) return;
            said = true;
            Debug.LogError("[KFD] " + what + ": " + fault);
        }
    }
}
