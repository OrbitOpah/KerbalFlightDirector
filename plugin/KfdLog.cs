// The event log of the STATUS window, kept inside the save game: the game writes a scenario module into every save and
// into its revert points, so a quickload or a revert brings back the log of that moment by itself.
// plugin/KfdFlight.Status.cs writes the lines and hands the text to Telemachus.

using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using UnityEngine;

namespace KerbalFlightDirector
{
    /// <summary>One per game. The game makes it in a flight, at the space centre and in the tracking station.</summary>
    [KSPScenario(ScenarioCreationOptions.AddToAllGames | ScenarioCreationOptions.AddToAllMissionGames,
        new GameScenes[] { GameScenes.FLIGHT, GameScenes.SPACECENTER, GameScenes.TRACKSTATION })]
    public class KfdLog : ScenarioModule
    {
        /// <summary>What Add does with a line like one that is there: keep both, count it on the last one, or drop it.</summary>
        public enum Repeat { Keep, Count, Drop }

        /// <summary>The vessel of a line that belongs to the game and shows with every vessel: a save, an alarm, the career.</summary>
        public const uint GAME = 0;

        // 200 lines per vessel and 200 for the game. The same count is the most the text of kfdp.status.log holds.
        const int MAX_LINES = 200;
        // 50 vessels with lines. A vessel that blew up is never named by the game again, so its lines go this way.
        const int MAX_VESSELS = 50;
        // Lines of one kind less than 1 s of game time apart are one event: a vessel breaking up, boosters burning out.
        const double SAME_MOMENT_S = 1.0;
        // 30 s of game time in which Repeat.Drop takes a line as said: a landing that bounces is one landing.
        const double AGAIN_S = 30.0;

        class Line
        {
            public double ut;       // s of game time
            public string what;     // the code of what happened. The list is at ReadStatus in plugin/KfdFlight.Status.cs
            public string name;     // the part, vessel, body or kerbal it is about. "" = none
            public int count;       // how many of the same happened in that moment
        }

        /// <summary>The log of the game that runs. null while the game has made none.</summary>
        public static KfdLog Now { get; private set; }

        /// <summary>Goes up whenever the lines a vessel shows may have changed. It never repeats in one run of the game.</summary>
        public static int Number { get; private set; }

        static readonly List<Line> NO_LINES = new List<Line>();
        static string seenFolder;               // the save folder of the last flight in this run of the game. null = none
        static double seenUt = double.NaN;      // the game time last seen in that flight, s
        static bool reverted;                   // a revert was asked for since then

        // The lines by Vessel.persistentId, the oldest first. GAME holds the game's own.
        readonly Dictionary<uint, List<Line>> byVessel = new Dictionary<uint, List<Line>>();
        readonly StringBuilder text = new StringBuilder();
        int quicksaveFrame = -1;        // the frame in which the game said a quicksave comes. -1 = none
        bool saveSeen;                  // the game saved since the last look for an autosave
        double saveSeenUt;              // s of game time
        DateTime autosaveWritten;       // when persistent.sfs was last written, as far as this log has seen

        /// <summary>Called by the game when it makes the module.</summary>
        public override void OnAwake()
        {
            Now = this;
            GameEvents.onGameAboutToQuicksave.Add(OnQuicksaveComes);
            GameEvents.onGameStateSaved.Add(OnSaved);
            GameEvents.OnRevertToLaunchFlightState.Add(OnRevert);
            GameEvents.OnRevertToPrelaunchFlightState.Add(OnRevert);
            GameEvents.onVesselRecovered.Add(OnRecovered);
            GameEvents.onVesselTerminated.Add(OnTerminated);
        }

        void OnDestroy()
        {
            GameEvents.onGameAboutToQuicksave.Remove(OnQuicksaveComes);
            GameEvents.onGameStateSaved.Remove(OnSaved);
            GameEvents.OnRevertToLaunchFlightState.Remove(OnRevert);
            GameEvents.OnRevertToPrelaunchFlightState.Remove(OnRevert);
            GameEvents.onVesselRecovered.Remove(OnRecovered);
            GameEvents.onVesselTerminated.Remove(OnTerminated);
            if (Now == this) Now = null;
        }

        // F5, and Alt+F5 with a name of its own: the game fires this, then calls OnSave, then writes the file, all in one
        // frame (read in the game's DLL, QuickSaveLoad.doSave). No other save fires it.
        void OnQuicksaveComes()
        {
            quicksaveFrame = Time.frameCount;
        }

        // Fired for every save, also for the revert points, which write no file. Look() tells an autosave by its file.
        void OnSaved(Game game)
        {
            if (quicksaveFrame == Time.frameCount) return;
            saveSeen = true;
            saveSeenUt = Planetarium.GetUniversalTime();
        }

        void OnRevert(FlightState state)
        {
            reverted = true;
        }

        void OnRecovered(ProtoVessel vessel, bool quick)
        {
            if (vessel != null) Forget(vessel.persistentId);
        }

        void OnTerminated(ProtoVessel vessel)
        {
            if (vessel != null) Forget(vessel.persistentId);
        }

        /// <summary>Called by the game before it saves, and for a revert point. Writes the log into the save.</summary>
        public override void OnSave(ConfigNode node)
        {
            double now = Planetarium.GetUniversalTime();
            // Written before the lines go out, so the quicksave holds its own line and F9 comes back to a log that has it.
            if (quicksaveFrame == Time.frameCount) Add(GAME, now, "save.quick", "", Repeat.Count);

            node.AddValue("ut", now.ToString("R", CultureInfo.InvariantCulture));
            foreach (KeyValuePair<uint, List<Line>> lines in byVessel)
            {
                if (lines.Value.Count == 0) continue;
                ConfigNode list = node.AddNode("LINES");
                list.AddValue("vessel", lines.Key.ToString(CultureInfo.InvariantCulture));
                for (int i = 0; i < lines.Value.Count; i++) list.AddValue("line", Written(lines.Value[i]));
            }
        }

        /// <summary>Called by the game with what OnSave wrote: after a load, a quickload, a revert and a change of scene.</summary>
        public override void OnLoad(ConfigNode node)
        {
            byVessel.Clear();
            ConfigNode[] lists = node.GetNodes("LINES");
            for (int i = 0; i < lists.Length; i++) ReadList(lists[i]);

            double savedAt;     // s of game time. NaN = this game has no log yet
            if (!double.TryParse(node.GetValue("ut"), NumberStyles.Float, CultureInfo.InvariantCulture, out savedAt)) savedAt = double.NaN;
            // An autosave has no line of its own in its file: the file is written before Look() has told what it was.
            if (!double.IsNaN(savedAt)) AddAutosave(savedAt);

            if (HighLogic.LoadedSceneIsFlight)
            {
                string folder = HighLogic.SaveFolder;
                // The clock went back since this game was last seen in a flight: a quickload or a revert.
                if (folder == seenFolder && savedAt < seenUt - SAME_MOMENT_S)
                    Add(GAME, savedAt, reverted ? "load.revert" : "load.quick", "", Repeat.Keep);
                reverted = false;
                seenFolder = folder;
                seenUt = savedAt;
            }
            // The file that is there now is not news.
            autosaveWritten = AutosaveWritten();
            saveSeen = false;
            Number++;
        }

        void ReadList(ConfigNode list)
        {
            uint vessel;
            if (!uint.TryParse(list.GetValue("vessel"), NumberStyles.Integer, CultureInfo.InvariantCulture, out vessel)) return;
            List<Line> lines = Lines(vessel);
            string[] written = list.GetValues("line");
            for (int i = 0; i < written.Length; i++)
            {
                // A line that does not read is left out: a hand-edited save must not cost the rest of the log.
                string[] fields = written[i].Split(':');
                double ut;
                int count;
                if (fields.Length != 4) continue;
                if (!double.TryParse(fields[0], NumberStyles.Float, CultureInfo.InvariantCulture, out ut)) continue;
                if (!int.TryParse(fields[3], NumberStyles.Integer, CultureInfo.InvariantCulture, out count)) continue;
                lines.Add(new Line { ut = ut, what = fields[1], name = fields[2], count = count });
            }
        }

        // ut:what:name:count, as a line stands in the save and in kfdp.status.log. The time is cut to whole s, not
        // rounded, as the saved time of kfdp.status is: the two are compared by the page.
        static string Written(Line line)
        {
            return Math.Floor(line.ut).ToString("F0", CultureInfo.InvariantCulture) + ":" + line.what + ":" + line.name + ":" +
                line.count.ToString(CultureInfo.InvariantCulture);
        }

        /// <summary>Writes a line for a vessel, by its persistentId, or for the game with GAME.</summary>
        /// <param name="name">Without , ; : and quotes, as KfdFlight.PackSafe leaves a text. "" = none.</param>
        public void Add(uint vessel, double ut, string what, string name, Repeat repeat)
        {
            List<Line> lines = Lines(vessel);
            name = FileSafe(name);
            if (repeat == Repeat.Count && lines.Count > 0)
            {
                Line last = lines[lines.Count - 1];
                if (last.what == what && Math.Abs(ut - last.ut) < SAME_MOMENT_S)
                {
                    last.count++;
                    Number++;
                    return;
                }
            }
            if (repeat == Repeat.Drop)
            {
                for (int i = lines.Count - 1; i >= 0 && ut - lines[i].ut < AGAIN_S; i--)
                {
                    if (lines[i].what == what && lines[i].name == name) return;
                }
            }
            lines.Add(new Line { ut = ut, what = what, name = name, count = 1 });
            if (lines.Count > MAX_LINES) lines.RemoveAt(0);
            Number++;
        }

        /// <summary>Drops the lines of a vessel that is gone for good.</summary>
        public void Forget(uint vessel)
        {
            if (vessel != GAME && byVessel.Remove(vessel)) Number++;
        }

        /// <summary>The vessel a kerbal went out of and has boarded none since, by its persistentId. GAME = none.</summary>
        /// <param name="name">As Add takes it.</param>
        public uint ShipLeftBy(string name)
        {
            name = FileSafe(name);
            uint ship = GAME;
            double newest = double.NegativeInfinity;
            foreach (KeyValuePair<uint, List<Line>> lines in byVessel)
            {
                if (lines.Key == GAME) continue;
                // From the newest line back to the first one of this kerbal going out or boarding.
                for (int i = lines.Value.Count - 1; i >= 0 && lines.Value[i].ut > newest; i--)
                {
                    Line line = lines.Value[i];
                    if (line.name != name || (line.what != "crew.eva" && line.what != "crew.board")) continue;
                    newest = line.ut;
                    ship = line.what == "crew.eva" ? lines.Key : GAME;
                    break;
                }
            }
            return ship;
        }

        /// <summary>The lines a vessel shows are to be read again: another vessel is flown now.</summary>
        public static void Touch()
        {
            Number++;
        }

        /// <summary>The game time of the newest save in the log, in s. NaN = none.</summary>
        public double LastSave()
        {
            List<Line> game = Peek(GAME);
            for (int i = game.Count - 1; i >= 0; i--)
            {
                if (game[i].what.StartsWith("save.", StringComparison.Ordinal)) return game[i].ut;
            }
            return double.NaN;
        }

        /// <summary>Once a second in a flight: keeps the game time for the next load, and writes a line for an autosave.</summary>
        /// <param name="ut">The game time now, in s.</param>
        public void Look(double ut)
        {
            seenUt = ut;
            if (!saveSeen) return;
            saveSeen = false;
            // The game writes the file in the call that fired the event, so by now it is on the disk.
            DateTime written = AutosaveWritten();
            if (written == autosaveWritten) return;
            autosaveWritten = written;
            AddAutosave(saveSeenUt);
        }

        // The game saves at every change of scene and every few minutes in a flight. A run of autosaves with no line
        // between them is one line, at the time of the newest: a trip to the space centre alone makes three or four.
        void AddAutosave(double ut)
        {
            // A save of this moment is in the log already: the quicksave that was just loaded, or this autosave itself.
            if (LastSave() > ut - SAME_MOMENT_S) return;
            List<Line> game = Lines(GAME);
            Line last = game.Count > 0 ? game[game.Count - 1] : null;
            if (last == null || last.what != "save.auto" || WroteSince(last.ut))
            {
                Add(GAME, ut, "save.auto", "", Repeat.Keep);
                return;
            }
            last.ut = ut;
            last.count = 1;
            Number++;
        }

        // true when a vessel has a line later than this game time, in s.
        bool WroteSince(double ut)
        {
            foreach (KeyValuePair<uint, List<Line>> lines in byVessel)
            {
                if (lines.Key == GAME || lines.Value.Count == 0) continue;
                if (lines.Value[lines.Value.Count - 1].ut > ut) return true;
            }
            return false;
        }

        /// <summary>The text of kfdp.status.log for a vessel. The format is at ReadStatus in plugin/KfdFlight.Status.cs.</summary>
        public string Text(uint vessel)
        {
            List<Line> own = Peek(vessel);
            List<Line> game = Peek(GAME);
            int o = own.Count - 1;
            int g = game.Count - 1;
            text.Length = 0;
            text.Append(Number.ToString(CultureInfo.InvariantCulture)).Append(';');
            for (int sent = 0; sent < MAX_LINES && (o >= 0 || g >= 0); sent++)
            {
                bool takeOwn = g < 0 || (o >= 0 && own[o].ut >= game[g].ut);
                if (sent > 0) text.Append(',');
                text.Append(Written(takeOwn ? own[o--] : game[g--]));
            }
            return text.ToString();
        }

        List<Line> Peek(uint vessel)
        {
            List<Line> lines;
            return byVessel.TryGetValue(vessel, out lines) ? lines : NO_LINES;
        }

        List<Line> Lines(uint vessel)
        {
            List<Line> lines;
            if (byVessel.TryGetValue(vessel, out lines)) return lines;
            // Over by one is the game's own list.
            if (byVessel.Count > MAX_VESSELS) DropStalest();
            lines = new List<Line>();
            byVessel.Add(vessel, lines);
            return lines;
        }

        // Makes room for a new vessel: the one that wrote its last line the longest ago goes.
        void DropStalest()
        {
            uint stalest = GAME;
            double oldest = double.PositiveInfinity;
            foreach (KeyValuePair<uint, List<Line>> lines in byVessel)
            {
                if (lines.Key == GAME) continue;
                double ut = lines.Value.Count > 0 ? lines.Value[lines.Value.Count - 1].ut : double.NegativeInfinity;
                if (ut < oldest)
                {
                    oldest = ut;
                    stalest = lines.Key;
                }
            }
            if (stalest != GAME) byVessel.Remove(stalest);
        }

        // When the game last wrote persistent.sfs of the running game. The year 1 when it cannot be told.
        static DateTime AutosaveWritten()
        {
            try
            {
                return File.GetLastWriteTimeUtc(Path.Combine(KSPUtil.ApplicationRootPath, "saves", HighLogic.SaveFolder, "persistent.sfs"));
            }
            catch (Exception)
            {
                return DateTime.MinValue;
            }
        }

        // A save file is text with { } round its nodes and // before a comment, one value to a line.
        static string FileSafe(string name)
        {
            if (string.IsNullOrEmpty(name)) return "";
            return name.Replace('{', '(').Replace('}', ')').Replace("//", "/ ").Replace('\n', ' ').Replace('\r', ' ');
        }
    }
}
