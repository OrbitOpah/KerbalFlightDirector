// Log guard: moves log lines written from other threads onto the main thread.
// Without it a Telemachus log line can close the game once Alt+F12 has been opened.

using System;
using System.Collections.Generic;
using System.Threading;
using UnityEngine;

namespace KerbalFlightDirector
{
    // Made once at the main menu and kept through every scene: the crash can come in any of them.
    // ILogHandler is Unity's slot for something that sits in front of the log. ModuleManager sits in it too.
    [KSPAddon(KSPAddon.Startup.MainMenu, true)]
    public class KfdLogGuard : MonoBehaviour, ILogHandler
    {
        // One line that came in on the wrong thread. fault set = it was an exception, text unused.
        struct Held
        {
            public LogType type;
            public string text;
            public Exception fault;
        }

        // Whatever was in the slot before: ModuleManager, then Unity. Every line still ends up there.
        ILogHandler inner;
        int mainThread;
        // true = hand everything straight on. Set when this object dies while something else still points at it.
        volatile bool steppedAside;

        // Two lists that swap places, so writing the lines out never blocks a thread that wants to add one.
        readonly object gate = new object();
        List<Held> held = new List<Held>();
        List<Held> writing = new List<Held>();
        // Read every frame without the lock.
        volatile bool anyHeld;

        void Awake()
        {
            DontDestroyOnLoad(gameObject);
            mainThread = Thread.CurrentThread.ManagedThreadId;
            inner = Debug.unityLogger.logHandler;
            Debug.unityLogger.logHandler = this;
            Debug.Log("[KFD] log guard on");
        }

        /// <summary>
        /// Called by Unity for every Debug.Log, LogWarning and LogError, on the thread that logged.
        /// </summary>
        public void LogFormat(LogType logType, UnityEngine.Object context, string format, params object[] args)
        {
            if (steppedAside || Thread.CurrentThread.ManagedThreadId == mainThread)
            {
                inner.LogFormat(logType, context, format, args);
                return;
            }
            // The text is built here and now: the caller is free to change its objects after this returns.
            // The context object is dropped. It is a Unity object and those are main thread only.
            string text;
            try { text = args == null || args.Length == 0 ? format : string.Format(format, args); }
            catch (FormatException) { text = format; }
            Hold(new Held { type = logType, text = text });
        }

        /// <summary>
        /// Called by Unity for every Debug.LogException, on the thread that logged.
        /// </summary>
        public void LogException(Exception exception, UnityEngine.Object context)
        {
            if (steppedAside || Thread.CurrentThread.ManagedThreadId == mainThread)
            {
                inner.LogException(exception, context);
                return;
            }
            Hold(new Held { fault = exception });
        }

        void Hold(Held line)
        {
            lock (gate)
            {
                held.Add(line);
                anyHeld = true;
            }
        }

        void Update()
        {
            if (anyHeld) WriteHeld();
        }

        // Writes the held lines to the log, oldest first. Main thread only.
        void WriteHeld()
        {
            lock (gate)
            {
                List<Held> swap = writing;
                writing = held;
                held = swap;
                anyHeld = false;
            }
            for (int i = 0; i < writing.Count; i++)
            {
                Held line = writing[i];
                if (line.fault != null) inner.LogException(line.fault, null);
                // "{0}" and not the text itself as format: a brace in a log line would blow up string.Format.
                else inner.LogFormat(line.type, null, "{0}", line.text);
            }
            writing.Clear();
        }

        void OnDestroy()
        {
            if (inner == null) return;
            // First, so a line that arrives during the last write is passed on and not held for ever.
            steppedAside = true;
            WriteHeld();
            // Still in the slot: give it back. Something wrapped this one since: it keeps calling in here,
            // and gets its lines passed on untouched. No guard then, but no lost lines either.
            if (ReferenceEquals(Debug.unityLogger.logHandler, this)) Debug.unityLogger.logHandler = inner;
        }
    }
}
