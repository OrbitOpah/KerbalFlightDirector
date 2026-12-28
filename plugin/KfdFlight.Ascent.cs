// The group Ascent of KfdFlight: air forces, nose angle, liftoff point, heat and flame effect for the ASCENT window and its
// flight log, as the text of kfdp.ascent.

using System;
using System.Collections.Generic;
using UnityEngine;

namespace KerbalFlightDirector
{
    public partial class KfdFlight
    {
        // Under 1 m/s the velocity points wherever the physics jitter says. No nose angle from that.
        const double NOSE_ANGLE_FROM_MS = 1.0;

        // The flame effect object is looked for every 5 s until it turns up. The search walks every object in the scene.
        const float FLAME_LOOK_EVERY_S = 5f;

        // Scratch for the text of kfdp.ascent, kept for the reason propFields is.
        readonly string[] ascentFields = new string[10];
        // Where the vessel last stood on the ground: degrees, degrees, m above sea level. NaN = never seen on the ground.
        double groundLat = double.NaN;
        double groundLon = double.NaN;
        double groundAlt = double.NaN;
        AerodynamicsFX flames;      // the game's own mach and re-entry effect. null = not found yet
        float nextFlameLookAt;      // game time, s
        bool saidAscentFault;

        // Drag, lift, nose angle, liftoff point, heat and flame effect for the ASCENT window and its flight log,
        // stored in KfdKeys as the one text of kfdp.ascent:
        // drag;lift;aoa;launchLat;launchLon;launchAlt;heatSkin;heatCore;fxScalar;fxState.
        // Forces in kN, angles in degrees, the liftoff point in degrees and m above sea level,
        // heat as K over K (1 = the part blows), the flame effect 0 to 1. An empty field = no data for that one.
        void ReadAscent()
        {
            // A fault left loose in here would kill Update every 0.1 s and take the other keys down with it.
            // So: one log line, and kfdp.ascent answers no data.
            try
            {
                double drag, lift, skin, core;
                SumAir(out drag, out lift);
                HottestPart(out skin, out core);
                FindFlames();
                ascentFields[0] = Plain(drag);
                ascentFields[1] = Plain(lift);
                ascentFields[2] = Plain(NoseAngle());
                ascentFields[3] = Plain(groundLat);
                ascentFields[4] = Plain(groundLon);
                ascentFields[5] = Plain(groundAlt);
                ascentFields[6] = Plain(skin);
                ascentFields[7] = Plain(core);
                // Unity calls a destroyed object null.
                ascentFields[8] = Plain(flames != null ? flames.FxScalar : double.NaN);
                ascentFields[9] = Plain(flames != null ? flames.state : double.NaN);
                KfdKeys.Store(KfdKeys.Group.Ascent, string.Join(";", ascentFields));
            }
            catch (Exception fault)
            {
                KfdKeys.Store(KfdKeys.Group.Ascent, null);
                LogOnce(ref saidAscentFault, "the ASCENT numbers failed", fault);
            }
        }

        // Air force on the whole vessel in kN. Drag: against the surface velocity.
        // Lift: across it, plus toward the side the nose points to, minus away from it.
        void SumAir(out double drag, out double lift)
        {
            drag = 0;
            lift = 0;
            // No air, no force, and no walk through the parts either.
            if (!(vessel.atmDensity > 0)) return;

            List<Part> parts = vessel.parts;
            if (parts == null)
            {
                drag = double.NaN;
                lift = double.NaN;
                return;
            }

            // The same sum as the Drag line of the game's aero window (Alt+F12, Physics, Aero): read from AeroGUI.GetAeroStats, and seen
            // to match in the game. dragVectorDir points the way the part moves through the air, dragScalar is how hard the air pushes, kN.
            Vector3d force = Vector3d.zero;
            for (int i = 0; i < parts.Count; i++)
            {
                Part part = parts[i];
                if (part == null) continue;
                force += -part.dragVectorDir * part.dragScalar;

                // Body lift: what a tank or a nose cone flying at an angle gets from the air, squared up to the airflow as the game does it.
                // Wing parts get their lift in the loop below. The sum matches the Lift line of the game's aero window (seen in the game).
                if (!part.hasLiftModule && part.transform != null && part.DragCubes != null)
                {
                    Vector3 bodyLift = part.transform.rotation * (part.bodyLiftScalar * part.DragCubes.LiftForce);
                    force += Vector3.ProjectOnPlane(bodyLift, -part.dragVectorDir);
                }
            }

            // Wings push along their own normal, not square to the airflow, so a share of their lift is drag.
            // The game counts both of their forces, and so does this.
            for (int i = 0; i < wings.Count; i++)
            {
                ModuleLiftingSurface wing = wings[i];
                if (IsGone(wing)) continue;
                force += wing.liftForce;
                force += wing.dragForce;
            }

            // srf_vel_direction is the direction alone, and the game hands the same vector to its own sum.
            Vector3d along = vessel.srf_vel_direction;
            drag = Vector3d.Dot(force, -along);

            // What is left of the force with the part along the velocity taken out.
            Vector3d across = force - along * Vector3d.Dot(force, along);
            lift = across.magnitude;
            // The sign: lift on the nose's side turns the path the way the nose points.
            // Not the game's Lift line, which is measured against the horizon: this one is about the turn, not the climb.
            Transform control = vessel.ReferenceTransform;
            if (control != null)
            {
                Vector3d nose = control.up;
                Vector3d noseAcross = nose - along * Vector3d.Dot(nose, along);
                if (Vector3d.Dot(across, noseAcross) < 0) lift = -lift;
            }
        }

        // The hottest part against its own limit: 0 = cold, 1 = it blows. Skin and inside apart.
        void HottestPart(out double skin, out double core)
        {
            skin = double.NaN;
            core = double.NaN;
            List<Part> parts = vessel.parts;
            if (parts == null) return;

            // Kelvin over kelvin, so a part sitting on the pad already reads about 0.15. The game's own heat gauges count the same way.
            // 1 is where the part is destroyed (seen in the game).
            skin = 0;
            core = 0;
            for (int i = 0; i < parts.Count; i++)
            {
                Part part = parts[i];
                if (part == null) continue;
                if (part.skinMaxTemp > 0) skin = Math.Max(skin, part.skinTemperature / part.skinMaxTemp);
                if (part.maxTemp > 0) core = Math.Max(core, part.temperature / part.maxTemp);
            }
        }

        // Finds the game's mach and re-entry effect, the thing that draws white streaks and flames.
        void FindFlames()
        {
            if (flames != null || Time.time < nextFlameLookAt) return;
            nextFlameLookAt = Time.time + FLAME_LOOK_EVERY_S;
            // The game keeps one AerodynamicsFX per flight scene and hands out no shortcut to it. FxScalar: how strong the effect is drawn,
            // -0.2 = nothing, streaks from about 0.06 (seen in the game). state: 0 = white streaks, 1 = flames, between = both (Mach 2.5 to 3.75).
            flames = FindObjectOfType<AerodynamicsFX>();
            if (flames != null) Debug.Log("[KFD] flame effect found");
        }

        // Angle between the nose and the surface velocity in degrees, 0 to 180. NaN when standing still.
        double NoseAngle()
        {
            // The nose is the up axis of the part the vessel is controlled from. Telemachus reads pitch the same way.
            Transform control = vessel.ReferenceTransform;
            if (control == null || !(vessel.srfSpeed > NOSE_ANGLE_FROM_MS)) return double.NaN;
            // Vector3.Angle gives degrees. Sideways counts too: this is not pitch alone.
            return Vector3.Angle(control.up, vessel.srf_velocity);
        }

        // Keeps the place where the vessel stands. Once it flies the last place stays: the liftoff point.
        void FollowGround()
        {
            Vessel.Situations now = vessel.situation;
            bool onGround = now == Vessel.Situations.PRELAUNCH || now == Vessel.Situations.LANDED || now == Vessel.Situations.SPLASHED;
            if (!onGround) return;

            groundLat = vessel.latitude;
            // The game's longitude runs past 180 and below -180. Folded to -180..180 like v.long.
            double lon = (vessel.longitude + 180.0) % 360.0;
            if (lon < 0) lon += 360.0;
            groundLon = lon - 180.0;
            groundAlt = vessel.altitude;
        }
    }
}
