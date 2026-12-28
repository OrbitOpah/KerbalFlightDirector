// The group Xfer of KfdFlight: what Telemachus does not tell about the game's bodies, as the text of kfdp.xfer for the XFER window,
// and its actions kfdp.xfer.warp, which warps to a time, kfdp.xfer.alarm, which sets an alarm in the game's alarm clock, and
// kfdp.xfer.target, which makes a body the target.

using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using UnityEngine;

namespace KerbalFlightDirector
{
    public partial class KfdFlight
    {
        string xferText;            // the text of kfdp.xfer, made once per flight: the bodies do not change. null = not made yet
        // Scratch for SetAlarm: the ids of the alarms the new one takes the place of.
        readonly List<uint> oldAlarms = new List<uint>();
        bool saidXferFault;

        // What the XFER window cannot get from Telemachus about the bodies, stored in KfdKeys as the one text of kfdp.xfer: bodies.
        // The same order is in ui/packs.js. bodies: one per body, a comma between two, in the order of FlightGlobals.Bodies, which
        // is the body number of Telemachus's b. keys (read in its source). A body is surface:pressure. surface 1 or 0: the body
        // has ground to land on. pressure: the air at sea level in kPa, 0 without air.
        void ReadXfer()
        {
            // Its own try/catch, for the reason ReadAscent has one.
            try
            {
                if (xferText == null)
                {
                    List<CelestialBody> bodies = FlightGlobals.Bodies;
                    StringBuilder text = new StringBuilder();
                    for (int i = 0; i < bodies.Count; i++)
                    {
                        if (i > 0) text.Append(',');
                        // A body without air still holds a pressure, the 101.325 it was made with (read in Assembly-CSharp.dll).
                        double pressure = bodies[i].atmosphere ? bodies[i].atmospherePressureSeaLevel : 0.0;
                        text.Append(bodies[i].hasSolidSurface ? '1' : '0').Append(':').Append(Plain(pressure));
                    }
                    xferText = text.ToString();
                    Debug.Log("[KFD] kfdp.xfer made for " + bodies.Count + " bodies");
                }
                KfdKeys.Store(KfdKeys.Group.Xfer, xferText);
            }
            catch (Exception fault)
            {
                KfdKeys.Store(KfdKeys.Group.Xfer, null);
                LogOnce(ref saidXferFault, "the XFER numbers failed", fault);
            }
        }

        // Starts the game's warp to the time kfdp.xfer.warp asked for, in s of game time.
        void WarpToTime()
        {
            double wanted = KfdKeys.TakeWarpTime();
            if (double.IsNaN(wanted)) return;

            // Its own try/catch, for the reason WarpToNode has one.
            try
            {
                double now = Planetarium.GetUniversalTime();
                if (!(wanted > now))
                {
                    Debug.Log("[KFD] no warp: its time is past");
                    return;
                }

                TimeWarp.fetch.WarpTo(wanted);
                Debug.Log("[KFD] warp started to a time " + (wanted - now).ToString("F0", CultureInfo.InvariantCulture) + " s ahead");
            }
            catch (Exception fault)
            {
                Debug.LogError("[KFD] the warp could not be started: " + fault);
            }
        }

        // Sets the alarm kfdp.xfer.alarm asked for in the game's alarm clock, as an alarm of this vessel at a set time. It takes the
        // place of every such alarm of this vessel with the same title: a second click moves the alarm and adds none.
        void SetAlarm()
        {
            KfdKeys.Alarm wanted = KfdKeys.TakeAlarm();
            if (wanted == null) return;

            // Its own try/catch: a fault in the game's alarm clock must not stop the sums.
            try
            {
                double now = Planetarium.GetUniversalTime();
                AlarmClockScenario clock = AlarmClockScenario.Instance;
                if (clock == null || !(wanted.ut > now))
                {
                    Debug.Log("[KFD] no alarm set: " + (wanted.ut > now ? "the game's alarm clock is not running" : "its time is past"));
                    return;
                }

                // Noted first and deleted after: DeleteAlarm sorts the list it takes an alarm from (read in Assembly-CSharp.dll).
                oldAlarms.Clear();
                for (int i = 0; i < clock.alarms.Count; i++)
                {
                    AlarmTypeBase old = clock.alarms.At(i);
                    if (old is AlarmTypeRaw && old.vesselId == vessel.persistentId && old.title == wanted.title) oldAlarms.Add(old.Id);
                }
                for (int i = 0; i < oldAlarms.Count; i++) AlarmClockScenario.DeleteAlarm(oldAlarms[i]);

                // A new alarm stops a time warp and shows the game's message when it goes off, and stays in the list after that
                // (AlarmActions, read in Assembly-CSharp.dll).
                AlarmTypeRaw alarm = new AlarmTypeRaw();
                alarm.title = wanted.title;
                alarm.ut = wanted.ut;
                alarm.vesselId = vessel.persistentId;
                bool added = AlarmClockScenario.AddAlarm(alarm);
                Debug.Log("[KFD] alarm " + (added ? "set" : "refused by the game") + ": " + wanted.title + ", " +
                    (wanted.ut - now).ToString("F0", CultureInfo.InvariantCulture) + " s ahead");
            }
            catch (Exception fault)
            {
                Debug.LogError("[KFD] the alarm could not be set: " + fault);
            }
        }

        // Makes the body kfdp.xfer.target asked for the target, as a click on the game's map does.
        void SetBodyTarget()
        {
            int wanted = KfdKeys.TakeBodyTarget();
            if (wanted < 0) return;

            // Its own try/catch: a fault in the game's targeting must not stop the sums.
            try
            {
                List<CelestialBody> bodies = FlightGlobals.Bodies;
                if (wanted >= bodies.Count)
                {
                    Debug.Log("[KFD] no target set: no body has the number " + wanted.ToString(CultureInfo.InvariantCulture));
                    return;
                }

                // The body the vessel goes round, or a parent of it: the game drops such a target at once, and the target there was
                // would be lost for nothing (read in Assembly-CSharp.dll, OrbitTargeter.DropInvalidTargets).
                CelestialBody body = bodies[wanted];
                if (body == vessel.mainBody || vessel.mainBody.HasParent(body))
                {
                    Debug.Log("[KFD] no target set: the vessel goes round " + body.bodyName + ", the game takes no such target");
                    return;
                }

                FlightGlobals.fetch.SetVesselTarget(body, IsTargetingFree());
                Debug.Log("[KFD] target asked for: " + body.bodyName);
            }
            catch (Exception fault)
            {
                Debug.LogError("[KFD] the target could not be set: " + fault);
            }
        }
    }
}
