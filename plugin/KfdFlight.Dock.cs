// The group Dock of KfdFlight: port against port for the DOCK window, as the text of kfdp.dock.

using System;
using UnityEngine;

namespace KerbalFlightDirector
{
    public partial class KfdFlight
    {
        // Scratch for the text of kfdp.dock, kept for the reason propFields is.
        readonly string[] dockFields = new string[10];
        // The own port of the last measurement and the name of the vessel it closed on, kept past the lock: the game drops
        // a target port that sits on the active vessel (read in Assembly-CSharp.dll). null = nothing measured in this flight.
        ModuleDockingNode dockOwn;
        string dockName;
        string dockStateInLog;      // the state in the last log line, null = none yet
        bool saidDockFault;

        // Port against port for the DOCK window, stored in KfdKeys as the one text of kfdp.dock:
        // state;x;y;z;range;pitch;yaw;roll;closing;name. The same order is in ui/packs.js.
        // state: 0 no target, 1 the target is no docking port, 2 the vessel is not controlled from a docking port,
        // 3 measuring, 4 docked. x to closing are empty unless state is 3, name unless it is 3 or 4.
        // x, y, z in m: the own port's face as seen from the target port. z out along the port's axis; x and y off that axis,
        // along the vessel's own right and up. range in m, face to face. pitch, yaw in degrees: the own port's axis against
        // the way into the target port, plus is nose high and nose right. roll in degrees: the vessel's up against the
        // target port's up, plus is rolled right. closing in m/s, plus when the range shrinks. name: the target port's vessel.
        void ReadDock()
        {
            // Its own try/catch, for the reason ReadAscent has one: a fault in here must not take the other keys down.
            try
            {
                for (int i = 1; i < dockFields.Length; i++) dockFields[i] = "";

                ITargetable target = FlightGlobals.fetch.VesselTarget;
                // A port on the own vessel is the target port right after the lock, until the game drops it.
                if (target == null || target.GetVessel() == vessel)
                {
                    // Locked, a port's state is "Docked (docker)", "Docked (dockee)" or "Docked (same vessel)". Read in Assembly-CSharp.dll.
                    bool docked = dockOwn != null && dockOwn.vessel == vessel && dockOwn.state.StartsWith("Docked", StringComparison.Ordinal);
                    dockFields[0] = docked ? "4" : "0";
                    if (docked) dockFields[9] = dockName;
                }
                else
                {
                    ModuleDockingNode there = target as ModuleDockingNode;
                    Part control = vessel.GetReferenceTransformPart();
                    ModuleDockingNode own = control != null ? control.FindModuleImplementing<ModuleDockingNode>() : null;
                    if (there == null || there.nodeTransform == null) dockFields[0] = "1";
                    else if (own == null || own.nodeTransform == null) dockFields[0] = "2";
                    else
                    {
                        dockFields[0] = "3";
                        MeasureDock(own, there);
                        dockOwn = own;
                        dockName = there.vessel.vesselName ?? "";
                        // The fields are split on ; so a name must not carry one.
                        if (dockName.IndexOf(';') >= 0) dockName = dockName.Replace(';', ',');
                        dockFields[9] = dockName;
                    }
                }

                if (dockFields[0] != dockStateInLog)
                {
                    dockStateInLog = dockFields[0];
                    Debug.Log("[KFD] dock state " + dockFields[0] + (dockFields[9].Length > 0 ? ", " + dockFields[9] : ""));
                }
                KfdKeys.Store(KfdKeys.Group.Dock, string.Join(";", dockFields));
            }
            catch (Exception fault)
            {
                KfdKeys.Store(KfdKeys.Group.Dock, null);
                LogOnce(ref saidDockFault, "the DOCK numbers failed", fault);
            }
        }

        // Fills dockFields 1 to 8 from the two ports' node transforms, the ones the game's own capture test compares:
        // forward against minus forward, up against up (CheckDockContact, read in Assembly-CSharp.dll).
        void MeasureDock(ModuleDockingNode own, ModuleDockingNode there)
        {
            // A node's forward points out of its port's face. Seen in the game: z counts up in front of the target port.
            Vector3d nose = own.nodeTransform.forward;
            Vector3d axis = there.nodeTransform.forward;

            // The translation keys push along the control transform: L to its right, K against its forward. Read in
            // Assembly-CSharp.dll (FlightInputHandler, ModuleRCS). Made square to the nose, which is its up on a stock port.
            Transform control = vessel.ReferenceTransform;
            Vector3d right = Vector3d.Exclude(nose, control.right).normalized;
            Vector3d up = Vector3d.Exclude(nose, -control.forward).normalized;

            Vector3d apart = own.nodeTransform.position - there.nodeTransform.position;
            double range = apart.magnitude;
            Vector3d offAxis = Vector3d.Exclude(axis, apart);

            // The way into the target port, in the vessel's own axes. It lies low when the nose is high, left when the nose is right.
            Vector3d into = -axis;
            double ahead = Vector3d.Dot(into, nose);
            double pitch = Degrees(Math.Atan2(-Vector3d.Dot(into, up), ahead));
            double yaw = Degrees(Math.Atan2(-Vector3d.Dot(into, right), ahead));
            // A vessel rolled right sees the target port's up lean left.
            Vector3d thereUp = there.nodeTransform.up;
            double roll = Degrees(Math.Atan2(-Vector3d.Dot(thereUp, right), Vector3d.Dot(thereUp, up)));

            // The two vessels against each other, as the navball's Target speed has it: the swing of a turning vessel
            // at its port is not in it. Faces on top of each other divide by zero: Plain() makes that an empty field.
            Vector3d speed = vessel.obt_velocity - there.vessel.obt_velocity;
            double closing = -Vector3d.Dot(speed, apart) / range;

            dockFields[1] = Plain(Vector3d.Dot(offAxis, right));
            dockFields[2] = Plain(Vector3d.Dot(offAxis, up));
            dockFields[3] = Plain(Vector3d.Dot(apart, axis));
            dockFields[4] = Plain(range);
            dockFields[5] = Plain(pitch);
            dockFields[6] = Plain(yaw);
            dockFields[7] = Plain(roll);
            dockFields[8] = Plain(closing);
        }
    }
}
