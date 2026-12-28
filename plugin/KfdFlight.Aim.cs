// The group Aim of KfdFlight: where the navball markers point, for the FLIGHT window, as the text of kfdp.aim.dirs.

using System;
using System.Globalization;
using UnityEngine;

namespace KerbalFlightDirector
{
    public partial class KfdFlight
    {
        // Scratch for ReadAim: its 11 fields. Kept, so a round makes no garbage but the one text.
        readonly string[] aimFields = new string[11];
        bool saidAimFault;

        // Where the navball markers point, as heading and pitch on the local horizon, and the seconds to the next node.
        // Stored in KfdKeys as one text of 11 fields for the FLIGHT window.
        void ReadAim()
        {
            // Its own try/catch, for the reason ReadAscent has one: a fault in here must not take the other keys down.
            try
            {
                Vector3d com = vessel.CoM;
                Vector3d up = (com - vessel.mainBody.position).normalized;
                // North along the ground: the body's spin axis without its up part. Telemachus builds n.heading2
                // on the same two, so these angles sit in the frame the page turns its ball by.
                Vector3d north = Vector3d.Exclude(up, vessel.mainBody.transform.up).normalized;
                // Unity is left-handed: up x north comes out east.
                Vector3d east = Vector3d.Cross(up, north);

                // Prograde follows the speed mode of the navball, because the game's SAS does.
                Vector3d velocity = vessel.obt_velocity;
                if (FlightGlobals.speedDisplayMode == FlightGlobals.SpeedDisplayModes.Surface) velocity = vessel.srf_velocity;
                else if (FlightGlobals.speedDisplayMode == FlightGlobals.SpeedDisplayModes.Target) velocity = FlightGlobals.ship_tgtVelocity;
                // Same floor as the nose angle: under 1 m/s there is no prograde, only jitter.
                if (velocity.sqrMagnitude < NOSE_ANGLE_FROM_MS * NOSE_ANGLE_FROM_MS) velocity = Vector3d.zero;

                // Normal and radial belong to the orbit, whatever the navball shows.
                // Velocity x up is the side the game calls normal: north for a flight to the east. Seen in the game.
                Vector3d orbital = vessel.obt_velocity;
                Vector3d normal = Vector3d.Cross(orbital, up);
                Vector3d radialOut = Vector3d.Exclude(orbital, up);

                Vector3d toTarget = Vector3d.zero;
                ITargetable target = FlightGlobals.fetch.VesselTarget;
                Transform there = target != null ? target.GetTransform() : null;
                if (there != null) toTarget = (Vector3d)there.position - com;

                // The burn still to do, not the plan: it shrinks and swings as the burn goes, like the game's own marker.
                Vector3d burn = Vector3d.zero;
                double nodeIn = double.NaN;
                PatchedConicSolver solver = vessel.patchedConicSolver;
                if (solver != null && solver.maneuverNodes.Count > 0)
                {
                    ManeuverNode node = solver.maneuverNodes[0];
                    burn = node.GetBurnVector(vessel.orbit);
                    nodeIn = node.UT - Planetarium.GetUniversalTime();
                }

                WriteAim(0, velocity, north, east, up);
                WriteAim(2, normal, north, east, up);
                WriteAim(4, radialOut, north, east, up);
                WriteAim(6, toTarget, north, east, up);
                WriteAim(8, burn, north, east, up);
                aimFields[10] = IsBad(nodeIn) ? "" : nodeIn.ToString("F1", CultureInfo.InvariantCulture);
                KfdKeys.Store(KfdKeys.Group.Aim, string.Join(",", aimFields));
            }
            catch (Exception fault)
            {
                KfdKeys.Store(KfdKeys.Group.Aim, null);
                LogOnce(ref saidAimFault, "the FLIGHT marker directions failed", fault);
            }
        }

        // Writes one direction into aimFields as heading (0 to 360) and pitch (-90 to 90), degrees with two decimals.
        // A direction without length = two empty fields: no such marker now.
        void WriteAim(int at, Vector3d direction, Vector3d north, Vector3d east, Vector3d up)
        {
            // !(a > b) and not (a <= b): a NaN lands in here too.
            if (!(direction.sqrMagnitude > 1e-6))
            {
                aimFields[at] = "";
                aimFields[at + 1] = "";
                return;
            }
            direction = direction.normalized;
            double heading = Bearing(direction, north, east);
            // Clamped: rounding can push a dot product a hair past 1, and Asin answers that with NaN.
            double pitch = Degrees(Math.Asin(Math.Max(-1.0, Math.Min(1.0, Vector3d.Dot(direction, up)))));
            // InvariantCulture, as in Plain(): a decimal comma would wreck the fields.
            aimFields[at] = heading.ToString("F2", CultureInfo.InvariantCulture);
            aimFields[at + 1] = pitch.ToString("F2", CultureInfo.InvariantCulture);
        }
    }
}
