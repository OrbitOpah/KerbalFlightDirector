// The STATUS window: the pack kfdp.status, the texts kfdp.status.log and kfdp.status.lists, and the lines of the event
// log, which plugin/KfdLog.cs keeps in the save game. The lines are written page or no page, so the log has no holes.

using System;
using System.Collections.Generic;
using System.Globalization;
using System.Reflection;
using System.Text;
using CommNet;
using KSP.Localization;
using UnityEngine;

namespace KerbalFlightDirector
{
    public partial class KfdFlight
    {
        // 1 s between looks at what the game has no event for: a flameout, an empty battery, a broken part, the link home
        // and the control level. A log line that is a second late is still right.
        const float LOOK_EVERY_S = 1f;
        // UNVERIFIED: a battery that is run down reads under 0.01 units. The number is a guess, not seen in the game.
        const double BATTERY_EMPTY = 0.01;
        // The battery counts as charged again over 1 % of its capacity, so a panel in half shade writes one line, not fifty.
        const double BATTERY_BACK = 0.01;
        // 5 s after a scene start or a vessel switch before the link home and the control level are judged. Seen in the
        // game: its network reads every vessel as cut off for the first second or two, and the link then counted as back.
        const float LOOKS_SETTLE_S = 5f;

        float nextLookAt;           // Time.time, s
        float looksSettledAt;       // Time.time from which the link and the control level are judged, s
        bool looksAreOld = true;    // re-read the four lists below before the next look
        readonly List<ModuleEngines> lookEngines = new List<ModuleEngines>();
        // Solar panels, antennas and radiators that fold out: the three kinds the game can break.
        readonly List<ModuleDeployablePart> lookMovers = new List<ModuleDeployablePart>();
        readonly List<ModuleWheels.ModuleWheelDamage> lookWheels = new List<ModuleWheels.ModuleWheelDamage>();
        readonly List<PartResource> lookCells = new List<PartResource>();
        // What each module of the three lists was at the last look: true = flamed out or broken. A module that is not in
        // here is new and gets no line: what a vessel brings along at a switch or a docking is not news.
        readonly Dictionary<PartModule, bool> lookWas = new Dictionary<PartModule, bool>();
        readonly List<PartModule> lookGone = new List<PartModule>();
        bool? batteryWasEmpty;      // null = not looked at yet on this vessel
        bool? linkWas;              // the link home at the last look. null = not looked at yet on this vessel
        Vessel.ControlLevel? controlWas;
        string padName = "";        // where the vessel stood before its launch, by the game's name. "" = not seen there
        // The kerbals aboard at the last look, by name, and the persistentId of the vessel they were aboard. 0 = none.
        readonly List<string> crewAboard = new List<string>();
        uint crewVessel;
        bool crewOnFoot;            // crewVessel is a kerbal outside a ship
        // The kerbals outside a ship at the last look, by name, on any vessel of the game.
        readonly List<string> crewOutside = new List<string>();

        string statusPack;          // the text of kfdp.status as last stored. null = none
        int statusParts;            // the part count in statusPack
        int statusNumber;           // KfdLog.Number in statusPack, and the one the text of kfdp.status.log was made for
        string statusSaved;         // the saved field in statusPack
        int statusLists;            // listsId in statusPack. 0 = none
        string statusNear;          // the near and nearest fields in statusPack
        bool saidStatusFault;
        bool saidLookFault;

        // The nearest vessels kfdp.status names. The count of all the vessels nearby goes out beside them.
        const int NEAREST_SENT = 8;
        // The near and nearest fields of kfdp.status with no vessel nearby.
        const string NO_ONE_NEAR = "0;";
        // The modes behind the ten digits of sas in kfdp.status.lists, in the order of the game's own list of them.
        static readonly VesselAutopilot.AutopilotMode[] SAS_MODES =
        {
            VesselAutopilot.AutopilotMode.StabilityAssist, VesselAutopilot.AutopilotMode.Prograde,
            VesselAutopilot.AutopilotMode.Retrograde, VesselAutopilot.AutopilotMode.Normal,
            VesselAutopilot.AutopilotMode.Antinormal, VesselAutopilot.AutopilotMode.RadialIn,
            VesselAutopilot.AutopilotMode.RadialOut, VesselAutopilot.AutopilotMode.Target,
            VesselAutopilot.AutopilotMode.AntiTarget, VesselAutopilot.AutopilotMode.Maneuver,
        };
        // The action groups of the keys 1 to 0 and of the Abort key, and the name each has in kfdp.status.lists.
        static readonly KSPActionGroup[] KEY_GROUPS =
        {
            KSPActionGroup.Custom01, KSPActionGroup.Custom02, KSPActionGroup.Custom03, KSPActionGroup.Custom04,
            KSPActionGroup.Custom05, KSPActionGroup.Custom06, KSPActionGroup.Custom07, KSPActionGroup.Custom08,
            KSPActionGroup.Custom09, KSPActionGroup.Custom10, KSPActionGroup.Abort,
        };
        static readonly string[] KEY_NAMES = { "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "abort" };

        float nextListsAt;          // Time.time, s
        bool listsAreOld = true;    // make the text of kfdp.status.lists again at the next sum
        bool? listsHome;            // whether the vessel had a path home when that text was last made. null = no connection
        string listsText;           // kfdp.status.lists as last stored, without its number. null = none is stored
        // Counts on from flight to flight: a page that stays open never meets an old number on new lists.
        static int listsId;
        // Scratch of the lists: an entry per name of action on a key. tallyKeys has the key, as its place in KEY_GROUPS.
        readonly List<int> tallyKeys = new List<int>();
        readonly List<string> tallyNames = new List<string>();
        readonly List<int> tallyCounts = new List<int>();
        // Scratch of the vessels nearby: the nearest first, and how far each is, in m.
        readonly Vessel[] nearest = new Vessel[NEAREST_SENT];
        readonly double[] nearestM = new double[NEAREST_SENT];
        readonly StringBuilder listsBuilder = new StringBuilder();
        readonly StringBuilder nearBuilder = new StringBuilder();
        bool saidListsFault;

        void StartLog()
        {
            looksSettledAt = Time.time + LOOKS_SETTLE_S;
            GameEvents.onStageSeparation.Add(OnSeparation);
            GameEvents.onLaunch.Add(OnLaunch);
            GameEvents.onVesselSituationChange.Add(OnSituation);
            GameEvents.onVesselSOIChanged.Add(OnSoi);
            GameEvents.onPartCouple.Add(OnCouple);
            GameEvents.onVesselsUndocking.Add(OnUndock);
            GameEvents.onCrash.Add(OnCrash);
            GameEvents.onCollision.Add(OnCollision);
            GameEvents.onOverheat.Add(OnOverheat);
            GameEvents.onCrashSplashdown.Add(OnSplashCrash);
            GameEvents.onOverPressure.Add(OnOverPressure);
            GameEvents.onOverG.Add(OnOverG);
            GameEvents.onCrewOnEva.Add(OnEva);
            GameEvents.onCrewBoardVessel.Add(OnBoard);
            GameEvents.onCrewTransferred.Add(OnCrewMoved);
            GameEvents.onCrewKilled.Add(OnCrewKilled);
            GameEvents.onAlarmTriggered.Add(OnAlarm);
            GameEvents.Contract.onCompleted.Add(OnContractDone);
            GameEvents.Contract.onParameterChange.Add(OnContractStep);
            GameEvents.OnProgressComplete.Add(OnMilestone);
        }

        void StopLog()
        {
            GameEvents.onStageSeparation.Remove(OnSeparation);
            GameEvents.onLaunch.Remove(OnLaunch);
            GameEvents.onVesselSituationChange.Remove(OnSituation);
            GameEvents.onVesselSOIChanged.Remove(OnSoi);
            GameEvents.onPartCouple.Remove(OnCouple);
            GameEvents.onVesselsUndocking.Remove(OnUndock);
            GameEvents.onCrash.Remove(OnCrash);
            GameEvents.onCollision.Remove(OnCollision);
            GameEvents.onOverheat.Remove(OnOverheat);
            GameEvents.onCrashSplashdown.Remove(OnSplashCrash);
            GameEvents.onOverPressure.Remove(OnOverPressure);
            GameEvents.onOverG.Remove(OnOverG);
            GameEvents.onCrewOnEva.Remove(OnEva);
            GameEvents.onCrewBoardVessel.Remove(OnBoard);
            GameEvents.onCrewTransferred.Remove(OnCrewMoved);
            GameEvents.onCrewKilled.Remove(OnCrewKilled);
            GameEvents.onAlarmTriggered.Remove(OnAlarm);
            GameEvents.Contract.onCompleted.Remove(OnContractDone);
            GameEvents.Contract.onParameterChange.Remove(OnContractStep);
            GameEvents.OnProgressComplete.Remove(OnMilestone);
        }

        // Writes a line for a vessel, only while it is the one that is flown: debris and vessels nearby write none.
        static void Note(Vessel about, string what, string name, KfdLog.Repeat repeat)
        {
            if (about == null || about != FlightGlobals.ActiveVessel) return;
            NoteFor(about.persistentId, what, name, repeat);
        }

        // Writes a line for a vessel by its persistentId, or for the game with KfdLog.GAME.
        static void NoteFor(uint vesselId, string what, string name, KfdLog.Repeat repeat)
        {
            KfdLog log = KfdLog.Now;
            if (log == null) return;
            log.Add(vesselId, Planetarium.GetUniversalTime(), what, PackSafe(name ?? ""), repeat);
        }

        // A decoupler or a separator fired. The part may be on the piece that falls by now, so the line goes to the vessel
        // that is flown: nothing else can stage. stage = the game's stage counter at that moment (read in the game's DLL).
        void OnSeparation(EventReport report)
        {
            Note(FlightGlobals.ActiveVessel, "stage", report.stage.ToString(CultureInfo.InvariantCulture), KfdLog.Repeat.Drop);
        }

        void OnLaunch(EventReport report)
        {
            Note(FlightGlobals.ActiveVessel, "liftoff", padName, KfdLog.Repeat.Drop);
        }

        void OnSituation(GameEvents.HostedFromToAction<Vessel, Vessel.Situations> change)
        {
            Vessel about = change.host;
            // A kerbal on foot lands at every step.
            if (about == null || about.isEVA || about.mainBody == null) return;
            string body = about.mainBody.bodyName;
            bool fromAir = change.from == Vessel.Situations.FLYING;
            if (fromAir && IsSpace(change.to)) Note(about, "air.out", body, KfdLog.Repeat.Drop);
            if (IsSpace(change.from) && change.to == Vessel.Situations.FLYING) Note(about, "air.in", body, KfdLog.Repeat.Drop);

            switch (change.to)
            {
                case Vessel.Situations.SUB_ORBITAL:
                    // Out of the air on the way up already has its line.
                    if (!fromAir) Note(about, "suborbital", body, KfdLog.Repeat.Drop);
                    break;
                case Vessel.Situations.ORBITING:
                    Note(about, "orbit", body, KfdLog.Repeat.Drop);
                    break;
                case Vessel.Situations.ESCAPING:
                    Note(about, "escape", body, KfdLog.Repeat.Drop);
                    break;
                // From the pad or the runway it is a rover that drove off, not a landing.
                case Vessel.Situations.LANDED:
                    if (change.from != Vessel.Situations.PRELAUNCH) Note(about, "landed", body, KfdLog.Repeat.Drop);
                    break;
                case Vessel.Situations.SPLASHED:
                    if (change.from != Vessel.Situations.PRELAUNCH) Note(about, "splashed", body, KfdLog.Repeat.Drop);
                    break;
            }
        }

        static bool IsSpace(Vessel.Situations situation)
        {
            return situation == Vessel.Situations.SUB_ORBITAL || situation == Vessel.Situations.ORBITING ||
                situation == Vessel.Situations.ESCAPING;
        }

        void OnSoi(GameEvents.HostedFromToAction<Vessel, CelestialBody> change)
        {
            if (change.from == null || change.to == null) return;
            // Into the sphere of a moon or a planet of the body it came from, else out of the one it was in.
            if (change.to.referenceBody == change.from) Note(change.host, "soi.in", change.to.bodyName, KfdLog.Repeat.Drop);
            else Note(change.host, "soi.out", change.from.bodyName, KfdLog.Repeat.Drop);
        }

        // Fired before the two vessels are one: the parts of from's vessel then move into to's vessel, which stays
        // (read in the game's DLL, Part.Couple). So the line is kept under the vessel that stays, with the name of the other.
        void OnCouple(GameEvents.FromToAction<Part, Part> joined)
        {
            if (joined.from == null || joined.to == null) return;
            Vessel leaves = joined.from.vessel;
            Vessel stays = joined.to.vessel;
            Vessel flown = FlightGlobals.ActiveVessel;
            if (leaves == null || stays == null || leaves == stays || (flown != leaves && flown != stays)) return;
            NoteFor(stays.persistentId, "dock", (flown == leaves ? stays : leaves).vesselName, KfdLog.Repeat.Drop);
        }

        // Fired when both vessels stand, each under its name (read in the game's DLL, Part.Undock). Both get the line,
        // with the name of the other: whichever the game hands the controls to, its log says where it came from.
        void OnUndock(Vessel old, Vessel made)
        {
            Vessel flown = FlightGlobals.ActiveVessel;
            if (old == null || made == null || (flown != old && flown != made)) return;
            NoteFor(old.persistentId, "undock", made.vesselName, KfdLog.Repeat.Drop);
            NoteFor(made.persistentId, "undock", old.vesselName, KfdLog.Repeat.Drop);
        }

        void OnCrash(EventReport report)
        {
            Lost(report, "lost.ground");
        }

        void OnCollision(EventReport report)
        {
            Lost(report, "lost.part");
        }

        void OnOverheat(EventReport report)
        {
            Lost(report, "lost.heat");
        }

        void OnSplashCrash(EventReport report)
        {
            Lost(report, "lost.water");
        }

        void OnOverPressure(EventReport report)
        {
            Lost(report, "lost.pressure");
        }

        void OnOverG(EventReport report)
        {
            Lost(report, "lost.g");
        }

        // A part of the vessel that is flown was lost. A vessel that breaks up loses many in one moment: Count makes it one line.
        // UNVERIFIED: each of the six events fires only when the part is destroyed. Not read in the game's code.
        static void Lost(EventReport report, string what)
        {
            if (report.origin == null || report.origin.partInfo == null) return;
            Note(report.origin.vessel, what, PartTitle(report.origin), KfdLog.Repeat.Count);
        }

        // from = the part the kerbal left, to = the kerbal outside, a vessel of its own. The line belongs to the ship.
        void OnEva(GameEvents.FromToAction<Part, Part> moved)
        {
            if (moved.from == null || moved.to == null) return;
            string name = CrewName(moved.to);
            // Outside from now on, for a death before the next look.
            crewOutside.Add(name);
            CrewLine(moved.from.vessel, moved.to.vessel, "crew.eva", name);
        }

        // from = the kerbal outside, to = the part boarded. The line belongs to the ship.
        void OnBoard(GameEvents.FromToAction<Part, Part> moved)
        {
            if (moved.from == null || moved.to == null) return;
            CrewLine(moved.to.vessel, moved.from.vessel, "crew.board", CrewName(moved.from));
        }

        // The game flies the kerbal or the ship at that moment, depending on the frame: either counts.
        static void CrewLine(Vessel ship, Vessel kerbal, string what, string name)
        {
            Vessel flown = FlightGlobals.ActiveVessel;
            if (ship == null || (flown != ship && flown != kerbal)) return;
            NoteFor(ship.persistentId, what, name, KfdLog.Repeat.Keep);
        }

        // The name of the kerbal a part outside the ship is. Its vessel has the same name, for when the seat is empty already.
        static string CrewName(Part kerbal)
        {
            if (kerbal.protoModuleCrew != null && kerbal.protoModuleCrew.Count > 0) return kerbal.protoModuleCrew[0].name;
            return kerbal.vessel != null ? kerbal.vessel.vesselName : "";
        }

        // Fired for every change of seat. A move inside one vessel only: going out and boarding have lines of their own.
        void OnCrewMoved(GameEvents.HostedFromToAction<ProtoCrewMember, Part> moved)
        {
            if (moved.host == null || moved.from == null || moved.to == null || moved.from.vessel != moved.to.vessel) return;
            Note(moved.to.vessel, "crew.moved", moved.host.name, KfdLog.Repeat.Keep);
        }

        // The report names only the kerbal, in sender, and comes for every kerbal of the game: a vessel the game destroys on
        // rails in the air reports its crew twice (read in the game's DLL, Vessel.CheckKill). So: known here, and once.
        void OnCrewKilled(EventReport report)
        {
            if (report == null) return;
            bool aboard = crewAboard.Remove(report.sender);
            bool outside = crewOutside.Remove(report.sender);
            if (aboard && !crewOnFoot) NoteFor(crewVessel, "crew.lost", report.sender, KfdLog.Repeat.Drop);
            else if (aboard || outside) NoteFor(ShipLeftBy(report.sender), "crew.lost", report.sender, KfdLog.Repeat.Drop);
        }

        // A kerbal outside is a vessel of his own, which is gone with him: his line goes to the ship he left. Without one
        // that is still there it is a line of the game, which every vessel shows.
        static uint ShipLeftBy(string kerbal)
        {
            KfdLog log = KfdLog.Now;
            uint ship = log != null ? log.ShipLeftBy(PackSafe(kerbal ?? "")) : KfdLog.GAME;
            List<Vessel> all = FlightGlobals.Vessels;
            for (int i = 0; i < all.Count; i++)
            {
                if (all[i] != null && all[i].persistentId == ship) return ship;
            }
            return KfdLog.GAME;
        }

        void OnAlarm(AlarmTypeBase alarm)
        {
            if (alarm != null) NoteFor(KfdLog.GAME, "alarm", alarm.title, KfdLog.Repeat.Keep);
        }

        void OnContractDone(Contracts.Contract contract)
        {
            if (contract != null) NoteFor(KfdLog.GAME, "career.done", contract.Title, KfdLog.Repeat.Keep);
        }

        // Fired at every change of a condition, also back to not met.
        void OnContractStep(Contracts.Contract contract, Contracts.ContractParameter step)
        {
            if (step == null || step.State != Contracts.ParameterState.Complete) return;
            NoteFor(KfdLog.GAME, "career.met", step.Title, KfdLog.Repeat.Drop);
        }

        // A first of the game's own list: first launch, first orbit of a body, a record at its last step. The game keeps
        // that list in every mode and pays for it in a career only, so only a career gets the line.
        void OnMilestone(ProgressNode first)
        {
            if (first == null || HighLogic.CurrentGame == null || HighLogic.CurrentGame.Mode != Game.Modes.CAREER) return;
            // The firsts of a body each keep it in a public field "body" of their own class: the class they share has none.
            FieldInfo field = first.GetType().GetField("body");
            CelestialBody body = field != null ? field.GetValue(first) as CelestialBody : null;
            NoteFor(KfdLog.GAME, "career.first", body != null ? body.bodyName + " " + first.Id : first.Id, KfdLog.Repeat.Keep);
        }

        // Once a second, page or no page: what the game has no event for.
        void FollowLog()
        {
            if (Time.time < nextLookAt) return;
            nextLookAt = Time.time + LOOK_EVERY_S;
            KfdLog log = KfdLog.Now;
            if (log == null) return;

            try
            {
                log.Look(Planetarium.GetUniversalTime());
                ReadCrewAboard();
                ReadCrewOutside();
                // A kerbal on foot has no link of its own, no engine and no battery.
                if (vessel.isEVA) return;
                if (vessel.situation == Vessel.Situations.PRELAUNCH) padName = vessel.landedAt ?? "";
                if (Time.time >= looksSettledAt)
                {
                    LookAtLink();
                    LookAtControl();
                }
                if (looksAreOld) ReadLookLists();
                LookAtBattery();
                LookAtParts();
            }
            catch (Exception fault)
            {
                LogOnce(ref saidLookFault, "the looks of the event log failed", fault);
            }
        }

        // The memory of the looks is the old vessel's: the next look at each thing keeps it without a line.
        void ForgetLooks()
        {
            looksAreOld = true;
            lookWas.Clear();
            batteryWasEmpty = null;
            linkWas = null;
            controlWas = null;
            looksSettledAt = Time.time + LOOKS_SETTLE_S;
            crewAboard.Clear();
            crewVessel = 0;
            crewOnFoot = false;
            padName = "";
            KfdLog.Touch();
        }

        // The names for OnCrewKilled. The game keeps the crew list itself and builds it anew only when the part count
        // changed (read in the game's DLL, Vessel.GetVesselCrew), so this is no part walk.
        void ReadCrewAboard()
        {
            crewAboard.Clear();
            crewVessel = vessel.persistentId;
            crewOnFoot = vessel.isEVA;
            List<ProtoCrewMember> crew = vessel.GetVesselCrew();
            if (crew == null) return;
            for (int i = 0; i < crew.Count; i++) crewAboard.Add(crew[i].name);
        }

        // A kerbal outside a ship is a vessel of his own, of the type EVA. One pass over the game's vessels, no part walk.
        void ReadCrewOutside()
        {
            crewOutside.Clear();
            List<Vessel> all = FlightGlobals.Vessels;
            for (int i = 0; i < all.Count; i++)
            {
                if (all[i] == null || !all[i].isEVA || (!all[i].loaded && all[i].protoVessel == null)) continue;
                List<ProtoCrewMember> crew = all[i].GetVesselCrew();
                for (int k = 0; crew != null && k < crew.Count; k++) crewOutside.Add(crew[k].name);
            }
        }

        void LookAtLink()
        {
            CommNetVessel link = vessel.connection;
            if (link == null) return;
            bool has = link.IsConnectedHome;
            if (linkWas == true && !has) Note(vessel, "link.lost", "", KfdLog.Repeat.Keep);
            if (linkWas == false && has) Note(vessel, "link.back", FirstRelay(link), KfdLog.Repeat.Keep);
            linkWas = has;
        }

        // The relay the link home goes to first. "" = straight to a ground station, or no path to read.
        static string FirstRelay(CommNetVessel link)
        {
            CommPath path = link.ControlPath;
            CommLink first = path != null ? path.First : null;
            if (first == null) return "";
            CommNode hop = first.a == link.Comm ? first.b : first.a;
            // The game names a relay's node after the relay vessel (read in the game's DLL, CommNetVessel.UpdateComm).
            return hop == null || hop.isHome ? "" : hop.displayName;
        }

        // A line when the control level dropped. The levels count up from NONE to FULL.
        void LookAtControl()
        {
            Vessel.ControlLevel level = vessel.CurrentControlLevel;
            if (controlWas.HasValue && level < controlWas.Value)
            {
                // name "signal" = the link home is down as well, which is then the cause.
                if (level == Vessel.ControlLevel.NONE) Note(vessel, "ctrl.none", linkWas == false ? "signal" : "", KfdLog.Repeat.Keep);
                else Note(vessel, "ctrl.partial", "", KfdLog.Repeat.Keep);
            }
            controlWas = level;
        }

        // Walks every part once for the engines, the parts that can break and the battery cells. A part walk, so only
        // after the vessel changed and at most once a second.
        void ReadLookLists()
        {
            lookEngines.Clear();
            lookMovers.Clear();
            lookWheels.Clear();
            lookCells.Clear();
            List<Part> parts = vessel.parts;
            if (parts == null) return;      // looksAreOld stays true: retry at the next look

            for (int i = 0; i < parts.Count; i++)
            {
                lookEngines.AddRange(parts[i].FindModulesImplementing<ModuleEngines>());
                lookMovers.AddRange(parts[i].FindModulesImplementing<ModuleDeployablePart>());
                // Wheels and landing legs carry the same damage module.
                lookWheels.AddRange(parts[i].FindModulesImplementing<ModuleWheels.ModuleWheelDamage>());
                foreach (PartResource cell in parts[i].Resources)
                {
                    if (cell.info.id == PartResourceLibrary.ElectricityHashcode) lookCells.Add(cell);
                }
            }

            // What left with a stage or blew up needs no memory.
            lookGone.Clear();
            foreach (PartModule module in lookWas.Keys)
            {
                if (module == null || module.vessel != vessel) lookGone.Add(module);
            }
            for (int i = 0; i < lookGone.Count; i++) lookWas.Remove(lookGone[i]);
            looksAreOld = false;
        }

        void LookAtBattery()
        {
            double amount = 0.0;
            double capacity = 0.0;
            for (int i = 0; i < lookCells.Count; i++)
            {
                PartResource cell = lookCells[i];
                if (cell == null || cell.part == null || cell.part.vessel != vessel)
                {
                    looksAreOld = true;
                    continue;
                }
                amount += cell.amount;
                capacity += cell.maxAmount;
            }
            if (capacity <= 0.0)
            {
                batteryWasEmpty = null;
                return;
            }
            bool empty = batteryWasEmpty == true ? amount < capacity * BATTERY_BACK : amount < BATTERY_EMPTY;
            if (empty && batteryWasEmpty == false) Note(vessel, "power.empty", "", KfdLog.Repeat.Keep);
            batteryWasEmpty = empty;
        }

        void LookAtParts()
        {
            for (int i = 0; i < lookEngines.Count; i++)
            {
                ModuleEngines engine = lookEngines[i];
                // Only an engine that is switched on counts.
                if (!IsLookGone(engine)) TurnedBad(engine, engine.EngineIgnited && engine.flameout, "engine.out");
            }
            for (int i = 0; i < lookMovers.Count; i++)
            {
                ModuleDeployablePart mover = lookMovers[i];
                if (!IsLookGone(mover)) TurnedBad(mover, mover.deployState == ModuleDeployablePart.DeployState.BROKEN, "broken");
            }
            for (int i = 0; i < lookWheels.Count; i++)
            {
                ModuleWheels.ModuleWheelDamage wheel = lookWheels[i];
                if (!IsLookGone(wheel)) TurnedBad(wheel, wheel.isDamaged, "broken");
            }
        }

        // Keeps what a module is now, and writes a line when it turned bad since the last look.
        void TurnedBad(PartModule module, bool bad, string what)
        {
            bool was;
            bool known = lookWas.TryGetValue(module, out was);
            lookWas[module] = bad;
            if (known && bad && !was) Note(vessel, what, PartTitle(module.part), KfdLog.Repeat.Count);
        }

        // As IsGone, for the lists of the looks.
        bool IsLookGone(PartModule module)
        {
            if (module != null && module.vessel == vessel) return false;
            looksAreOld = true;
            return true;
        }

        // The pack, the log and the lists of the STATUS window, stored in KfdKeys as the texts of kfdp.status,
        // kfdp.status.log and kfdp.status.lists.
        // kfdp.status: parts;saved;log;lists;near;nearest. An empty field = no data.
        // parts: how many parts the vessel has. saved: the game time of the newest save in the log, in whole s.
        // log, lists: the numbers at the head of kfdp.status.log and of kfdp.status.lists. The page asks for each of those
        // long texts only when its number is new.
        // near: how many vessels are nearby. nearest: name:m for the NEAREST_SENT nearest of them, the nearest first, a
        // comma between two. m: how far it is, in whole m.
        // kfdp.status.log: number;lines. A line is ut:what:name:count, a comma between two, the newest first, 200 at
        // most: the vessel's own lines and the game's. ut: the game time in whole s. name: the part, vessel, body or
        // kerbal it is about, empty = none. count: how many of the same happened in that moment. what is one of:
        // stage (name: the stage counter), liftoff (name: where from, by the game's name), air.out, air.in, suborbital,
        // orbit, escape, landed, splashed, soi.in, soi.out, dock, undock, lost.ground, lost.part, lost.heat, lost.water,
        // lost.pressure, lost.g, broken, crew.eva, crew.board, crew.moved, crew.lost, link.lost, link.back (name: the first
        // relay, empty = direct), ctrl.partial, ctrl.none (name: signal = the link is down too), engine.out, power.empty,
        // alarm, career.done, career.met, career.first, save.quick, save.auto, load.quick, load.revert.
        // kfdp.status.lists: number;comm;home;relays;station;sas;crew;broken;keys.
        // comm: 1 = the game runs CommNet, 0 = it is switched off in the game's settings. home: 1 = the vessel has a path
        // home, 0 = none, empty = it has no connection. relays: the relays of that path by name, from the vessel on, a
        // comma between two, empty = none. station: the ground station the path ends at. sas: a digit per mode of
        // SAS_MODES, 1 = the vessel can hold it. crew: name:level:job:part for every kerbal aboard, level 0 to 5.
        // broken: kind:part for every broken part, kind = panel, antenna, radiator, wheel or leg, empty = another kind.
        // keys: key:count:name for every name of action on a key, key = a name of KEY_NAMES, count = how many actions
        // of that name the key fires.
        // The page splits the pack, the log and the lists in ui/packs.js, and makes the words of each code in ui/logbook.js.
        void ReadStatus()
        {
            // Its own try/catch, for the reason ReadAscent has one.
            try
            {
                KfdLog log = KfdLog.Now;
                if (log == null || vessel.parts == null)
                {
                    SleepStatus();
                    return;
                }
                bool logIsNew = statusPack == null || KfdLog.Number != statusNumber;
                // The long texts first: the page asks for one as soon as it sees its new number.
                if (logIsNew)
                {
                    KfdKeys.StoreStatusLog(log.Text(vessel.persistentId));
                    statusSaved = Plain(Math.Floor(log.LastSave()));
                }
                FollowLists();
                int lists = listsText != null ? listsId : 0;
                string near = NearbyText();
                int parts = vessel.parts.Count;
                if (logIsNew || parts != statusParts || lists != statusLists || near != statusNear)
                {
                    statusParts = parts;
                    statusNumber = KfdLog.Number;
                    statusLists = lists;
                    statusNear = near;
                    statusPack = Whole(parts) + ";" + statusSaved + ";" + Whole(statusNumber) + ";" + (lists > 0 ? Whole(lists) : "") +
                        ";" + near;
                }
                KfdKeys.Store(KfdKeys.Group.Status, statusPack);
            }
            catch (Exception fault)
            {
                SleepStatus();
                LogOnce(ref saidStatusFault, "the STATUS numbers failed", fault);
            }
        }

        // Makes the text of kfdp.status.lists again once a second, and at once when the vessel or its parts changed or the
        // path home came or went. The number at its head goes up only when the text changed.
        void FollowLists()
        {
            // Its own try/catch: a fault in the lists must not cost the pack and the log.
            try
            {
                CommNetVessel link = vessel.connection;
                bool? home = link != null ? link.IsConnectedHome : (bool?)null;
                if (home != listsHome) listsAreOld = true;
                if (!listsAreOld && Time.time < nextListsAt) return;
                nextListsAt = Time.time + LOOK_EVERY_S;
                listsAreOld = false;
                listsHome = home;

                string text = ListsText(link, home == true);
                if (text == listsText) return;
                listsText = text;
                listsId++;
                KfdKeys.StoreStatusLists(Whole(listsId) + ";" + text);
            }
            catch (Exception fault)
            {
                listsText = null;
                KfdKeys.StoreStatusLists(null);
                LogOnce(ref saidListsFault, "the STATUS lists failed", fault);
            }
        }

        // The fields of kfdp.status.lists behind its number, in the order ReadStatus names. home: the vessel has a path home.
        string ListsText(CommNetVessel link, bool home)
        {
            StringBuilder text = listsBuilder;
            text.Length = 0;
            text.Append(CommNetScenario.CommNetEnabled ? '1' : '0').Append(';');
            if (link != null) text.Append(home ? '1' : '0');
            text.Append(';');
            string station = home ? AppendRelays(text, link) : "";
            text.Append(';').Append(station).Append(';');
            // The level of the pilot or the probe core alone: a mode that also wants a target or a node counts without one.
            for (int i = 0; i < SAS_MODES.Length; i++)
            {
                text.Append(APSkillExtensions.AvailableAtLevel(SAS_MODES[i], vessel) ? '1' : '0');
            }
            text.Append(';');
            AppendCrew(text);
            text.Append(';');
            AppendBroken(text);
            text.Append(';');
            TallyKeys();
            AppendKeys(text);
            return text.ToString();
        }

        // Adds the relays of the path home to text by name, from the vessel on, with commas between. Hands back the ground
        // station the path ends at, "" when the walk meets none.
        static string AppendRelays(StringBuilder text, CommNetVessel link)
        {
            CommPath path = link.ControlPath;
            CommNode at = link.Comm;
            int from = text.Length;
            for (int i = 0; path != null && at != null && i < path.Count; i++)
            {
                CommLink hop = path[i];
                // The far end of the hop, whichever of its two ends the walk came in at.
                at = hop.a == at ? hop.b : hop.a;
                if (at == null) break;
                if (at.isHome) return StationName(at);
                if (text.Length > from) text.Append(',');
                text.Append(PackSafe(at.displayName ?? ""));
            }
            return "";
        }

        // The name of a ground station without the body in front of it: "KSC" for the game's "Kerbin: KSC".
        // UNVERIFIED: every stock station is named that way. Read in the game's dictionary, not seen in the game.
        static string StationName(CommNode station)
        {
            string name = station.displayName;
            if (string.IsNullOrEmpty(name)) return "";
            // The game prints a station's name through its dictionary (read in the game's DLL, KbApp_VesselInfo.UpdateCommNet).
            name = Localizer.Format(name);
            int cut = name.IndexOf(": ", StringComparison.Ordinal);
            return PackSafe(cut < 0 ? name : name.Substring(cut + 2));
        }

        // Adds name:level:job:part for every kerbal aboard to text, with commas between. The walk over the parts is the one
        // the game makes its own crew list with (read in the game's DLL, Vessel.RebuildCrewList).
        void AppendCrew(StringBuilder text)
        {
            int from = text.Length;
            List<Part> parts = vessel.parts;
            for (int i = 0; i < parts.Count; i++)
            {
                List<ProtoCrewMember> seated = parts[i].protoModuleCrew;
                for (int k = 0; k < seated.Count; k++)
                {
                    ProtoCrewMember kerbal = seated[k];
                    if (kerbal == null) continue;
                    // The game's word for the job, as its config has it.
                    string job = kerbal.experienceTrait != null ? kerbal.experienceTrait.Title : kerbal.trait;
                    if (text.Length > from) text.Append(',');
                    text.Append(PackSafe(kerbal.name ?? "")).Append(':').Append(Whole(kerbal.experienceLevel)).Append(':');
                    text.Append(PackSafe(job ?? "")).Append(':').Append(PartTitle(parts[i]));
                }
            }
        }

        // Adds kind:part for every part that is broken now to text, with commas between. The two lists are the ones
        // ReadLookLists keeps for the log: after a change of the vessel they are up to a second old.
        void AppendBroken(StringBuilder text)
        {
            int from = text.Length;
            for (int i = 0; i < lookMovers.Count; i++)
            {
                ModuleDeployablePart mover = lookMovers[i];
                if (IsLookGone(mover) || mover.deployState != ModuleDeployablePart.DeployState.BROKEN) continue;
                if (text.Length > from) text.Append(',');
                text.Append(MoverKind(mover)).Append(':').Append(PartTitle(mover.part));
            }
            for (int i = 0; i < lookWheels.Count; i++)
            {
                ModuleWheels.ModuleWheelDamage wheel = lookWheels[i];
                if (IsLookGone(wheel) || !wheel.isDamaged) continue;
                ModuleWheelBase wheelBase = wheel.part.FindModuleImplementing<ModuleWheelBase>();
                bool isLeg = wheelBase != null && wheelBase.wheelType == WheelType.LEG;
                if (text.Length > from) text.Append(',');
                text.Append(isLeg ? "leg" : "wheel").Append(':').Append(PartTitle(wheel.part));
            }
        }

        // The kind of a part that folds out, as kfdp.status.lists names it. "" = none of the three.
        static string MoverKind(ModuleDeployablePart mover)
        {
            if (mover is ModuleDeployableSolarPanel) return "panel";
            if (mover is ModuleDeployableAntenna) return "antenna";
            if (mover is ModuleDeployableRadiator) return "radiator";
            return "";
        }

        // A part's title for a field of a text. "Part" for a part the game has no title for.
        static string PartTitle(Part part)
        {
            return PackSafe(part.partInfo != null && part.partInfo.title != null ? part.partInfo.title : "Part");
        }

        // Counts the names of the actions each key of KEY_GROUPS fires, by the game's own rule for a key press (read in the
        // game's DLL, ActionGroupList.ToggleGroup and BaseAction.AddAction).
        void TallyKeys()
        {
            tallyKeys.Clear();
            tallyNames.Clear();
            tallyCounts.Clear();
            // set: the game's action set in force, 0 = none. setOnly: that set overrides, so a key fires only what the set
            // gives it.
            int set = GameSettings.ADDITIONAL_ACTION_GROUPS ? vessel.GroupOverride : 0;
            bool setOnly = set > 0 && set <= vessel.OverrideDefault.Length && vessel.OverrideDefault[set - 1];
            List<Part> parts = vessel.parts;
            for (int i = 0; i < parts.Count; i++)
            {
                TallyActions(parts[i].Actions, set, setOnly);
                PartModuleList modules = parts[i].Modules;
                for (int m = 0; m < modules.Count; m++)
                {
                    if (modules[m].isEnabled) TallyActions(modules[m].Actions, set, setOnly);
                }
            }
        }

        // The actions of one part or module, for TallyKeys. An action can be on several keys.
        void TallyActions(List<BaseAction> actions, int set, bool setOnly)
        {
            for (int i = 0; i < actions.Count; i++)
            {
                BaseAction action = actions[i];
                if (!action.active || (action.advancedTweakable && !GameSettings.ADVANCED_TWEAKABLES)) continue;
                KSPActionGroup fires = setOnly ? KSPActionGroup.None : action.actionGroup;
                if (set > 0 && set <= action.overrideGroups.Length) fires |= action.overrideGroups[set - 1];
                for (int key = 0; key < KEY_GROUPS.Length; key++)
                {
                    if ((fires & KEY_GROUPS[key]) != 0) Tally(key, action.guiName ?? "");
                }
            }
        }

        void Tally(int key, string name)
        {
            for (int i = 0; i < tallyNames.Count; i++)
            {
                if (tallyKeys[i] != key || tallyNames[i] != name) continue;
                tallyCounts[i]++;
                return;
            }
            tallyKeys.Add(key);
            tallyNames.Add(name);
            tallyCounts.Add(1);
        }

        // Adds what TallyKeys counted to text as key:count:name with commas between, key by key.
        void AppendKeys(StringBuilder text)
        {
            int from = text.Length;
            for (int key = 0; key < KEY_GROUPS.Length; key++)
            {
                for (int i = 0; i < tallyNames.Count; i++)
                {
                    if (tallyKeys[i] != key) continue;
                    if (text.Length > from) text.Append(',');
                    text.Append(KEY_NAMES[key]).Append(':').Append(Whole(tallyCounts[i])).Append(':').Append(PackSafe(tallyNames[i]));
                }
            }
        }

        // The near and nearest fields of kfdp.status: how many vessels are nearby, then name:m for the nearest of them.
        // Nearby is every vessel the game has loaded.
        string NearbyText()
        {
            List<Vessel> loaded = FlightGlobals.VesselsLoaded;
            Vector3d here = vessel.GetWorldPos3D();
            int near = 0;
            int kept = 0;
            for (int i = 0; i < loaded.Count; i++)
            {
                Vessel other = loaded[i];
                if (other == null || other == vessel || IsGroundPiece(other.vesselType)) continue;
                double metres = (other.GetWorldPos3D() - here).magnitude;
                if (IsBad(metres)) continue;
                near++;
                if (kept == NEAREST_SENT && metres >= nearestM[kept - 1]) continue;

                // Into its place among those kept, the nearest first. From a full list the farthest falls out.
                int at = kept;
                if (kept < NEAREST_SENT) kept++;
                else at = kept - 1;
                while (at > 0 && nearestM[at - 1] > metres)
                {
                    nearest[at] = nearest[at - 1];
                    nearestM[at] = nearestM[at - 1];
                    at--;
                }
                nearest[at] = other;
                nearestM[at] = metres;
            }
            if (near == 0) return NO_ONE_NEAR;

            StringBuilder text = nearBuilder;
            text.Length = 0;
            text.Append(Whole(near)).Append(';');
            for (int i = 0; i < kept; i++)
            {
                if (i > 0) text.Append(',');
                text.Append(PackSafe(nearest[i].vesselName ?? "")).Append(':').Append(Plain(Math.Round(nearestM[i])));
                // No vessel is held on to past this sum.
                nearest[i] = null;
            }
            return text.ToString();
        }

        // Flags and parts that lie on the ground are vessels to the game. They do not count as vessels nearby.
        static bool IsGroundPiece(VesselType type)
        {
            return type == VesselType.Flag || type == VesselType.DeployedScienceController || type == VesselType.DeployedSciencePart ||
                type == VesselType.DroppedPart || type == VesselType.DeployedGroundPart;
        }

        void SleepStatus()
        {
            statusPack = null;
            listsText = null;
            listsAreOld = true;
            KfdKeys.Store(KfdKeys.Group.Status, null);
            KfdKeys.StoreStatusLog(null);
            KfdKeys.StoreStatusLists(null);
        }
    }
}
