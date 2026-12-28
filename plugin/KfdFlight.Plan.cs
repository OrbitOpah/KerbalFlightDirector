// The group Plan of KfdFlight: the flight plan for the NODE window as the text of kfdp.plan, and its actions kfdp.plan.set and
// kfdp.plan.warp.

using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using UnityEngine;

namespace KerbalFlightDirector
{
    public partial class KfdFlight
    {
        // 1 s between two writes of the patches in kfdp.plan while the game does not solve the plan again: until it does, only
        // the vessel's own orbit moves. A patch is 11 numbers written out with every digit, too many for every sum.
        const float PATCHES_EVERY_S = 1f;

        // Scratch for the text of kfdp.plan, kept for the reason propFields is. planText builds the nodes, then the patches.
        readonly string[] planFields = new string[4];
        readonly StringBuilder planText = new StringBuilder();
        string planPatches = "";    // the patches of kfdp.plan as last written, see ReadPlan
        Orbit planSolved;           // the first node's orbit after its burn when planPatches was written. null = no node then
        int planCount;              // nodes when planPatches was written
        float nextPatchesAt;        // game time, s
        double planDone = double.NaN;   // counter of the last kfdp.plan.set taken. NaN = none in this flight
        // Scratch for SetPlan: the vessel's nodes in the order of the request.
        readonly List<ManeuverNode> planNodes = new List<ManeuverNode>();
        bool saidPlanFault;

        // The flight plan for the NODE window, stored in KfdKeys as the one text of kfdp.plan: canPlan;done;nodes;patches.
        // The same order is in ui/packs.js. Nodes and patches in the order they are flown, a comma between two.
        // canPlan 1 or 0. done: the counter of the last kfdp.plan.set taken, empty before the first of this flight.
        // A node is ut:radial:normal:prograde:burn:stages. ut in s of game time, the three parts of the burn in m/s,
        // burn in s and stages as BurnTime gives them.
        // A patch is body:gm:radius:sma:ecc:inc:lan:argPe:mean:epoch:start:end:ends:node. gm in m3/s2, radius and sma in m, sma below 0
        // on an escape path. inc, lan and argPe in degrees, mean in radians: the mean anomaly at epoch. epoch, start and end in s
        // of game time. ends: the game's PatchTransitionType as a number, 1 final, 2 encounter, 3 escape, 4 manoeuvre, 5 impact.
        // node: the index of the node whose burn the patch begins with, empty for any other patch. The patch the first node sits on
        // keeps the end it has without the node, so ends does not find that node. All read in Assembly-CSharp.dll (Orbit, PatchedConicSolver).
        void ReadPlan()
        {
            // Its own try/catch, for the reason ReadAscent has one: a fault in here must not take the other keys down.
            try
            {
                planFields[0] = CanPlan() ? "1" : "0";
                planFields[1] = Plain(planDone);
                planFields[2] = "";
                planFields[3] = "";

                PatchedConicSolver solver = vessel.patchedConicSolver;
                if (solver != null)
                {
                    List<ManeuverNode> nodes = solver.maneuverNodes;
                    planFields[2] = NodesText(nodes);

                    // Every solve of the plan gives each node a new orbit object (read in Assembly-CSharp.dll): another one here = solved again.
                    Orbit solved = nodes.Count > 0 ? nodes[0].nextPatch : null;
                    if (solved != planSolved || nodes.Count != planCount || Time.time >= nextPatchesAt)
                    {
                        planSolved = solved;
                        planCount = nodes.Count;
                        nextPatchesAt = Time.time + PATCHES_EVERY_S;
                        planPatches = PatchesText(solver, nodes);
                    }
                    planFields[3] = planPatches;
                }
                KfdKeys.Store(KfdKeys.Group.Plan, string.Join(";", planFields));
            }
            catch (Exception fault)
            {
                KfdKeys.Store(KfdKeys.Group.Plan, null);
                LogOnce(ref saidPlanFault, "the NODE flight plan failed", fault);
            }
        }

        // The nodes of kfdp.plan as text, see ReadPlan.
        string NodesText(List<ManeuverNode> nodes)
        {
            planText.Length = 0;
            int stageAt = 0;        // how far into the game's list of delta-v stages the burns so far got
            double used = 0;        // m/s the burns so far took from that stage
            for (int i = 0; i < nodes.Count; i++)
            {
                ManeuverNode node = nodes[i];
                int stages;
                double burn = BurnTime(node.DeltaV.magnitude, ref stageAt, ref used, out stages);

                if (i > 0) planText.Append(',');
                planText.Append(Plain(node.UT)).Append(':').Append(Plain(node.DeltaV.x)).Append(':').Append(Plain(node.DeltaV.y));
                planText.Append(':').Append(Plain(node.DeltaV.z)).Append(':').Append(Plain(burn));
                planText.Append(':').Append(stages.ToString(CultureInfo.InvariantCulture));
            }
            return planText.ToString();
        }

        // Seconds a burn of dv m/s takes, and in stages how many of the game's delta-v stages the plan has needed when the burn ends,
        // counted from the one that burns first. NaN and 0 = the delta-v on board does not reach. at and used: see NodesText.
        double BurnTime(double dv, ref int at, ref double used, out int stages)
        {
            stages = 0;
            VesselDeltaV deltaV = vessel.VesselDeltaV;
            List<DeltaVStageInfo> list = deltaV != null ? deltaV.OperatingStageInfo : null;
            if (list == null) return double.NaN;

            // The game's sum for the burn time at the navball (NavBallBurnVector.CalculateBurnTime, read in Assembly-CSharp.dll): stage by stage
            // down its list. A stage whose engines run counts as it is now, any other as in vacuum, or as at sea level while in air.
            bool inAir = vessel.atmDensity > 0;
            bool throttleUp = vessel.ctrlState.mainThrottle > 0f;
            double time = 0;
            while (at < list.Count)
            {
                DeltaVStageInfo stage = list[at];
                bool running = throttleUp && KSP.UI.Screens.StageManager.CurrentStage <= stage.stage;
                double left = (running ? stage.deltaVActual : inAir ? stage.deltaVatASL : stage.deltaVinVac) - used;
                if (dv <= left)
                {
                    if (dv > 0) time += PartBurnTime(stage, running, inAir, used, dv);
                    used += dv;
                    stages = at + 1;
                    return time;
                }
                // The burn takes what the stage has left and goes on in the next one.
                if (left > 0)
                {
                    time += used > 0 ? PartBurnTime(stage, running, inAir, used, left) : stage.stageBurnTime;
                    dv -= left;
                }
                at++;
                used = 0;
            }
            return double.NaN;
        }

        // Seconds a stage burns for dv m/s once used m/s of it are gone. The game's DeltaVStageInfo.CalculateTimeRequiredDV, read in
        // Assembly-CSharp.dll: that one is internal, and it starts at the full stage every time.
        double PartBurnTime(DeltaVStageInfo stage, bool running, bool inAir, double used, double dv)
        {
            double thrust = stage.vectoredThrustVac;
            double isp = stage.ispVac;
            double exhaust = stage.vectoredExhaustVelocityVAC.magnitude;
            double exhaustAll = stage.totalExhaustVelocityVAC;
            if (running)
            {
                thrust = stage.vectoredThrustActual;
                isp = stage.ispActual;
                exhaust = stage.vectoredExhaustVelocityActual.magnitude;
                exhaustAll = stage.totalExhaustVelocityActual;
            }
            else if (inAir)
            {
                thrust = stage.vectoredThrustASL;
                isp = stage.ispASL;
                exhaust = stage.vectoredExhaustVelocityASL.magnitude;
                exhaustAll = stage.totalExhaustVelocityASL;
            }

            // Engines that point apart push less than they burn. 1 = all of them point one way.
            double lined = exhaustAll > 0 ? exhaust / exhaustAll : 1.0;
            // m/s. Not above 0 = the stage has no engine that counts.
            double speed = PhysicsGlobals.GravitationalAcceleration * isp * lined;
            if (!(speed > 0)) return double.NaN;

            // The rocket equation gives the mass at both ends. The time is then taken at the geometric mean of the two accelerations.
            double startMass = stage.startMass / Math.Exp(used / speed);
            double endMass = startMass / Math.Exp(dv / speed);
            return dv / Math.Sqrt(thrust / startMass * (thrust / endMass));
        }

        // The patches of kfdp.plan as text, see ReadPlan.
        string PatchesText(PatchedConicSolver solver, List<ManeuverNode> nodes)
        {
            // With a node the game keeps the whole plan in flightPlan. Without one that list is empty, and of the vessel's own
            // patches the ones marked active count. Read in Assembly-CSharp.dll (PatchedConicSolver).
            bool planned = nodes.Count > 0;
            List<Orbit> patches = planned ? solver.flightPlan : solver.patches;

            planText.Length = 0;
            for (int i = 0; i < patches.Count; i++)
            {
                Orbit patch = patches[i];
                if (patch == null || patch.referenceBody == null) continue;
                if (!planned && !patch.activePatch) break;

                int nodeAt = -1;
                for (int n = 0; n < nodes.Count; n++)
                {
                    if (nodes[n].nextPatch == patch) nodeAt = n;
                }

                CelestialBody around = patch.referenceBody;
                if (planText.Length > 0) planText.Append(',');
                planText.Append(around.bodyName).Append(':').Append(Plain(around.gravParameter)).Append(':').Append(Plain(around.Radius));
                planText.Append(':').Append(Plain(patch.semiMajorAxis)).Append(':').Append(Plain(patch.eccentricity));
                planText.Append(':').Append(Plain(patch.inclination)).Append(':').Append(Plain(patch.LAN));
                planText.Append(':').Append(Plain(patch.argumentOfPeriapsis)).Append(':').Append(Plain(patch.meanAnomalyAtEpoch));
                planText.Append(':').Append(Plain(patch.epoch)).Append(':').Append(Plain(patch.StartUT)).Append(':').Append(Plain(patch.EndUT));
                planText.Append(':').Append(((int)patch.patchEndTransition).ToString(CultureInfo.InvariantCulture));
                planText.Append(':').Append(nodeAt < 0 ? "" : nodeAt.ToString(CultureInfo.InvariantCulture));
            }
            return planText.ToString();
        }

        // True when the game lets the player place manoeuvre nodes for this vessel. A career save unlocks them with Mission Control.
        // UNVERIFIED: that the facility level reads as fully upgraded in a sandbox and a science save. From memory of the game.
        bool CanPlan()
        {
            if (vessel.patchedConicSolver == null) return false;
            float missionControl = ScenarioUpgradeableFacilities.GetFacilityLevel(SpaceCenterFacility.MissionControl);
            return GameVariables.Instance.UnlockedFlightPlanning(missionControl);
        }

        // Makes the vessel's nodes what kfdp.plan.set asked for. wanted: a counter, the count of nodes, then per node the time
        // in s of game time and the burn in m/s as radial, normal, prograde.
        void SetPlan()
        {
            double[] wanted = KfdKeys.TakePlan();
            if (wanted == null) return;
            // Taken is done, also when the game refuses below: the page waits for its counter and then shows what the game has.
            planDone = wanted[0];

            // Its own try/catch: a fault in the game's flight planner must not stop the sums.
            try
            {
                if (!CanPlan())
                {
                    Debug.Log("[KFD] plan not set: this vessel cannot plan a flight");
                    return;
                }

                PatchedConicSolver solver = vessel.patchedConicSolver;
                int count = (int)wanted[1];
                // The game keeps its nodes sorted by time, so the ones too many go from the end. Counted, for the reason MakeNode counts.
                for (int i = solver.maneuverNodes.Count - 1; i >= count; i--)
                {
                    if (i < solver.maneuverNodes.Count) solver.maneuverNodes[i].RemoveSelf();
                }

                // A copy: the game solves the plan and sorts its own list at every node added (read in Assembly-CSharp.dll),
                // and a node that was there has to keep its place, and with it its gizmo.
                planNodes.Clear();
                planNodes.AddRange(solver.maneuverNodes);
                while (planNodes.Count < count) planNodes.Add(solver.AddManeuverNode(wanted[2 + 4 * planNodes.Count]));

                for (int i = 0; i < count; i++)
                {
                    ManeuverNode node = planNodes[i];
                    node.UT = wanted[2 + 4 * i];
                    node.DeltaV = new Vector3d(wanted[3 + 4 * i], wanted[4 + 4 * i], wanted[5 + 4 * i]);
                    // An open gizmo keeps the time and the burn itself and writes them back at its next drag. The game's own
                    // node editor sets both too (ManeuverNodeEditorManager, read in Assembly-CSharp.dll).
                    if (node.attachedGizmo != null)
                    {
                        node.attachedGizmo.UT = node.UT;
                        node.attachedGizmo.DeltaV = node.DeltaV;
                    }
                }
                if (count > 0) solver.UpdateFlightPlan();

                // The solve made new orbits, and a gizmo is dragged along the ones it was last given.
                for (int i = 0; i < count; i++)
                {
                    ManeuverNode node = planNodes[i];
                    if (node.attachedGizmo != null && node.patch != null) node.attachedGizmo.SetPatches(node.patch, node.nextPatch, false);
                }
            }
            catch (Exception fault)
            {
                Debug.LogError("[KFD] the plan could not be set: " + fault);
            }
        }

        // Starts the game's warp to the node kfdp.plan.warp asked for, to the time the Warp To button of the game's node editor
        // takes (ManeuverNodeEditorManager.WarpToNextManNode, read in Assembly-CSharp.dll).
        void WarpToNode()
        {
            int index = KfdKeys.TakeWarp();
            if (index < 0) return;

            // Its own try/catch: a fault in the game's time warp must not stop the sums.
            try
            {
                PatchedConicSolver solver = vessel.patchedConicSolver;
                if (solver == null || index >= solver.maneuverNodes.Count)
                {
                    Debug.Log("[KFD] no warp: the vessel has no node " + index);
                    return;
                }

                ManeuverNode node = solver.maneuverNodes[index];
                // startBurnIn: s until the burn has to start. The navball writes it into the first node only (read in Assembly-CSharp.dll).
                // On any other node it is 0, or left over from the time that node was the first, so that node gets its own time.
                double warpTo = node.UT;
                if (index == 0 && node.startBurnIn > 0) warpTo = Planetarium.GetUniversalTime() + node.startBurnIn;
                TimeWarp.fetch.WarpTo(warpTo - GameSettings.WARP_TO_MANNODE_MARGIN);
            }
            catch (Exception fault)
            {
                Debug.LogError("[KFD] the warp could not be started: " + fault);
            }
        }
    }
}
