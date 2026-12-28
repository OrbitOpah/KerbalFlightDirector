// The group Track of KfdFlight: the pack kfdp.track and the texts kfdp.track.sky, kfdp.track.places and kfdp.track.ground for the
// TRACK window. And its actions: kfdp.track.grid asks for a grid of the ground, kfdp.track.biome for the biome at a place,
// kfdp.track.target sets the target, kfdp.track.waypoint.add and kfdp.track.waypoint.remove make and remove a waypoint.

using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using UnityEngine;

namespace KerbalFlightDirector
{
    public partial class KfdFlight
    {
        // 1 s between two makings of the lists in kfdp.track.sky and kfdp.track.places: a pass over the game's vessels and
        // one over its waypoints, no part walk. A mark that is a second late on a map of the body is still right.
        const float TRACK_LISTS_EVERY_S = 1f;
        // A guard against a slip in the ask of kfdp.track.grid, the page sets the real numbers: the heights of one grid, and
        // the heights read in one physics step. 300,000 holds the whole body at half a degree.
        const int TERRAIN_HEIGHTS_MAX = 300000;
        const int TERRAIN_PACE_MAX = 200;
        // The slack on the edges of a grid in degrees: a step like 0.1 does not add up to 180 exactly.
        const double TERRAIN_EDGE_SLACK = 1e-6;
        // A height the game gave no number for.
        const int NO_HEIGHT = int.MinValue;
        // The name of a waypoint made here, in front of its number, and the kind of a waypoint in kfdp.track.places.
        const string WAYPOINT_NAME = "WPT ";
        const string WAYPOINT_KIND = "w";
        // The name of the lock the game puts on every control while its window is not the active one, as after a click on the
        // page. Read in Assembly-CSharp.dll, FlightDriver.OnApplicationFocus.
        const string FOCUS_LOCK = "flightDriver_ApplicationFocus";

        // Scratch for the text of kfdp.track, kept for the reason propFields is.
        readonly string[] trackFields = new string[12];
        bool trackAwake;            // kfdp.track was asked for at the last sum: FixedUpdate reads terrain only then
        float nextTrackListsAt;     // Time.time, s
        string skyText;             // kfdp.track.sky as last stored, without its number. null = none is stored
        string placesText;          // the same for kfdp.track.places
        // The numbers at the heads of the three texts. They count on from flight to flight, for the reason listsId does.
        static int skyId;
        static int placesId;
        static int terrainId;
        readonly StringBuilder skyBuilder = new StringBuilder();
        readonly StringBuilder placesBuilder = new StringBuilder();
        // The place kfdp.track.biome named, in degrees, and the biome there. biomeBody null = no place is named.
        double biomeLat;
        double biomeLon;
        string biomeName;
        CelestialBody biomeBody;

        // The grid in kfdp.track.ground: its body, and the head of its text, see TerrainHead. terrainHead null = none is stored.
        CelestialBody terrainBody;
        string terrainHead;
        // The grid in the making: what was asked, the head of its text, its heights in whole m with the rows from south to
        // north, and the height to read next. terrainAt -1 = none in the making.
        TerrainAsk terrainMaking;
        string terrainMakingHead;
        int[] terrainHeights;
        int terrainAt = -1;
        float terrainStartedAt;     // Time.realtimeSinceStartup, s
        readonly StringBuilder terrainBuilder = new StringBuilder();
        // The time the terrain heights of the grid in the making took so far, as gridClock for LAND's grid.
        readonly System.Diagnostics.Stopwatch terrainClock = new System.Diagnostics.Stopwatch();
        bool terrainFailed;         // a terrain height threw. No more grids this flight.
        bool saidTerrainRefused;
        // The grids of whole bodies made since the game started, by the body's name, each as the text of kfdp.track.ground
        // without its number. Static: the ground of a body does not change, and a grid is read over many physics steps.
        static readonly Dictionary<string, string> terrainKept = new Dictionary<string, string>();
        bool saidTrackFault;
        bool saidTrackListsFault;

        // A grid of terrain heights as kfdp.track.grid asks for one: the body, the south-west corner in degrees, the cells to
        // the north and to the east, the degrees per cell, and the heights to read in one physics step.
        struct TerrainAsk
        {
            public CelestialBody body;
            public double south;
            public double west;
            public int rows;
            public int cols;
            public double step;
            public int pace;
        }

        // What the TRACK window cannot get from Telemachus, stored in KfdKeys as the one text of kfdp.track:
        // ut;sunLat;sunLon;turn;ground;target;sky;places;groundId;biomeLat;biomeLon;biome. The same order is in ui/packs.js.
        // ut: the game time of this reading in s. sunLat, sunLon: where the Sun stands overhead, in degrees, empty at the Sun
        // itself. turn: the longitude under the direction the orbit numbers count from, in degrees. A place at an angle east
        // of that direction, round the body's axis, has the longitude turn + angle. ground 1 or 0: the body has ground a grid
        // can be read from. target: the id of the vessel that is the target, empty = no target, or a body.
        // sky, places, groundId: the numbers at the heads of kfdp.track.sky, kfdp.track.places and kfdp.track.ground, empty =
        // no such text. The page asks for each of those long texts only when its number is new.
        // biomeLat, biomeLon, biome: the place kfdp.track.biome named, as it was named, and the game's name of the biome
        // there, empty = the body has no biomes. All three empty = no place is named.
        // kfdp.track.sky: number;vessels. Every vessel in flight at this body but this one, a comma between two:
        // id:type:name:sma:ecc:inc:lan:argPe:mean:epoch. id: the game's persistent id. type: the game's VesselType as a
        // number. The six orbit numbers and their epoch as in a patch of kfdp.plan (plugin/KfdFlight.Plan.cs).
        // kfdp.track.places: number;places. What stands on this body, a comma between two: id:kind:name:lat:lon:biome:own.
        // A vessel that stands or floats: its persistent id, its VesselType as kind, own empty. A waypoint the game's map
        // shows: its navigationId as 32 hex digits, kind w, own 1 = the player's own, 0 = a contract's. lat, lon in degrees.
        // kfdp.track.ground: number;body;south;west;rows;cols;step;heights. The grid kfdp.track.grid asked for: the name of
        // the body, the grid's south-west corner in degrees, its cells to the north and to the east, and the degrees per
        // cell. heights: the ground at the middle of each cell in whole m over sea level, the sea floor below 0, a comma
        // between two, the rows from south to north and each row from west to east. An empty height = the game gave none.
        void ReadTrack()
        {
            // Its own try/catch, for the reason ReadAscent has one.
            try
            {
                CelestialBody here = vessel.mainBody;
                if (here == null)
                {
                    SleepTrack();
                    return;
                }
                trackAwake = true;
                FollowTerrain(here);
                // The long texts first: the page asks for one as soon as it sees its new number.
                FollowTrackLists(here);
                FollowBiome(here);

                for (int i = 0; i < trackFields.Length; i++) trackFields[i] = "";
                trackFields[0] = Fixed(Planetarium.GetUniversalTime(), 2);
                CelestialBody sun = Planetarium.fetch != null ? Planetarium.fetch.Sun : null;
                if (sun != null && sun != here)
                {
                    trackFields[1] = Spot(here.GetLatitude(sun.position, false));
                    trackFields[2] = Spot(here.GetLongitude(sun.position, false));
                }
                // The game's own way from an orbit to a place: true anomaly 0 of an orbit whose three angles are 0 lies along
                // Vector3d.right, turned by Planetarium.Zup, then .xzy. Read in Assembly-CSharp.dll (Orbit.getPositionFromTrueAnomaly).
                trackFields[3] = Spot(here.GetLongitude(Planetarium.Zup.WorldToLocal(Vector3d.right).xzy, true));
                trackFields[4] = HasTerrain(here) ? "1" : "0";
                ITargetable target = FlightGlobals.fetch.VesselTarget;
                // A docking port answers with the vessel it sits on, a body with null, as in ReadRndz.
                Vessel there = target != null ? target.GetVessel() : null;
                if (there != null && there != vessel) trackFields[5] = Id(there);
                if (skyText != null) trackFields[6] = Whole(skyId);
                if (placesText != null) trackFields[7] = Whole(placesId);
                if (terrainHead != null) trackFields[8] = Whole(terrainId);
                if (biomeBody != null)
                {
                    trackFields[9] = Plain(biomeLat);
                    trackFields[10] = Plain(biomeLon);
                    trackFields[11] = biomeName;
                }
                KfdKeys.Store(KfdKeys.Group.Track, string.Join(";", trackFields));
            }
            catch (Exception fault)
            {
                SleepTrack();
                LogOnce(ref saidTrackFault, "the TRACK numbers failed", fault);
            }
        }

        // Nobody asks for kfdp.track: no data, no lists and no place named. A grid in the making waits until somebody asks
        // again, and the grids in terrainKept stay.
        void SleepTrack()
        {
            trackAwake = false;
            nextTrackListsAt = 0f;
            skyText = null;
            placesText = null;
            biomeBody = null;
            terrainBody = null;
            terrainHead = null;
            KfdKeys.Store(KfdKeys.Group.Track, null);
            KfdKeys.StoreTrackSky(null);
            KfdKeys.StoreTrackPlaces(null);
            KfdKeys.StoreTrackGround(null);
        }

        // Makes the texts of kfdp.track.sky and kfdp.track.places again once a second. The number at the head of each goes
        // up only when its text changed.
        void FollowTrackLists(CelestialBody here)
        {
            if (Time.time < nextTrackListsAt) return;
            nextTrackListsAt = Time.time + TRACK_LISTS_EVERY_S;

            // Its own try/catch: a fault in the lists must not cost the pack.
            try
            {
                skyBuilder.Length = 0;
                placesBuilder.Length = 0;
                List<Vessel> all = FlightGlobals.Vessels;
                for (int i = 0; i < all.Count; i++)
                {
                    Vessel other = all[i];
                    if (other == null || other == vessel || other.orbitDriver == null) continue;
                    // The body from the orbit itself: Vessel.mainBody throws for a vessel without one.
                    Orbit orbit = other.orbitDriver.orbit;
                    if (orbit == null || orbit.referenceBody != here || !IsTracked(other)) continue;

                    if (!IsStanding(other.situation)) AppendFlying(skyBuilder, other, orbit);
                    else AppendVessel(placesBuilder, here, other);
                }
                AppendWaypoints(placesBuilder, here);

                string sky = skyBuilder.ToString();
                if (sky != skyText)
                {
                    skyText = sky;
                    skyId++;
                    KfdKeys.StoreTrackSky(Whole(skyId) + ";" + sky);
                }
                string places = placesBuilder.ToString();
                if (places != placesText)
                {
                    placesText = places;
                    placesId++;
                    KfdKeys.StoreTrackPlaces(Whole(placesId) + ";" + places);
                }
            }
            catch (Exception fault)
            {
                skyText = null;
                placesText = null;
                KfdKeys.StoreTrackSky(null);
                KfdKeys.StoreTrackPlaces(null);
                LogOnce(ref saidTrackListsFault, "the TRACK lists failed", fault);
            }
        }

        // False for an asteroid or comet the tracking station does not track. The game asks the same before it gives such an
        // object a target mode. Read in Assembly-CSharp.dll (FlightGlobals.SetVesselTarget, SpaceTracking.StartTrackingObject).
        static bool IsTracked(Vessel other)
        {
            DiscoveryInfo known = other.DiscoveryInfo;
            return known == null || known.HaveKnowledgeAbout(DiscoveryLevels.StateVectors);
        }

        // True for a vessel that stands or floats. A flag is a vessel that is LANDED.
        static bool IsStanding(Vessel.Situations situation)
        {
            return situation == Vessel.Situations.LANDED || situation == Vessel.Situations.SPLASHED ||
                situation == Vessel.Situations.PRELAUNCH;
        }

        // Adds a vessel in flight to the text of kfdp.track.sky, see ReadTrack.
        static void AppendFlying(StringBuilder text, Vessel other, Orbit orbit)
        {
            if (text.Length > 0) text.Append(',');
            text.Append(Id(other)).Append(':').Append(Whole((int)other.vesselType)).Append(':').Append(PackSafe(other.vesselName ?? ""));
            text.Append(':').Append(Plain(orbit.semiMajorAxis)).Append(':').Append(Plain(orbit.eccentricity));
            text.Append(':').Append(Plain(orbit.inclination)).Append(':').Append(Plain(orbit.LAN));
            text.Append(':').Append(Plain(orbit.argumentOfPeriapsis)).Append(':').Append(Plain(orbit.meanAnomalyAtEpoch));
            text.Append(':').Append(Plain(orbit.epoch));
        }

        // Adds a vessel that stands or floats to the text of kfdp.track.places, see ReadTrack.
        static void AppendVessel(StringBuilder text, CelestialBody here, Vessel other)
        {
            string start = Id(other) + ":" + Whole((int)other.vesselType) + ":" + PackSafe(other.vesselName ?? "");
            AppendPlace(text, here, start, other.latitude, other.longitude, "");
        }

        // Adds a place to the text of kfdp.track.places: start is its id:kind:name, own its last field. One without a
        // latitude or a longitude is left out.
        static void AppendPlace(StringBuilder text, CelestialBody here, string start, double lat, double lon, string own)
        {
            if (IsBad(lat) || IsBad(lon)) return;
            double east = Fold(lon);
            if (text.Length > 0) text.Append(',');
            text.Append(start).Append(':').Append(Spot(lat)).Append(':').Append(Spot(east));
            text.Append(':').Append(Biome(here, lat, east)).Append(':').Append(own);
        }

        // Adds the waypoints at this body that the game's map shows to the text of kfdp.track.places.
        static void AppendWaypoints(StringBuilder text, CelestialBody here)
        {
            FinePrint.WaypointManager manager = FinePrint.WaypointManager.Instance();
            if (manager == null) return;

            List<FinePrint.Waypoint> all = manager.Waypoints;
            for (int i = 0; i < all.Count; i++)
            {
                FinePrint.Waypoint point = all[i];
                // A waypoint names its body by bodyName (read in Assembly-CSharp.dll, Waypoint.celestialBody).
                if (point == null || !point.visible || point.celestialName != here.bodyName) continue;
                string start = WaypointId(point) + ":" + WAYPOINT_KIND + ":" + PackSafe(point.FullName ?? "");
                AppendPlace(text, here, start, point.latitude, point.longitude, point.isCustom ? "1" : "0");
            }
        }

        // The id of a waypoint in kfdp.track.places: its navigationId, which the game saves with it, as 32 hex digits.
        static string WaypointId(FinePrint.Waypoint point)
        {
            return point.navigationId.ToString("N");
        }

        // Takes the place kfdp.track.biome named, and names its biome again when the place or the body is another one.
        void FollowBiome(CelestialBody here)
        {
            double[] wanted = KfdKeys.TakeBiome();
            if (wanted == null && (biomeBody == null || biomeBody == here)) return;

            if (wanted != null)
            {
                biomeLat = wanted[0];
                biomeLon = wanted[1];
            }
            biomeBody = here;
            biomeName = Biome(here, biomeLat, biomeLon);
        }

        // The game's name of the biome at a place in degrees, by the call v.biome of Telemachus names the one under the vessel
        // with (read in its source). Empty = the body has no biomes.
        static string Biome(CelestialBody here, double lat, double lon)
        {
            return PackSafe(ScienceUtil.GetExperimentBiome(here, lat, lon) ?? "");
        }

        // True for a body with ground a grid can be read from. The game's terrain heights come from the pqsController, and
        // without one every height reads 0 (read in Assembly-CSharp.dll, CelestialBody.TerrainAltitude).
        static bool HasTerrain(CelestialBody here)
        {
            return here.hasSolidSurface && here.pqsController != null;
        }

        // Takes the grid kfdp.track.grid asked for, and drops what belongs to a body the vessel has left.
        void FollowTerrain(CelestialBody here)
        {
            if (terrainHead != null && terrainBody != here)
            {
                terrainBody = null;
                terrainHead = null;
                KfdKeys.StoreTrackGround(null);
            }
            if (terrainAt >= 0 && terrainMaking.body != here) terrainAt = -1;

            double[] wanted = KfdKeys.TakeGrid();
            if (wanted == null) return;

            TerrainAsk ask;
            if (ReadTerrainAsk(here, wanted, out ask))
            {
                StartTerrain(ask);
                return;
            }
            // Once per flight: a page that asks for the same grid at every update must not fill KSP.log.
            if (saidTerrainRefused) return;
            saidTerrainRefused = true;
            Debug.Log("[KFD] no ground grid: " + here.bodyName + " has no ground to read, or kfdp.track.grid asked outside its limits");
        }

        // The six numbers of kfdp.track.grid as a TerrainAsk for this body. False = no grid is made for them.
        bool ReadTerrainAsk(CelestialBody here, double[] wanted, out TerrainAsk ask)
        {
            ask = new TerrainAsk();
            double south = wanted[0];
            double rows = wanted[2];
            double cols = wanted[3];
            double step = wanted[4];
            double pace = wanted[5];
            if (terrainFailed || !HasTerrain(here)) return false;
            if (rows != Math.Floor(rows) || cols != Math.Floor(cols) || pace != Math.Floor(pace)) return false;
            if (rows < 1 || cols < 1 || rows * cols > TERRAIN_HEIGHTS_MAX || pace < 1 || pace > TERRAIN_PACE_MAX) return false;
            // The grid has to lie on the body: not past a pole, and not more than once round it.
            if (!(step > 0) || south < -90.0 - TERRAIN_EDGE_SLACK) return false;
            if (south + rows * step > 90.0 + TERRAIN_EDGE_SLACK || cols * step > 360.0 + TERRAIN_EDGE_SLACK) return false;

            ask.body = here;
            ask.south = south;
            ask.west = wanted[1];
            ask.rows = (int)rows;
            ask.cols = (int)cols;
            ask.step = step;
            ask.pace = (int)pace;
            return true;
        }

        // The head of the text of kfdp.track.ground for a grid, body;south;west;rows;cols;step; as ReadTrack names them. Two
        // asks with the same head are the same grid.
        static string TerrainHead(TerrainAsk ask)
        {
            return PackSafe(ask.body.bodyName) + ";" + Plain(ask.south) + ";" + Plain(ask.west) + ";" + Whole(ask.rows) + ";" +
                Whole(ask.cols) + ";" + Plain(ask.step) + ";";
        }

        // True for a grid that covers the body from pole to pole and once round.
        static bool IsWholeBody(TerrainAsk ask)
        {
            return ask.south <= -90.0 + TERRAIN_EDGE_SLACK && ask.rows * ask.step >= 180.0 - TERRAIN_EDGE_SLACK &&
                ask.cols * ask.step >= 360.0 - TERRAIN_EDGE_SLACK;
        }

        // Puts the grid that was asked for in kfdp.track.ground when it is kept, and starts to read it when it is not. The
        // grid that stands stays in the text until the new one is whole.
        void StartTerrain(TerrainAsk ask)
        {
            string head = TerrainHead(ask);
            if (head == terrainHead) return;
            if (terrainAt >= 0 && head == terrainMakingHead)
            {
                terrainMaking.pace = ask.pace;
                return;
            }

            string kept;
            if (terrainKept.TryGetValue(ask.body.bodyName, out kept) && kept.StartsWith(head, StringComparison.Ordinal))
            {
                terrainAt = -1;
                PutTerrain(ask.body, head, kept);
                return;
            }

            terrainMaking = ask;
            terrainMakingHead = head;
            int count = ask.rows * ask.cols;
            if (terrainHeights == null || terrainHeights.Length < count) terrainHeights = new int[count];
            terrainAt = 0;
            terrainClock.Reset();
            terrainStartedAt = Time.realtimeSinceStartup;
        }

        // Stores a grid as the text of kfdp.track.ground, under a new number.
        void PutTerrain(CelestialBody around, string head, string text)
        {
            terrainBody = around;
            terrainHead = head;
            terrainId++;
            KfdKeys.StoreTrackGround(Whole(terrainId) + ";" + text);
        }

        // Reads the next heights of the grid in the making, as many as its pace says, and finishes the grid after the last.
        void ReadTerrainHeights()
        {
            // Its own try/catch, for the reason ReadGridRow has one.
            try
            {
                terrainClock.Start();
                int count = terrainMaking.rows * terrainMaking.cols;
                int end = Math.Min(terrainAt + terrainMaking.pace, count);
                for (; terrainAt < end; terrainAt++)
                {
                    int row = terrainAt / terrainMaking.cols;
                    int col = terrainAt % terrainMaking.cols;
                    double lat = terrainMaking.south + (row + 0.5) * terrainMaking.step;
                    double lon = terrainMaking.west + (col + 0.5) * terrainMaking.step;
                    // true: under sea level too, so the page finds the coast where the heights cross 0.
                    double height = terrainMaking.body.TerrainAltitude(lat, lon, true);
                    terrainHeights[terrainAt] = IsBad(height) ? NO_HEIGHT : (int)Math.Round(height);
                }
                terrainClock.Stop();
                if (terrainAt >= count) FinishTerrain(count);
            }
            catch (Exception fault)
            {
                terrainClock.Stop();
                terrainAt = -1;
                LogOnce(ref terrainFailed, "the TRACK ground grid failed", fault);
            }
        }

        // Turns the heights into the text of kfdp.track.ground. The grid of a whole body is kept, and what it cost is written
        // to KSP.log.
        void FinishTerrain(int count)
        {
            terrainAt = -1;
            StringBuilder text = terrainBuilder;
            text.Length = 0;
            text.Append(terrainMakingHead);
            for (int i = 0; i < count; i++)
            {
                if (i > 0) text.Append(',');
                if (terrainHeights[i] != NO_HEIGHT) text.Append(Whole(terrainHeights[i]));
            }
            string made = text.ToString();
            PutTerrain(terrainMaking.body, terrainMakingHead, made);
            if (!IsWholeBody(terrainMaking)) return;

            terrainKept[terrainMaking.body.bodyName] = made;
            // The time is that of the reads alone, on the game's thread. The span is how long the grid was in the making.
            Debug.Log("[KFD] ground grid of " + terrainMaking.body.bodyName + ": " + Whole(count) + " terrain heights in " +
                terrainClock.Elapsed.TotalMilliseconds.ToString("F1", CultureInfo.InvariantCulture) + " ms, over " +
                (Time.realtimeSinceStartup - terrainStartedAt).ToString("F1", CultureInfo.InvariantCulture) + " s, " +
                Whole(terrainMaking.pace) + " a physics step, " + Plain(terrainMaking.step) + " degrees a cell");
        }

        // Carries out what kfdp.track.target, kfdp.track.waypoint.add and kfdp.track.waypoint.remove asked for.
        void SetTrack()
        {
            long target = KfdKeys.TakeTarget();
            double[] spot = KfdKeys.TakeWaypoint();
            string gone = KfdKeys.TakeWaypointGone();
            if (target < 0 && spot == null && gone == null) return;

            // Its own try/catch: a fault in the game's targeting or in its waypoints must not stop the sums.
            try
            {
                if (target >= 0) SetTarget((uint)target);
                if (spot != null) AddWaypoint(spot[0], spot[1]);
                if (gone != null) RemoveWaypoint(gone);
                // The lists are made again at this sum, so the next update shows the change.
                nextTrackListsAt = 0f;
            }
            catch (Exception fault)
            {
                Debug.LogError("[KFD] a TRACK action could not be carried out: " + fault);
            }
        }

        // Makes the vessel with that persistent id the target, as a click on the game's map does.
        void SetTarget(uint id)
        {
            List<Vessel> all = FlightGlobals.Vessels;
            for (int i = 0; i < all.Count; i++)
            {
                Vessel other = all[i];
                if (other == null || other == vessel || other.persistentId != id) continue;

                // true passes over every lock. With false the game refuses while targeting is locked, and says so on its screen
                // (read in Assembly-CSharp.dll, FlightGlobals.SetVesselTarget).
                FlightGlobals.fetch.SetVesselTarget(other, IsTargetingFree());
                Debug.Log("[KFD] target asked for: " + other.vesselName);
                return;
            }
            Debug.Log("[KFD] no target set: no other vessel has the id " + id.ToString(CultureInfo.InvariantCulture));
        }

        // True when no lock but FOCUS_LOCK holds targeting.
        static bool IsTargetingFree()
        {
            foreach (KeyValuePair<string, ulong> held in InputLockManager.lockStack)
            {
                if (held.Key == FOCUS_LOCK) continue;
                if ((held.Value & (ulong)ControlTypes.TARGETING) != 0) return false;
            }
            return true;
        }

        // Makes a waypoint of the player's own on the body the vessel is at, the way the game's KerbNet makes one (read in
        // Assembly-CSharp.dll, KerbNetDialog.OnWaypointClicked). lat and lon in degrees.
        void AddWaypoint(double lat, double lon)
        {
            CelestialBody here = vessel.mainBody;
            if (ScenarioCustomWaypoints.Instance == null || here == null)
            {
                Debug.Log("[KFD] no waypoint made: this game keeps no waypoints of the player's own");
                return;
            }

            FinePrint.Waypoint made = new FinePrint.Waypoint();
            made.name = WAYPOINT_NAME + Whole(NextWaypointNumber());
            made.celestialName = here.bodyName;
            made.latitude = lat;
            made.longitude = Fold(lon);
            ScenarioCustomWaypoints.AddWaypoint(made);
            Debug.Log("[KFD] waypoint made: " + made.name + " at " + here.bodyName);
        }

        // One above the highest number a waypoint made here carries, at any body: no two of them get the same name.
        static int NextWaypointNumber()
        {
            FinePrint.WaypointManager manager = FinePrint.WaypointManager.Instance();
            if (manager == null) return 1;

            int highest = 0;
            List<FinePrint.Waypoint> all = manager.Waypoints;
            for (int i = 0; i < all.Count; i++)
            {
                FinePrint.Waypoint point = all[i];
                if (point == null || !point.isCustom || point.name == null) continue;
                if (!point.name.StartsWith(WAYPOINT_NAME, StringComparison.Ordinal)) continue;

                int number;
                // NumberStyles.None: digits only behind the name.
                string behind = point.name.Substring(WAYPOINT_NAME.Length);
                bool isNumber = int.TryParse(behind, NumberStyles.None, CultureInfo.InvariantCulture, out number);
                if (isNumber && number > highest) highest = number;
            }
            return highest + 1;
        }

        // Removes the waypoint with that id, as the game's map removes one: its navigation off first, then the waypoint (read
        // in Assembly-CSharp.dll, DeleteCustomWaypoint.OnSelect). Only one of the player's own: a contract's is the contract's.
        void RemoveWaypoint(string id)
        {
            FinePrint.WaypointManager manager = FinePrint.WaypointManager.Instance();
            if (manager == null || ScenarioCustomWaypoints.Instance == null) return;

            List<FinePrint.Waypoint> all = manager.Waypoints;
            for (int i = 0; i < all.Count; i++)
            {
                FinePrint.Waypoint point = all[i];
                if (point == null || !point.isCustom || WaypointId(point) != id) continue;

                if (point.isNavigatable) NavWaypoint.DeactivateIfWaypoint(point);
                ScenarioCustomWaypoints.RemoveWaypoint(point);
                Debug.Log("[KFD] waypoint removed: " + point.name);
                return;
            }
            Debug.Log("[KFD] no waypoint removed: none of the player's own has the id " + id);
        }

        // An angle on the body in degrees for a field, with five decimals: 0.1 m on Kerbin's ground. Not a number comes out
        // as an empty field: no data.
        static string Spot(double degrees)
        {
            return IsBad(degrees) ? "" : degrees.ToString("F5", CultureInfo.InvariantCulture);
        }

        // A longitude in degrees as -180 to 180. The game's own runs past 180 and below -180.
        static double Fold(double lon)
        {
            double folded = (lon + 180.0) % 360.0;
            if (folded < 0.0) folded += 360.0;
            return folded - 180.0;
        }

        // A vessel's id in the texts of TRACK: the game's persistentId.
        static string Id(Vessel one)
        {
            return one.persistentId.ToString(CultureInfo.InvariantCulture);
        }
    }
}
