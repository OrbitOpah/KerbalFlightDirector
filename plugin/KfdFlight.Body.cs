// The group Body of KfdFlight: the air curve and the highest peak of the body the vessel is at, as kfdp.body.atmo and
// kfdp.body.peak.

using System;
using System.Globalization;
using System.Text;
using UnityEngine;

namespace KerbalFlightDirector
{
    public partial class KfdFlight
    {
        // Air curve: one sample per 1000 m, and never more than 100 steps. Kerbin (70 km) gets 71 numbers,
        // Jool (200 km) 101 at 2000 m. The page draws it on a strip 372 px tall, so finer is wasted.
        const double AIR_STEP_M = 1000.0;
        const int AIR_STEPS_MAX = 100;

        CelestialBody body;         // the body the air curve and the peak were read for
        bool saidBodyFault;

        // Reads the body's numbers when the vessel is at another body and somebody asks for them.
        void FollowBody(bool awake)
        {
            if (vessel.mainBody == body) return;
            if (!awake)
            {
                // Nobody asking: the last body's numbers go now, and the new ones are read at the first ask.
                if (body != null)
                {
                    body = null;
                    KfdKeys.StoreBody(null, double.NaN);
                }
                return;
            }
            // Its own try/catch, for the reason ReadAscent has one. ReadBody notes the body first, so a fault is not retried.
            try
            {
                ReadBody(vessel.mainBody);
            }
            catch (Exception fault)
            {
                LogOnce(ref saidBodyFault, "the body numbers failed", fault);
            }
        }

        // Builds the air curve and the highest peak of a body, once per change of body.
        // The curve goes out as one text: name;top;step;density;density;... with top and step in m
        // and one density in kg/m3 per step from sea level to the top. No air: name;0;0.
        void ReadBody(CelestialBody now)
        {
            body = now;
            // Gone first: if the reading below falls over, the keys must not keep the last body's numbers.
            KfdKeys.StoreBody(null, double.NaN);
            if (now == null) return;

            // Text and not a list: a text survives the trip through Telemachus (seen in the game).
            // InvariantCulture, as in Plain(): a decimal comma would wreck the list.
            CultureInfo plain = CultureInfo.InvariantCulture;
            StringBuilder text = new StringBuilder(now.bodyName);

            double top = now.atmosphere ? now.atmosphereDepth : 0;
            int steps = 0;
            double step = 0;
            if (top > 0)
            {
                steps = Math.Min(AIR_STEPS_MAX, (int)Math.Ceiling(top / AIR_STEP_M));
                step = top / steps;
            }
            text.Append(';').Append(top.ToString("R", plain)).Append(';').Append(step.ToString("R", plain));

            double seaLevel = 0;
            for (int i = 0; top > 0 && i <= steps; i++)
            {
                double altitude = i * step;
                // GetPressure gives kPa, GetTemperature K, GetDensity kg/m3. The temperature is the body's standard one: the real
                // air is a few percent off with latitude and time of day.
                double density = now.GetDensity(now.GetPressure(altitude), now.GetTemperature(altitude));
                if (IsBad(density) || density < 0) density = 0;
                if (i == 0) seaLevel = density;
                // G4 = four significant digits. Thin air comes out as 1.234E-05, and JavaScript reads that fine.
                text.Append(';').Append(density.ToString("G4", plain));
            }

            // The game's own estimate, by reflection through the terrain mods: slow, and a planet pack can trip it. Hence once
            // per body, and the catch. It is far off (seen in the game: Kerbin 4355 m, real 6764): the page has BODIES in ui/guidance.js.
            double peak = double.NaN;
            try
            {
                peak = FinePrint.Utilities.CelestialUtilities.GetHighestPeak(now);
            }
            catch (Exception fault)
            {
                Debug.LogError("[KFD] no highest peak for " + now.bodyName + ": " + fault);
            }

            KfdKeys.StoreBody(text.ToString(), peak);
            Debug.Log("[KFD] body " + now.bodyName + ": air to " + top.ToString("F0", plain) + " m in " + (top > 0 ? steps + 1 : 0) +
                " samples, " + seaLevel.ToString("G4", plain) + " kg/m3 at sea level, highest peak " + peak.ToString("F0", plain) + " m");
        }
    }
}
