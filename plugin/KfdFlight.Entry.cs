// The group Entry of KfdFlight: how the vessel moves round its body, its chutes, where it came into the air, and what a fall
// through the air does to it (its drag, and what heats each part that stands in the flow), as kfdp.entry and kfdp.entry.table
// for the ENTRY window. And its actions: kfdp.entry.chutes arms, disarms or opens the chutes, kfdp.entry.judge picks the vessel.

using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using UnityEngine;

namespace KerbalFlightDirector
{
    public partial class KfdFlight
    {
        // The vessel's drag is read at these Mach numbers, and what the heat needs of a part at the three HEAT_AT names.
        static readonly float[] ENTRY_MACHS = { 0.3f, 0.7f, 0.9f, 1.05f, 1.3f, 2f, 3f, 5f, 8f, 12f, 25f };
        static readonly int[] HEAT_AT = { 5, 7, 9 };
        const int HEAT_SAMPLES = 3;
        // The game's drag curve by density x speed is read at these values, kg/m2/s: its own keys and a few between them.
        static readonly float[] REYNOLDS_AT =
        {
            0f, 0.0001f, 0.001f, 0.01f, 0.03f, 0.1f, 0.3f, 1f, 10f, 50f, 100f, 125f, 150f, 175f, 200f, 300f, 500f, 1000f, 10000f,
        };
        // The table names this many parts at the most: the ones the flow heats hardest against what they take.
        const int ENTRY_PARTS_MOST = 32;
        // A whole table is made again this long after the last one, s: a panel that folds or a bay that opens fires no event.
        const float ENTRY_TABLE_EVERY_S = 10f;
        // After a part change under a table the first measure waits this long, s: the game redoes the faces a neighbour
        // covers in a physics step of its own (FlightIntegrator.DragCubeSetupAndPartAeroStats, read in Assembly-CSharp.dll).
        const float ENTRY_SETTLE_S = 0.5f;
        // The shock leaves a part that is blunter than this angle, rad, times a term of the Mach number. The game's own number,
        // from FlightIntegrator.UpdateOcclusionConvection (read in Assembly-CSharp.dll), as is the next.
        const double DETACH_ANGLE = 0.7957;
        // Under this share of full the flow no longer reaches a part.
        const double FLOW_LEAST = 0.001;
        // Under this speed along the ground, m/s, the vessel falls straight down, and any flat direction serves as "along".
        const double FLAT_SPEED_MIN = 0.01;
        // An ablator stays in the table whatever the flow does to it: this is added to its place in the order.
        const double SHIELD_FIRST = 1e6;
        // The table can be made for the vessel as after this many of the separations still to come.
        const int ENTRY_SEPS_MOST = 2;
        // The faces of a drag cube in the order of DragCube.DragFace, as DragCubeList.GetFaceDirection has them.
        const int FACES = 6;
        static readonly Vector3[] CUBE_FACES = { Vector3.right, Vector3.left, Vector3.up, Vector3.down, Vector3.forward, Vector3.back };
        // The two drag cubes of a part with a shroud, as ModuleJettison.SetFairingDragCube names them.
        const string CUBE_WITH_SHROUD = "Fairing";
        const string CUBE_BARE = "Clean";

        // One part the game has drag cubes for, and what the last measure found of it with the vessel's nose held retrograde.
        class EntryPart
        {
            public Part part;
            // The part's name in the game, without the marks the table splits on.
            public string title;
            // The game's own measure of a part against a flow, on a thermal record made for it here.
            public OcclusionData shadow;
            // null = the part loses no ablator.
            public PartResource ablative;
            public ModuleAblator ablator;
            // kJ a unit of ablator takes out of the skin.
            public double lossHeat;
            // False: shielded from the airstream at the last measure.
            public bool inFlow;
            // Per heat sample: the area the flow meets in m2, the drag coefficient, and the share of area, of shock
            // temperature and of heat transfer the parts in front leave it.
            public readonly double[] exposed = new double[HEAT_SAMPLES];
            public readonly double[] dragCoeff = new double[HEAT_SAMPLES];
            public readonly double[] areaShare = new double[HEAT_SAMPLES];
            public readonly double[] tempShare = new double[HEAT_SAMPLES];
            public readonly double[] coeffShare = new double[HEAT_SAMPLES];
            // Its place in the order of the table: higher is named first.
            public double risk;
            // False: the part leaves before the vessel the table is made for.
            public bool stays = true;
            // True: the part has an engine in it.
            public bool engine;
            public List<ModuleJettison> shrouds;
            // null = no module that changes how the part's skin passes heat on.
            public ModuleAblator shield;
            // What the table says of the part: its free area in m2, the thermal mass of its skin and of the rest in kJ/K,
            // and its conductivity times its skin-to-core multiplier.
            public double area;
            public double skinMass;
            public double coreMass;
            public double conduct;
            // Per face of its drag cubes, for a vessel without the parts that leave: the area in m2, what the neighbours
            // leave free of it, the drag coefficient of the whole face and of what is free, and the depth in m.
            public readonly float[] faceArea = new float[FACES];
            public readonly float[] faceFree = new float[FACES];
            public readonly float[] faceDragWhole = new float[FACES];
            public readonly float[] faceDrag = new float[FACES];
            public readonly float[] faceDepth = new float[FACES];
        }

        static readonly Comparison<EntryPart> byReach = (a, b) => a.shadow.maximumDot.CompareTo(b.shadow.maximumDot);
        static readonly Comparison<EntryPart> byRisk = (a, b) => b.risk.CompareTo(a.risk);

        readonly List<EntryPart> entryParts = new List<EntryPart>();
        // Scratch of ShadeParts: the parts in the flow from back to front, and the shocks of the parts in front.
        readonly List<EntryPart> flowParts = new List<EntryPart>();
        readonly List<OcclusionCone> cones = new List<OcclusionCone>();
        // The parts the table in KfdKeys names, in its order. kfdp.entry gives their temperatures in the same order.
        List<EntryPart> tableParts = new List<EntryPart>();
        readonly List<ModuleParachute> chutes = new List<ModuleParachute>();
        // m2, one per ENTRY_MACHS: the drag areas of all parts in the flow, times the game's two drag multipliers.
        readonly double[] dragAreas = new double[ENTRY_MACHS.Length];
        DragCubeList.CubeData cubeScratch;
        readonly StringBuilder entryText = new StringBuilder();
        readonly StringBuilder tableBuilder = new StringBuilder();
        bool entryIsOld = true;     // re-read the parts before the next measure
        int tableStep;              // the Mach number the next sum measures. ENTRY_MACHS.Length = the table is whole
        float nextTableAt;          // game time, s
        float measureFrom;          // game time, s: no table is started before it
        // Counts on from flight to flight: a page that stays open never meets an old number on a new table.
        static int tableId;
        string tableText;           // the table without its number. null = none made for this vessel at this body
        CelestialBody tableBody;
        int partsInLog = -1;

        // The vessel a table is wanted for: 0 = as it is, 1 and 2 = as after that many of the separations still to come.
        int judging;
        int partsAtPick;            // the vessel's part count when that was asked: with another count the pick is over
        int making;                 // the same for the table that is being measured
        int tableJudged;            // and for the table in KfdKeys
        double makingMass;          // t, of the vessel the table is for. Only for a vessel after a separation
        double tableMass;
        string makingLead = "";     // the name of the part that leads its fall
        string tableLead = "";
        bool makingLeadEngine;      // that part has an engine in it
        bool tableLeadEngine;
        // The stages still to come whose decouplers take parts off the piece the player stays with, the next one first.
        readonly int[] sepStages = new int[ENTRY_SEPS_MOST];
        int sepsToCome;
        readonly List<ModuleDecouplerBase> decouplers = new List<ModuleDecouplerBase>();
        readonly List<int> stagesToCome = new List<int>();
        // Scratch of FillPiece: the parts of the piece, those whose neighbours are still to look at, and the links that
        // are cut, two parts for each.
        readonly HashSet<Part> piece = new HashSet<Part>();
        readonly List<Part> walk = new List<Part>();
        readonly List<Part> cuts = new List<Part>();
        readonly Dictionary<Part, EntryPart> entryOf = new Dictionary<Part, EntryPart>();
        // Scratch of WriteChutes for WriteJudged, per kind: the stowed or armed chute that is safe last, and up to which
        // temperature of the flow it is, K. null = none stowed or armed.
        readonly ModuleParachute[] chuteLast = new ModuleParachute[2];
        readonly double[] chuteSafeK = new double[2];

        // Whether the vessel was above the air at the last sum. null = not looked at yet, so the next sum sees no crossing.
        bool? wasAboveAir;
        // True from the sum that saw the vessel come down into the air until it is out of it again or on the ground.
        bool cameIn;
        double entryLat;            // degrees, where it came in
        double entryLon;
        double entryUt;             // s of game time
        double entrySpeed;          // m/s, orbital
        double entryAngle;          // degrees above the horizon, so below 0 on the way down
        // Scratch of ReadEntry: the three axes every direction of kfdp.entry is given in, and the name of the target.
        Vector3d axisUp;
        Vector3d axisAlong;
        Vector3d axisAcross;
        string siteName = "";
        bool saidEntryFault;

        // Keeps where and how the vessel came into the air. Asked for or not: ENTRY opened in mid-air still shows the entry.
        // One comparison per sum while nothing is crossed.
        void FollowEntry()
        {
            CelestialBody here = vessel.mainBody;
            bool above = here == null || !here.atmosphere || vessel.altitude >= here.atmosphereDepth;
            if (above || vessel.LandedOrSplashed)
            {
                cameIn = false;
            }
            else if (wasAboveAir == true)
            {
                Vector3d up = (vessel.CoMD - here.position).normalized;
                Vector3d velocity = vessel.obt_velocity;
                cameIn = true;
                entryLat = vessel.latitude;
                entryLon = vessel.longitude;
                entryUt = Planetarium.GetUniversalTime();
                entrySpeed = velocity.magnitude;
                double sine = entrySpeed > 0.0 ? Vector3d.Dot(velocity, up) / entrySpeed : 0.0;
                entryAngle = Degrees(Math.Asin(Math.Max(-1.0, Math.Min(1.0, sine))));
            }
            wasAboveAir = above;
        }

        // Another vessel: its entry was not seen, and the table is the old vessel's.
        void ForgetEntry()
        {
            wasAboveAir = null;
            cameIn = false;
            entryIsOld = true;
            ForgetEntryTable();
        }

        void ForgetEntryTable()
        {
            tableText = null;
            tableBody = null;
            tableParts.Clear();
            tableStep = 0;
            tableJudged = 0;
            tableLead = "";
            tableLeadEngine = false;
            partsInLog = -1;
            KfdKeys.StoreEntryTable(null);
        }

        // Nobody asks for kfdp.entry: no data, and nothing kept of the parts.
        void SleepEntry()
        {
            KfdKeys.Store(KfdKeys.Group.Entry, null);
            judging = 0;
            if (entryIsOld && tableText == null) return;
            entryParts.Clear();
            entryOf.Clear();
            decouplers.Clear();
            chutes.Clear();
            entryIsOld = true;
            ForgetEntryTable();
        }

        // The numbers for the ENTRY window, stored in KfdKeys as the one text of kfdp.entry:
        // table;radius;climb;along;spinUp;spinAlong;spinAcross;mass;drogue;drogueSafe;main;mainSafe;since;entrySpeed;entryAngle;
        // siteUp;siteAlong;siteAcross;parts;site;seps;judged;judgedMass;lead;chuteLimits;leadEngine. The same order is in
        // ui/packs.js.
        // An empty field = no data.
        // table: the number at the head of kfdp.entry.table as it stands, empty while none is made.
        // radius in m: the mass centre from the body's centre. climb, along in m/s: the orbital velocity, up and along the
        // ground. mass in t. spinUp, spinAlong, spinAcross in rad/s: the body's turn, in the axes up, along (the flat part of
        // the velocity) and across (up x along). Every direction in this pack is given in those three axes.
        // drogue, main: 0 = none left to open, 1 = stowed, 2 = armed, 3 = open. drogueSafe, mainSafe: the game's verdict on
        // those stowed or armed, the worst of them: 0 = safe, 1 = risky, 2 = unsafe. Empty with none stowed or armed.
        // since in rad: how far round the body's centre the vessel is from where it came into the air. entrySpeed in m/s and
        // entryAngle in degrees above the horizon: its orbital velocity there. Empty when it was not seen coming in.
        // siteUp, siteAlong, siteAcross: the direction from the body's centre to the target that stands on its ground, length
        // 1. site: its name. Empty without one.
        // parts: skin:core:ablator for every part of the table, in its order, a comma between two: its two temperatures in
        // K, and the ablator it holds in units, empty on a part that loses none. A part that is gone leaves an empty entry.
        // seps: the separations still to come that the table can be made for, ENTRY_SEPS_MOST at the most. judged: the vessel
        // the table that stands is for, 0 = as it is, 1 or 2 = as after that many of them. judgedMass in t: that vessel's
        // mass, empty for the vessel as it is. lead: the name of the part that leads its fall.
        // chuteLimits: safe:base:power:scale:fade for the drogues, a comma, the same for the mains, an empty entry with none
        // stowed or armed. safe in K: up to this temperature of the flow the game calls that kind safe. The other four:
        // machHeatMultBase, machHeatMultPow, machHeatMultScalar and machHeatDensityFadeoutMult of ModuleParachute.
        // leadEngine: 1 = the part that leads the fall has an engine in it, 0 = it has none. Empty while no table stands.
        void ReadEntry()
        {
            // Its own try/catch, for the reason ReadAscent has one.
            try
            {
                CelestialBody here = vessel.mainBody;
                if (here == null)
                {
                    KfdKeys.Store(KfdKeys.Group.Entry, null);
                    return;
                }
                // The air and the heat multipliers in the table are the body's.
                if (here != tableBody)
                {
                    ForgetEntryTable();
                    tableBody = here;
                }
                if (entryIsOld) ReadEntryParts();
                if (!entryIsOld) StepEntryTable(here);

                StringBuilder text = entryText;
                text.Length = 0;
                if (tableText != null) text.Append(tableId.ToString(CultureInfo.InvariantCulture));
                WriteMotion(text, here);
                WriteChutes(text);
                WriteCameIn(text, here);
                WriteSiteOnGround(text, here);
                WriteParts(text);
                WriteJudged(text);
                KfdKeys.Store(KfdKeys.Group.Entry, text.ToString());
            }
            catch (Exception fault)
            {
                KfdKeys.Store(KfdKeys.Group.Entry, null);
                LogOnce(ref saidEntryFault, "the ENTRY numbers failed", fault);
            }
        }

        // Fields 2 to 8 of kfdp.entry: where the vessel is and how it moves, and the body's turn. Sets the three axes.
        void WriteMotion(StringBuilder text, CelestialBody here)
        {
            Vector3d from = vessel.CoMD - here.position;
            double radius = from.magnitude;
            axisUp = from / radius;
            Vector3d velocity = vessel.obt_velocity;
            double climb = Vector3d.Dot(velocity, axisUp);
            Vector3d flat = velocity - axisUp * climb;
            double along = flat.magnitude;
            Vector3d spin = here.angularVelocity;
            if (along > FLAT_SPEED_MIN)
            {
                axisAlong = flat / along;
            }
            else
            {
                // East, or at a pole any flat direction.
                axisAlong = Vector3d.Cross(spin, axisUp);
                Vector3d aside = Math.Abs(axisUp.x) < 0.9 ? Vector3d.right : Vector3d.up;
                if (axisAlong.sqrMagnitude < 1e-20) axisAlong = Vector3d.Cross(axisUp, aside);
                axisAlong = axisAlong.normalized;
                along = 0.0;
            }
            axisAcross = Vector3d.Cross(axisUp, axisAlong);

            text.Append(';').Append(Fixed(radius, 1));
            text.Append(';').Append(Fixed(climb, 2));
            text.Append(';').Append(Fixed(along, 2));
            text.Append(';').Append(Digits(Vector3d.Dot(spin, axisUp)));
            text.Append(';').Append(Digits(Vector3d.Dot(spin, axisAlong)));
            text.Append(';').Append(Digits(Vector3d.Dot(spin, axisAcross)));
            text.Append(';').Append(Fixed(vessel.totalMass, 3));
        }

        // Fields 13 to 15 of kfdp.entry: how far the vessel is from where it came into the air, and how it came in.
        void WriteCameIn(StringBuilder text, CelestialBody here)
        {
            if (!cameIn)
            {
                text.Append(";;;");
                return;
            }
            // A place on the ground goes round with the body at spin x place, as CelestialBody.getRFrmVel has it (read in
            // Assembly-CSharp.dll). Turned back by the time since, it is where the vessel came in.
            Vector3d there = here.GetWorldSurfacePosition(entryLat, entryLon, 0.0) - here.position;
            Vector3d spin = here.angularVelocity;
            double rate = spin.magnitude;
            if (rate > 0.0) there = Turned(there, spin / rate, -rate * (Planetarium.GetUniversalTime() - entryUt));
            double cosine = Vector3d.Dot(there.normalized, axisUp);
            text.Append(';').Append(Digits(Math.Acos(Math.Max(-1.0, Math.Min(1.0, cosine)))));
            text.Append(';').Append(Fixed(entrySpeed, 1)).Append(';').Append(Fixed(entryAngle, 3));
        }

        // Fields 16 to 18 of kfdp.entry: the target that stands on the ground of this body, as ReadLand takes its site.
        // Keeps its name for WriteParts.
        void WriteSiteOnGround(StringBuilder text, CelestialBody here)
        {
            siteName = "";
            ITargetable target = FlightGlobals.fetch.VesselTarget;
            // A docking port answers with the vessel it sits on, a body with null, as in ReadRndz.
            Vessel there = target != null ? target.GetVessel() : null;
            bool stands = there != null && there != vessel && there.mainBody == here &&
                (there.situation == Vessel.Situations.LANDED || there.situation == Vessel.Situations.SPLASHED ||
                there.situation == Vessel.Situations.PRELAUNCH);
            if (!stands)
            {
                text.Append(";;;");
                return;
            }
            Vector3d site = (here.GetWorldSurfacePosition(there.latitude, there.longitude, there.altitude) - here.position).normalized;
            text.Append(';').Append(Digits(Vector3d.Dot(site, axisUp)));
            text.Append(';').Append(Digits(Vector3d.Dot(site, axisAlong)));
            text.Append(';').Append(Digits(Vector3d.Dot(site, axisAcross)));
            siteName = PackSafe(there.vesselName ?? "");
        }

        // Fields 9 to 12 of kfdp.entry: each kind of chute, and the game's verdict on it.
        void WriteChutes(StringBuilder text)
        {
            for (int kind = 0; kind < 2; kind++)
            {
                bool drogues = kind == 0;
                int stowed = 0;
                int armed = 0;
                int open = 0;
                int worst = -1;
                chuteLast[kind] = null;
                for (int i = 0; i < chutes.Count; i++)
                {
                    ModuleParachute chute = chutes[i];
                    if (chute == null || chute.vessel != vessel)
                    {
                        entryIsOld = true;
                        continue;
                    }
                    if (IsDrogue(chute) != drogues) continue;

                    ModuleParachute.deploymentStates state = chute.deploymentState;
                    if (state == ModuleParachute.deploymentStates.SEMIDEPLOYED) open++;
                    if (state == ModuleParachute.deploymentStates.DEPLOYED) open++;
                    if (state != ModuleParachute.deploymentStates.STOWED && state != ModuleParachute.deploymentStates.ACTIVE) continue;
                    if (state == ModuleParachute.deploymentStates.ACTIVE) armed++;
                    else stowed++;
                    // NONE is what the game says in no air, where a chute that opens is cut (read in Assembly-CSharp.dll).
                    ModuleParachute.deploymentSafeStates verdict = chute.deploymentSafeState;
                    if (verdict == ModuleParachute.deploymentSafeStates.NONE) verdict = ModuleParachute.deploymentSafeStates.UNSAFE;
                    worst = Math.Max(worst, (int)verdict);
                    // Safe while the flow is no hotter than this (ModuleParachute, read in Assembly-CSharp.dll).
                    double safeK = chute.chuteMaxTemp * chute.safeMult;
                    if (chuteLast[kind] != null && safeK >= chuteSafeK[kind]) continue;
                    chuteLast[kind] = chute;
                    chuteSafeK[kind] = safeK;
                }
                int now = armed > 0 ? 2 : stowed > 0 ? 1 : open > 0 ? 3 : 0;
                text.Append(';').Append(now.ToString(CultureInfo.InvariantCulture));
                text.Append(';');
                if (worst >= 0) text.Append(worst.ToString(CultureInfo.InvariantCulture));
            }
        }

        // A drogue is told by the name of its part type: the module has no mark for it, and its numbers are the player's to
        // change. UNVERIFIED: the two stock drogues are parachuteDrogue and radialDrogue (remembered, not read in the part files).
        static bool IsDrogue(ModuleParachute chute)
        {
            AvailablePart type = chute.part != null ? chute.part.partInfo : null;
            return type != null && type.name != null && type.name.IndexOf("drogue", StringComparison.OrdinalIgnoreCase) >= 0;
        }

        // Fields 19 and 20 of kfdp.entry: the parts of the table as they are now, and the name of the target.
        void WriteParts(StringBuilder text)
        {
            text.Append(';');
            for (int i = 0; i < tableParts.Count; i++)
            {
                if (i > 0) text.Append(',');
                EntryPart one = tableParts[i];
                Part part = one.part;
                if (part == null || part.vessel != vessel)
                {
                    // A new table is started for a part that is gone, once: the old one names the part until the new one
                    // is whole, and starting over at every sum would never let it get there.
                    if (tableStep >= ENTRY_MACHS.Length) entryIsOld = true;
                    continue;
                }
                text.Append(Fixed(part.skinTemperature, 0)).Append(':').Append(Fixed(part.temperature, 0)).Append(':');
                if (one.ablative != null) text.Append(Fixed(one.ablative.amount, 2));
            }
            text.Append(';').Append(siteName);
        }

        // Fields 21 to 26 of kfdp.entry: the separations to come, the vessel the table is for, what the chutes take, and
        // whether an engine leads the fall.
        void WriteJudged(StringBuilder text)
        {
            text.Append(';').Append(sepsToCome.ToString(CultureInfo.InvariantCulture));
            text.Append(';');
            if (tableText != null) text.Append(tableJudged.ToString(CultureInfo.InvariantCulture));
            text.Append(';');
            if (tableText != null && tableJudged > 0) text.Append(Fixed(tableMass, 3));
            text.Append(';');
            if (tableText != null) text.Append(tableLead);
            text.Append(';');
            for (int kind = 0; kind < 2; kind++)
            {
                if (kind > 0) text.Append(',');
                ModuleParachute chute = chuteLast[kind];
                if (chute == null) continue;
                text.Append(Fixed(chuteSafeK[kind], 0)).Append(':').Append(Digits(chute.machHeatMultBase));
                text.Append(':').Append(Digits(chute.machHeatMultPow)).Append(':').Append(Digits(chute.machHeatMultScalar));
                text.Append(':').Append(Digits(chute.machHeatDensityFadeoutMult));
            }
            text.Append(';');
            if (tableText != null) text.Append(tableLeadEngine ? '1' : '0');
        }

        // Walks every part once and keeps its chutes and its decouplers, and a record of each part the game has drag cubes
        // for. Then finds the separations still to come.
        void ReadEntryParts()
        {
            entryParts.Clear();
            entryOf.Clear();
            decouplers.Clear();
            chutes.Clear();
            List<Part> parts = vessel.parts;
            if (parts == null) return;      // entryIsOld stays true: retry at the next sum

            for (int i = 0; i < parts.Count; i++)
            {
                Part part = parts[i];
                chutes.AddRange(part.FindModulesImplementing<ModuleParachute>());
                decouplers.AddRange(part.FindModulesImplementing<ModuleDecouplerBase>());
                // Without drag cubes the game works a part's drag out another way, which is not followed here.
                if (part.DragCubes == null || part.DragCubes.None || part.partTransform == null) continue;

                EntryPart one = new EntryPart();
                one.part = part;
                one.title = PackSafe(part.partInfo != null && part.partInfo.title != null ? part.partInfo.title : "Part");
                // A thermal record of its own: the game's part keeps the multipliers the game itself worked out.
                one.shadow = new PartThermalData(part).convectionData;
                one.shrouds = part.FindModulesImplementing<ModuleJettison>();
                one.engine = part.FindModuleImplementing<ModuleEngines>() != null;
                KeepAblator(one);
                entryParts.Add(one);
                entryOf[part] = one;
            }
            FindSeparations();
            // A vessel that lost or gained a part is another vessel: the pick was made for the old one.
            if (parts.Count != partsAtPick || judging > sepsToCome) judging = 0;
            entryIsOld = false;
            tableStep = 0;
            if (tableText != null) measureFrom = Time.time + ENTRY_SETTLE_S;
        }

        // Notes the ablator a part loses in the heat, where ModuleAblator would use it (read in Assembly-CSharp.dll).
        static void KeepAblator(EntryPart one)
        {
            ModuleAblator ablator = one.part.FindModuleImplementing<ModuleAblator>();
            if (ablator == null || !ablator.moduleIsEnabled) return;
            one.shield = ablator;
            if (!(ablator.lossExp < 0.0) || string.IsNullOrEmpty(ablator.ablativeResource)) return;

            PartResourceDefinition kind = PartResourceLibrary.Instance.GetDefinition(ablator.ablativeResource);
            PartResource held = one.part.Resources.Get(ablator.ablativeResource);
            if (kind == null || held == null) return;
            one.ablator = ablator;
            one.ablative = held;
            // The module takes pyrolysisLossFactor x the resource's heat capacity x its density out of the skin per unit lost.
            one.lossHeat = ablator.pyrolysisLossFactor * kind.specificHeatCapacity * kind.density;
        }

        // Finds the stages still to come whose decouplers take parts off the piece the player stays with: sepStages.
        void FindSeparations()
        {
            sepsToCome = 0;
            stagesToCome.Clear();
            for (int i = decouplers.Count - 1; i >= 0; i--)
            {
                ModuleDecouplerBase one = decouplers[i];
                // A decoupler fires with the stage of its part, and only while it is staged (read in Assembly-CSharp.dll).
                bool toCome = one.part != null && one.stagingEnabled && !one.isDecoupled && one.part.inverseStage < vessel.currentStage;
                if (!toCome) decouplers.RemoveAt(i);
                else if (!stagesToCome.Contains(one.part.inverseStage)) stagesToCome.Add(one.part.inverseStage);
            }
            Part control = vessel.GetReferenceTransformPart();
            if (control == null) return;

            // The stage with the highest number fires first.
            stagesToCome.Sort();
            int left = vessel.parts.Count;
            for (int i = stagesToCome.Count - 1; i >= 0 && sepsToCome < ENTRY_SEPS_MOST; i--)
            {
                int after = FillPiece(control, stagesToCome[i]);
                if (after >= left) continue;
                left = after;
                sepStages[sepsToCome++] = stagesToCome[i];
            }
        }

        // Fills piece with the parts that stay joined to a part once the decouplers of a stage and of every stage before
        // it have fired, and counts them. The game keeps the player with the piece of the control part (ModuleDecouple).
        int FillPiece(Part from, int stage)
        {
            cuts.Clear();
            for (int i = 0; i < decouplers.Count; i++)
            {
                if (decouplers[i].part.inverseStage >= stage) AddCuts(decouplers[i]);
            }
            piece.Clear();
            walk.Clear();
            piece.Add(from);
            walk.Add(from);
            while (walk.Count > 0)
            {
                Part part = walk[walk.Count - 1];
                walk.RemoveAt(walk.Count - 1);
                Join(part, part.parent);
                for (int i = 0; i < part.children.Count; i++) Join(part, part.children[i]);
            }
            return piece.Count;
        }

        // Takes a neighbour of a part into the piece, unless a decoupler cuts the link between the two.
        void Join(Part part, Part next)
        {
            if (next == null || piece.Contains(next)) return;
            for (int i = 0; i < cuts.Count; i += 2)
            {
                if ((cuts[i] == part && cuts[i + 1] == next) || (cuts[i] == next && cuts[i + 1] == part)) return;
            }
            piece.Add(next);
            walk.Add(next);
        }

        // The links a decoupler cuts when it fires: the one to the part on its node, or every link of its own part
        // (ModuleDecouple.OnDecouple and ModuleAnchoredDecoupler.OnDecouple, read in Assembly-CSharp.dll).
        void AddCuts(ModuleDecouplerBase one)
        {
            Part part = one.part;
            if (!one.isOmniDecoupler)
            {
                AttachNode node = one.explosiveNodeID == "srf" ? part.srfAttachNode : part.FindAttachNode(one.explosiveNodeID);
                if (node == null || node.attachedPart == null) return;
                cuts.Add(part);
                cuts.Add(node.attachedPart);
                return;
            }
            if (part.parent != null)
            {
                cuts.Add(part);
                cuts.Add(part.parent);
            }
            for (int i = 0; i < part.children.Count; i++)
            {
                cuts.Add(part);
                cuts.Add(part.children[i]);
            }
        }

        // Makes the table a Mach number at a time, so no sum walks the parts more than once, and stores it when it is whole.
        void StepEntryTable(CelestialBody here)
        {
            if (tableStep >= ENTRY_MACHS.Length)
            {
                if (Time.time >= nextTableAt) tableStep = 0;
                return;
            }
            // No measure without a control part. And with a part gone the walk is done again, and the table from its start.
            if (vessel.ReferenceTransform == null) return;
            if (tableStep == 0 && Time.time < measureFrom) return;
            if (tableStep == 0) StartTable();
            MeasureParts(tableStep);
            if (entryIsOld) return;
            tableStep++;
            if (tableStep < ENTRY_MACHS.Length) return;

            nextTableAt = Time.time + ENTRY_TABLE_EVERY_S;
            List<EntryPart> named = PartsToName();
            string text = EntryTableText(here, named);
            tableParts = named;
            tableJudged = making;
            tableMass = makingMass;
            tableLead = makingLead;
            tableLeadEngine = makingLeadEngine;
            // The same text keeps its number, and the page does not ask for it again.
            if (text == tableText) return;
            tableText = text;
            tableId++;
            KfdKeys.StoreEntryTable(tableId.ToString(CultureInfo.InvariantCulture) + ";" + text);
            if (named.Count != partsInLog)
            {
                partsInLog = named.Count;
                Debug.Log("[KFD] entry table made for " + vessel.vesselName + " at " + here.bodyName + ": " + named.Count +
                    " parts in the flow of " + entryParts.Count);
            }
        }

        // Before the first measure of a table: marks the parts of the vessel it is made for. For a vessel after a
        // separation it also works out the faces of every part that stays, and the mass of them all.
        void StartTable()
        {
            making = judging;
            Part control = making > 0 ? vessel.GetReferenceTransformPart() : null;
            if (making > sepsToCome || (making > 0 && control == null))
            {
                judging = 0;
                making = 0;
            }
            if (making > 0) FillPiece(control, sepStages[making - 1]);
            for (int i = 0; i < entryParts.Count; i++)
            {
                EntryPart one = entryParts[i];
                one.stays = making == 0 || (one.part != null && piece.Contains(one.part));
            }
            makingMass = 0.0;
            if (making == 0) return;

            // Every part's own faces first: a neighbour covers a face by the area it shows towards it.
            for (int i = 0; i < entryParts.Count; i++)
            {
                if (entryParts[i].stays) WeighCubes(entryParts[i]);
            }
            for (int i = 0; i < entryParts.Count; i++)
            {
                if (entryParts[i].stays) CoverFaces(entryParts[i]);
            }
            // As Vessel.GetTotalMass sums it, in t.
            foreach (Part part in piece) makingMass += part.mass + part.GetResourceMass();
        }

        // The faces of a part's drag cubes as DragCubeList.SetDragWeights_List sums them (read in Assembly-CSharp.dll),
        // with the cube of its shroud left out when the shroud goes.
        void WeighCubes(EntryPart one)
        {
            DragCubeList cubes = one.part.DragCubes;
            if (cubes.Procedural)
            {
                // The part makes this cube anew by itself: its faces are taken as they are.
                Array.Copy(cubes.WeightedArea, one.faceArea, FACES);
                Array.Copy(cubes.WeightedDrag, one.faceDragWhole, FACES);
                Array.Copy(cubes.WeightedDepth, one.faceDepth, FACES);
                return;
            }
            Array.Clear(one.faceArea, 0, FACES);
            Array.Clear(one.faceDragWhole, 0, FACES);
            Array.Clear(one.faceDepth, 0, FACES);
            bool bare = ShroudLeaves(one) && cubes.GetCube(CUBE_WITH_SHROUD) != null && cubes.GetCube(CUBE_BARE) != null;
            float total = 0f;
            List<DragCube> list = cubes.Cubes;
            for (int i = 0; i < list.Count; i++)
            {
                DragCube cube = list[i];
                float weight = cube.Weight;
                if (bare && cube.Name == CUBE_WITH_SHROUD) weight = 0f;
                if (bare && cube.Name == CUBE_BARE) weight = 1f;
                if (weight == 0f) continue;
                total += weight;
                for (int face = 0; face < FACES; face++)
                {
                    one.faceArea[face] += cube.Area[face] * weight;
                    one.faceDragWhole[face] += cube.Drag[face] * weight;
                    one.faceDepth[face] += cube.Depth[face] * weight;
                }
            }
            if (total == 0f) return;
            for (int face = 0; face < FACES; face++)
            {
                one.faceArea[face] /= total;
                one.faceDragWhole[face] /= total;
                one.faceDepth[face] /= total;
            }
        }

        // True for a part whose shroud goes because the part on the shroud's node leaves (ModuleJettison.DecoupleAction and
        // Jettison, read in Assembly-CSharp.dll).
        bool ShroudLeaves(EntryPart one)
        {
            for (int i = 0; i < one.shrouds.Count; i++)
            {
                ModuleJettison shroud = one.shrouds[i];
                if (shroud.isJettisoned || shroud.shroudHideOverride || !shroud.decoupleEnabled || shroud.ignoreNodes) continue;
                if (!shroud.IsMultipleCubesActive) continue;
                AttachNode node = one.part.FindAttachNode(shroud.bottomNodeName);
                if (node == null || node.attachedPart == null || piece.Contains(node.attachedPart)) continue;
                // A shroud that looks at its node first stays while the node holds a part, and the game only empties the
                // node towards the parent before it asks (Part.Decoupling): the stock heat shields keep theirs.
                if (shroud.checkBottomNode && node.attachedPart != one.part.parent) continue;
                return true;
            }
            return false;
        }

        // What the neighbours that stay leave free of each face of a part, and the part's free area from it: the steps of
        // DragCubeList.SetPartOcclusion (read in Assembly-CSharp.dll).
        void CoverFaces(EntryPart one)
        {
            Part part = one.part;
            Array.Copy(one.faceArea, one.faceFree, FACES);
            Array.Copy(one.faceDragWhole, one.faceDrag, FACES);
            float reach = part.DragCubes.OcclusionMultiplier;
            for (int i = 0; i < part.attachNodes.Count; i++)
            {
                AttachNode node = part.attachNodes[i];
                Part next = node != null ? node.attachedPart : null;
                if (next == null || !piece.Contains(next) || next.dragModel != Part.DragModel.CUBE) continue;

                Vector3 mine = node.orientation.normalized;
                float covered = node.overrideDragArea;
                if (covered < 0f)
                {
                    // The node's direction in the neighbour's own frame: the neighbour shows its area the other way.
                    Vector3 theirs = Quaternion.Inverse(next.partTransform.rotation) * part.partTransform.rotation * mine;
                    covered = FacingArea(next, -theirs);
                }
                CoverFace(one, mine, covered * reach);
            }
            one.area = 0.0;
            for (int face = 0; face < FACES; face++) one.area += one.faceFree[face];
        }

        // The area a part shows towards a direction in its own frame, in m2: DragCubeList.GetFacingAreaSum.
        float FacingArea(Part part, Vector3 direction)
        {
            EntryPart known;
            float[] areas = entryOf.TryGetValue(part, out known) ? known.faceArea : part.DragCubes.WeightedArea;
            float sum = 0f;
            for (int face = 0; face < FACES; face++) sum += areas[face] * Mathf.Clamp01(Vector3.Dot(direction, CUBE_FACES[face]));
            return sum;
        }

        // Takes an area off the faces of a part that look along a direction, and sets the drag coefficient of what is left
        // free of each: DragCubeList.AreaToCubeOperation with the rule SetPartOcclusion gives it.
        static void CoverFace(EntryPart one, Vector3 direction, float area)
        {
            for (int face = 0; face < FACES; face++)
            {
                float share = Mathf.Clamp01(Vector3.Dot(direction, CUBE_FACES[face]));
                if (share <= 0f) continue;
                one.faceFree[face] = Mathf.Max(0f, one.faceFree[face] - area * share);
                float hidden = one.faceArea[face] - one.faceFree[face];
                // A face that is all covered gets the game's own small number.
                one.faceDrag[face] = one.faceFree[face] > 0f
                    ? Mathf.Max(0f, (one.faceDragWhole[face] * one.faceArea[face] - hidden) / one.faceFree[face])
                    : 0.00001f;
            }
        }

        // Measures every part at one Mach number, with the vessel's nose held retrograde: its drag, and at a heat sample
        // what the flow meets of it.
        void MeasureParts(int at)
        {
            float mach = ENTRY_MACHS[at];
            // The way the vessel goes: its control part's nose points the other way.
            Vector3 way = -vessel.ReferenceTransform.up;
            int sample = Array.IndexOf(HEAT_AT, at);
            double area = 0.0;
            for (int i = 0; i < entryParts.Count; i++)
            {
                EntryPart one = entryParts[i];
                Part part = one.part;
                if (part == null || part.vessel != vessel)
                {
                    entryIsOld = true;
                    return;
                }
                if (at == 0) one.inFlow = one.stays && !part.ShieldedFromAirstream && !part.DragCubes.None;
                if (!one.inFlow) continue;

                // As FlightIntegrator.UpdateAerodynamics and DragCubeList.SetDrag hand the direction over (read in
                // Assembly-CSharp.dll), without the part's own drag being touched.
                DragCubeList cubes = part.DragCubes;
                Vector3 local = part.partTransform.InverseTransformDirection(way);
                if (cubes.RotateDragVector) local = cubes.DragVectorRotation * local;
                if (making == 0) cubes.AddSurfaceDragDirection(local, mach, ref cubeScratch);
                else JudgedDrag(one, local, mach, ref cubeScratch);
                area += cubeScratch.areaDrag;
                if (sample < 0) continue;

                one.exposed[sample] = cubeScratch.exposedArea;
                one.dragCoeff[sample] = cubeScratch.dragCoeff;
                // The game fills these four from the drag of the flow it is in. Here they are the retrograde fall's.
                one.shadow.Update(way, false);
                one.shadow.projectedArea = cubeScratch.crossSectionalArea;
                one.shadow.invFineness = cubeScratch.taperDot;
                one.shadow.maxWidthDepth = cubeScratch.depth;
                one.shadow.projectedRadius = Math.Sqrt(one.shadow.projectedArea / Math.PI);
            }
            dragAreas[at] = area * PhysicsGlobals.DragCubeMultiplier * PhysicsGlobals.DragMultiplier;
            if (sample >= 0) ShadeParts(sample, mach);
        }

        // A part's drag towards a direction in its own frame at a Mach number, from the faces kept for it here: the sums
        // of DragCubeList.AddSurfaceDragDirection (read in Assembly-CSharp.dll) without its lift.
        static void JudgedDrag(EntryPart one, Vector3 direction, float mach, ref DragCubeList.CubeData data)
        {
            DragCubeList cubes = one.part.DragCubes;
            float power = cubes.DragCurveCdPower.Evaluate(mach);
            float spread = cubes.DragCurveMultiplier.Evaluate(mach);
            float facing = 0f;
            data.area = 0f;
            data.areaDrag = 0f;
            data.crossSectionalArea = 0f;
            data.exposedArea = 0f;
            data.depth = 0f;
            data.taperDot = 0f;
            data.dragCoeff = 0f;
            for (int face = 0; face < FACES; face++)
            {
                float dot = Vector3.Dot(direction, CUBE_FACES[face]);
                float met = one.faceFree[face] * PhysicsGlobals.DragCurveValue(cubes.SurfaceCurves, (dot + 1f) * 0.5f, mach);
                float drag = one.faceDrag[face];
                // How blunt the face is: 1 for a flat one.
                float blunt = drag < 1f && drag > 0.01f ? 1f / drag : 1f;
                data.area += met;
                data.areaDrag += met * (drag < 1f ? Mathf.Pow(cubes.DragCurveCd.Evaluate(drag), power) : drag);
                data.crossSectionalArea += one.faceFree[face] * Mathf.Clamp01(dot);
                data.exposedArea += met / spread * blunt;
                if (dot <= 0f) continue;
                facing += dot;
                data.depth += dot * one.faceDepth[face];
                data.taperDot += dot * blunt;
            }
            if (facing > 0f)
            {
                data.depth /= facing;
                data.taperDot /= facing;
            }
            if (data.area > 0f) data.dragCoeff = data.areaDrag / data.area;
            else data.areaDrag = 0f;
        }

        // What the parts in front leave each part of the flow, at one heat sample. The steps of
        // FlightIntegrator.UpdateOcclusionConvection (read in Assembly-CSharp.dll), on the records made here.
        void ShadeParts(int sample, float mach)
        {
            flowParts.Clear();
            for (int i = 0; i < entryParts.Count; i++)
            {
                if (entryParts[i].inFlow) flowParts.Add(entryParts[i]);
            }
            flowParts.Sort(byReach);
            if (sample == 1)
            {
                EntryPart lead = flowParts.Count > 0 ? flowParts[flowParts.Count - 1] : null;
                makingLead = lead != null ? lead.title : "";
                makingLeadEngine = lead != null && lead.engine;
            }

            double root = Math.Sqrt(mach);
            double machAngle = Math.Asin(1.0 / root);
            double detach = DETACH_ANGLE * (1.0 - 1.0 / (mach * root));
            cones.Clear();
            // From the part that leads the fall to the last one behind it.
            for (int i = flowParts.Count - 1; i >= 0; i--)
            {
                EntryPart one = flowParts[i];
                OcclusionData shadow = one.shadow;
                PartThermalData own = shadow.ptd;
                own.convectionAreaMultiplier = 1.0;
                own.convectionTempMultiplier = 1.0;
                own.convectionCoeffMultiplier = 1.0;
                for (int c = 0; c < cones.Count; c++)
                {
                    own.convectionAreaMultiplier *= shadow.GetShockStats(
                        cones[c], ref own.convectionTempMultiplier, ref own.convectionCoeffMultiplier);
                    if (own.convectionAreaMultiplier <= FLOW_LEAST)
                    {
                        own.convectionAreaMultiplier = 0.0;
                        break;
                    }
                }
                // A part the flow reaches throws a shock of its own on the parts behind it. Setup changes its two shares.
                if (own.convectionAreaMultiplier > 0.0)
                {
                    shadow.convCone.Setup(shadow, root, machAngle, detach);
                    cones.Add(shadow.convCone);
                }
                one.areaShare[sample] = own.convectionAreaMultiplier;
                one.tempShare[sample] = own.convectionTempMultiplier;
                one.coeffShare[sample] = own.convectionCoeffMultiplier;
            }
        }

        // The parts the table names: those the flow reaches, the hardest heated against their limit first.
        List<EntryPart> PartsToName()
        {
            List<EntryPart> named = new List<EntryPart>();
            for (int i = 0; i < entryParts.Count; i++)
            {
                EntryPart one = entryParts[i];
                Part part = one.part;
                if (!one.inFlow || part == null || part.vessel != vessel) continue;
                KeepHeat(one);
                if (!(one.area > 0.0) || !(one.skinMass > 0.0) || !(part.skinMaxTemp > 0.0)) continue;
                if (!(Math.Max(one.areaShare[0], Math.Max(one.areaShare[1], one.areaShare[2])) > 0.0)) continue;

                // Heat in over heat out, to the power a radiating skin answers with, at the middle sample.
                double drive = part.heatConvectiveConstant * one.coeffShare[1] / Math.Max(part.emissiveConstant, 0.01);
                one.risk = one.tempShare[1] * Math.Pow(Math.Max(drive, 0.0), 0.25) / part.skinMaxTemp;
                if (one.ablative != null) one.risk += SHIELD_FIRST;
                named.Add(one);
            }
            named.Sort(byRisk);
            if (named.Count > ENTRY_PARTS_MOST) named.RemoveRange(ENTRY_PARTS_MOST, named.Count - ENTRY_PARTS_MOST);
            return named;
        }

        // What the table says of a part's skin and core. For the vessel as it is the game's own numbers, else what the game
        // would give the part with the free area found here (FlightIntegrator.SetSkinThermalMass and UpdateMassStats).
        void KeepHeat(EntryPart one)
        {
            Part part = one.part;
            double conductivity = part.heatConductivity;
            if (making == 0)
            {
                one.area = part.radiativeArea;
                one.skinMass = part.skinThermalMass;
                one.coreMass = part.thermalMass;
            }
            else
            {
                double perMass = PhysicsGlobals.StandardSpecificHeatCapacity * part.thermalMassModifier;
                double skin = 0.001 * part.skinMassPerArea * part.skinThermalMassModifier * one.area * perMass;
                one.skinMass = Math.Max(0.1, Math.Min(skin, part.mass * perMass * 0.5));
                one.coreMass = Math.Max(part.thermalMass + part.skinThermalMass - one.skinMass, 0.1);
                if (ShieldComesFree(one)) conductivity = one.shield.reentryConductivity;
            }
            one.conduct = conductivity * part.skinInternalConductionMult;
        }

        // True for a shield whose node is taken now and free once the part on it has left: ModuleAblator then gives the
        // part its reentryConductivity (FixedUpdate, read in Assembly-CSharp.dll).
        bool ShieldComesFree(EntryPart one)
        {
            if (one.shield == null || !one.shield.useNode) return false;
            AttachNode node = one.part.FindAttachNode(one.shield.nodeName);
            return node != null && node.attachedPart != null && !piece.Contains(node.attachedPart);
        }

        // The table of kfdp.entry.table without the number at its head:
        // body;gm;radius;top;step;soi;index;air;physics;reynolds;dragMachs;drag;heatMachs;parts. The same order is in
        // entryTable of ui/packs.js. Lists have a comma between two entries and a colon between the fields of one.
        // body: its name. gm in m3/s2. radius, top (the height of its air, 0 without), step (between two air samples) and
        // soi in m. index: the adiabatic index of its air.
        // air: density:temperature:sound per sample from sea level to the top, in kg/m3, K and m/s.
        // physics: the game's thermal numbers, in the order WritePhysics writes them.
        // reynolds: x:y, the game's drag multiplier y at density x speed = x.
        // dragMachs, drag: the vessel's drag area in m2 at each of those Mach numbers, the game's two multipliers in it.
        // heatMachs: the three Mach numbers a part's five flow numbers are given at.
        // parts: id:title:skinMax:skinMass:coreMass:area:convect:emit:conduct:lossRate:lossExp:lossFrom:lossHeat:lossMost,
        // then exposed:dragCoeff:areaShare:tempShare:coeffShare for each heat Mach. id: the part's flight id. skinMax in
        // K. skinMass, coreMass in kJ/K. area: the radiative area in m2. convect, emit: the part's two heat constants.
        // conduct: its conductivity times its skin-to-core multiplier. lossRate in units/s, lossExp in K, lossFrom in K,
        // lossHeat in kJ per unit, lossMost in units: its ablator, empty without. exposed in m2.
        string EntryTableText(CelestialBody here, List<EntryPart> named)
        {
            CultureInfo plain = CultureInfo.InvariantCulture;
            StringBuilder text = tableBuilder;
            text.Length = 0;
            double top = here.atmosphere ? here.atmosphereDepth : 0.0;
            int steps = top > 0.0 ? Math.Min(AIR_STEPS_MAX, (int)Math.Ceiling(top / AIR_STEP_M)) : 0;
            double step = steps > 0 ? top / steps : 0.0;
            text.Append(PackSafe(here.bodyName)).Append(';').Append(Digits(here.gravParameter)).Append(';').Append(Fixed(here.Radius, 0));
            text.Append(';').Append(Fixed(top, 0)).Append(';').Append(Digits(step)).Append(';').Append(Digits(here.sphereOfInfluence));
            text.Append(';').Append(Digits(here.atmosphereAdiabaticIndex)).Append(';');

            double sound = 0.0;
            for (int i = 0; steps > 0 && i <= steps; i++)
            {
                double pressure = here.GetPressure(i * step);
                double temperature = here.GetTemperature(i * step);
                double density = here.GetDensity(pressure, temperature);
                if (IsBad(density) || density < 0.0) density = 0.0;
                // At the top the pressure and the density are both 0, and their ratio is not a number: the last one stands.
                double measured = density > 0.0 ? here.GetSpeedOfSound(pressure, density) : double.NaN;
                if (!IsBad(measured) && measured > 0.0) sound = measured;
                if (i > 0) text.Append(',');
                text.Append(density.ToString("G5", plain)).Append(':').Append(Fixed(temperature, 1)).Append(':').Append(Fixed(sound, 1));
            }
            text.Append(';');
            WritePhysics(text, here);
            text.Append(';');
            FloatCurve reynolds = PhysicsGlobals.DragCurvePseudoReynolds;
            for (int i = 0; i < REYNOLDS_AT.Length; i++)
            {
                if (i > 0) text.Append(',');
                text.Append(REYNOLDS_AT[i].ToString("G5", plain)).Append(':').Append(Digits(reynolds.Evaluate(REYNOLDS_AT[i])));
            }
            text.Append(';');
            for (int i = 0; i < ENTRY_MACHS.Length; i++)
            {
                if (i > 0) text.Append(',');
                text.Append(ENTRY_MACHS[i].ToString("G5", plain));
            }
            text.Append(';');
            for (int i = 0; i < dragAreas.Length; i++)
            {
                if (i > 0) text.Append(',');
                text.Append(Digits(dragAreas[i]));
            }
            text.Append(';');
            for (int i = 0; i < HEAT_SAMPLES; i++)
            {
                if (i > 0) text.Append(',');
                text.Append(ENTRY_MACHS[HEAT_AT[i]].ToString("G5", plain));
            }
            text.Append(';');
            for (int i = 0; i < named.Count; i++)
            {
                if (i > 0) text.Append(',');
                WriteTablePart(text, named[i]);
            }
            return text.ToString();
        }

        // The physics of the table, a comma between two: 0 to 5 the shock temperature (the Newtonian factor, the Mach scalar
        // and its velocity exponent, the Mach numbers the two are blended between, the exponent of that blend), 6 the game's
        // re-entry heat setting times the body's shock multiplier, 7 to 10 the Newtonian convection (density exponent, base,
        // total, velocity exponent), 11 to 13 the Mach convection (factor, density exponent, velocity exponent), 14 the
        // body's convection multiplier, 15 to 17 the turbulent convection (start, end, multiplier), 18 to 20 the convection
        // area (its floor, and the Mach numbers it shrinks between), 21 the temperature of space in K, 22 kW/m2/K4 a skin
        // radiates, 23 the share of the convection the game lets into a skin, 24 kW/m2/K a skin of conductivity 1 passes on
        // to its part. 22 to 24 are 0 where the game has that kind of heat switched off.
        static void WritePhysics(StringBuilder text, CelestialBody here)
        {
            double eased = PhysicsGlobals.ThermalConvergenceFactor;
            double heatSetting = HighLogic.CurrentGame != null ? HighLogic.CurrentGame.Parameters.Difficulty.ReentryHeatScale : 1.0;
            double[] physics =
            {
                PhysicsGlobals.NewtonianTemperatureFactor, PhysicsGlobals.MachTemperatureScalar,
                PhysicsGlobals.MachTemperatureVelocityExponent, PhysicsGlobals.NewtonianMachTempLerpStartMach,
                PhysicsGlobals.NewtonianMachTempLerpEndMach, PhysicsGlobals.NewtonianMachTempLerpExponent,
                heatSetting * here.shockTemperatureMultiplier,
                PhysicsGlobals.NewtonianDensityExponent, PhysicsGlobals.NewtonianConvectionFactorBase,
                PhysicsGlobals.NewtonianConvectionFactorTotal, PhysicsGlobals.NewtonianVelocityExponent,
                PhysicsGlobals.MachConvectionFactor, PhysicsGlobals.MachConvectionDensityExponent,
                PhysicsGlobals.MachConvectionVelocityExponent, here.convectionMultiplier,
                PhysicsGlobals.TurbulentConvectionStart, PhysicsGlobals.TurbulentConvectionEnd,
                PhysicsGlobals.TurbulentConvectionMult, PhysicsGlobals.FullConvectionAreaMin,
                PhysicsGlobals.FullToCrossSectionLerpStart, PhysicsGlobals.FullToCrossSectionLerpEnd,
                PhysicsGlobals.SpaceTemperature,
                PhysicsGlobals.ThermalRadiationEnabled
                    ? PhysicsGlobals.StefanBoltzmanConstant * PhysicsGlobals.RadiationFactor * 0.001 : 0.0,
                PhysicsGlobals.ThermalConvectionEnabled ? eased : 0.0,
                PhysicsGlobals.ThermalConductionEnabled
                    ? PhysicsGlobals.ConductionFactor * 10.0 * 0.5 * PhysicsGlobals.SkinInternalConductionFactor * eased : 0.0,
            };
            for (int i = 0; i < physics.Length; i++)
            {
                if (i > 0) text.Append(',');
                text.Append(Digits(physics[i]));
            }
        }

        // One part of the table, in the field order EntryTableText names.
        static void WriteTablePart(StringBuilder text, EntryPart one)
        {
            Part part = one.part;
            text.Append(part.flightID.ToString(CultureInfo.InvariantCulture)).Append(':').Append(one.title);
            text.Append(':').Append(Fixed(part.skinMaxTemp, 0));
            text.Append(':').Append(Digits(one.skinMass));
            text.Append(':').Append(Digits(one.coreMass));
            text.Append(':').Append(Digits(one.area));
            text.Append(':').Append(Digits(part.heatConvectiveConstant));
            text.Append(':').Append(Digits(part.emissiveConstant));
            text.Append(':').Append(Digits(one.conduct));
            if (one.ablative != null)
            {
                text.Append(':').Append(Digits(one.ablator.lossConst * one.ablative.maxAmount));
                text.Append(':').Append(Digits(one.ablator.lossExp));
                text.Append(':').Append(Digits(one.ablator.ablationTempThresh));
                text.Append(':').Append(Digits(one.lossHeat));
                text.Append(':').Append(Digits(one.ablative.maxAmount));
            }
            else
            {
                text.Append(":::::");
            }
            for (int i = 0; i < HEAT_SAMPLES; i++)
            {
                text.Append(':').Append(Digits(one.exposed[i])).Append(':').Append(Digits(one.dragCoeff[i]));
                text.Append(':').Append(Digits(one.areaShare[i])).Append(':').Append(Digits(one.tempShare[i]));
                text.Append(':').Append(Digits(one.coeffShare[i]));
            }
        }

        // Arms, disarms or opens every chute, as kfdp.entry.chutes asked.
        void SetChutes()
        {
            string wanted = KfdKeys.TakeChutes();
            if (wanted == null) return;

            // Its own try/catch, for the reason SetPower has one.
            try
            {
                if (entryIsOld) ReadEntryParts();
                int done = 0;
                for (int i = 0; i < chutes.Count; i++)
                {
                    ModuleParachute chute = chutes[i];
                    if (chute == null || chute.vessel != vessel)
                    {
                        entryIsOld = true;
                        continue;
                    }
                    ModuleParachute.deploymentStates state = chute.deploymentState;
                    if (wanted == "disarm")
                    {
                        if (state != ModuleParachute.deploymentStates.ACTIVE) continue;
                        chute.Disarm();
                        done++;
                        continue;
                    }
                    if (state != ModuleParachute.deploymentStates.STOWED && state != ModuleParachute.deploymentStates.ACTIVE) continue;
                    // An armed chute opens once the air is thick enough and the game's verdict is no worse than this number:
                    // 0 = only when safe, 2 = whatever it says (read in Assembly-CSharp.dll).
                    chute.automateSafeDeploy = wanted == "deploy" ? 2 : 0;
                    if (state == ModuleParachute.deploymentStates.STOWED) chute.Deploy();
                    done++;
                }
                Debug.Log("[KFD] chutes: " + wanted + " on " + done + " of " + chutes.Count);
            }
            catch (Exception fault)
            {
                Debug.LogError("[KFD] the chutes could not be set: " + fault);
            }
        }

        // Takes the vessel kfdp.entry.judge asked the table for, and starts that table.
        void SetJudge()
        {
            int wanted = KfdKeys.TakeJudge();
            if (wanted < 0 || wanted == judging) return;
            judging = wanted;
            partsAtPick = vessel.parts != null ? vessel.parts.Count : 0;
            tableStep = 0;
        }

        // A place turned round an axis of length 1 by an angle in rad, the way spin x place moves it for an angle above 0.
        static Vector3d Turned(Vector3d place, Vector3d axis, double angle)
        {
            double cosine = Math.Cos(angle);
            return place * cosine + Vector3d.Cross(axis, place) * Math.Sin(angle) + axis * (Vector3d.Dot(axis, place) * (1.0 - cosine));
        }

        // A number for a field with six digits that count: a turn rate of 0.00029 rad/s would lose them all with Fixed.
        // Not a number comes out as an empty field: no data.
        static string Digits(double number)
        {
            return IsBad(number) ? "" : number.ToString("G6", CultureInfo.InvariantCulture);
        }
    }
}
