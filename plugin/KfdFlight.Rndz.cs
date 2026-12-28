// The group Rndz of KfdFlight: the text of kfdp.rndz for the RNDZ window, and its action kfdp.node, which makes a manoeuvre node.

using System;
using System.Globalization;
using UnityEngine;

namespace KerbalFlightDirector
{
    public partial class KfdFlight
    {
        // Scratch for the text of kfdp.rndz, kept for the reason propFields is.
        readonly string[] rndzFields = new string[2];
        bool saidRndzFault;

        // What the RNDZ window cannot get from Telemachus, stored in KfdKeys as the one text of kfdp.rndz:
        // targetSituation;canPlan. The target vessel's situation in the game's own word (ORBITING, LANDED ...), empty
        // without a target or with a body as target; canPlan 1 or 0. The same order is in ui/packs.js.
        void ReadRndz()
        {
            // Its own try/catch, for the reason ReadAscent has one: a fault in here must not take the other keys down.
            try
            {
                ITargetable target = FlightGlobals.fetch.VesselTarget;
                // A docking port answers with the vessel it sits on, a body with null. Read in Assembly-CSharp.dll.
                Vessel there = target != null ? target.GetVessel() : null;
                rndzFields[0] = there != null ? there.situation.ToString() : "";
                rndzFields[1] = CanPlan() ? "1" : "0";
                KfdKeys.Store(KfdKeys.Group.Rndz, string.Join(";", rndzFields));
            }
            catch (Exception fault)
            {
                KfdKeys.Store(KfdKeys.Group.Rndz, null);
                LogOnce(ref saidRndzFault, "the RNDZ numbers failed", fault);
            }
        }

        // Makes the node kfdp.node asked for, in place of every node the vessel has: the page works a burn out on the
        // orbit as it is now, and a node on top of an older one would start from a path the vessel is not on.
        void MakeNode()
        {
            double[] wanted = KfdKeys.TakeNode();
            if (wanted == null) return;

            // Its own try/catch: a fault in the game's flight planner must not stop the sums.
            try
            {
                double now = Planetarium.GetUniversalTime();
                if (!CanPlan() || !(wanted[0] > now))
                {
                    Debug.Log("[KFD] no node made: " + (wanted[0] > now ? "this vessel cannot plan a flight" : "its time is past"));
                    return;
                }

                PatchedConicSolver solver = vessel.patchedConicSolver;
                // Counted, not "while any is left": a node that will not go must not hang the game.
                for (int i = solver.maneuverNodes.Count - 1; i >= 0; i--)
                {
                    if (i < solver.maneuverNodes.Count) solver.maneuverNodes[i].RemoveSelf();
                }

                ManeuverNode node = solver.AddManeuverNode(wanted[0]);
                // x, y, z of a node's burn are radial out, normal, prograde. Seen in the game.
                node.DeltaV = new Vector3d(wanted[1], wanted[2], wanted[3]);
                solver.UpdateFlightPlan();
                Debug.Log("[KFD] node made " + (wanted[0] - now).ToString("F0", CultureInfo.InvariantCulture) + " s ahead, " +
                    node.DeltaV.magnitude.ToString("F1", CultureInfo.InvariantCulture) + " m/s");
            }
            catch (Exception fault)
            {
                Debug.LogError("[KFD] the node could not be made: " + fault);
            }
        }
    }
}
