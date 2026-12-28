// The kfdp. keys Telemachus gets from this plugin, and the texts behind them: a pack per window, the texts of the body and of
// FLIGHT's directions, ENTRY's table, STATUS's log and lists, TRACK's sky, places and ground, SCI's kinds and results, and
// the actions. GetAPIHandler has every name. KfdFlight.cs registers this.

using System;
using System.Collections.Concurrent;
using System.Globalization;
using System.Threading;

namespace KerbalFlightDirector
{
    public class KfdKeys
    {
        // The keys in groups. KfdFlight reads the vessel for a group only while Telemachus asks for one of its keys.
        public enum Group { Prop, Ascent, Aim, Body, Rndz, Dock, Plan, Power, Land, Xfer, Entry, Stage, Status, Track, Setup, Sci }
        // Written before the arrays it sizes: static fields are set in the order they stand in the file.
        public static readonly int GROUP_COUNT = Enum.GetNames(typeof(Group)).Length;

        // The stops of the time warp, in the order of their fields in kfdp.setup.
        public enum Stop { Battery, Soi, Burn, Target, Alarm }
        // Written before the arrays it sizes, for the reason GROUP_COUNT is.
        public static readonly int STOP_COUNT = Enum.GetNames(typeof(Stop)).Length;
        // The word kfdp.setup.stop names each stop by: its name in Stop, in small letters.
        public static readonly string[] STOP_WORDS = Array.ConvertAll(Enum.GetNames(typeof(Stop)), name => name.ToLowerInvariant());
        // The minutes before a burn the stop Burn ends a warp at: the least and the most. The field of SETUP holds two digits.
        public const int BURN_MINUTES_LEAST = 1;
        public const int BURN_MINUTES_MOST = 99;

        /// <summary>An alarm kfdp.xfer.alarm asked for.</summary>
        public class Alarm
        {
            public double ut;       // s of game time
            public string title;
        }

        // The range LAND's slope grid is made for until the page asks for one, in m.
        const double LAND_RANGE_START_M = 150.0;
        // The digits of a waypoint's id in kfdp.track.places: a Guid written without its dashes.
        const int WAYPOINT_ID_DIGITS = 32;
        // What stopWanted holds for a stop that was asked to be off or on.
        const int STOP_OFF = 1;
        const int STOP_ON = 2;
        // The actions of SCI that may wait at once, and the letters the name in one may have. Guards against a slip of the
        // page: a click is one action, and the id of an experiment is a short word.
        const int SCI_ASKS_MOST = 32;
        const int SCI_NAME_MOST = 64;

        // Few keys with many fields: Telemachus looks every plugin key up among its own first and throws an exception before it
        // asks here, per key and per update. Written by KfdFlight on the game thread, read by Telemachus from any thread.
        static readonly string[] texts = new string[GROUP_COUNT];   // one per Group, as KfdFlight stored it. null = no data
        static double bodyPeak = double.NaN;  // m above sea level, the game's estimate. NaN goes out as null
        // The text of kfdp.entry.table: what a fall through the air does to the vessel. It changes when the vessel or the
        // body does, so the page asks for it once per number at its head and not at every update. null = no data.
        static string entryTable;
        // The text of kfdp.status.log: the event log of the vessel. It changes when a line is written, so the page asks for
        // it once per number at its head, as for entryTable. null = no data.
        static string statusLog;
        // The text of kfdp.status.lists: the path home, the crew, the broken parts and what the keys of the action groups
        // fire. It changes seldom, so the page asks for it once per number at its head, as for entryTable. null = no data.
        static string statusLists;
        // The texts of kfdp.track.sky, kfdp.track.places and kfdp.track.ground: the vessels in flight at the body, what stands
        // on it, and a grid of its ground. The page asks for each once per number at its head, as for entryTable. null = no data.
        static string trackSky;
        static string trackPlaces;
        static string trackGround;
        // The texts of kfdp.sci.kinds and kfdp.sci.results: the experiments on board and the results on board. The page asks
        // for each once per number at its head, as for entryTable. null = no data.
        static string sciKinds;
        static string sciResults;

        // A node somebody asked for and KfdFlight has not made yet: time in s of game time, then the burn in m/s as radial,
        // normal, prograde. null = none waiting. One reference, swapped whole, so the two threads never see half a request.
        static double[] nodeWanted;

        // The plan somebody asked for and KfdFlight has not set yet: a counter, the count of nodes, then per node the four
        // numbers nodeWanted holds. null = none waiting. Swapped whole for the same reason.
        static double[] planWanted;

        // The node somebody asked a warp to, as its index in kfdp.plan. -1 = none waiting.
        static int warpWanted = -1;

        // The time somebody asked a warp to, in s of game time. NaN = none waiting.
        static double warpTimeWanted = double.NaN;

        // The alarm somebody asked for and KfdFlight has not set yet. null = none waiting. Swapped whole for the same reason.
        static Alarm alarmWanted;

        // The body somebody asked to make the target and KfdFlight has not set yet, by its number in FlightGlobals.Bodies.
        // -1 = none waiting.
        static int bodyWanted = -1;

        // What somebody asked POWER to set and KfdFlight has not set yet: what, then "1" for on or out and "0" for off or in.
        // null = none waiting. Swapped whole for the same reason.
        static string[] powerWanted;

        // The range of LAND's scope in m, as kfdp.land.range last set it. It stays from flight to flight: the page sends it
        // again whenever kfdp.land comes back. A double is written whole on the 64-bit game, so the two threads need no lock.
        static double landRange = LAND_RANGE_START_M;

        // What somebody asked of the chutes and KfdFlight has not done yet: arm, disarm or deploy. null = none waiting.
        static string chutesWanted;

        // The vessel somebody asked ENTRY's table for and KfdFlight has not taken yet: 0, 1 or 2. -1 = none waiting.
        static int judgeWanted = -1;

        // The grid somebody asked TRACK's ground for and KfdFlight has not taken yet: south, west, rows, cols, step, pace.
        // null = none waiting. Swapped whole for the same reason.
        static double[] gridWanted;

        // The place somebody asked a biome for and KfdFlight has not taken yet: latitude, then longitude, in degrees.
        // null = none waiting. Swapped whole for the same reason.
        static double[] biomeWanted;

        // The vessel somebody asked to make the target and KfdFlight has not set yet, by its persistent id. -1 = none waiting.
        static long targetWanted = -1;

        // Where somebody asked for a waypoint and KfdFlight has not made it yet: latitude, then longitude, in degrees.
        // null = none waiting. Swapped whole for the same reason.
        static double[] waypointWanted;

        // The waypoint somebody asked to remove and KfdFlight has not removed yet, by its id in kfdp.track.places.
        // null = none waiting.
        static string waypointGone;

        // What somebody asked each stop of the time warp to be and KfdFlight has not taken yet, by Stop: STOP_OFF or STOP_ON.
        // 0 = nothing waits. One per stop, so asks for several stops in one update all arrive.
        static readonly int[] stopWanted = new int[STOP_COUNT];
        // The minutes somebody asked the stop before a burn to take and KfdFlight has not taken yet. 0 = nothing waits.
        static int burnMinutesWanted;

        // What the actions of SCI asked for and KfdFlight has not done yet, each as the last word of its key, the name in its
        // [ ] part and its state, "" where it has none. A queue and not one place: two clicks in one update both count.
        static readonly ConcurrentQueue<string[]> sciWanted = new ConcurrentQueue<string[]>();

        // One mark per group: set when Telemachus asks, cleared when KfdFlight looks.
        // No lock: a mark lost between the two is set again by the next update, 100 ms later.
        static readonly bool[] asked = new bool[GROUP_COUNT];

        // Telemachus finds Commands and GetAPIHandler by reflection, by name and exact type: rename one or change a type
        // and it refuses the registration. KSP.log then says "[KFD] Telemachus did not take my keys".
        /// <summary>Key names this plugin answers. * is a wildcard.</summary>
        public string[] Commands
        {
            get { return new string[] { "kfdp.*" }; }
        }

        /// <summary>
        /// Called by Telemachus once per key name. Returns the function it then calls on every
        /// request, or null for a key this plugin does not have.
        /// </summary>
        /// <param name="API">Key name without the [ ] part.</param>
        public Func<Vessel, string[], object> GetAPIHandler(string API)
        {
            // No handler touches the vessel, and only the actions read their [ ] part. Cached values only: the HTTP route
            // calls these off the game thread, where the vessel and its parts must not be touched.
            switch (API)
            {
                case "kfdp.prop":
                    return TextHandler(Group.Prop);
                case "kfdp.ascent":
                    return TextHandler(Group.Ascent);
                case "kfdp.aim.dirs":
                    return TextHandler(Group.Aim);
                case "kfdp.body.atmo":
                    return TextHandler(Group.Body);
                case "kfdp.body.peak":
                    return (vessel, args) => { asked[(int)Group.Body] = true; return NumberOrNull(bodyPeak); };
                case "kfdp.rndz":
                    return TextHandler(Group.Rndz);
                case "kfdp.dock":
                    return TextHandler(Group.Dock);
                case "kfdp.plan":
                    return TextHandler(Group.Plan);
                case "kfdp.power":
                    return TextHandler(Group.Power);
                case "kfdp.land":
                    return TextHandler(Group.Land);
                case "kfdp.xfer":
                    return TextHandler(Group.Xfer);
                case "kfdp.entry":
                    return TextHandler(Group.Entry);
                case "kfdp.entry.table":
                    return (vessel, args) => { asked[(int)Group.Entry] = true; return entryTable; };
                case "kfdp.stage":
                    return TextHandler(Group.Stage);
                case "kfdp.status":
                    return TextHandler(Group.Status);
                case "kfdp.status.log":
                    return (vessel, args) => { asked[(int)Group.Status] = true; return statusLog; };
                case "kfdp.status.lists":
                    return (vessel, args) => { asked[(int)Group.Status] = true; return statusLists; };
                case "kfdp.track":
                    return TextHandler(Group.Track);
                case "kfdp.track.sky":
                    return (vessel, args) => { asked[(int)Group.Track] = true; return trackSky; };
                case "kfdp.track.places":
                    return (vessel, args) => { asked[(int)Group.Track] = true; return trackPlaces; };
                case "kfdp.track.ground":
                    return (vessel, args) => { asked[(int)Group.Track] = true; return trackGround; };
                case "kfdp.setup":
                    return TextHandler(Group.Setup);
                case "kfdp.sci":
                    return TextHandler(Group.Sci);
                case "kfdp.sci.kinds":
                    return (vessel, args) => { asked[(int)Group.Sci] = true; return sciKinds; };
                case "kfdp.sci.results":
                    return (vessel, args) => { asked[(int)Group.Sci] = true; return sciResults; };
                case "kfdp.node":
                    return (vessel, args) => WantNode(args);
                case "kfdp.plan.set":
                    return (vessel, args) => WantPlan(args);
                case "kfdp.plan.warp":
                    return (vessel, args) => WantWarp(args);
                case "kfdp.power.set":
                    return (vessel, args) => WantPower(args);
                case "kfdp.land.range":
                    return (vessel, args) => WantRange(args);
                case "kfdp.xfer.warp":
                    return (vessel, args) => WantWarpTime(args);
                case "kfdp.xfer.alarm":
                    return (vessel, args) => WantAlarm(args);
                case "kfdp.xfer.target":
                    return (vessel, args) => WantBodyTarget(args);
                case "kfdp.entry.chutes":
                    return (vessel, args) => WantChutes(args);
                case "kfdp.entry.judge":
                    return (vessel, args) => WantJudge(args);
                case "kfdp.track.grid":
                    return (vessel, args) => WantGrid(args);
                case "kfdp.track.biome":
                    return (vessel, args) => WantBiome(args);
                case "kfdp.track.target":
                    return (vessel, args) => WantTarget(args);
                case "kfdp.track.waypoint.add":
                    return (vessel, args) => WantWaypoint(args);
                case "kfdp.track.waypoint.remove":
                    return (vessel, args) => WantWaypointGone(args);
                case "kfdp.setup.stop":
                    return (vessel, args) => WantStop(args);
                case "kfdp.setup.minutes":
                    return (vessel, args) => WantBurnMinutes(args);
                case "kfdp.sci.run":
                    return (vessel, args) => WantSciRun(args);
                case "kfdp.sci.send":
                    return (vessel, args) => WantSciSend(args);
                case "kfdp.sci.all":
                    return (vessel, args) => WantSciAll(args);
                case "kfdp.sci.switch":
                    return (vessel, args) => WantSciSwitch(args);
                case "kfdp.sci.auto":
                    return (vessel, args) => WantSciAuto(args);
                case "kfdp.sci.then":
                    return (vessel, args) => WantSciThen(args);
                default:
                    return null;
            }
        }

        // The handler of a group's text key: marks the group as asked for and answers its text.
        static Func<Vessel, string[], object> TextHandler(Group group)
        {
            return (vessel, args) => { asked[(int)group] = true; return texts[(int)group]; };
        }

        /// <summary>True when Telemachus asked for a key of the group since the last call. Clears the mark.</summary>
        public static bool WasAsked(Group group)
        {
            bool was = asked[(int)group];
            asked[(int)group] = false;
            return was;
        }

        /// <summary>Stores the text of a group's key as KfdFlight wrote it. null = no data. The group Body: StoreBody.</summary>
        public static void Store(Group group, string text)
        {
            texts[(int)group] = text;
        }

        /// <summary>Stores what was read for the body the vessel is at: its air curve as text, and its peak. null and NaN = no value.</summary>
        public static void StoreBody(string newAtmo, double newPeak)
        {
            texts[(int)Group.Body] = newAtmo;
            bodyPeak = newPeak;
        }

        /// <summary>Stores the text of kfdp.entry.table as KfdFlight wrote it. null = no data.</summary>
        public static void StoreEntryTable(string text)
        {
            entryTable = text;
        }

        /// <summary>Stores the text of kfdp.status.log as KfdFlight wrote it. null = no data.</summary>
        public static void StoreStatusLog(string text)
        {
            statusLog = text;
        }

        /// <summary>Stores the text of kfdp.status.lists as KfdFlight wrote it. null = no data.</summary>
        public static void StoreStatusLists(string text)
        {
            statusLists = text;
        }

        /// <summary>Stores the text of kfdp.track.sky as KfdFlight wrote it. null = no data.</summary>
        public static void StoreTrackSky(string text)
        {
            trackSky = text;
        }

        /// <summary>Stores the text of kfdp.track.places as KfdFlight wrote it. null = no data.</summary>
        public static void StoreTrackPlaces(string text)
        {
            trackPlaces = text;
        }

        /// <summary>Stores the text of kfdp.track.ground as KfdFlight wrote it. null = no data.</summary>
        public static void StoreTrackGround(string text)
        {
            trackGround = text;
        }

        /// <summary>Stores the text of kfdp.sci.kinds as KfdFlight wrote it. null = no data.</summary>
        public static void StoreSciKinds(string text)
        {
            sciKinds = text;
        }

        /// <summary>Stores the text of kfdp.sci.results as KfdFlight wrote it. null = no data.</summary>
        public static void StoreSciResults(string text)
        {
            sciResults = text;
        }

        /// <summary>The range of LAND's scope in m: what kfdp.land.range last asked for.</summary>
        public static double LandRange()
        {
            return landRange;
        }

        /// <summary>The node that waits to be made, as WantNode stored it, and clears it. null = none waits.</summary>
        public static double[] TakeNode()
        {
            return Interlocked.Exchange(ref nodeWanted, null);
        }

        /// <summary>The plan that waits to be set, as WantPlan stored it, and clears it. null = none waits.</summary>
        public static double[] TakePlan()
        {
            return Interlocked.Exchange(ref planWanted, null);
        }

        /// <summary>The index of the node a warp was asked to, and clears it. -1 = none waits.</summary>
        public static int TakeWarp()
        {
            return Interlocked.Exchange(ref warpWanted, -1);
        }

        /// <summary>What POWER was asked to set, as WantPower stored it, and clears it. null = none waits.</summary>
        public static string[] TakePower()
        {
            return Interlocked.Exchange(ref powerWanted, null);
        }

        /// <summary>The time a warp was asked to, in s of game time, and clears it. NaN = none waits.</summary>
        public static double TakeWarpTime()
        {
            return Interlocked.Exchange(ref warpTimeWanted, double.NaN);
        }

        /// <summary>The alarm that waits to be set, as WantAlarm stored it, and clears it. null = none waits.</summary>
        public static Alarm TakeAlarm()
        {
            return Interlocked.Exchange(ref alarmWanted, null);
        }

        /// <summary>The number of the body WantBodyTarget stored, and clears it. -1 = none waits.</summary>
        public static int TakeBodyTarget()
        {
            return Interlocked.Exchange(ref bodyWanted, -1);
        }

        /// <summary>What was asked of the chutes, as WantChutes stored it, and clears it. null = nothing waits.</summary>
        public static string TakeChutes()
        {
            return Interlocked.Exchange(ref chutesWanted, null);
        }

        /// <summary>The vessel WantJudge stored, and clears it. -1 = nothing waits.</summary>
        public static int TakeJudge()
        {
            return Interlocked.Exchange(ref judgeWanted, -1);
        }

        /// <summary>The grid that waits to be read, as WantGrid stored it, and clears it. null = none waits.</summary>
        public static double[] TakeGrid()
        {
            return Interlocked.Exchange(ref gridWanted, null);
        }

        /// <summary>The place a biome was asked for, as WantBiome stored it, and clears it. null = none waits.</summary>
        public static double[] TakeBiome()
        {
            return Interlocked.Exchange(ref biomeWanted, null);
        }

        /// <summary>The persistent id of the vessel WantTarget stored, and clears it. -1 = none waits.</summary>
        public static long TakeTarget()
        {
            return Interlocked.Exchange(ref targetWanted, -1);
        }

        /// <summary>The place a waypoint was asked for, as WantWaypoint stored it, and clears it. null = none waits.</summary>
        public static double[] TakeWaypoint()
        {
            return Interlocked.Exchange(ref waypointWanted, null);
        }

        /// <summary>The id of the waypoint WantWaypointGone stored, and clears it. null = none waits.</summary>
        public static string TakeWaypointGone()
        {
            return Interlocked.Exchange(ref waypointGone, null);
        }

        /// <summary>What a stop of the time warp was asked to be, by its number in Stop, and clears it. null = nothing waits.</summary>
        public static bool? TakeStop(int stop)
        {
            int wanted = Interlocked.Exchange(ref stopWanted[stop], 0);
            return wanted == 0 ? (bool?)null : wanted == STOP_ON;
        }

        /// <summary>The minutes WantBurnMinutes stored, and clears them. 0 = nothing waits.</summary>
        public static int TakeBurnMinutes()
        {
            return Interlocked.Exchange(ref burnMinutesWanted, 0);
        }

        /// <summary>The oldest action of SCI that waits, as WantSci stored it, and takes it off the queue. null = none waits.</summary>
        public static string[] TakeSci()
        {
            string[] wanted;
            return sciWanted.TryDequeue(out wanted) ? wanted : null;
        }

        /// <summary>Every key answers no data until the next Store, and an action that still waits is dropped.</summary>
        public static void Forget()
        {
            // Without this the page shows the last numbers of the previous flight.
            Array.Clear(texts, 0, texts.Length);
            bodyPeak = double.NaN;
            entryTable = null;
            statusLog = null;
            statusLists = null;
            trackSky = null;
            trackPlaces = null;
            trackGround = null;
            sciKinds = null;
            sciResults = null;
            TakeNode();
            TakePlan();
            TakeWarp();
            TakePower();
            TakeWarpTime();
            TakeAlarm();
            TakeBodyTarget();
            TakeChutes();
            TakeJudge();
            TakeGrid();
            TakeBiome();
            TakeTarget();
            TakeWaypoint();
            TakeWaypointGone();
            for (int i = 0; i < stopWanted.Length; i++) TakeStop(i);
            TakeBurnMinutes();
            while (TakeSci() != null) { }
        }

        // kfdp.node[ut,radial,normal,prograde]: keeps the four numbers for KfdFlight.MakeNode. True = taken, not yet made.
        // Doubles: o.addManeuverNode of Telemachus reads the time as a float (read in its source), good to a few seconds only.
        static object WantNode(string[] args)
        {
            double[] wanted = Numbers(args);
            if (wanted == null || wanted.Length != 4) return false;
            // A second ask before the first is made replaces it: the last click wins.
            Interlocked.Exchange(ref nodeWanted, wanted);
            return true;
        }

        // kfdp.plan.set[counter,count,ut,radial,normal,prograde,...]: keeps the numbers for KfdFlight.SetPlan, four per node.
        // True = taken, not yet set.
        static object WantPlan(string[] args)
        {
            double[] wanted = Numbers(args);
            if (wanted == null || wanted.Length < 2 || (wanted.Length - 2) % 4 != 0 || wanted[1] != (wanted.Length - 2) / 4) return false;
            // Telemachus runs the actions of one update in no fixed order (read in its source), so of two that wait
            // the one with the higher counter is the later click.
            double[] waiting = planWanted;
            if (waiting == null || wanted[0] >= waiting[0]) Interlocked.Exchange(ref planWanted, wanted);
            return true;
        }

        // kfdp.plan.warp[index]: keeps the index for KfdFlight.WarpToNode. True = taken, not yet started.
        static object WantWarp(string[] args)
        {
            if (args == null || args.Length != 1) return false;

            int index;
            // Digits only: -1 means none waiting, so no sign gets in.
            if (!int.TryParse(args[0], NumberStyles.None, CultureInfo.InvariantCulture, out index)) return false;
            Interlocked.Exchange(ref warpWanted, index);
            return true;
        }

        // kfdp.power.set[what,state]: keeps the two texts for KfdFlight.SetPower. what is a row of POWER by its name in
        // kfdp.power, or arrays, antennas or auto. True = taken, not yet set. A second ask before the first is set replaces it.
        static object WantPower(string[] args)
        {
            if (args == null || args.Length != 2 || (args[1] != "0" && args[1] != "1")) return false;
            // A copy: the array is Telemachus's own.
            Interlocked.Exchange(ref powerWanted, new string[] { args[0], args[1] });
            return true;
        }

        // kfdp.land.range[metres]: keeps the range for KfdFlight.FollowGrid. True = taken.
        static object WantRange(string[] args)
        {
            double[] wanted = Numbers(args);
            if (wanted == null || wanted.Length != 1 || !(wanted[0] > 0.0)) return false;
            landRange = wanted[0];
            return true;
        }

        // kfdp.xfer.warp[ut]: keeps the time for KfdFlight.WarpToTime, in s of game time. True = taken, not yet started.
        static object WantWarpTime(string[] args)
        {
            double[] wanted = Numbers(args);
            if (wanted == null || wanted.Length != 1) return false;
            Interlocked.Exchange(ref warpTimeWanted, wanted[0]);
            return true;
        }

        // kfdp.xfer.alarm[ut,title]: keeps the two for KfdFlight.SetAlarm, ut in s of game time. True = taken, not yet set.
        // Telemachus cuts the [ ] part at every comma (read in its source), so a title with commas comes in pieces: joined again here.
        static object WantAlarm(string[] args)
        {
            if (args == null || args.Length < 2) return false;

            double[] time = Numbers(new string[] { args[0] });
            string title = string.Join(",", args, 1, args.Length - 1).Trim();
            if (time == null || title.Length == 0) return false;
            Interlocked.Exchange(ref alarmWanted, new Alarm { ut = time[0], title = title });
            return true;
        }

        // kfdp.xfer.target[body]: keeps the number of a body for KfdFlight.SetBodyTarget. True = taken, not yet set.
        static object WantBodyTarget(string[] args)
        {
            if (args == null || args.Length != 1) return false;

            int body;
            if (!int.TryParse(args[0], NumberStyles.None, CultureInfo.InvariantCulture, out body)) return false;
            Interlocked.Exchange(ref bodyWanted, body);
            return true;
        }

        // kfdp.entry.chutes[what]: keeps the word for KfdFlight.SetChutes. arm = open when the game calls it safe, disarm = back
        // to stowed, deploy = open now. True = taken, not yet done. A second ask before the first is done replaces it.
        static object WantChutes(string[] args)
        {
            if (args == null || args.Length != 1) return false;
            // The words as they stand here, not Telemachus's own text.
            string word = args[0] == "arm" ? "arm" : args[0] == "disarm" ? "disarm" : args[0] == "deploy" ? "deploy" : null;
            if (word == null) return false;
            Interlocked.Exchange(ref chutesWanted, word);
            return true;
        }

        // kfdp.entry.judge[n]: keeps the number for KfdFlight.SetJudge. 0 = the vessel as it is, 1 and 2 = as after that many
        // of the separations still to come. True = taken, not yet done.
        static object WantJudge(string[] args)
        {
            if (args == null || args.Length != 1) return false;
            int wanted = args[0] == "0" ? 0 : args[0] == "1" ? 1 : args[0] == "2" ? 2 : -1;
            if (wanted < 0) return false;
            Interlocked.Exchange(ref judgeWanted, wanted);
            return true;
        }

        // kfdp.track.grid[south,west,rows,cols,step,pace]: keeps the six numbers for KfdFlight.FollowTerrain; what each one is
        // stands at TerrainAsk in plugin/KfdFlight.Track.cs. True = taken. A second ask before the first is taken replaces it.
        static object WantGrid(string[] args)
        {
            double[] wanted = Numbers(args);
            if (wanted == null || wanted.Length != 6) return false;
            Interlocked.Exchange(ref gridWanted, wanted);
            return true;
        }

        // kfdp.track.biome[lat,lon]: keeps the place for KfdFlight.FollowBiome, in degrees. True = taken. A second ask before
        // the first is taken replaces it.
        static object WantBiome(string[] args)
        {
            double[] wanted = Place(args);
            if (wanted == null) return false;
            Interlocked.Exchange(ref biomeWanted, wanted);
            return true;
        }

        // kfdp.track.target[id]: keeps the persistent id of a vessel for KfdFlight.SetTarget. True = taken, not yet set.
        static object WantTarget(string[] args)
        {
            if (args == null || args.Length != 1) return false;

            uint id;
            // Digits only, as the id stands in kfdp.track.sky and kfdp.track.places.
            if (!uint.TryParse(args[0], NumberStyles.None, CultureInfo.InvariantCulture, out id)) return false;
            Interlocked.Exchange(ref targetWanted, id);
            return true;
        }

        // kfdp.track.waypoint.add[lat,lon]: keeps the place for KfdFlight.AddWaypoint, in degrees. True = taken, not yet made.
        static object WantWaypoint(string[] args)
        {
            double[] wanted = Place(args);
            if (wanted == null) return false;
            Interlocked.Exchange(ref waypointWanted, wanted);
            return true;
        }

        // kfdp.track.waypoint.remove[id]: keeps the id for KfdFlight.RemoveWaypoint, as it stands in kfdp.track.places.
        // True = taken, not yet removed.
        static object WantWaypointGone(string[] args)
        {
            if (args == null || args.Length != 1 || args[0].Length != WAYPOINT_ID_DIGITS) return false;

            for (int i = 0; i < args[0].Length; i++)
            {
                char digit = args[0][i];
                if (!(digit >= '0' && digit <= '9') && !(digit >= 'a' && digit <= 'f')) return false;
            }
            Interlocked.Exchange(ref waypointGone, args[0]);
            return true;
        }

        // kfdp.setup.stop[which,state]: keeps the state for KfdFlight.SetStops. which is a word of STOP_WORDS, state "1" for on
        // and "0" for off. True = taken, not yet set.
        static object WantStop(string[] args)
        {
            if (args == null || args.Length != 2 || (args[1] != "0" && args[1] != "1")) return false;

            int stop = Array.IndexOf(STOP_WORDS, args[0]);
            if (stop < 0) return false;
            Interlocked.Exchange(ref stopWanted[stop], args[1] == "1" ? STOP_ON : STOP_OFF);
            return true;
        }

        // kfdp.setup.minutes[n]: keeps the minutes before a burn for KfdFlight.SetStops, a whole number from
        // BURN_MINUTES_LEAST to BURN_MINUTES_MOST. True = taken, not yet set.
        static object WantBurnMinutes(string[] args)
        {
            if (args == null || args.Length != 1) return false;

            int minutes;
            if (!int.TryParse(args[0], NumberStyles.None, CultureInfo.InvariantCulture, out minutes)) return false;
            if (minutes < BURN_MINUTES_LEAST || minutes > BURN_MINUTES_MOST) return false;
            Interlocked.Exchange(ref burnMinutesWanted, minutes);
            return true;
        }

        // kfdp.sci.run[kind]: one experiment of that kind is to run, without the game's results window. kind is its id in
        // kfdp.sci.kinds. True = taken, not yet done, as for the five actions below.
        static object WantSciRun(string[] args)
        {
            return WantSci("run", args, false);
        }

        // kfdp.sci.send[kind]: the result an experiment of that kind holds is to be sent.
        static object WantSciSend(string[] args)
        {
            return WantSci("send", args, false);
        }

        // kfdp.sci.all[what]: run = every kind that can run again and has something to gain is to run, collect = the game's
        // own "collect all", free = every result that loses nothing by a transmission is to be sent.
        static object WantSciAll(string[] args)
        {
            if (args == null || args.Length != 1 || (args[0] != "run" && args[0] != "collect" && args[0] != "free")) return false;
            return WantSci("all", args, false);
        }

        // kfdp.sci.switch[kind,state]: the switch of a kind for AUTO, "1" on and "0" off.
        static object WantSciSwitch(string[] args)
        {
            return WantSci("switch", args, true);
        }

        // kfdp.sci.auto[what,state]: run = AUTO, send = AUTO SEND, "1" on and "0" off.
        static object WantSciAuto(string[] args)
        {
            if (args == null || args.Length != 2 || (args[0] != "run" && args[0] != "send")) return false;
            return WantSci("auto", args, true);
        }

        // kfdp.sci.then[result,state]: the pick of a result, "1" SEND and "0" KEEP. result is its id in kfdp.sci.results.
        static object WantSciThen(string[] args)
        {
            if (args == null || args.Length != 2) return false;

            int id;
            // Digits only, as the id stands in kfdp.sci.results.
            if (!int.TryParse(args[0], NumberStyles.None, CultureInfo.InvariantCulture, out id)) return false;
            return WantSci("then", args, true);
        }

        // Keeps an action of SCI for KfdFlight.SetSci: its word, the name in its [ ] part, and its state where it has one.
        static object WantSci(string what, string[] args, bool hasState)
        {
            if (args == null || args.Length != (hasState ? 2 : 1)) return false;
            if (args[0].Length == 0 || args[0].Length > SCI_NAME_MOST) return false;
            if (hasState && args[1] != "0" && args[1] != "1") return false;
            if (sciWanted.Count >= SCI_ASKS_MOST) return false;
            // A copy: the array is Telemachus's own.
            sciWanted.Enqueue(new string[] { what, args[0], hasState ? args[1] : "" });
            return true;
        }

        // The [ ] part of an action as a place on a body: latitude, then longitude, in degrees. null = it is no place.
        static double[] Place(string[] args)
        {
            double[] place = Numbers(args);
            if (place == null || place.Length != 2 || Math.Abs(place[0]) > 90.0) return null;
            return place;
        }

        // The [ ] part of an action as numbers. null = no part, or a field in it that is no finite number.
        static double[] Numbers(string[] args)
        {
            if (args == null) return null;

            double[] numbers = new double[args.Length];
            for (int i = 0; i < args.Length; i++)
            {
                // InvariantCulture: the page writes a point as decimal mark, whatever Windows is set to.
                bool isNumber = double.TryParse(args[i], NumberStyles.Float, CultureInfo.InvariantCulture, out numbers[i]);
                if (!isNumber || double.IsNaN(numbers[i]) || double.IsInfinity(numbers[i])) return null;
            }
            return numbers;
        }

        // Boxed as object, because that is what Telemachus takes back. A NaN or Infinity sent raw
        // would land in the update as broken JSON, so it goes out as null.
        static object NumberOrNull(double number)
        {
            return double.IsNaN(number) || double.IsInfinity(number) ? null : (object)number;
        }
    }
}
