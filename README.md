# Kerbal Flight Director

Live flight data on a second monitor, in the style of NASA Mission Control. A mod for Kerbal Space Program 1.12.x that needs Telemachus Reborn.

It runs in a browser window, so it also works on a tablet, a phone or another computer. No server to start and no extra parts on the craft.

There are 15 windows, from liftoff to docking, and four of them fit on a screen. Pictures and a description of every window are in the forum thread, linked on https://github.com/OrbitOpah/KerbalFlightDirector.

## The windows

| Window | What it shows                                                            |
| ------ | ------------------------------------------------------------------------ |
| ASCENT | Your flown path against a reference path to orbit                        |
| STAGE  | What the next press of the space bar does, and the delta-v of each stage |
| PROP   | The engines, the tanks and the delta-v                                   |
| ORBIT  | The orbit, with the time to Ap and Pe                                    |
| CTRL   | Your attitude on a globe with the navball markers, and SAS               |
| NODE   | An editor for maneuver nodes                                             |
| TRACK  | A ground track map with vessels, flags and waypoints                     |
| RNDZ   | The way to another vessel in orbit, step by step                         |
| DOCK   | The last 200 m, port to port                                             |
| XFER   | Where your delta-v can take you, and when to leave                       |
| ENTRY  | The way down through the atmosphere, with the heat on your parts         |
| LAND   | Powered landings                                                         |
| POWER  | What gives and takes electric charge                                     |
| STATUS | The rest of the vessel, and a log of the flight                          |
| SCI    | What your experiments can still gain, and the results on board           |

SETUP has the settings: Dark Mode and Light Mode, four options for color-blind eyes, and eight layouts you can save yourself.

## What it needs

- Kerbal Space Program 1.12.x
- [Telemachus Reborn](https://github.com/TeaGuild/Telemachus-1), 1.12.0
- [ModuleManager](https://forum.kerbalspaceprogram.com/topic/50533-module-manager/), which Telemachus Reborn needs
- A browser that is reasonably new: Chrome or Edge 104, Firefox 90, Safari 15.4 or later

I have only tested the mod on Windows.

## Install

1. Install Telemachus Reborn and ModuleManager. CKAN has both.
2. Download the zip from [Releases](https://github.com/OrbitOpah/KerbalFlightDirector/releases).
3. Copy the GameData folder from the zip into your KSP folder. The Source folder is only for reading.

The page of the mod is installed inside the Telemachus folder. If you delete that folder to update Telemachus Reborn by hand, install this mod again after it.

After an update, press Ctrl+F5 on the page once, so the browser does not show the old version.

To remove the mod, delete these two folders:

- `GameData/KerbalFlightDirector`
- `GameData/Telemachus/Plugins/PluginData/Telemachus/kfd`

## Use

1. Start a flight.
2. Press the Kerbal Flight Director button in the game's toolbar. Or open `http://localhost:8085/telemachus/kfd/index.html` in a browser on the PC that runs the game.
3. Press a button at the top or bottom of the page and pick one of the four places for that window. Pick the same place again to close it.

On Windows the toolbar button opens the page in a window of its own, with Microsoft Edge or Chrome. Without either of them, and on Mac and Linux, it opens in your normal browser.

If the game is in full screen, the button changes it to a borderless window. A game in full screen would minimize when you click on the page. The keyboard follows your click, so click on the game again before you fly on.

The corners at the right end of a title bar make that window fill the screen.

## On a tablet, a phone or another computer

It has to be on the same network as the PC that runs the game. Open SETUP on the PC and scan the QR code, or type the address in a browser:

`http://YOUR-PC-NAME.local:8085/KFD.html` or `http://YOUR-IP-ADDRESS:8085/KFD.html`

If the name is not found, use the IP address of the PC in its place. Older Android tablets need that. SETUP shows both addresses.

Windows Firewall asks about KSP the first time, and you have to allow it on private networks or the page never loads.

If the page works on your PC but never loads on a tablet or phone, Windows Firewall is probably blocking KSP. It only asks once per copy of the game, and Cancel counts as no. The mods SETUP window on your PC tells you when KSP is blocked. To allow it:

1. Open Windows Security, then Firewall & network protection.
2. Click Allow an app through firewall, then Change settings. This needs administrator rights.
3. Find KSP in the list (ksp_x64 or Kerbal Space Program), then tick it and the box under Private. If your network is set to public, tick Public instead.

Every device you connect asks the game for its own data, so more devices cost the game more.

## Network

The mod sends nothing to the internet and collects nothing.

My plugin puts a guard in front of Telemachus Reborn because it listens on port 8085 on your home network, without a password. It sends flight data to the page and takes commands from it, such as SAS modes, maneuver nodes and switches.

Web pages from the internet and addresses outside your home network are refused by my guard plugin. Tablets and phones at home work as before.

Anyone on your home network can still open the page, and that includes the buttons. To keep it on your own PC only, set `IPADDRESS` to `127.0.0.1` in the `config.xml` of Telemachus Reborn. An update of Telemachus Reborn can put that file back, so check it after one.

Do not forward port 8085 in your router, also not with the guard. Some routers hide where a caller comes from, and then a stranger looks like someone at home.

The guard also refuses other Telemachus tools that run as a web page on the internet. To let one in, add its address to `config.xml`:

`<string name="ALLOWED_ORIGINS">https://the-address-of-the-tool</string>`

## Known issues

- Telemachus Reborn adds three antennas to the parts list. You don't need them. My plugin adds partless mode.
- If a red "Needs a Telemachus Antenna" shows, an update of Telemachus Reborn has probably broken the way my plugin does without one. Put one of the antennas on the craft until I have updated the mod.
- Delta-v numbers are the game's own, so when the game gets them wrong the mod does too.
- The page only works on port 8085. If you change the port in Telemachus Reborn it opens but gets no data.
- Times are in Kerbin days, also if your game is set to Earth time.

## Something is wrong

Put it on the [issue tracker](https://github.com/OrbitOpah/KerbalFlightDirector/issues) or in the forum thread, with your `KSP.log` and the version of Telemachus Reborn. `KSP.log` is in your KSP folder.

## License

All Rights Reserved, see [LICENSE.txt](LICENSE.txt). You may use the mod in your own game. You may not change it, share it or use the code or the artwork in other work. Screenshots, videos and streams are fine.

The source code is in the zip, in the folder `Source` and in the page itself.

The typeface is DejaVu Sans Mono, by the DejaVu fonts team, under its own license.
