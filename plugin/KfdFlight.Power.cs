// The group Power of KfdFlight: the battery, what gives and takes charge and what can be switched, for the POWER window, as the
// text of kfdp.power. Also its action kfdp.power.set, and AUTO ATM, which acts page or no page.

using System;
using System.Collections.Generic;
using System.Text;
using CommNet;
using Expansions.Serenity;
using ModuleWheels;
using UnityEngine;

namespace KerbalFlightDirector
{
    public partial class KfdFlight
    {
        // The rows of the POWER window: the sources first, then the loads from Command on. kfdp.power names a row by its name
        // here in lower case, and the page reads that name.
        enum Kind { Solar, FCell, Rtg, Engines, Command, Wheels, Comm, Lab, Isru, Drill, Lights, Cooling, Ion, Drive, Robotic, Sensors }
        const Kind FIRST_LOAD = Kind.Command;
        static readonly string[] KIND_NAMES = Array.ConvertAll(Enum.GetNames(typeof(Kind)), name => name.ToLowerInvariant());

        // Electric charge by name, for a tank and a converter. A resource handler and a propellant carry it as an id:
        // PartResourceLibrary.ElectricityHashcode.
        const string CHARGE = "ElectricCharge";

        // One entry per module that gives or takes charge, see ReadCharge, and for each its place in partTypes.
        readonly List<PartModule> chargeUsers = new List<PartModule>();
        readonly List<int> chargeTypes = new List<int>();
        // The part types behind the rows of POWER: one entry per row and part of the game's catalogue, see FindPartType.
        readonly List<PartType> partTypes = new List<PartType>();
        // The solar panels and the antennas of the vessel that are built to fold, the fixed ones among them.
        readonly List<ModuleDeployablePart> panels = new List<ModuleDeployablePart>();
        readonly List<ModuleDeployablePart> antennas = new List<ModuleDeployablePart>();
        // Scratch for the text of kfdp.power, kept for the reason propFields is. Per Kind: its rate in EC/s, whether a part of it is
        // aboard, how many of its modules can be switched and how many of those are on.
        readonly double[] kindRate = new double[KIND_NAMES.Length];
        readonly bool[] kindAboard = new bool[KIND_NAMES.Length];
        readonly int[] kindSwitches = new int[KIND_NAMES.Length];
        readonly int[] kindOn = new int[KIND_NAMES.Length];
        readonly StringBuilder powerText = new StringBuilder();
        bool saidPowerFault;

        // AUTO ATM of the POWER window. On: the panels go out when the vessel leaves the air, and the panels and the antennas
        // come in when it enters it. Static: it stays as set from flight to flight, until the game closes.
        static bool autoAtm;
        // Whether the vessel was in the air at the last sum. null = not looked at yet, so the next sum sees no crossing.
        bool? wasInAir;
        // The panels that sat under a fairing when the vessel left the air. Each goes out when its fairing is gone.
        readonly List<ModuleDeployablePart> waitingPanels = new List<ModuleDeployablePart>();
        bool saidAirFault;

        class PartType
        {
            public Kind kind;
            public AvailablePart info;
            // The part's name in the game, without the marks kfdp.power splits on.
            public string title;
            // Parts aboard, and the part counted last: two modules of one part are one part.
            public int count;
            public Part last;
            // EC/s, scratch of ReadPower.
            public double rate;
        }

        // Keeps the modules of a part that give or take charge, and its panels and antennas that fold. Its own try/catch: a
        // module ReadCharge trips over costs POWER its rows, not the engines and the tanks of the same walk.
        void KeepChargeUsers(Part part)
        {
            try
            {
                PartModuleList modules = part.Modules;
                for (int i = 0; i < modules.Count; i++)
                {
                    PartModule module = modules[i];
                    if (module is ModuleDeployableSolarPanel panel) panels.Add(panel);
                    else if (module is ModuleDeployableAntenna antenna) antennas.Add(antenna);

                    Kind kind;
                    double rate;
                    if (!ReadCharge(module, out kind, out rate)) continue;
                    // Found before the two lists grow: a fault in there must leave them the same length.
                    int type = FindPartType(kind, part);
                    chargeUsers.Add(module);
                    chargeTypes.Add(type);
                }
            }
            catch (Exception fault)
            {
                LogOnce(ref saidPowerFault, "the POWER part list failed", fault);
            }
        }

        // The place in partTypes of a row's part type, which is added when it is new. Counts the part.
        int FindPartType(Kind kind, Part part)
        {
            int at = 0;
            while (at < partTypes.Count && (partTypes[at].kind != kind || partTypes[at].info != part.partInfo)) at++;
            if (at == partTypes.Count)
            {
                bool named = part.partInfo != null && part.partInfo.title != null;
                partTypes.Add(new PartType { kind = kind, info = part.partInfo, title = PackSafe(named ? part.partInfo.title : "Part") });
            }

            PartType type = partTypes[at];
            if (type.last != part)
            {
                type.count++;
                type.last = part;
            }
            return at;
        }

        // A text for a field of a pack: the marks the packs split on become spaces, and so do " and \.
        // UNVERIFIED: that Telemachus would send those two unescaped in its JSON. Not read in its source.
        static string PackSafe(string text)
        {
            return text.Replace(',', ' ').Replace(';', ' ').Replace(':', ' ').Replace('"', ' ').Replace('\\', ' ');
        }

        // The battery, what gives and takes charge and what can be switched for the POWER window, stored in KfdKeys as the one
        // text of kfdp.power: ut;amount;capacity;sources;loads;parts;switches;strip;vessel. The same order is in ui/packs.js.
        // ut: the game time of this reading in s. amount and capacity: the charge in the cells that are not locked, in units.
        // sources and loads: kind:rate for every row that has a part aboard, a comma between two. kind is a name of Kind in
        // lower case. rate is in EC/s and counts up both ways: what a source gives, what a load takes.
        // parts: kind:count:rate:title for every part type of a row, a comma between two. count: the parts of that type aboard.
        // switches: kind:on:count for every row with modules that can be switched: how many are on, and how many there are.
        // strip: arrays, then antennas, each with five counts behind colons (see AppendMovers), then auto:1 or auto:0 for
        // AUTO ATM, commas between the three.
        // vessel: the game's persistent id of the vessel.
        void ReadPower()
        {
            // Its own try/catch, for the reason ReadAscent has one: a fault in here must not take the other keys down.
            try
            {
                double amount = 0;
                double capacity = 0;
                int at = tankNames.IndexOf(CHARGE);
                List<PartResource> cells = at >= 0 ? tanks[at] : null;
                for (int i = 0; cells != null && i < cells.Count; i++)
                {
                    PartResource cell = cells[i];
                    // Gone, as in SumTanks: skip it and re-read the lists.
                    if (cell == null || cell.part == null || cell.part.vessel != vessel)
                    {
                        listIsOld = true;
                        continue;
                    }
                    // flowState false = the cell is locked in its part menu.
                    if (!cell.flowState) continue;
                    amount += cell.amount;
                    capacity += cell.maxAmount;
                }

                Array.Clear(kindRate, 0, kindRate.Length);
                Array.Clear(kindAboard, 0, kindAboard.Length);
                Array.Clear(kindSwitches, 0, kindSwitches.Length);
                Array.Clear(kindOn, 0, kindOn.Length);
                for (int i = 0; i < partTypes.Count; i++) partTypes[i].rate = 0;
                for (int i = 0; i < chargeUsers.Count; i++)
                {
                    PartModule user = chargeUsers[i];
                    if (IsGone(user)) continue;

                    Kind kind;
                    double rate;
                    if (!ReadCharge(user, out kind, out rate)) continue;
                    kindAboard[(int)kind] = true;
                    kindRate[(int)kind] += rate;
                    partTypes[chargeTypes[i]].rate += rate;

                    bool on;
                    if (!ReadSwitch(user, out on)) continue;
                    kindSwitches[(int)kind]++;
                    if (on) kindOn[(int)kind]++;
                }

                powerText.Length = 0;
                powerText.Append(Plain(Planetarium.GetUniversalTime())).Append(';').Append(Plain(amount)).Append(';').Append(Plain(capacity));
                powerText.Append(';');
                AppendKinds(0, (int)FIRST_LOAD);
                powerText.Append(';');
                AppendKinds((int)FIRST_LOAD, KIND_NAMES.Length);
                powerText.Append(';');
                AppendParts();
                powerText.Append(';');
                AppendSwitches();
                powerText.Append(";arrays");
                AppendMovers(panels);
                powerText.Append(",antennas");
                AppendMovers(antennas);
                powerText.Append(",auto:").Append(autoAtm ? '1' : '0');
                powerText.Append(';').Append(vessel.persistentId);
                KfdKeys.Store(KfdKeys.Group.Power, powerText.ToString());
            }
            catch (Exception fault)
            {
                KfdKeys.Store(KfdKeys.Group.Power, null);
                LogOnce(ref saidPowerFault, "the POWER numbers failed", fault);
            }
        }

        // Adds the rows from first up to end, end not counted, that have a part aboard to powerText as kind:rate with commas between.
        void AppendKinds(int first, int end)
        {
            bool any = false;
            for (int i = first; i < end; i++)
            {
                if (!kindAboard[i]) continue;
                if (any) powerText.Append(',');
                any = true;
                powerText.Append(KIND_NAMES[i]).Append(':').Append(Plain(kindRate[i]));
            }
        }

        // Adds every part type to powerText as kind:count:rate:title with commas between.
        void AppendParts()
        {
            for (int i = 0; i < partTypes.Count; i++)
            {
                PartType type = partTypes[i];
                if (i > 0) powerText.Append(',');
                powerText.Append(KIND_NAMES[(int)type.kind]).Append(':').Append(type.count).Append(':').Append(Plain(type.rate));
                powerText.Append(':').Append(type.title);
            }
        }

        // Adds the rows with modules that can be switched to powerText as kind:on:count with commas between.
        void AppendSwitches()
        {
            bool any = false;
            for (int i = 0; i < KIND_NAMES.Length; i++)
            {
                if (kindSwitches[i] == 0) continue;
                if (any) powerText.Append(',');
                any = true;
                powerText.Append(KIND_NAMES[i]).Append(':').Append(kindOn[i]).Append(':').Append(kindSwitches[i]);
            }
        }

        // Adds five counts of a list of panels or antennas to powerText, a colon before each: those that can go out, those
        // that cannot for a fairing, those that can come in, those that are out for good, and those on the move.
        void AppendMovers(List<ModuleDeployablePart> movers)
        {
            int canExtend = 0;
            int shielded = 0;
            int canRetract = 0;
            int outForGood = 0;
            int moving = 0;
            for (int i = 0; i < movers.Count; i++)
            {
                ModuleDeployablePart mover = movers[i];
                // useAnimation false: a fixed panel or antenna. It never moves and counts nowhere.
                if (IsGone(mover) || !mover.useAnimation) continue;

                switch (mover.deployState)
                {
                    case ModuleDeployablePart.DeployState.RETRACTED:
                        if (IsShielded(mover)) shielded++; else canExtend++;
                        break;
                    case ModuleDeployablePart.DeployState.EXTENDED:
                        if (mover.retractable) canRetract++; else outForGood++;
                        break;
                    case ModuleDeployablePart.DeployState.RETRACTING:
                    case ModuleDeployablePart.DeployState.EXTENDING:
                        moving++;
                        break;
                }
            }
            powerText.Append(':').Append(canExtend).Append(':').Append(shielded).Append(':').Append(canRetract);
            powerText.Append(':').Append(outForGood).Append(':').Append(moving);
        }

        // Whether a module can be switched from the POWER window, and whether it is on. These classes are the rows F Cell, Lab,
        // ISRU, Drill, Lights, Cooling and Wheels.
        static bool ReadSwitch(PartModule module, out bool on)
        {
            on = false;
            if (module is BaseConverter converter)
            {
                on = converter.IsActivated;
                // AlwaysActive: a converter the game gives no switch.
                return !converter.AlwaysActive;
            }
            if (module is ModuleLight light)
            {
                on = light.isOn;
                return true;
            }
            if (module is ModuleActiveRadiator radiator)
            {
                on = radiator.IsCooling;
                return true;
            }
            if (module is ModuleReactionWheel wheel)
            {
                on = wheel.wheelState == ModuleReactionWheel.WheelState.Active;
                return wheel.wheelState != ModuleReactionWheel.WheelState.Broken;
            }
            return false;
        }

        // Switches a module ReadSwitch knows on or off, by the call its own button in the part menu makes. Each call is read
        // in Assembly-CSharp.dll.
        static void SetSwitch(PartModule module, bool on)
        {
            bool isOn;
            if (!ReadSwitch(module, out isOn)) return;

            if (module is ModuleActiveRadiator radiator)
            {
                // A radiator that folds cools exactly while it is out (ModuleActiveRadiator.FixedUpdate): moving it is its switch.
                ModuleDeployableRadiator fold = radiator.part.FindModuleImplementing<ModuleDeployableRadiator>();
                if (fold != null) MoveOne(fold, on);
                else if (isOn != on && on) radiator.Activate();
                else if (isOn != on) radiator.Shutdown();
                return;
            }
            if (isOn == on) return;

            if (module is BaseConverter converter)
            {
                if (!on)
                {
                    converter.StopResourceConverter();
                    return;
                }
                // A part with a deploy animation (a drill) that is not out: StartResourceConverter starts nothing and posts a
                // screen message. Left alone.
                ModuleAnimationGroup group = converter.part.FindModuleImplementing<ModuleAnimationGroup>();
                if (group == null || group.isDeployed) converter.StartResourceConverter();
            }
            else if (module is ModuleLight light)
            {
                if (on) light.LightsOn(); else light.LightsOff();
            }
            else if (module is ModuleReactionWheel wheel)
            {
                // OnToggle turns an Active wheel to Disabled and back.
                wheel.OnToggle();
            }
        }

        // True for a panel or antenna the game will not extend because it sits under a fairing (ModuleDeployablePart.DoExtend).
        static bool IsShielded(ModuleDeployablePart mover)
        {
            return mover.part.ShieldedFromAirstream && mover.applyShieldingExtend;
        }

        // Extends or retracts one part that folds, only where the game does it without a screen message: out from RETRACTED
        // and not under a fairing, in from EXTENDED on a part that can come in (ModuleDeployablePart.DoExtend and DoRetract).
        static void MoveOne(ModuleDeployablePart mover, bool extend)
        {
            if (!mover.useAnimation) return;
            if (extend)
            {
                if (mover.deployState == ModuleDeployablePart.DeployState.RETRACTED && !IsShielded(mover)) mover.Extend();
            }
            else if (mover.deployState == ModuleDeployablePart.DeployState.EXTENDED && mover.retractable)
            {
                mover.Retract();
            }
        }

        void MoveAll(List<ModuleDeployablePart> movers, bool extend)
        {
            for (int i = 0; i < movers.Count; i++)
            {
                if (!IsGone(movers[i])) MoveOne(movers[i], extend);
            }
        }

        // Carries out what kfdp.power.set asked for: a row switched on or off, the arrays or the antennas out or in, or AUTO ATM.
        void SetPower()
        {
            string[] wanted = KfdKeys.TakePower();
            if (wanted == null) return;

            // Its own try/catch: a fault in a part's own code must not stop the sums.
            try
            {
                bool on = wanted[1] == "1";
                if (wanted[0] == "auto")
                {
                    autoAtm = on;
                    // Where the vessel is at this moment is no crossing.
                    wasInAir = null;
                    waitingPanels.Clear();
                    return;
                }

                if (listIsOld) ReadPartLists();
                if (wanted[0] == "arrays")
                {
                    MoveAll(panels, on);
                }
                else if (wanted[0] == "antennas")
                {
                    MoveAll(antennas, on);
                }
                else
                {
                    // -1 = no row of that name: nothing is switched.
                    int kind = Array.IndexOf(KIND_NAMES, wanted[0]);
                    for (int i = 0; kind >= 0 && i < chargeUsers.Count; i++)
                    {
                        if (IsGone(chargeUsers[i]) || (int)partTypes[chargeTypes[i]].kind != kind) continue;
                        SetSwitch(chargeUsers[i], on);
                    }
                }
            }
            catch (Exception fault)
            {
                Debug.LogError("[KFD] POWER could not set " + wanted[0] + ": " + fault);
            }
        }

        // AUTO ATM: acts once when the vessel crosses the edge of the air, and never at a body without air.
        void FollowAir()
        {
            if (!autoAtm) return;

            // Its own try/catch, for the reason SetPower has one.
            try
            {
                CelestialBody air = vessel.mainBody;
                bool inAir = air != null && air.atmosphere && vessel.altitude < air.atmosphereDepth;
                bool crossed = wasInAir.HasValue && wasInAir.Value != inAir;
                wasInAir = inAir;
                if (crossed)
                {
                    if (listIsOld) ReadPartLists();
                    waitingPanels.Clear();
                    if (inAir)
                    {
                        MoveAll(panels, false);
                        MoveAll(antennas, false);
                    }
                    else
                    {
                        for (int i = 0; i < panels.Count; i++)
                        {
                            if (IsGone(panels[i])) continue;
                            if (IsShielded(panels[i])) waitingPanels.Add(panels[i]);
                            else MoveOne(panels[i], true);
                        }
                    }
                }

                for (int i = waitingPanels.Count - 1; i >= 0; i--)
                {
                    ModuleDeployablePart panel = waitingPanels[i];
                    // Left with a dropped stage or blown up: nothing to move.
                    if (panel == null || panel.vessel != vessel)
                    {
                        waitingPanels.RemoveAt(i);
                    }
                    else if (!IsShielded(panel))
                    {
                        MoveOne(panel, true);
                        waitingPanels.RemoveAt(i);
                    }
                }
            }
            catch (Exception fault)
            {
                LogOnce(ref saidAirFault, "AUTO ATM failed", fault);
            }
        }

        // The row of the POWER window a module counts toward, and the EC/s it gives or takes right now. False for a module
        // without charge. Every rule from here to Ratio is read in Assembly-CSharp.dll, in the update of the class it names.
        bool ReadCharge(PartModule module, out Kind kind, out double rate)
        {
            kind = Kind.Solar;
            rate = 0;
            if (module is ModuleEngines engine) return ReadIon(engine, out kind, out rate);
            if (module is BaseConverter converter) return ReadConverter(converter, out kind, out rate);

            // EC/s at full rate, as the part's config has it. 0 = the module's handler has no charge on that side.
            double gives = Rated(module.resHandler.outputResources);
            double takes = Rated(module.resHandler.inputResources);

            // A source goes out with what it offers: at a full battery the game stores none of it, and the row still shows it.
            if (module is ModuleDeployableSolarPanel panel)
            {
                kind = Kind.Solar;
                // _flowRate: sun, angle and heat as one factor. It keeps its last value while the panel is not out.
                if (panel.deployState == ModuleDeployablePart.DeployState.EXTENDED) rate = gives * panel._flowRate;
                return gives > 0;
            }
            if (module is ModuleGenerator generator)
            {
                // The generator of a launch clamp is the ground fixture. POWER leaves it out.
                if (generator.isGroundFixture) return false;
                kind = Kind.Rtg;
                // efficiency is 0 while the generator is off.
                rate = gives * generator.efficiency;
                return gives > 0;
            }
            if (module is ModuleAlternator alternator)
            {
                kind = Kind.Engines;
                rate = gives * AlternatorOutput(alternator);
                return gives > 0;
            }
            if (module is ModuleDataTransmitter antenna)
            {
                kind = Kind.Comm;
                // The charge of a packet is taken in one physics step, then none until the next: this is the average over a packet.
                // IsBusy also covers the seconds the antenna moves before the first packet and after the last.
                if (antenna.IsBusy() && antenna.packetInterval > 0f) rate = takes * antenna.packetResourceCost / antenna.packetInterval;
                return takes > 0;
            }

            bool asks;
            if (!FindHandlerLoad(module, out kind, out asks)) return false;
            if (asks) rate = Taken(module.resHandler.inputResources);
            return takes > 0;
        }

        // The row of a load that takes its charge through the game's resource handler, and whether it asked in the last physics
        // step: a module that does not ask leaves the handler's numbers as they were. False for any other module.
        bool FindHandlerLoad(PartModule module, out Kind kind, out bool asks)
        {
            kind = Kind.Command;
            asks = false;
            if (module is ModuleCommand)
            {
                kind = Kind.Command;
                asks = true;
            }
            else if (module is ModuleSAS sas)
            {
                kind = Kind.Command;
                asks = sas.moduleIsEnabled && sas.standalone && sas.standaloneToggle && vessel.Autopilot.Enabled;
            }
            else if (module is ModuleReactionWheel wheel)
            {
                kind = Kind.Wheels;
                // A wheel set to SAS only stands still while SAS is off, and inputSum keeps its last value then.
                bool turns = wheel.actuatorModeCycle != (int)VesselActuatorMode.SAS || vessel.Autopilot.Enabled;
                asks = wheel.moduleIsEnabled && wheel.wheelState == ModuleReactionWheel.WheelState.Active && turns && wheel.inputSum > 0f;
            }
            else if (module is ModuleLight light)
            {
                kind = Kind.Lights;
                // A blinking light does not ask in the half of the blink where blinkState is set.
                asks = light.isOn && light.useResources && !(light.isBlinking && light.blinkState);
            }
            else if (module is ModuleActiveRadiator radiator)
            {
                kind = Kind.Cooling;
                asks = radiator.IsCooling;
            }
            else if (module is ModuleEnviroSensor sensor)
            {
                kind = Kind.Sensors;
                asks = sensor.sensorActive;
            }
            else if (module is ModuleRelayEnabler)
            {
                kind = Kind.Comm;
                asks = true;
            }
            else if (module is ModuleWheelMotor motor)
            {
                kind = Kind.Drive;
                asks = motor.motorEnabled && !motor.part.packed && motor.maxTorque > 0f && motor.state != ModuleWheelMotor.MotorState.Inoperable;
            }
            else if (module is BaseServo servo)
            {
                kind = Kind.Robotic;
                // FIXME: a rotor whose brake is set does not ask either, and the flag for that (servoIsBraking) is protected.
                asks = servo.servoIsMotorized && servo.servoMotorIsEngaged && !servo.servoIsLocked;
            }
            else if (module is ModuleRoboticController controller)
            {
                kind = Kind.Robotic;
                asks = controller.SequenceIsPlaying && controller.controllerEnabled;
            }
            else if (module is ModuleRobotArmScanner arm)
            {
                kind = Kind.Robotic;
                asks = arm.deployState == ModuleRobotArmScanner.ArmDeployState.SCANNING;
            }
            else if (module is ModuleDockingNode port)
            {
                kind = Kind.Robotic;
                // A docking port takes charge only while it turns.
                asks = port.canRotate && port.IsRotating && !vessel.packed;
            }
            else
            {
                return false;
            }
            return true;
        }

        // An engine that burns charge as a propellant: the ion engine. False for an engine that burns none.
        static bool ReadIon(ModuleEngines engine, out Kind kind, out double rate)
        {
            kind = Kind.Ion;
            rate = 0;
            if (engine.propellants == null) return false;

            bool burns = false;
            double units = 0;       // charge taken in the last physics step
            for (int i = 0; i < engine.propellants.Count; i++)
            {
                Propellant propellant = engine.propellants[i];
                if (propellant.id != PartResourceLibrary.ElectricityHashcode) continue;
                burns = true;
                units += propellant.currentAmount;
            }
            // An engine without thrust does not ask for propellant, and currentAmount keeps the number of its last burn.
            if (engine.finalThrust > 0f) rate = units / TimeWarp.fixedDeltaTime;
            return burns;
        }

        // A converter with charge in its recipe: fuel cell, ISRU, drill or lab. False for a converter without.
        static bool ReadConverter(BaseConverter converter, out Kind kind, out double rate)
        {
            // EC/s at full rate. The lab and the asteroid and comet drills keep their charge input in a field of their own.
            double gives = Ratio(converter.outputList);
            double takes = Ratio(converter.inputList);
            if (converter is ModuleScienceConverter lab) takes = lab.powerRequirement;
            // FIXME: an asteroid or comet drill with full tanks runs without its charge input, and still counts here.
            else if (converter is ModuleAsteroidDrill rockDrill) takes = rockDrill.PowerConsumption;
            else if (converter is ModuleCometDrill iceDrill) takes = iceDrill.PowerConsumption;

            if (gives > 0) kind = Kind.FCell;
            else if (converter is ModuleScienceConverter) kind = Kind.Lab;
            else if (converter is BaseDrill) kind = Kind.Drill;
            else kind = Kind.Isru;

            // lastTimeFactor: the share of full rate the converter ran at in its last step, with its bonuses and with what
            // ran short or had no room. It keeps its value when the converter stops.
            rate = converter.IsActivated ? (gives > 0 ? gives : takes) * converter.lastTimeFactor : 0;
            return gives > 0 || takes > 0;
        }

        // How hard the engine or the rotor of an alternator runs, 0 to 1. The game finds the two the same way (ModuleAlternator.OnStart).
        static double AlternatorOutput(ModuleAlternator alternator)
        {
            if (!alternator.moduleIsEnabled) return 0;

            Part part = alternator.part;
            double output = 0;
            if (alternator.roboticRotorMode)
            {
                ModuleRoboticServoRotor rotor = part.FindModuleImplementing<ModuleRoboticServoRotor>();
                if (rotor != null) output = rotor.normalizedOutput;
            }
            else
            {
                // FindEngineNearby reads the parent part without a null test, and the root part has none.
                IEngineStatus engine = part.parent != null
                    ? part.Modules.FindEngineNearby(alternator.engineName, alternator.engineIndex, alternator.preferMultiMode)
                    : part.Modules.FindEngineInterface(alternator.engineName, alternator.engineIndex, alternator.preferMultiMode);
                if (engine != null) output = engine.normalizedOutput;
            }
            // An engine's output is its thrust over its full thrust: 0 over 0 for an engine that has none.
            return IsBad(output) || output < 0 ? 0 : output;
        }

        // EC/s the charge entries of a resource handler's list are rated at. 0 = the list has no charge.
        static double Rated(List<ModuleResource> entries)
        {
            double rated = 0;
            for (int i = 0; i < entries.Count; i++)
            {
                if (entries[i].id == PartResourceLibrary.ElectricityHashcode) rated += entries[i].rate;
            }
            return rated;
        }

        // EC/s the game handed out for the charge inputs of a resource handler in the last physics step.
        static double Taken(List<ModuleResource> inputs)
        {
            double units = 0;
            for (int i = 0; i < inputs.Count; i++)
            {
                if (inputs[i].id == PartResourceLibrary.ElectricityHashcode) units += inputs[i].currentAmount;
            }
            // A step is fixedDeltaTime of game time: 0.02 s, more in time warp.
            return units / TimeWarp.fixedDeltaTime;
        }

        // EC/s a converter's list gives or takes at full rate. 0 = the list has no charge.
        static double Ratio(List<ResourceRatio> list)
        {
            if (list == null) return 0;

            double ratio = 0;
            for (int i = 0; i < list.Count; i++)
            {
                if (list[i].ResourceName == CHARGE) ratio += list[i].Ratio;
            }
            return ratio;
        }
    }
}
