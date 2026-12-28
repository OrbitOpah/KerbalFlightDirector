// The group Sci of KfdFlight: the pack kfdp.sci and the texts kfdp.sci.kinds and kfdp.sci.results for the SCI window: the
// experiments on board with what each has left to gain, and the results on board. And its six actions, which run, collect
// and send. AUTO and AUTO SEND act in every flight while they are on, page or no page.

using System;
using System.Collections;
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
        // 1 s between two looks at the experiments and the results: the game has no event for a result that is moved or dumped.
        const float SCI_LOOK_EVERY_S = 1f;
        // One more result counts as something to gain from this many science points on: the least that one decimal shows.
        const float SCI_GAIN_LEAST = 0.05f;
        // A result loses nothing by a transmission from this share on. Under 1 for the rounding of a float.
        const float SCI_FREE_LEAST = 0.999f;
        // How long a run may take from its start to its data, s. The game makes the data after the part's own animation.
        const float SCI_RUN_WAIT_S = 20f;

        // The six situations the game sorts science by, in the order of the cells in kfdp.sci.kinds, and their names in the
        // id of a subject.
        static readonly ExperimentSituations[] SCI_SITUATIONS =
        {
            ExperimentSituations.SrfLanded, ExperimentSituations.SrfSplashed, ExperimentSituations.FlyingLow,
            ExperimentSituations.FlyingHigh, ExperimentSituations.InSpaceLow, ExperimentSituations.InSpaceHigh,
        };
        static readonly string[] SCI_SITUATION_NAMES = Array.ConvertAll(SCI_SITUATIONS, situation => situation.ToString());

        // What RUN on the row of a kind would do now, see ReadSci for each. kfdp.sci.kinds names one by its name here in lower
        // case, and the page reads that name.
        enum SciCan { Run, Eva, Send, Holds, Used, Wait, Air, Crew, Ctrl, Shielded, Not }
        static readonly string[] SCI_CAN_WORDS = Array.ConvertAll(Enum.GetNames(typeof(SciCan)), name => name.ToLowerInvariant());

        // Where a result is, as its last field in kfdp.sci.results.
        const char SCI_IN_STORAGE = '0';
        const char SCI_IN_EXPERIMENT = '1';
        const char SCI_AT_ANTENNA = '2';
        // The state of the sending in kfdp.sci.
        const char SCI_SENDS_NOTHING = '0';
        const char SCI_SENDS = '1';
        const char SCI_NO_SIGNAL = '2';

        const BindingFlags SCI_HIDDEN = BindingFlags.Instance | BindingFlags.NonPublic;
        // The game's own run of an experiment, ModuleScienceExperiment.gatherData(bool showDialog). Private: the part's button
        // calls it with true, staging with false, and false leaves the results window closed (read in Assembly-CSharp.dll).
        static readonly MethodInfo SCI_GATHER =
            typeof(ModuleScienceExperiment).GetMethod("gatherData", SCI_HIDDEN, null, new Type[] { typeof(bool) }, null);
        static readonly object[] SCI_NO_WINDOW = { false };
        // The game's own check of where a kerbal's kit works, ModuleScienceExperiment.ValidEVASituation(). Private too.
        static readonly MethodInfo SCI_EVA_FITS =
            typeof(ModuleScienceExperiment).GetMethod("ValidEVASituation", SCI_HIDDEN, null, Type.EmptyTypes, null);
        // What an antenna sends at this moment: ModuleDataTransmitter.commStream, with the subject, the Mits of the whole
        // result and the Mits that are through. The game shows them only as a line on its own screen.
        static readonly FieldInfo SCI_STREAM = typeof(ModuleDataTransmitter).GetField("commStream", SCI_HIDDEN);
        static readonly FieldInfo SCI_STREAM_SUBJECT = SCI_STREAM != null ? SCI_STREAM.FieldType.GetField("subject") : null;
        static readonly FieldInfo SCI_STREAM_SIZE = SCI_STREAM != null ? SCI_STREAM.FieldType.GetField("fileSize") : null;
        static readonly FieldInfo SCI_STREAM_IN = SCI_STREAM != null ? SCI_STREAM.FieldType.GetField("dataIn", SCI_HIDDEN) : null;

        // A row of HERE: every experiment of the vessel with one experimentID.
        class SciKind
        {
            public string id;               // the game's experimentID, without the marks the texts split on
            public ScienceExperiment def;
            public string title;            // the game's title, without those marks
            // The kerbal's own while he sits in the ship: no part of the vessel has it, and modules stays empty.
            public bool outside;
            // The module the kind's numbers are read from: its first on the vessel, or the kerbal's in the game's catalogue.
            public ModuleScienceExperiment sample;
            public readonly List<ModuleScienceExperiment> modules = new List<ModuleScienceExperiment>();
            // The subject of this kind where the vessel is, and the place it was made for, see sciPlace.
            public string hereId;
            public int hereAt = -1;
            // What the last look found. next: the module RUN takes, null = none. home, send: science points, NaN = the kind
            // does not work here. cells: the eighteen fields of the six cells.
            public SciCan can;
            public ModuleScienceExperiment next;
            public int used;
            public bool gain;
            public bool board;
            public float home;
            public float send;
            public string cells;
        }

        // A result on board, or one the antenna has.
        class SciResult
        {
            public int id;                  // counts on from flight to flight
            public ScienceData data;
            // The experiment or the container it lies in. null = handed to the antenna.
            public IScienceDataContainer holder;
            public bool inExperiment;
            public bool send;               // the pick: true = SEND, false = KEEP
            public bool ordered;            // to be sent as soon as an antenna can, AUTO SEND or not
            public bool sent;               // the antenna is through with it
            public bool seen;               // scratch of a look: found on board
            public string kind;             // the id of its experiment
            public string title;
            public string body;
            public int situation;           // its place in SCI_SITUATIONS, -1 = not known
            public string biome;
            public float keeps;             // the share a transmission keeps, 0 to 1
            public float home;              // science points
            public float sendValue;
        }

        // An experiment a run was started on. waits: its old result is on the way into the storage, and it runs once it is empty.
        class SciRun
        {
            public ModuleScienceExperiment module;
            public float since;             // Time.time, s
            public bool waits;
        }

        bool sciAwake;              // kfdp.sci was asked for at the last sum
        bool sciIsOld = true;       // re-read the experiments and the containers of the vessel before the next look
        bool sciIsDirty = true;     // look at the next sum, not at the next second
        bool sciTableIsOld = true;  // make the cells of every kind again at the next look
        float nextSciLookAt;        // Time.time, s
        readonly List<ModuleScienceExperiment> sciModules = new List<ModuleScienceExperiment>();
        readonly List<ModuleScienceContainer> sciStores = new List<ModuleScienceContainer>();
        readonly List<SciKind> sciKinds = new List<SciKind>();
        // The kerbal's own kinds, read from the game's catalogue once per flight scene.
        readonly List<SciKind> sciKerbalKinds = new List<SciKind>();
        bool sciKerbalRead;
        bool sciCrewInside;         // a kerbal who can go outside sits in the vessel, as of the last look
        // The kinds whose switch is off, by id. A switch holds until the flight scene is left, as AUTO and AUTO SEND do.
        readonly HashSet<string> sciSwitchedOff = new HashSet<string>();
        bool sciAuto;
        bool sciAutoSend;
        // The place AUTO last acted for, see sciPlace. -1 = none yet, so the next look sees no change.
        int sciAutoAt = -1;

        // Where the vessel is, for science: the body, the situation, and the biome by the name in a subject's id and by the
        // name on the screen. sciPlace counts every change of the three.
        CelestialBody sciBody;
        ExperimentSituations sciSituation;
        string sciBiomeRaw;         // the game's own text behind the two names, kept to see a change
        string sciBiomeId = "";
        string sciBiomeName = "";
        int sciPlace;
        // The biomes of sciBody's map, each as it stands in a subject's id. null = not read for this body.
        string[] sciBiomeIds;
        float sciGain = 1f;         // the science gain of the game's difficulty: the points on the screen are times this
        float sciSignalBonus;       // what the signal adds to a transmission, 0.25 = a quarter more

        // The results on board in the order of the last look, and every result that look or the antenna knows, by its data.
        readonly List<SciResult> sciResults = new List<SciResult>();
        readonly Dictionary<ScienceData, SciResult> sciKnown = new Dictionary<ScienceData, SciResult>();
        // The science points of the results on board by subject, before the gain: one more result counts them as home.
        readonly Dictionary<string, float> sciBoard = new Dictionary<string, float>();
        int sciBoardMark;           // the count and the ids of the results on board at the last look, to see a change
        // Counts on from flight to flight, so an id never names two results.
        static int sciNextResult;
        // The results that are to be sent and still lie on board, and those the antenna has, in the order it sends them.
        readonly List<SciResult> sciDue = new List<SciResult>();
        readonly List<SciResult> sciBatch = new List<SciResult>();
        IScienceDataTransmitter sciSender;
        bool sciBatchEnded;         // the antenna is through with sciBatch: the next look clears it
        bool sciNoSignal;           // results are due and no antenna can send, as of the last look
        // The stream the antenna had at the last sum, the result in sciBatch it belongs to, -1 = none, and its share, 0 to 1.
        object sciStream;
        int sciStreamAt = -1;
        float sciShare;
        readonly List<SciRun> sciRuns = new List<SciRun>();

        // A stand-in the game's own sums are run on, so a subject of the save is never changed and none is added to it.
        readonly ScienceSubject sciStandIn = new ScienceSubject("", "", 1f, 1f, 1f);
        // Scratch, kept for the reason propFields is.
        readonly List<ScienceData> sciSendList = new List<ScienceData>();
        readonly List<ScienceData> sciGone = new List<ScienceData>();
        readonly StringBuilder sciBuilder = new StringBuilder();
        readonly StringBuilder sciCellBuilder = new StringBuilder();
        string sciPackHead;         // the fields of kfdp.sci a look makes. null = no look yet
        string sciKindsText;        // kfdp.sci.kinds as last stored, without its number. null = none is stored
        string sciResultsText;      // the same for kfdp.sci.results
        // The numbers at the heads of the two texts. They count on from flight to flight, for the reason listsId does.
        static int sciKindsNumber;
        static int sciResultsNumber;
        bool saidSciFault;
        bool saidSciPackFault;
        bool saidSciPlaceFault;
        bool saidNoGather;

        void StartSci()
        {
            GameEvents.OnScienceRecieved.Add(SciEarned);
            GameEvents.OnExperimentDeployed.Add(SciDataCame);
            GameEvents.onVesselSituationChange.Add(SciSituation);
        }

        void StopSci()
        {
            GameEvents.OnScienceRecieved.Remove(SciEarned);
            GameEvents.OnExperimentDeployed.Remove(SciDataCame);
            GameEvents.onVesselSituationChange.Remove(SciSituation);
        }

        // Fired when the save is given science points for a result, sent or recovered (ResearchAndDevelopment.SubmitScienceData,
        // read in Assembly-CSharp.dll).
        void SciEarned(float points, ScienceSubject subject, ProtoVessel source, bool reverseEngineered)
        {
            sciTableIsOld = true;
            sciIsDirty = true;
        }

        // Fired when an experiment has made its data (ModuleScienceExperiment, read in Assembly-CSharp.dll).
        void SciDataCame(ScienceData data)
        {
            sciTableIsOld = true;
            sciIsDirty = true;
        }

        void SciSituation(GameEvents.HostedFromToAction<Vessel, Vessel.Situations> change)
        {
            if (change.host == vessel) sciIsDirty = true;
        }

        // Another vessel has other experiments and other results. The switches, AUTO and AUTO SEND stay as they are.
        void ForgetSci()
        {
            sciIsOld = true;
            sciIsDirty = true;
            sciTableIsOld = true;
            sciResults.Clear();
            sciKnown.Clear();
            sciDue.Clear();
            sciBatch.Clear();
            sciRuns.Clear();
            sciSender = null;
            sciBatchEnded = false;
            sciNoSignal = false;
            sciStream = null;
            sciStreamAt = -1;
            sciAutoAt = -1;
        }

        // Every sum, page or no page: carries out what the actions asked for and follows a run and a transmission. Looks at
        // the science once a second, and only while the page asks, AUTO is on or a result is on its way out.
        void FollowSci()
        {
            // Its own try/catch: a fault in a part's own code must not stop the sums.
            try
            {
                SetSci();
                if (sciRuns.Count > 0) FollowRuns();
                if (sciBatch.Count > 0 && !sciBatchEnded) FollowBatch();
                if (!sciAwake && !sciAuto && sciDue.Count == 0 && sciBatch.Count == 0) return;
                if (!sciIsDirty && Time.time < nextSciLookAt) return;
                LookAtSci();
            }
            catch (Exception fault)
            {
                LogOnce(ref saidSciFault, "the SCI look failed", fault);
            }
        }

        // What the SCI window cannot get from Telemachus, stored in KfdKeys as the one text of kfdp.sci:
        // game;situation;has;biome;kinds;results;auto;autoSend;storage;sending;share;queue. The same order is in ui/packs.js.
        // game: 1 = the save has science, 0 = none, as a sandbox game: the fields from kinds on are then empty or 0.
        // situation: where the vessel is for science, 0 to 5: landed, splashed, flying low, flying high, space low, space
        // high. has: a digit per situation in that order, 1 = the body has it. biome: the biome there by the game's name.
        // kinds, results: the numbers at the heads of kfdp.sci.kinds and kfdp.sci.results, empty = no such text. The page
        // asks for each of those long texts only when its number is new.
        // auto, autoSend: 1 = AUTO or AUTO SEND is on. storage: 1 = a part of the vessel stores results.
        // sending: 0 = nothing is to be sent, 1 = the antenna sends, 2 = results wait and no antenna can send. share: how far
        // the result that is sent is, 0 to 1, empty = not known. queue: the ids of the results that are sent or wait, the one
        // that is sent first, a comma between two.
        // kfdp.sci.kinds: number;kinds. A kind is every experiment on board with one id, a comma between two, sorted by id:
        // id:title:count:used:once:out:switch:can:gain:board:home:send, then left:held:biome for each of the six situations.
        // count: its parts on board. used: those of them that are used up. once 1 = it works once. out 1 = it is the
        // kerbal's own and he sits in the ship. switch: its switch for AUTO, 1 or 0, empty = it has none. can: what RUN on
        // its row would do now. run = it runs. eva = a kerbal has to go outside for it. send = it holds its result and the
        // vessel has no storage. holds = it holds its result and no storage takes it. used = every part of it is used up.
        // wait = a run is on its way. air = it needs air and the body has none. crew, ctrl, shielded = the game refuses
        // for want of crew, of control, or under a fairing. not = it does not work in this situation.
        // gain 1 = one more result here is worth having. board 1 = a result for this place is on board.
        // home, send: the science points one more result here brings, the results on board counted as home; empty = it does
        // not work here. left: the share of the situation's science that is not home yet, 0 to 1, the mean of the map's
        // biomes where biome is 1; empty = it does not work there. held: the share the results on board cover.
        // kfdp.sci.results: number;results, a comma between two: id:kind:title:body:situation:biome:keeps:home:send:then:at.
        // kind, title: the id and the title of its experiment. body, situation, biome: where it was made. keeps: the share
        // a transmission keeps, 0 to 1. home, send: its science points either way. then: 1 = SEND, 0 = KEEP. at: 0 = in the
        // storage, 1 = in its experiment, 2 = the antenna has it.
        void ReadSci()
        {
            // Its own try/catch, for the reason ReadAscent has one.
            try
            {
                if (!sciAwake)
                {
                    sciAwake = true;
                    sciIsDirty = true;
                }
                // FollowSci has looked already where a look was due. This one is the first after the page asked.
                if (sciIsDirty || sciPackHead == null) LookAtSci();

                sciBuilder.Length = 0;
                sciBuilder.Append(sciPackHead).Append(';');
                AppendSending(sciBuilder);
                KfdKeys.Store(KfdKeys.Group.Sci, sciBuilder.ToString());
            }
            catch (Exception fault)
            {
                KfdKeys.Store(KfdKeys.Group.Sci, null);
                LogOnce(ref saidSciPackFault, "the SCI numbers failed", fault);
            }
        }

        void SleepSci()
        {
            sciAwake = false;
            sciKindsText = null;
            sciResultsText = null;
            KfdKeys.Store(KfdKeys.Group.Sci, null);
            KfdKeys.StoreSciKinds(null);
            KfdKeys.StoreSciResults(null);
        }

        // Adds the last three fields of kfdp.sci to text: sending;share;queue.
        void AppendSending(StringBuilder text)
        {
            // The result the antenna is at: the first of the batch it is not through with.
            int first = 0;
            while (first < sciBatch.Count && sciBatch[first].sent) first++;
            // An antenna that is through with all of them stays busy for a few seconds more: that is no sending.
            bool sends = sciBatch.Count > 0 && !sciBatchEnded && (first < sciBatch.Count || sciDue.Count > 0);

            text.Append(sends ? SCI_SENDS : sciNoSignal ? SCI_NO_SIGNAL : SCI_SENDS_NOTHING).Append(';');
            // A result the antenna has not begun is at 0.
            if (sends && first < sciBatch.Count) text.Append(first == sciStreamAt ? SciShare(sciShare) : "0");
            text.Append(';');

            bool any = false;
            for (int i = first; sends && i < sciBatch.Count; i++)
            {
                if (sciBatch[i].sent) continue;
                if (any) text.Append(',');
                any = true;
                text.Append(Whole(sciBatch[i].id));
            }
            for (int i = 0; i < sciDue.Count; i++)
            {
                if (any) text.Append(',');
                any = true;
                text.Append(Whole(sciDue[i].id));
            }
        }

        // One look: where the vessel is, its experiments and results, what each kind can do and gain, then AUTO, the
        // sending, and the texts for the page.
        void LookAtSci()
        {
            nextSciLookAt = Time.time + SCI_LOOK_EVERY_S;
            sciIsDirty = false;
            ReadSciPlace();

            bool hasScience = ResearchAndDevelopment.Instance != null;
            if (!hasScience)
            {
                sciKinds.Clear();
                sciResults.Clear();
                sciDue.Clear();
                sciIsOld = true;
                sciKindsText = null;
                sciResultsText = null;
                KfdKeys.StoreSciKinds(null);
                KfdKeys.StoreSciResults(null);
            }
            else
            {
                sciGain = HighLogic.CurrentGame.Parameters.Career.ScienceGainMultiplier;
                sciSignalBonus = SignalBonus();
                ProtoCrewMember kerbal = vessel.isEVA ? null : FirstCrew();
                bool crewInside = kerbal != null;
                if (crewInside && !sciKerbalRead) ReadKerbalKinds(kerbal);
                if (sciIsOld) ReadSciParts();
                if (crewInside != sciCrewInside)
                {
                    sciCrewInside = crewInside;
                    ListKinds();
                }
                ReadResults();
                ReadKinds();
                if (sciAuto) FollowAuto();
                FollowSends();
            }

            sciBuilder.Length = 0;
            sciBuilder.Append(hasScience ? '1' : '0').Append(';');
            sciBuilder.Append(Whole(Array.IndexOf(SCI_SITUATIONS, sciSituation))).Append(';');
            for (int i = 0; i < SCI_SITUATIONS.Length; i++) sciBuilder.Append(BodyHas(sciBody, SCI_SITUATIONS[i]) ? '1' : '0');
            sciBuilder.Append(';').Append(sciBiomeName).Append(';');
            if (sciAwake && hasScience) StoreSciTexts();
            if (sciKindsText != null) sciBuilder.Append(Whole(sciKindsNumber));
            sciBuilder.Append(';');
            if (sciResultsText != null) sciBuilder.Append(Whole(sciResultsNumber));
            sciBuilder.Append(';').Append(sciAuto ? '1' : '0').Append(';').Append(sciAutoSend ? '1' : '0');
            sciBuilder.Append(';').Append(hasScience && sciStores.Count > 0 ? '1' : '0');
            sciPackHead = sciBuilder.ToString();
        }

        // Where the vessel is, for science. The biome as a run takes it: the place the vessel stands at where the game names
        // one, as the launch pad, else the biome of the map (ModuleScienceExperiment, read in Assembly-CSharp.dll).
        void ReadSciPlace()
        {
            CelestialBody body = vessel.mainBody;
            ExperimentSituations situation = ScienceUtil.GetExperimentSituation(vessel);
            Vessel at = vessel.EVALadderVessel;
            bool named = !string.IsNullOrEmpty(at.landedAt);
            string raw = named ? at.landedAt : ScienceUtil.GetExperimentBiome(body, at.latitude, at.longitude);
            if (body == sciBody && situation == sciSituation && raw == sciBiomeRaw) return;

            if (body != sciBody)
            {
                sciBiomeIds = null;
                sciTableIsOld = true;
            }
            sciBody = body;
            sciSituation = situation;
            sciBiomeRaw = raw;
            string biome = named ? Vessel.GetLandedAtString(raw) : raw;
            string name = named ? Localizer.Format(at.displaylandedAt) : ScienceUtil.GetBiomedisplayName(body, biome);
            if (string.IsNullOrEmpty(name)) name = biome;
            // The game takes the spaces out of a biome for the id of a subject (ScienceSubject, read in Assembly-CSharp.dll).
            sciBiomeId = (biome ?? "").Replace(" ", "");
            sciBiomeName = PackSafe(name ?? "");
            sciPlace++;
        }

        // What the signal adds to a transmission, as the game's results window works it out (ExperimentResultDialogPage, read
        // in Assembly-CSharp.dll). 0 with CommNet off.
        float SignalBonus()
        {
            CommNetVessel link = vessel.connection;
            if (!CommNetScenario.CommNetEnabled || link == null || link.Comm == null || link.ControlPath == null) return 0f;
            if (link.Comm.scienceCurve == null) return 0f;
            return (float)link.Comm.scienceCurve.Evaluate(link.ControlPath.signalStrength);
        }

        // The first kerbal in the vessel who can go outside: a tourist cannot. null = none.
        ProtoCrewMember FirstCrew()
        {
            if (vessel.GetCrewCount() == 0) return null;

            List<ProtoCrewMember> crew = vessel.GetVesselCrew();
            for (int i = 0; i < crew.Count; i++)
            {
                if (crew[i] != null && crew[i].type == ProtoCrewMember.KerbalType.Crew) return crew[i];
            }
            return null;
        }

        // The experiments a kerbal has outside the ship, from his part in the game's catalogue. One that needs a kit from
        // his inventory is left out.
        void ReadKerbalKinds(ProtoCrewMember kerbal)
        {
            sciKerbalRead = true;
            AvailablePart info = PartLoader.getPartInfoByName(kerbal.GetKerbalEVAPartName());
            if (info == null || info.partPrefab == null) return;

            PartModuleList modules = info.partPrefab.Modules;
            for (int i = 0; i < modules.Count; i++)
            {
                ModuleScienceExperiment own = modules[i] as ModuleScienceExperiment;
                if (own == null || own.requiresInventoryPart) continue;

                ScienceExperiment def = ResearchAndDevelopment.GetExperiment(own.experimentID);
                if (def == null) continue;
                sciKerbalKinds.Add(new SciKind { id = PackSafe(def.id), def = def, title = PackSafe(def.experimentTitle ?? ""),
                    outside = true, sample = own });
            }
        }

        // Walks every part of the vessel once and keeps its experiments and its containers for results.
        void ReadSciParts()
        {
            sciModules.Clear();
            sciStores.Clear();
            List<Part> parts = vessel.parts;
            if (parts == null) return;      // sciIsOld stays true: retry at the next look

            for (int i = 0; i < parts.Count; i++)
            {
                PartModuleList modules = parts[i].Modules;
                for (int k = 0; k < modules.Count; k++)
                {
                    if (modules[k] is ModuleScienceExperiment experiment) sciModules.Add(experiment);
                    else if (modules[k] is ModuleScienceContainer store) sciStores.Add(store);
                }
            }
            sciIsOld = false;
            ListKinds();
        }

        // Sorts the experiments of the vessel into kinds, and adds the kerbal's own while one sits in the ship. A kind the
        // research building does not allow yet is left out: the game gives it no button either.
        void ListKinds()
        {
            sciKinds.Clear();
            for (int i = 0; i < sciModules.Count; i++)
            {
                ModuleScienceExperiment module = sciModules[i];
                if (module.requiresInventoryPart && !HasKit(module)) continue;

                SciKind kind = FindKind(PackSafe(module.experimentID ?? ""));
                if (kind == null)
                {
                    ScienceExperiment def = module.experiment ?? ResearchAndDevelopment.GetExperiment(module.experimentID);
                    if (def == null || !def.IsUnlocked()) continue;
                    kind = new SciKind { id = PackSafe(def.id), def = def, title = PackSafe(def.experimentTitle ?? ""), sample = module };
                    sciKinds.Add(kind);
                }
                kind.modules.Add(module);
            }
            for (int i = 0; sciCrewInside && i < sciKerbalKinds.Count; i++)
            {
                SciKind own = sciKerbalKinds[i];
                if (FindKind(own.id) == null && own.def.IsUnlocked()) sciKinds.Add(own);
            }
            // By id, so the text stays the same when the game sorts the parts anew.
            sciKinds.Sort((one, other) => string.CompareOrdinal(one.id, other.id));
            sciTableIsOld = true;
        }

        // True when the kerbal carries the part his experiment needs.
        static bool HasKit(ModuleScienceExperiment module)
        {
            ModuleInventoryPart bag = module.part.FindModuleImplementing<ModuleInventoryPart>();
            return bag != null && bag.ContainsPart(module.requiredInventoryPart);
        }

        SciKind FindKind(string id)
        {
            for (int i = 0; i < sciKinds.Count; i++)
            {
                if (sciKinds[i].id == id) return sciKinds[i];
            }
            return null;
        }

        // True for a module that blew up or left with a dropped stage. It is skipped, and the lists are read again.
        bool IsSciGone(PartModule module)
        {
            if (module != null && module.vessel == vessel) return false;
            sciIsOld = true;
            sciIsDirty = true;
            return true;
        }

        // Lists the results on board and works out what each is worth. The containers first: a result on its way from an
        // experiment into one lies in both for a moment.
        void ReadResults()
        {
            foreach (SciResult known in sciKnown.Values) known.seen = false;
            sciResults.Clear();
            sciBoard.Clear();
            for (int i = 0; i < sciStores.Count; i++)
            {
                ModuleScienceContainer store = sciStores[i];
                if (!IsSciGone(store) && store.GetScienceCount() > 0) KeepResults(store, store.GetData(), false);
            }
            for (int i = 0; i < sciModules.Count; i++)
            {
                ModuleScienceExperiment module = sciModules[i];
                if (!IsSciGone(module) && module.GetScienceCount() > 0) KeepResults(module, module.GetData(), true);
            }

            if (sciBatchEnded) EndBatch();
            sciGone.Clear();
            foreach (SciResult known in sciKnown.Values)
            {
                if (!known.seen && !sciBatch.Contains(known)) sciGone.Add(known.data);
            }
            for (int i = 0; i < sciGone.Count; i++) sciKnown.Remove(sciGone[i]);

            int mark = sciResults.Count;
            for (int i = 0; i < sciResults.Count; i++)
            {
                ValueResult(sciResults[i]);
                mark = mark * 31 + sciResults[i].id;
            }
            // What the antenna is not through with counts as on board too: the save has its points only once it is sent.
            for (int i = 0; i < sciBatch.Count; i++)
            {
                if (!sciBatch[i].sent && !sciBatch[i].seen) ValueResult(sciBatch[i]);
            }
            if (mark != sciBoardMark) sciTableIsOld = true;
            sciBoardMark = mark;
        }

        void KeepResults(IScienceDataContainer holder, ScienceData[] held, bool inExperiment)
        {
            for (int i = 0; held != null && i < held.Length; i++)
            {
                ScienceData data = held[i];
                if (data == null) continue;

                SciResult result;
                if (!sciKnown.TryGetValue(data, out result))
                {
                    result = NewResult(data);
                    sciKnown.Add(data, result);
                }
                // One the antenna has still lies in its experiment until the game has emptied that, in a coroutine of its
                // own. Whether the antenna gave one back is seen when it is through with the batch.
                if (result.seen || (!sciBatchEnded && sciBatch.Contains(result))) continue;
                result.seen = true;
                result.holder = holder;
                result.inExperiment = inExperiment;
                sciResults.Add(result);
            }
        }

        // A result seen for the first time: its pick is KEEP.
        SciResult NewResult(ScienceData data)
        {
            SciResult result = new SciResult { id = ++sciNextResult, data = data, situation = -1 };
            result.kind = result.title = result.body = result.biome = "";
            // Its own try/catch: a subject with an id the game cannot split costs this result its place, not the look.
            try
            {
                ReadMadeAt(result, data.subjectID ?? "");
            }
            catch (Exception fault)
            {
                LogOnce(ref saidSciPlaceFault, "where a result of SCI was made could not be read", fault);
            }
            return result;
        }

        // Where a result was made, read out of the id of its subject by the game's own split: experiment@body, the
        // situation and the biome in one word.
        static void ReadMadeAt(SciResult result, string subject)
        {
            int at = subject.IndexOf('@');
            if (at <= 0) return;

            result.kind = PackSafe(subject.Substring(0, at));
            ScienceExperiment def = ResearchAndDevelopment.GetExperiment(subject.Substring(0, at));
            if (def == null) return;
            result.title = PackSafe(def.experimentTitle ?? "");

            string bodyName;
            string biome;
            ExperimentSituations situation;
            ScienceUtil.GetExperimentFieldsFromScienceID(subject, out bodyName, out situation, out biome);
            if (string.IsNullOrEmpty(bodyName)) return;
            result.body = PackSafe(bodyName);
            result.situation = Array.IndexOf(SCI_SITUATIONS, situation);
            if (string.IsNullOrEmpty(biome)) return;

            CelestialBody body = FlightGlobals.Bodies.Find(one => one.bodyName == bodyName);
            string name = body != null ? ScienceUtil.GetBiomedisplayName(body, biome) : "";
            result.biome = PackSafe(string.IsNullOrEmpty(name) ? biome : name);
        }

        // What a result on board is worth at home and sent, the results before it in the list counted as home.
        void ValueResult(SciResult result)
        {
            ScienceData data = result.data;
            result.keeps = Mathf.Clamp01(data.baseTransmitValue);
            result.home = 0f;
            result.sendValue = 0f;
            ScienceSubject subject = ResearchAndDevelopment.GetSubjectByID(data.subjectID);
            if (subject == null) return;

            float board;
            sciBoard.TryGetValue(data.subjectID, out board);
            float earned = subject.science + board;
            float home = Worth(subject, null, 0f, earned, data.dataAmount, data.scienceValueRatio, 1f);
            float share = SendShare(subject, null, 0f, earned, data.dataAmount, data.scienceValueRatio, data.baseTransmitValue, home);
            result.keeps = Mathf.Clamp01(share);
            result.home = home * sciGain;
            result.sendValue = Worth(subject, null, 0f, earned, data.dataAmount, data.scienceValueRatio, share) * sciGain;
            sciBoard[data.subjectID] = board + home;
        }

        // The science points a result of dataAmount Mits brings for a subject that has earned points already: the game's own
        // sum, run on the stand-in. known: the subject in the save. Without one, def and situationValue say what a new one is.
        float Worth(ScienceSubject known, ScienceExperiment def, float situationValue, float earned, float dataAmount, float ratio,
            float share)
        {
            ScienceSubject subject = sciStandIn;
            subject.dataScale = known != null ? known.dataScale : def.dataScale;
            subject.subjectValue = known != null ? known.subjectValue : situationValue;
            subject.scienceCap = known != null ? known.scienceCap : def.scienceCap * situationValue;
            subject.applyScienceScale = known != null ? known.applyScienceScale : def.applyScienceScale;
            subject.science = earned;
            // The game scales a subject down as its points go up, unless the experiment says not to
            // (ResearchAndDevelopment.SubmitScienceData, read in Assembly-CSharp.dll).
            if (subject.applyScienceScale) subject.scientificValue = ResearchAndDevelopment.GetSubjectValue(earned, subject);
            else subject.scientificValue = known != null ? known.scientificValue : 1f;
            return ResearchAndDevelopment.GetScienceValue(dataAmount, ratio, subject, share);
        }

        // The share of a result a transmission keeps: the experiment's own, raised by what the signal adds, and never so high
        // that sending brings more than home. The game's results window does the same sum (ExperimentResultDialogPage).
        float SendShare(ScienceSubject known, ScienceExperiment def, float situationValue, float earned, float dataAmount, float ratio,
            float baseShare, float home)
        {
            float plain = Worth(known, def, situationValue, earned, dataAmount, ratio, baseShare);
            if (home <= 0f || plain <= 0f) return baseShare;

            float bonus = 1f + sciSignalBonus;
            if (plain * bonus > home) bonus = home / plain;
            return baseShare * bonus;
        }

        // What each kind can do and gain where the vessel is, and its cells when the table is old.
        void ReadKinds()
        {
            float situationValue = SituationValue(sciBody, sciSituation);
            for (int i = 0; i < sciKinds.Count; i++)
            {
                SciKind kind = sciKinds[i];
                ScienceExperiment def = kind.def;
                bool works = def.IsAvailableWhile(sciSituation, sciBody);
                kind.home = float.NaN;
                kind.send = float.NaN;
                kind.gain = false;
                kind.board = false;
                if (works)
                {
                    if (kind.hereAt != sciPlace)
                    {
                        kind.hereAt = sciPlace;
                        kind.hereId = SubjectFront(def, sciBody, Array.IndexOf(SCI_SITUATIONS, sciSituation)) +
                            (def.BiomeIsRelevantWhile(sciSituation) ? sciBiomeId : "");
                    }
                    ScienceSubject known = ResearchAndDevelopment.GetSubjectByID(kind.hereId);
                    float board;
                    // A result that is worth nothing any more is on board all the same.
                    kind.board = sciBoard.TryGetValue(kind.hereId, out board);
                    float earned = (known != null ? known.science : 0f) + board;
                    float amount = def.baseValue * def.dataScale;
                    float ratio = kind.sample.scienceValueRatio;
                    float home = Worth(known, def, situationValue, earned, amount, ratio, 1f);
                    float share = SendShare(known, def, situationValue, earned, amount, ratio, kind.sample.xmitDataScalar, home);
                    kind.home = home * sciGain;
                    kind.send = Worth(known, def, situationValue, earned, amount, ratio, share) * sciGain;
                    kind.gain = kind.home >= SCI_GAIN_LEAST;
                }
                Judge(kind, works);
                if (sciTableIsOld || kind.cells == null) kind.cells = Cells(kind);
            }
            sciTableIsOld = false;
        }

        // The id of a subject up to its biome: experiment@body and the situation, as the game writes it (ScienceSubject, read
        // in Assembly-CSharp.dll).
        static string SubjectFront(ScienceExperiment def, CelestialBody body, int situation)
        {
            return def.id + "@" + body.name + SCI_SITUATION_NAMES[situation];
        }

        // What RUN on the row of a kind would do now, and with which of its parts.
        void Judge(SciKind kind, bool works)
        {
            kind.next = null;
            kind.used = 0;
            ModuleScienceExperiment ready = null;
            ModuleScienceExperiment holding = null;
            bool running = false;
            bool refused = false;
            SciCan why = SciCan.Not;
            for (int i = 0; i < kind.modules.Count; i++)
            {
                ModuleScienceExperiment module = kind.modules[i];
                if (IsSciGone(module)) continue;
                // One that works once is used from its run on, also while its result is still in it.
                if (module.Inoperable || (!module.rerunnable && module.Deployed))
                {
                    kind.used++;
                    continue;
                }
                if (IsRunning(module))
                {
                    running = true;
                    continue;
                }
                SciCan reason;
                if (IsRefused(module, kind.def, out reason))
                {
                    if (!refused) why = reason;
                    refused = true;
                    continue;
                }
                if (module.HasExperimentData) holding = holding ?? module;
                else ready = ready ?? module;
            }

            if (kind.def.requireAtmosphere && !sciBody.atmosphere) kind.can = SciCan.Air;
            else if (!works) kind.can = SciCan.Not;
            else if (kind.outside) kind.can = SciCan.Eva;
            else if (ready != null) SetRun(kind, ready);
            else if (holding != null) JudgeHolding(kind, holding);
            else if (running) kind.can = SciCan.Wait;
            else if (refused) kind.can = why;
            else kind.can = SciCan.Used;
        }

        static void SetRun(SciKind kind, ModuleScienceExperiment module)
        {
            kind.can = SciCan.Run;
            kind.next = module;
        }

        // Every free part of the kind still holds its result. RUN moves one into the storage first, where a storage takes it.
        void JudgeHolding(SciKind kind, ModuleScienceExperiment holding)
        {
            if (sciStores.Count == 0)
            {
                kind.can = SciCan.Send;
                return;
            }
            SciResult held = HeldBy(holding);
            if (holding.dataIsCollectable && held != null && StoreFor(held.data) != null) SetRun(kind, holding);
            else kind.can = SciCan.Holds;
        }

        // True when the game would refuse a run of this part, with the reason. The checks and their order are those of
        // ModuleScienceExperiment.DeployExperiment and gatherData, read in Assembly-CSharp.dll.
        bool IsRefused(ModuleScienceExperiment module, ScienceExperiment def, out SciCan why)
        {
            why = SciCan.Shielded;
            if (!module.availableShielded && module.part.ShieldedFromAirstream) return true;

            string message = "";
            ExperimentUsageReqs needs = (ExperimentUsageReqs)module.usageReqMaskInternal;
            if (!ScienceUtil.RequiredUsageInternalAvailable(vessel, module.part, needs, def, ref message))
            {
                bool control = (needs & ExperimentUsageReqs.VesselControl) != 0 && !vessel.IsControllable;
                why = needs == ExperimentUsageReqs.Never ? SciCan.Not : control ? SciCan.Ctrl : SciCan.Crew;
                return true;
            }
            why = SciCan.Wait;
            if (module.useCooldown && module.cooldownTimer > 0.0) return true;

            why = SciCan.Not;
            if (module.requiresEVASituation && SCI_EVA_FITS != null && !(bool)SCI_EVA_FITS.Invoke(module, null)) return true;

            why = SciCan.Shielded;
            return def.requireAtmosphere && module.part.ShieldedFromAirstream;
        }

        bool IsRunning(ModuleScienceExperiment module)
        {
            for (int i = 0; i < sciRuns.Count; i++)
            {
                if (sciRuns[i].module == module) return true;
            }
            return false;
        }

        // The result that lies in this experiment, as the last look found it. null = none.
        SciResult HeldBy(ModuleScienceExperiment module)
        {
            for (int i = 0; i < sciResults.Count; i++)
            {
                if (ReferenceEquals(sciResults[i].holder, module)) return sciResults[i];
            }
            return null;
        }

        // The first container of the vessel that takes this result: one with room that does not hold its subject already,
        // or that may hold a subject twice (ModuleScienceContainer.StoreData, read in Assembly-CSharp.dll). null = none.
        ModuleScienceContainer StoreFor(ScienceData data)
        {
            for (int i = 0; i < sciStores.Count; i++)
            {
                ModuleScienceContainer store = sciStores[i];
                if (IsSciGone(store)) continue;
                // capacity 0: no limit.
                bool room = store.capacity == 0 || store.GetScienceCount() < store.capacity;
                if (room && (store.allowRepeatedSubjects || !store.HasData(data))) return store;
            }
            return null;
        }

        // The eighteen fields of a kind's six cells: left:held:biome for each situation, see ReadSci.
        string Cells(SciKind kind)
        {
            ScienceExperiment def = kind.def;
            if (sciBiomeIds == null) sciBiomeIds = BiomeIds(sciBody);
            StringBuilder text = sciCellBuilder;
            text.Length = 0;
            for (int i = 0; i < SCI_SITUATIONS.Length; i++)
            {
                ExperimentSituations situation = SCI_SITUATIONS[i];
                if (i > 0) text.Append(':');
                if (!def.IsAvailableWhile(situation, sciBody) || !BodyHas(sciBody, situation))
                {
                    text.Append("::0");
                    continue;
                }

                float situationValue = SituationValue(sciBody, situation);
                string front = SubjectFront(def, sciBody, i);
                bool perBiome = def.BiomeIsRelevantWhile(situation) && sciBiomeIds.Length > 0;
                float left = 0f;
                float held = 0f;
                if (perBiome)
                {
                    for (int k = 0; k < sciBiomeIds.Length; k++) AddCell(front + sciBiomeIds[k], def, situationValue, ref left, ref held);
                    left /= sciBiomeIds.Length;
                    held /= sciBiomeIds.Length;
                }
                else
                {
                    AddCell(front, def, situationValue, ref left, ref held);
                }
                text.Append(SciShare(left)).Append(':').Append(SciShare(held)).Append(':').Append(perBiome ? '1' : '0');
            }
            return text.ToString();
        }

        // Adds one subject to the sums of a cell: the share of its science that is not home yet, and the share of it the
        // results on board cover. A subject the save does not have yet is all to gain.
        void AddCell(string id, ScienceExperiment def, float situationValue, ref float left, ref float held)
        {
            ScienceSubject known = ResearchAndDevelopment.GetSubjectByID(id);
            float cap = known != null ? known.scienceCap : def.scienceCap * situationValue;
            if (!(cap > 0f)) return;

            float board;
            sciBoard.TryGetValue(id, out board);
            float open = Mathf.Clamp01(1f - (known != null ? known.science : 0f) / cap);
            left += open;
            held += Mathf.Min(open, board / cap);
        }

        // The biomes of a body's map, each as it stands in the id of a subject. The places of the space centre, which the
        // game counts as biomes of their own for a landed vessel, are not among them.
        static string[] BiomeIds(CelestialBody body)
        {
            if (body.BiomeMap == null || body.BiomeMap.Attributes == null) return new string[0];

            CBAttributeMapSO.MapAttribute[] biomes = body.BiomeMap.Attributes;
            string[] ids = new string[biomes.Length];
            for (int i = 0; i < biomes.Length; i++) ids[i] = (biomes[i].name ?? "").Replace(" ", "");
            return ids;
        }

        // True when a vessel can be in that situation at the body: it needs ground to land, a sea to splash and air to fly.
        static bool BodyHas(CelestialBody body, ExperimentSituations situation)
        {
            switch (situation)
            {
                case ExperimentSituations.SrfLanded:
                    return body.hasSolidSurface;
                case ExperimentSituations.SrfSplashed:
                    return body.ocean;
                case ExperimentSituations.FlyingLow:
                case ExperimentSituations.FlyingHigh:
                    return body.atmosphere;
                default:
                    return true;
            }
        }

        // What the game multiplies the science of a situation by at a body.
        static float SituationValue(CelestialBody body, ExperimentSituations situation)
        {
            CelestialBodyScienceParams values = body.scienceValues;
            switch (situation)
            {
                case ExperimentSituations.SrfLanded:
                    return values.LandedDataValue;
                case ExperimentSituations.SrfSplashed:
                    return values.SplashedDataValue;
                case ExperimentSituations.FlyingLow:
                    return values.FlyingLowDataValue;
                case ExperimentSituations.FlyingHigh:
                    return values.FlyingHighDataValue;
                case ExperimentSituations.InSpaceLow:
                    return values.InSpaceLowDataValue;
                default:
                    return values.InSpaceHighDataValue;
            }
        }

        // AUTO: when the situation or the biome changed, runs every kind whose switch is on, that can run again and has
        // something to gain. A kerbal outside the ship has no switches.
        void FollowAuto()
        {
            if (sciAutoAt == sciPlace) return;
            bool first = sciAutoAt < 0;
            sciAutoAt = sciPlace;
            // Where the vessel is when AUTO is pressed is no change.
            if (first || vessel.isEVA) return;

            for (int i = 0; i < sciKinds.Count; i++)
            {
                SciKind kind = sciKinds[i];
                if (kind.outside || !kind.sample.rerunnable || sciSwitchedOff.Contains(kind.id)) continue;
                if (kind.gain && kind.can == SciCan.Run) Run(kind.next);
            }
        }

        // Runs an experiment without the game's results window. One that still holds its result moves it into the storage
        // first and runs when it is empty.
        void Run(ModuleScienceExperiment module)
        {
            if (module == null || IsRunning(module)) return;

            bool waits = module.HasExperimentData;
            if (waits)
            {
                SciResult held = HeldBy(module);
                ModuleScienceContainer store = held != null ? StoreFor(held.data) : null;
                if (store == null) return;
                // The game's own move of one result into a container, with its line on the screen.
                module.onCollectData(store);
            }
            else if (!StartRun(module))
            {
                return;
            }
            sciRuns.Add(new SciRun { module = module, since = Time.time, waits = waits });
            sciIsDirty = true;
        }

        // False when this game has no gatherData to call: nothing is run.
        bool StartRun(ModuleScienceExperiment module)
        {
            if (SCI_GATHER == null)
            {
                if (!saidNoGather) Debug.LogError("[KFD] SCI cannot run an experiment: ModuleScienceExperiment.gatherData was not found");
                saidNoGather = true;
                return false;
            }
            module.StartCoroutine((IEnumerator)SCI_GATHER.Invoke(module, SCI_NO_WINDOW));
            return true;
        }

        // Follows the runs that were started: one that waited runs when its old result has left it, and a run is over when
        // its data is there. The game empties an experiment and makes its data in coroutines of its own.
        void FollowRuns()
        {
            for (int i = sciRuns.Count - 1; i >= 0; i--)
            {
                SciRun run = sciRuns[i];
                bool over = run.module == null || run.module.vessel != vessel || Time.time - run.since > SCI_RUN_WAIT_S;
                if (!over && run.waits)
                {
                    if (run.module.HasExperimentData) continue;
                    run.waits = false;
                    run.since = Time.time;
                    over = !StartRun(run.module);
                }
                else if (!over)
                {
                    over = run.module.HasExperimentData;
                }
                if (!over) continue;
                sciRuns.RemoveAt(i);
                sciIsDirty = true;
            }
        }

        // Lists the results that are to be sent, and hands them to an antenna when one can send and the last batch is
        // through. One batch at a time: the antenna sends it result by result and stays out for all of it.
        void FollowSends()
        {
            sciDue.Clear();
            sciNoSignal = false;
            for (int i = 0; i < sciResults.Count; i++)
            {
                SciResult result = sciResults[i];
                bool wanted = result.ordered || (sciAutoSend && result.send);
                if (wanted && result.holder != null && !sciBatch.Contains(result)) sciDue.Add(result);
            }
            if (sciDue.Count == 0 || sciBatch.Count > 0) return;

            // The game's own pick of an antenna. null = none can send: no antenna, or no signal home.
            IScienceDataTransmitter radio = ScienceUtil.GetBestTransmitter(vessel);
            if (radio == null)
            {
                sciNoSignal = true;
                return;
            }

            sciSendList.Clear();
            for (int i = 0; i < sciDue.Count; i++)
            {
                SetTransmitBonus(sciDue[i].data);
                sciSendList.Add(sciDue[i].data);
            }
            // As the game sends a result: to the antenna first, then out of what held it (ModuleScienceContainer and
            // ModuleScienceExperiment, sendDataToComms, read in Assembly-CSharp.dll).
            radio.TransmitData(sciSendList);
            for (int i = 0; i < sciDue.Count; i++)
            {
                TakeOut(sciDue[i]);
                sciDue[i].holder = null;
                sciDue[i].sent = false;
                sciBatch.Add(sciDue[i]);
            }
            sciDue.Clear();
            sciSender = radio;
            sciBatchEnded = false;
            sciStream = null;
            sciStreamAt = -1;
            sciShare = 0f;
            sciTableIsOld = true;
            sciIsDirty = true;
        }

        // Writes into a result what the signal adds to its transmission, as the game's results window does when it opens
        // (ExperimentResultDialogPage). A result that never saw the window has 0 there and would bring no science when sent.
        void SetTransmitBonus(ScienceData data)
        {
            ScienceSubject subject = ResearchAndDevelopment.GetSubjectByID(data.subjectID);
            if (subject == null) return;

            float home = ResearchAndDevelopment.GetScienceValue(data.dataAmount, data.scienceValueRatio, subject, 1f);
            float plain = ResearchAndDevelopment.GetScienceValue(data.dataAmount, data.scienceValueRatio, subject, data.baseTransmitValue);
            float bonus = 1f + sciSignalBonus;
            if (home > 0f && plain > 0f && plain * bonus > home) bonus = home / plain;
            data.transmitBonus = bonus;
        }

        // Takes a result that was handed to the antenna out of what held it, as the game does after a transmission began.
        static void TakeOut(SciResult result)
        {
            if (result.holder is ModuleScienceContainer store)
            {
                store.RemoveData(result.data);
            }
            else if (result.holder is ModuleScienceExperiment module)
            {
                // Sets one that works once inoperable and empties it.
                module.DumpData(result.data);
                if (module.useCooldown) module.cooldownToGo = module.cooldownTimer;
            }
            else if (result.holder != null)
            {
                result.holder.DumpData(result.data);
            }
        }

        // Follows the antenna that has a batch: which result it sends and how far it is. When it is no longer busy the
        // batch is over, sent or broken off.
        void FollowBatch()
        {
            bool busy;
            // Unity's ==: true for a module that was destroyed.
            if (sciSender is PartModule radio) busy = radio != null && radio.vessel == vessel && sciSender.IsBusy();
            else busy = sciSender != null && sciSender.IsBusy();

            if (busy)
            {
                ReadStream();
                return;
            }
            sciBatchEnded = true;
            sciIsDirty = true;
        }

        // Reads what the antenna sends at this moment. It makes a new stream for every result of its queue, so a stream
        // that was not there before is the next result of the batch with that subject.
        void ReadStream()
        {
            ModuleDataTransmitter radio = sciSender as ModuleDataTransmitter;
            if (radio == null || SCI_STREAM == null || SCI_STREAM_SUBJECT == null || SCI_STREAM_SIZE == null) return;
            if (SCI_STREAM_IN == null) return;

            object stream = SCI_STREAM.GetValue(radio);
            if (stream == null) return;
            if (!ReferenceEquals(stream, sciStream))
            {
                sciStream = stream;
                sciStreamAt = -1;
                sciShare = 0f;
                ScienceSubject subject = SCI_STREAM_SUBJECT.GetValue(stream) as ScienceSubject;
                for (int i = 0; subject != null && i < sciBatch.Count; i++)
                {
                    if (sciBatch[i].sent || sciBatch[i].data.subjectID != subject.id) continue;
                    // The antenna sends in the order of the batch: those before this one are through.
                    for (int k = 0; k < i; k++) sciBatch[k].sent = true;
                    sciStreamAt = i;
                    break;
                }
                sciIsDirty = true;
            }
            if (sciStreamAt < 0) return;

            float size = (float)SCI_STREAM_SIZE.GetValue(stream);
            float through = (float)SCI_STREAM_IN.GetValue(stream);
            sciShare = size > 0f ? Mathf.Clamp01(through / size) : 1f;
            if (sciShare < 1f || sciBatch[sciStreamAt].sent) return;
            sciBatch[sciStreamAt].sent = true;
            sciIsDirty = true;
        }

        // The antenna is through with the batch. A result that is on board again was not sent: the game gives it back when
        // a transmission breaks off, as for want of charge. Its pick goes back to KEEP, so it is not sent again by itself.
        void EndBatch()
        {
            for (int i = 0; i < sciBatch.Count; i++)
            {
                if (!sciBatch[i].seen) continue;
                sciBatch[i].send = false;
                sciBatch[i].ordered = false;
            }
            sciBatch.Clear();
            sciBatchEnded = false;
            sciSender = null;
            sciStream = null;
            sciStreamAt = -1;
            sciTableIsOld = true;
        }

        // Makes the texts of kfdp.sci.kinds and kfdp.sci.results. The number at the head of each goes up only when its text
        // changed.
        void StoreSciTexts()
        {
            StringBuilder text = sciBuilder;
            int head = text.Length;
            for (int i = 0; i < sciKinds.Count; i++)
            {
                if (i > 0) text.Append(',');
                AppendKind(text, sciKinds[i]);
            }
            string kinds = text.ToString(head, text.Length - head);
            text.Length = head;
            if (kinds != sciKindsText)
            {
                sciKindsText = kinds;
                sciKindsNumber++;
                KfdKeys.StoreSciKinds(Whole(sciKindsNumber) + ";" + kinds);
            }

            bool any = false;
            for (int i = 0; i < sciResults.Count; i++) AppendResult(text, sciResults[i], ref any);
            // Those the antenna has and is not through with are no longer on board, and still rows of RESULTS.
            for (int i = 0; i < sciBatch.Count; i++)
            {
                if (!sciBatch[i].sent && !sciBatch[i].seen && !sciResults.Contains(sciBatch[i])) AppendResult(text, sciBatch[i], ref any);
            }
            string results = text.ToString(head, text.Length - head);
            text.Length = head;
            if (results == sciResultsText) return;
            sciResultsText = results;
            sciResultsNumber++;
            KfdKeys.StoreSciResults(Whole(sciResultsNumber) + ";" + results);
        }

        // Adds a kind to text, in the order ReadSci names.
        void AppendKind(StringBuilder text, SciKind kind)
        {
            bool once = !kind.sample.rerunnable;
            text.Append(kind.id).Append(':').Append(kind.title).Append(':');
            text.Append(Whole(kind.outside ? 1 : kind.modules.Count)).Append(':').Append(Whole(kind.used)).Append(':');
            text.Append(once ? '1' : '0').Append(':').Append(kind.outside ? '1' : '0').Append(':');
            if (!once && !kind.outside && !vessel.isEVA) text.Append(sciSwitchedOff.Contains(kind.id) ? '0' : '1');
            text.Append(':').Append(SCI_CAN_WORDS[(int)kind.can]).Append(':');
            text.Append(kind.gain ? '1' : '0').Append(':').Append(kind.board ? '1' : '0').Append(':');
            text.Append(SciPoints(kind.home)).Append(':').Append(SciPoints(kind.send)).Append(':').Append(kind.cells);
        }

        // Adds a result to text, in the order ReadSci names.
        static void AppendResult(StringBuilder text, SciResult result, ref bool any)
        {
            if (any) text.Append(',');
            any = true;
            text.Append(Whole(result.id)).Append(':').Append(result.kind).Append(':').Append(result.title).Append(':');
            text.Append(result.body).Append(':');
            if (result.situation >= 0) text.Append(Whole(result.situation));
            text.Append(':').Append(result.biome).Append(':').Append(SciShare(result.keeps)).Append(':');
            text.Append(SciPoints(result.home)).Append(':').Append(SciPoints(result.sendValue)).Append(':');
            text.Append(result.send ? '1' : '0').Append(':');
            text.Append(result.holder == null ? SCI_AT_ANTENNA : result.inExperiment ? SCI_IN_EXPERIMENT : SCI_IN_STORAGE);
        }

        // Science points for a field: two decimals at most. NaN comes out as an empty field: no data.
        static string SciPoints(float points)
        {
            return IsBad(points) ? "" : points.ToString("0.##", CultureInfo.InvariantCulture);
        }

        // A share of 0 to 1 for a field: three decimals at most.
        static string SciShare(float share)
        {
            return IsBad(share) ? "" : share.ToString("0.###", CultureInfo.InvariantCulture);
        }

        // Carries out what the six actions of SCI asked for, in the order they came in.
        void SetSci()
        {
            string[] ask = KfdKeys.TakeSci();
            if (ask == null) return;

            // What an action names was read off the page: it acts on a look that is no older than that.
            bool hasScience = ResearchAndDevelopment.Instance != null;
            if (hasScience && (sciIsOld || sciIsDirty || Time.time >= nextSciLookAt)) LookAtSci();
            while (ask != null)
            {
                // Its own try/catch: a fault in one action must not cost those behind it.
                try
                {
                    if (hasScience) CarryOut(ask[0], ask[1], ask[2] == "1");
                }
                catch (Exception fault)
                {
                    Debug.LogError("[KFD] SCI could not carry out " + ask[0] + " " + ask[1] + ": " + fault);
                }
                ask = KfdKeys.TakeSci();
            }
            sciIsDirty = true;
        }

        // One action. what: the last word of its key. name: the first field of its [ ] part. on: its state, where it has one.
        void CarryOut(string what, string name, bool on)
        {
            switch (what)
            {
                case "run":
                    RunKind(FindKind(name));
                    break;
                case "send":
                    SendHeld(FindKind(name));
                    break;
                case "all":
                    if (name == "run") RunAllNew();
                    else if (name == "collect") CollectAll();
                    else SendFree();
                    break;
                case "switch":
                    if (on) sciSwitchedOff.Remove(name);
                    else sciSwitchedOff.Add(name);
                    break;
                case "auto":
                    if (name == "send")
                    {
                        sciAutoSend = on;
                        break;
                    }
                    sciAuto = on;
                    sciAutoAt = -1;
                    break;
                case "then":
                    Pick(name, on);
                    break;
            }
        }

        void RunKind(SciKind kind)
        {
            if (kind != null && kind.can == SciCan.Run) Run(kind.next);
        }

        // RUN ALL NEW: every kind that has something to gain here and can run, but for those that work once and those a
        // kerbal has to go outside for.
        void RunAllNew()
        {
            for (int i = 0; i < sciKinds.Count; i++)
            {
                SciKind kind = sciKinds[i];
                if (!kind.outside && kind.sample.rerunnable && kind.gain) RunKind(kind);
            }
        }

        // COLLECT ALL: the game's own "collect all" of the first container, which takes every result of the vessel it can.
        void CollectAll()
        {
            for (int i = 0; i < sciStores.Count; i++)
            {
                if (IsSciGone(sciStores[i])) continue;
                sciStores[i].CollectAllEvent();
                return;
            }
        }

        // SEND on a row: the result an experiment of the kind holds is sent as soon as an antenna can.
        void SendHeld(SciKind kind)
        {
            for (int i = 0; kind != null && i < kind.modules.Count; i++)
            {
                SciResult held = HeldBy(kind.modules[i]);
                if (held == null) continue;
                Order(held);
                return;
            }
        }

        // SEND FREE: every result on board that loses nothing by a transmission.
        void SendFree()
        {
            for (int i = 0; i < sciResults.Count; i++)
            {
                if (sciResults[i].holder != null && sciResults[i].keeps >= SCI_FREE_LEAST) Order(sciResults[i]);
            }
        }

        static void Order(SciResult result)
        {
            result.send = true;
            result.ordered = true;
        }

        // The pick of a result, by its id in kfdp.sci.results. KEEP also takes back an order to send it. One the antenna has
        // stays with the antenna.
        void Pick(string id, bool send)
        {
            int wanted;
            if (!int.TryParse(id, NumberStyles.None, CultureInfo.InvariantCulture, out wanted)) return;

            for (int i = 0; i < sciResults.Count; i++)
            {
                SciResult result = sciResults[i];
                if (result.holder == null || result.id != wanted) continue;
                result.send = send;
                if (!send) result.ordered = false;
                return;
            }
        }
    }
}
