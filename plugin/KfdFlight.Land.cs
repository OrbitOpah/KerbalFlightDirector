// The group Land of KfdFlight: the landing numbers and the slope grid for the LAND window, as the text of kfdp.land. The range of
// the grid comes in through the action kfdp.land.range.

using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using ModuleWheels;
using UnityEngine;

namespace KerbalFlightDirector
{
    public partial class KfdFlight
    {
        // LAND's ray down for the ground sees layer 15 only, the terrain and the buildings, and reaches this far under sea level.
        // The game's own height ray has the same mask and reach. Read in Assembly-CSharp.dll (Vessel.GetHeightFromTerrain).
        const int GROUND_LAYERS = 1 << 15;
        const double GROUND_RAY_PAST_SEA_M = 600.0;

        // The state of a leg's deployment module when the leg stands ready. The others: Deploying..., Retracted, Retracting...
        // and Inoperable. Read in Assembly-CSharp.dll (ModuleWheelDeployment).
        const string LEG_DOWN = "Deployed";

        // Two feet nearer than this stand on one spot, and a foot nearer than this to a line stands on it. m.
        const double FEET_APART_MIN_M = 0.01;

        // What is left of a direction laid flat on the ground, as the square of its length. Under this it is no direction:
        // it stood within 0.06 degrees of straight up.
        const double FLAT_MIN = 1e-6;

        // LAND takes the acceleration over the ground from the speeds of two sums. A gap outside these two is not one sum:
        // the first sum after a sleep, or a pause in between.
        const double GAIN_GAP_MIN_S = 0.05;
        const double GAIN_GAP_MAX_S = 0.5;

        // LAND's slope grid has 13 x 13 cells, so 14 x 14 corner heights. ui/constants.js has it as LAND_GRID_SIDE: change it there too.
        const int GRID_CELLS = 13;
        // A grid is made under this height and for a range up to this one. 550 m: ui/touchdown.js shows the grid from 500 m
        // down and lets go of it at 550, so a grid is there for as long as it is shown.
        const double GRID_BELOW_M = 550.0;
        const double GRID_RANGE_MAX_M = 500.0;
        // A cell steeper than this many degrees goes out as this many: z, the last of the 36 characters a cell can be.
        const int GRID_SLOPE_MAX = 35;
        // A degree of longitude is this much shorter than one of latitude at the least. Held off zero, so a grid at a pole
        // comes out skewed and not as a division by zero.
        const double EAST_SHRINK_MIN = 0.01;

        // Scratch for the text of kfdp.land, kept for the reason propFields is.
        readonly string[] landFields = new string[23];
        // One entry per landing leg, and beside it the leg's deployment and damage modules. null = the leg has none.
        readonly List<ModuleWheelBase> legs = new List<ModuleWheelBase>();
        readonly List<ModuleWheelDeployment> legMovers = new List<ModuleWheelDeployment>();
        readonly List<ModuleWheelDamage> legDamage = new List<ModuleWheelDamage>();
        bool legsAreOld = true;         // read legLimit and legTip again before the next text
        int legMark;                    // which legs were down when the two were read, see FeetUnder
        double legLimit = double.NaN;   // m/s, the touchdown speed the legs that are down take. NaN = no leg down
        double legTip = double.NaN;     // degrees, see TipAngle. NaN = fewer than three legs down
        // Scratch for ReadLegLimits: each foot from the mass centre in m, along the control part's right, nose and forward.
        readonly List<Vector3d> feet = new List<Vector3d>();
        // The speed over the ground at the last sum of LAND, in the body's own axes and in m/s, and which body that was.
        Vector3d landSpeed;
        CelestialBody landSpeedBody;
        double landSpeedAt = double.NaN;    // game time, s. NaN = none taken since LAND woke up
        // The slope grid in kfdp.land: its cells as the text of the field, and where it lies. gridCells null = no grid.
        string gridCells;
        GridSpot gridMade;
        // The grid in the making: where it lies, its corner heights in m with the rows from south to north, and the row to
        // read next. gridRow -1 = none in the making.
        GridSpot gridMaking;
        readonly double[] gridHeights = new double[(GRID_CELLS + 1) * (GRID_CELLS + 1)];
        int gridRow = -1;
        readonly StringBuilder gridText = new StringBuilder();
        // The time the terrain heights of the grid in the making took so far. Not "using System.Diagnostics": its Debug
        // would stand in the way of Unity's.
        readonly System.Diagnostics.Stopwatch gridClock = new System.Diagnostics.Stopwatch();
        bool saidGridCost;
        bool gridFailed;            // a terrain height threw. No more grids this flight.
        bool saidLandFault;

        // Where a slope grid lies: the body, the centre in degrees, the ground at the centre from the body's centre in m,
        // and the range in m: the grid reaches that far from its centre to each side.
        struct GridSpot
        {
            public CelestialBody body;
            public double lat;
            public double lon;
            public double radius;
            public double range;
        }

        // Adds the part's landing legs to legs, and beside each the modules that say whether it is down and what it takes.
        void KeepLegs(Part part)
        {
            PartModuleList modules = part.Modules;
            for (int i = 0; i < modules.Count; i++)
            {
                // The same module drives rover wheels and landing gear. Only the kind LEG is a landing leg.
                ModuleWheelBase wheel = modules[i] as ModuleWheelBase;
                if (wheel == null || wheel.wheelType != WheelType.LEG) continue;

                // Found before the three lists grow, so they stay the same length.
                ModuleWheelDeployment mover = part.FindModuleImplementing<ModuleWheelDeployment>();
                ModuleWheelDamage damage = part.FindModuleImplementing<ModuleWheelDamage>();
                legs.Add(wheel);
                legMovers.Add(mover);
                legDamage.Add(damage);
            }
        }

        // The landing numbers for the LAND window, stored in KfdKeys as the one text of kfdp.land:
        // height;g;ahead;vRight;vAhead;aRight;aAhead;upX;upZ;gndX;gndZ;slope;downhill;legs;legsDown;limit;tip;siteRight;siteAhead;
        // gridRange;gridEast;gridNorth;cells. The same order is in ui/packs.js. An empty field = no data.
        // height in m: the lowest foot over the ground under the vessel, without a leg down the lowest part. Empty at a body
        // without ground. g in m/s2: gravity at the vessel. ahead in degrees, from north through east: where the control part's
        // forward axis points along the ground. right is its right axis laid flat, square to ahead.
        // vRight, vAhead in m/s and aRight, aAhead in m/s2: the vessel over the ground, along right and along ahead.
        // upX, upZ in degrees: the local up as the vessel sees it, off its nose toward its right and toward its forward axis.
        // gndX, gndZ: the same for the ground's normal. slope in degrees: the ground under the vessel. downhill: the bearing
        // of its downhill side. The four are empty over water and while the ray down finds no ground.
        // legs, legsDown: how many landing legs, and how many of them stand ready. limit in m/s: the touchdown speed the legs
        // that are down take, without one the lowest part. tip in degrees: how far the vessel leans on its feet before it
        // falls over, empty without three legs down. siteRight, siteAhead in m: the target that stands on the ground of this
        // body, from the vessel along right and ahead. Empty without one.
        // gridRange in m: the range the slope grid was made for, and it reaches that far from its centre to each side.
        // gridEast, gridNorth in m: the grid's centre from the vessel. cells: 13 x 13 characters, the rows from south to north
        // and west to east in a row, each the slope of one cell in whole degrees as 0-9 and then a-z, z = 35 or more.
        // The four are empty without a grid.
        void ReadLand()
        {
            // Its own try/catch, for the reason ReadAscent has one: a fault in here must not take the other keys down.
            try
            {
                CelestialBody here = vessel.mainBody;
                Transform control = vessel.ReferenceTransform;
                if (here == null || control == null)
                {
                    KfdKeys.Store(KfdKeys.Group.Land, null);
                    return;
                }
                for (int i = 0; i < landFields.Length; i++) landFields[i] = "";

                Vector3d com = vessel.CoMD;
                double radius = (com - here.position).magnitude;      // m, the mass centre from the body's centre
                Vector3d up = (com - here.position) / radius;
                // North and east as in ReadAim.
                Vector3d north = Vector3d.Exclude(up, here.transform.up).normalized;
                Vector3d east = Vector3d.Cross(up, north);
                // Right x up lies along the control part's forward axis, flat on the ground. ui/touchdown.js takes that as
                // the way the vessel goes when it pitches down.
                Vector3d right = Vector3d.Exclude(up, control.right);
                bool hasFrame = right.sqrMagnitude > FLAT_MIN;
                right = right.normalized;
                Vector3d ahead = Vector3d.Cross(right, up);

                landFields[1] = Fixed(here.gravParameter / (radius * radius), 3);
                // The local up in the control part's own axes: x to its right, y along the nose, z forward.
                Vector3 upSeen = control.InverseTransformDirection(up);
                landFields[7] = Fixed(Degrees(Math.Atan2(upSeen.x, upSeen.y)), 2);
                landFields[8] = Fixed(Degrees(Math.Atan2(upSeen.z, upSeen.y)), 2);
                if (hasFrame) WriteLandMotion(here, right, ahead, north, east);

                double altitude = radius - here.Radius;     // m, the mass centre over sea level
                Vector3d normal;
                double groundUnder = GroundUnder(here, com, up, altitude, out normal);
                WriteGroundSlope(control, normal, up, north, east);

                int legCount;
                int down;
                double limit;
                double feetUnder = FeetUnder(com, up, control, out legCount, out down, out limit);
                // No ground gives a height that is not a number, and Fixed makes that an empty field.
                double height = groundUnder - feetUnder;
                landFields[0] = Fixed(height, 1);
                landFields[13] = legCount.ToString(CultureInfo.InvariantCulture);
                landFields[14] = down.ToString(CultureInfo.InvariantCulture);
                landFields[15] = Fixed(limit, 1);
                landFields[16] = Fixed(legTip, 1);
                if (hasFrame) WriteSite(here, com, right, ahead);

                FollowGrid(here, height, radius - groundUnder);
                if (gridCells != null)
                {
                    double gridEast;
                    double gridNorth;
                    GridFromVessel(out gridEast, out gridNorth);
                    landFields[19] = Fixed(gridMade.range, 0);
                    landFields[20] = Fixed(gridEast, 1);
                    landFields[21] = Fixed(gridNorth, 1);
                    landFields[22] = gridCells;
                }
                KfdKeys.Store(KfdKeys.Group.Land, string.Join(";", landFields));
            }
            catch (Exception fault)
            {
                KfdKeys.Store(KfdKeys.Group.Land, null);
                LogOnce(ref saidLandFault, "the LAND numbers failed", fault);
            }
        }

        // Nobody asks for kfdp.land: no data, no grid in the making, and no speed to take a change from at the next ask.
        void SleepLand()
        {
            KfdKeys.Store(KfdKeys.Group.Land, null);
            gridRow = -1;
            gridCells = null;
            landSpeedAt = double.NaN;
        }

        // Fills landFields 2 to 6: the bearing of ahead, then the speed and the acceleration over the ground along right and ahead.
        void WriteLandMotion(CelestialBody here, Vector3d right, Vector3d ahead, Vector3d north, Vector3d east)
        {
            landFields[2] = Fixed(Bearing(ahead, north, east), 1);

            Vector3d speed = vessel.srf_velocity;
            landFields[3] = Fixed(Vector3d.Dot(speed, right), 2);
            landFields[4] = Fixed(Vector3d.Dot(speed, ahead), 2);

            // The speed in the body's own axes, which turn with the ground: its change between two sums is the acceleration
            // over the ground, whatever the game's world axes do meanwhile.
            Vector3d speedSeen = here.bodyTransform.InverseTransformDirection(speed);
            double now = Planetarium.GetUniversalTime();
            double gap = now - landSpeedAt;
            if (landSpeedBody == here && gap > GAIN_GAP_MIN_S && gap < GAIN_GAP_MAX_S)
            {
                Vector3d gain = here.bodyTransform.TransformDirection((speedSeen - landSpeed) / gap);
                landFields[5] = Fixed(Vector3d.Dot(gain, right), 3);
                landFields[6] = Fixed(Vector3d.Dot(gain, ahead), 3);
            }
            landSpeed = speedSeen;
            landSpeedBody = here;
            landSpeedAt = now;
        }

        // How far the ground lies under the mass centre, in m. NaN at a body without ground. normal: the ground's normal,
        // zero where there is none to read: no ray hit, or water.
        double GroundUnder(CelestialBody here, Vector3d com, Vector3d up, double altitude, out Vector3d normal)
        {
            normal = Vector3d.zero;
            double under = double.NaN;
            RaycastHit hit;
            float reach = (float)(Math.Max(altitude, 0.0) + GROUND_RAY_PAST_SEA_M);
            // A ray of the plugin's own: Vessel.heightFromTerrain holds the height over the sea whenever the game's ray finds
            // nothing, so it cannot tell a hit from a miss. Read in Assembly-CSharp.dll (Vessel.UpdatePosVel).
            if (Physics.Raycast((Vector3)com, (Vector3)(-up), out hit, reach, GROUND_LAYERS, QueryTriggerInteraction.Ignore))
            {
                under = hit.distance;
                normal = hit.normal;
            }
            else if (here.pqsController != null)
            {
                // No collider that far down, or none loaded yet: the body's own terrain height at this place.
                under = altitude - here.TerrainAltitude(vessel.latitude, vessel.longitude, !here.ocean);
            }
            // Over a sea the water comes first, and it has no slope.
            if (here.ocean && altitude < under)
            {
                under = altitude;
                normal = Vector3d.zero;
            }
            return under;
        }

        // Fills landFields 9 to 12 from the ground's normal: its lean as the vessel sees it, the slope and the downhill side.
        void WriteGroundSlope(Transform control, Vector3d normal, Vector3d up, Vector3d north, Vector3d east)
        {
            if (!(normal.sqrMagnitude > 0.0)) return;

            Vector3 seen = control.InverseTransformDirection(normal);
            landFields[9] = Fixed(Degrees(Math.Atan2(seen.x, seen.y)), 2);
            landFields[10] = Fixed(Degrees(Math.Atan2(seen.z, seen.y)), 2);
            // Clamped, as in WriteAim: rounding can push a dot product a hair past 1.
            double slope = Degrees(Math.Acos(Math.Max(-1.0, Math.Min(1.0, Vector3d.Dot(normal.normalized, up)))));
            landFields[11] = Fixed(slope, 1);
            // A normal leans to the downhill side. Level ground has none.
            Vector3d lean = Vector3d.Exclude(up, normal);
            if (lean.sqrMagnitude > FLAT_MIN) landFields[12] = Fixed(Bearing(lean, north, east), 1);
        }

        // How far the lowest foot hangs under the mass centre, in m, and without a leg down the lowest part. Counts the legs,
        // and gives the touchdown speed in m/s that the legs that are down take, or that part.
        double FeetUnder(Vector3d com, Vector3d up, Transform control, out int legCount, out int down, out double limit)
        {
            legCount = 0;
            down = 0;
            double under = double.NegativeInfinity;
            // One number that changes when another set of legs is down, as SumProp keeps one for the ignited engines.
            int mark = 0;
            for (int i = 0; i < legs.Count; i++)
            {
                ModuleWheelBase leg = legs[i];
                if (IsGone(leg)) continue;
                legCount++;
                if (!IsDown(i)) continue;
                down++;
                mark = unchecked(mark * 31 + i + 1);
                // The game takes a leg's lowest point as its wheel less the radius (ModuleWheelBase.OnPutToGround).
                under = Math.Max(under, Vector3d.Dot(com - FootOf(leg), up) + leg.radius);
            }
            // What the legs take and where they tip changes with the part list and with the legs that are down, not between.
            if (legsAreOld || mark != legMark)
            {
                legsAreOld = false;
                legMark = mark;
                ReadLegLimits(com, control);
            }
            limit = legLimit;
            if (down > 0) return under;

            // No leg down: the part whose own place is lowest. Its shape is not looked at.
            List<Part> parts = vessel.parts;
            for (int i = 0; parts != null && i < parts.Count; i++)
            {
                if (parts[i] == null) continue;
                double depth = Vector3d.Dot(com - parts[i].transform.position, up);
                if (depth > under)
                {
                    under = depth;
                    limit = parts[i].crashTolerance;
                }
            }
            return under;
        }

        // True for a leg that stands ready. A leg without a deployment module is built fixed.
        bool IsDown(int at)
        {
            ModuleWheelDeployment mover = legMovers[at];
            return mover == null || mover.stateString == LEG_DOWN;
        }

        // The middle of a leg's wheel, which on a leg is its foot.
        static Vector3 FootOf(ModuleWheelBase leg)
        {
            // wheelTransform is the one the part's config names, and a config may name none.
            Transform foot = leg.wheelTransform != null ? leg.wheelTransform : leg.wheelColliderHost;
            return foot != null ? foot.position : leg.part.transform.position;
        }

        // Reads legLimit and legTip from the legs that are down.
        void ReadLegLimits(Vector3d com, Transform control)
        {
            legLimit = double.NaN;
            legTip = double.NaN;
            feet.Clear();
            for (int i = 0; i < legs.Count; i++)
            {
                ModuleWheelBase leg = legs[i];
                if (leg == null || leg.part == null || leg.vessel != vessel || !IsDown(i)) continue;

                // A part blows up at crashTolerance. A leg also breaks at impactDamageVelocity along the ground's normal, where the
                // game has that check on (read in Assembly-CSharp.dll). UNVERIFIED: that no leg breaks slower. Land hard and see.
                double takes = leg.part.crashTolerance;
                ModuleWheelDamage damage = legDamage[i];
                if (damage != null && damage.IsImpactDamageEnable && damage.impactDamageVelocity < takes) takes = damage.impactDamageVelocity;
                // !(a >= b): the first leg lands in here too, against the NaN.
                if (!(takes >= legLimit)) legLimit = takes;

                Vector3d foot = FootOf(leg) - com;
                double along = Vector3d.Dot(foot, control.up) - leg.radius;
                feet.Add(new Vector3d(Vector3d.Dot(foot, control.right), along, Vector3d.Dot(foot, control.forward)));
            }
            if (feet.Count >= 3) legTip = TipAngle();
        }

        // How far the vessel leans before it falls over, in degrees: atan(reach / height). height: the mass centre over the
        // feet, along the nose. reach: the shortest way from under the mass centre to the edge of the area the feet span.
        double TipAngle()
        {
            double height = 0;
            for (int i = 0; i < feet.Count; i++) height -= feet[i].y / feet.Count;
            // A mass centre under its feet hangs and cannot fall over.
            if (!(height > 0.0)) return 90.0;

            double reach = double.PositiveInfinity;
            for (int a = 0; a < feet.Count; a++)
            {
                for (int b = a + 1; b < feet.Count; b++)
                {
                    double alongX = feet[b].x - feet[a].x;
                    double alongZ = feet[b].z - feet[a].z;
                    double length = Math.Sqrt(alongX * alongX + alongZ * alongZ);
                    if (!(length > FEET_APART_MIN_M)) continue;

                    // How far the other feet stand off the line through these two, in m: plus on one side, minus on the other.
                    double most = 0;
                    double least = 0;
                    for (int c = 0; c < feet.Count; c++)
                    {
                        double off = (alongX * (feet[c].z - feet[a].z) - alongZ * (feet[c].x - feet[a].x)) / length;
                        most = Math.Max(most, off);
                        least = Math.Min(least, off);
                    }
                    // Feet on both sides: the line runs through the area and is no edge of it.
                    if (most > FEET_APART_MIN_M && least < -FEET_APART_MIN_M) continue;
                    // Every foot on one line: nothing to stand on.
                    if (most <= FEET_APART_MIN_M && least >= -FEET_APART_MIN_M) return 0.0;

                    // The mass centre is the origin. Its distance from the edge, plus on the side the feet stand on.
                    double inside = (alongZ * feet[a].x - alongX * feet[a].z) / length;
                    if (most <= FEET_APART_MIN_M) inside = -inside;
                    reach = Math.Min(reach, inside);
                }
            }
            // A mass centre outside the area falls over as it stands.
            if (!(reach > 0.0) || double.IsInfinity(reach)) return 0.0;
            return Degrees(Math.Atan2(reach, height));
        }

        // Fills landFields 17 and 18: the target that stands on the ground of this body, from the vessel along right and ahead in m.
        void WriteSite(CelestialBody here, Vector3d com, Vector3d right, Vector3d ahead)
        {
            ITargetable target = FlightGlobals.fetch.VesselTarget;
            // A docking port answers with the vessel it sits on, a body with null, as in ReadRndz.
            Vessel there = target != null ? target.GetVessel() : null;
            if (there == null || there == vessel || there.mainBody != here) return;
            // A flag is a vessel that is LANDED.
            Vessel.Situations state = there.situation;
            if (state != Vessel.Situations.LANDED && state != Vessel.Situations.SPLASHED && state != Vessel.Situations.PRELAUNCH) return;

            // From where the target stands on the body, not from its parts: a target out of sight has none loaded.
            Vector3d site = here.GetWorldSurfacePosition(there.latitude, there.longitude, there.altitude) - com;
            landFields[17] = Fixed(Vector3d.Dot(site, right), 1);
            landFields[18] = Fixed(Vector3d.Dot(site, ahead), 1);
        }

        // Keeps the slope grid of kfdp.land: drops it where LAND shows none, and starts a new one when the range changed or the
        // vessel is more than one cell from the centre. The old grid stays in the text until the new one is whole.
        void FollowGrid(CelestialBody here, double height, double groundRadius)
        {
            double range = KfdKeys.LandRange();
            // !(a < b) and not (a >= b): a height that is not a number lands in here too.
            if (gridFailed || !(height < GRID_BELOW_M) || range > GRID_RANGE_MAX_M || here.pqsController == null)
            {
                gridRow = -1;
                gridCells = null;
                return;
            }
            // Another body's ground is no grid for this one.
            if (gridCells != null && gridMade.body != here) gridCells = null;
            if (gridRow >= 0 && gridMaking.body == here && gridMaking.range == range) return;

            if (gridCells != null && gridMade.range == range)
            {
                double east;
                double north;
                GridFromVessel(out east, out north);
                double cell = 2.0 * range / GRID_CELLS;
                if (east * east + north * north <= cell * cell) return;
            }

            gridMaking.body = here;
            gridMaking.lat = vessel.latitude;
            gridMaking.lon = vessel.longitude;
            gridMaking.radius = groundRadius;
            gridMaking.range = range;
            gridRow = 0;
            gridClock.Reset();
        }

        // Where the centre of the grid in kfdp.land lies from the vessel, in m to the east and to the north.
        void GridFromVessel(out double east, out double north)
        {
            north = (gridMade.lat - vessel.latitude) * Math.PI / 180.0 * gridMade.radius;
            // The game's longitude runs past 180 and below -180, so the difference is folded to the short way round.
            double lon = (gridMade.lon - vessel.longitude + 180.0) % 360.0;
            if (lon < 0) lon += 360.0;
            east = (lon - 180.0) * Math.PI / 180.0 * gridMade.radius * EastShrink(gridMade.lat);
        }

        // How much shorter a degree of longitude is than one of latitude, at that latitude in degrees.
        static double EastShrink(double lat)
        {
            return Math.Max(Math.Cos(lat * Math.PI / 180.0), EAST_SHRINK_MIN);
        }

        // Reads the next row of corner heights of the grid in the making, and finishes the grid after the last row.
        void ReadGridRow()
        {
            // Its own try/catch: a fault in a planet pack's terrain must not throw out of FixedUpdate on every step.
            try
            {
                gridClock.Start();
                double cell = 2.0 * gridMaking.range / GRID_CELLS;      // m
                double lat = gridMaking.lat + (gridRow * cell - gridMaking.range) / gridMaking.radius * 180.0 / Math.PI;
                double lonPerM = 180.0 / Math.PI / (gridMaking.radius * EastShrink(gridMaking.lat));
                // At a body with an ocean a height under sea level comes back as 0: the water, flat. As in GroundUnder.
                bool underSeaToo = !gridMaking.body.ocean;
                for (int col = 0; col <= GRID_CELLS; col++)
                {
                    double lon = gridMaking.lon + (col * cell - gridMaking.range) * lonPerM;
                    gridHeights[gridRow * (GRID_CELLS + 1) + col] = gridMaking.body.TerrainAltitude(lat, lon, underSeaToo);
                }
                gridClock.Stop();

                gridRow++;
                if (gridRow > GRID_CELLS) FinishGrid();
            }
            catch (Exception fault)
            {
                gridRow = -1;
                LogOnce(ref gridFailed, "the LAND slope grid failed", fault);
            }
        }

        // Turns the corner heights into the cells of kfdp.land and puts the new grid in the place of the old one.
        void FinishGrid()
        {
            gridRow = -1;
            double cell = 2.0 * gridMaking.range / GRID_CELLS;      // m
            gridText.Length = 0;
            for (int row = 0; row < GRID_CELLS; row++)
            {
                for (int col = 0; col < GRID_CELLS; col++)
                {
                    int at = row * (GRID_CELLS + 1) + col;
                    double southWest = gridHeights[at];
                    double southEast = gridHeights[at + 1];
                    double northWest = gridHeights[at + GRID_CELLS + 1];
                    double northEast = gridHeights[at + GRID_CELLS + 2];
                    // The rise per m to the east and to the north, each the mean of the cell's two edges that run that way.
                    double east = (southEast - southWest + northEast - northWest) / (2.0 * cell);
                    double north = (northWest - southWest + northEast - southEast) / (2.0 * cell);
                    double slope = Degrees(Math.Atan(Math.Sqrt(east * east + north * north)));
                    // !(a < b): a slope that is not a number goes out as the steepest, not as level ground.
                    int whole = !(slope < GRID_SLOPE_MAX) ? GRID_SLOPE_MAX : (int)Math.Round(slope);
                    gridText.Append((char)(whole < 10 ? '0' + whole : 'a' + whole - 10));
                }
            }
            gridCells = gridText.ToString();
            gridMade = gridMaking;

            // Once per flight: what the terrain heights of one grid cost the game.
            if (!saidGridCost)
            {
                saidGridCost = true;
                Debug.Log("[KFD] first slope grid: " + gridHeights.Length + " terrain heights in " +
                    gridClock.Elapsed.TotalMilliseconds.ToString("F2", CultureInfo.InvariantCulture) + " ms, range " +
                    gridMade.range.ToString("F0", CultureInfo.InvariantCulture) + " m at " + gridMade.body.bodyName);
            }
        }

        // A number for a field of kfdp.land with 0 to 3 decimals: every digit, as Plain() writes them, would make the text
        // three times as long. Not a number comes out as an empty field: no data.
        static string Fixed(double number, int decimals)
        {
            return IsBad(number) ? "" : number.ToString(DECIMALS[decimals], CultureInfo.InvariantCulture);
        }

        static readonly string[] DECIMALS = { "F0", "F1", "F2", "F3" };
    }
}
