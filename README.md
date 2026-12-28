# Kerbal Flight Director

![The mod on all my monitors, laptops, tablets and a phone, every window open](https://raw.githubusercontent.com/OrbitOpah/KerbalFlightDirector/main/images/station-large.jpg)

Kerbal Flight Director shows live flight data on a second monitor, in the style of NASA. It is a mod for Kerbal Space Program 1.12.x that needs Telemachus Reborn.

It runs in a browser window, so it also works on a tablet, a phone or another computer. No server to start and no extra parts on the craft.

There are 15 windows with various forms of telemetry and control.

How to use each window, and the math behind it, is in the [forum thread](https://forum.kerbalspaceprogram.com/topic/232427-112x-kerbal-flight-director-kfd-mission-control-on-any-screen/).

## KFD UI

![Four windows on one screen during an ascent](https://raw.githubusercontent.com/OrbitOpah/KerbalFlightDirector/main/images/screen-launch-orb.gif)

The KFD UI has room for four windows or one full screen window. The buttons along the top and the bottom are the windows you can pick from. LAYOUT opens four windows in one go and saves your own choices. SETUP has the mod's settings, including themes and color-blind options.

![The menu of the LAYOUT button](https://raw.githubusercontent.com/OrbitOpah/KerbalFlightDirector/main/images/setup-layout.png)

## The windows

The flight data in the pictures is an example. Click a picture to see it in full size.

<table>
<tr>
<td width="50%" valign="top"><img src="https://raw.githubusercontent.com/OrbitOpah/KerbalFlightDirector/main/images/ascent-1.png" alt="ASCENT"><br><b>ASCENT</b><br>Your flown path against a reference path to orbit</td>
<td width="50%" valign="top"><img src="https://raw.githubusercontent.com/OrbitOpah/KerbalFlightDirector/main/images/stage-1.png" alt="STAGE"><br><b>STAGE</b><br>What the next press of the space bar does, and the delta-v of each stage</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="https://raw.githubusercontent.com/OrbitOpah/KerbalFlightDirector/main/images/prop-1.png" alt="PROP"><br><b>PROP</b><br>The engines, the tanks and the delta-v</td>
<td width="50%" valign="top"><img src="https://raw.githubusercontent.com/OrbitOpah/KerbalFlightDirector/main/images/orbit-1.png" alt="ORBIT"><br><b>ORBIT</b><br>The orbit, with the time to Ap and Pe</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="https://raw.githubusercontent.com/OrbitOpah/KerbalFlightDirector/main/images/ctrl-1.png" alt="CTRL"><br><b>CTRL</b><br>Your attitude on a globe with the navball markers, and SAS</td>
<td width="50%" valign="top"><img src="https://raw.githubusercontent.com/OrbitOpah/KerbalFlightDirector/main/images/node-1.png" alt="NODE"><br><b>NODE</b><br>An editor for maneuver nodes</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="https://raw.githubusercontent.com/OrbitOpah/KerbalFlightDirector/main/images/track-1.png" alt="TRACK"><br><b>TRACK</b><br>A ground track map with vessels, flags and waypoints</td>
<td width="50%" valign="top"><img src="https://raw.githubusercontent.com/OrbitOpah/KerbalFlightDirector/main/images/rndz-1.png" alt="RNDZ"><br><b>RNDZ</b><br>The way to another vessel in orbit, step by step</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="https://raw.githubusercontent.com/OrbitOpah/KerbalFlightDirector/main/images/dock-1.png" alt="DOCK"><br><b>DOCK</b><br>The last 200 m, port to port</td>
<td width="50%" valign="top"><img src="https://raw.githubusercontent.com/OrbitOpah/KerbalFlightDirector/main/images/xfer-1.png" alt="XFER"><br><b>XFER</b><br>Where your delta-v can take you, and when to leave</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="https://raw.githubusercontent.com/OrbitOpah/KerbalFlightDirector/main/images/entry-1.png" alt="ENTRY"><br><b>ENTRY</b><br>The way down through the atmosphere, with the heat on your parts</td>
<td width="50%" valign="top"><img src="https://raw.githubusercontent.com/OrbitOpah/KerbalFlightDirector/main/images/land-1.png" alt="LAND"><br><b>LAND</b><br>Powered landings</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="https://raw.githubusercontent.com/OrbitOpah/KerbalFlightDirector/main/images/power-1.png" alt="POWER"><br><b>POWER</b><br>What gives and takes electric charge</td>
<td width="50%" valign="top"><img src="https://raw.githubusercontent.com/OrbitOpah/KerbalFlightDirector/main/images/status-1.png" alt="STATUS"><br><b>STATUS</b><br>The rest of the vessel, and a log of the flight</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="https://raw.githubusercontent.com/OrbitOpah/KerbalFlightDirector/main/images/sci-1.png" alt="SCI"><br><b>SCI</b><br>What your experiments can still gain, and the results on board</td>
<td width="50%" valign="top"><img src="https://raw.githubusercontent.com/OrbitOpah/KerbalFlightDirector/main/images/setup-1.png" alt="SETUP"><br><b>SETUP</b><br>The settings: Dark Mode and Light Mode, color-blind options, your own layouts and time warp stops</td>
</tr>
</table>

## What it needs

- Kerbal Space Program 1.12.x
- [Telemachus Reborn](https://github.com/TeaGuild/Telemachus-1), 1.12.0
- [ModuleManager](https://forum.kerbalspaceprogram.com/topic/50533-module-manager/), which Telemachus Reborn needs
- A browser that is reasonably new: Chrome or Edge 104, Firefox 90, Safari 15.4 or later

I have only tested the mod on Windows, so I would really like some feedback from Mac and Linux.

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

![The KFD button in the game's toolbar](https://raw.githubusercontent.com/OrbitOpah/KerbalFlightDirector/main/images/toolbar-button.png)

On Windows the toolbar button opens the page in a window of its own, with Microsoft Edge or Chrome. Without either of them, and on Mac and Linux, it opens in your normal browser.

If the game is in full screen, the button changes it to a borderless window. A game in full screen would minimize when you click on the page. The keyboard follows your click, so click on the game again before you fly on.

The corners at the right end of a title bar make that window take the place of all four. To put the page itself in full screen, click the square in the middle when it opens, or press F11. Esc takes you out again.

## On a tablet, a phone or another computer

It has to be on the same network as the PC that runs the game. Open SETUP on the PC and scan the QR code, or type the address in a browser:

`http://YOUR-PC-NAME.local:8085/KFD.html` or `http://YOUR-IP-ADDRESS:8085/KFD.html`

If the name is not found, use the IP address of the PC in its place. Older Android tablets need that, because they can't look up a `.local` name. SETUP shows both addresses.

Windows Firewall asks about KSP the first time, and you have to allow it on private networks or the page never loads.

If the page works on your PC but never loads on a tablet or phone, Windows Firewall is probably blocking KSP. It only asks once per copy of the game, and Cancel counts as no. SETUP on your PC tells you when KSP is blocked. To allow it:

1. Open Windows Security, then Firewall & network protection.
2. Click Allow an app through firewall, then Change settings. This needs administrator rights.
3. Find KSP in the list (ksp_x64 or Kerbal Space Program), then tick it and the box under Private. If your network is set to public, tick Public instead.

## How the mod works

Telemachus Reborn reads the game and runs a small web server inside KSP, and my page is served by that server.

A lot of the numbers come straight from Telemachus. My plugin adds what it doesn't have, like drag, the two docking ports, terrain slopes and what each part does to the battery. The page works out the rest, so the math runs in the browser and not in the game.

This diagram shows the way from the game to your screens and back. KFD UI is the mod window you interact with:

![How the mod works, from the game to the screens](https://raw.githubusercontent.com/OrbitOpah/KerbalFlightDirector/main/images/how-it-works.png)

I don't change any files in Telemachus Reborn. But my plugin changes three things while the game runs, and they count for other Telemachus tools too:

- The mode without antennas works, so you don't need an antenna on the craft.
- The guard from the section Network and security decides who can connect.
- Log lines that Telemachus Reborn writes from another thread are moved to the main thread. I had the game crash after I opened the Alt+F12 window, and this fixes that.

## Performance

The game comes first. A window that is not on the screen asks the game for nothing. POWER is the exception, and the plugin always keeps the log for STATUS.

Every device you connect asks for its own data, so more devices or KFD UI windows cost the game more.

## Network and security

The mod sends nothing to the internet and collects nothing.

Telemachus Reborn listens on port 8085 on your home network, without a password. It sends flight data to the page, and it takes commands from it, such as SAS modes, maneuver nodes and switches.

My plugin puts a guard in front of it. Web pages from the internet and addresses outside your home network are refused. There is nothing to set up, and tablets and phones at home work as before.

Anyone on your home network can still open the page and send commands. To keep it on your own PC only, set `IPADDRESS` to `127.0.0.1` in the `config.xml` of Telemachus Reborn. An update of Telemachus Reborn can put that file back, so check it after one.

**Do not forward port 8085 in your router, not even with the guard.** Some routers hide where a caller comes from, and then a stranger looks like someone at home.

The guard also refuses other Telemachus tools that run as a web page on the internet. To let one in, add its address to `config.xml`:

`<string name="ALLOWED_ORIGINS">https://the-address-of-the-tool</string>`

## Known issues

- Telemachus Reborn adds three antennas to the parts list. You don't need them.
- If a red "Needs a Telemachus Antenna" shows, an update of Telemachus Reborn has probably broken the way my plugin does without one. Put one of the antennas on the craft until I have updated the mod.
- Delta-v numbers are the game's own, so when the game gets them wrong the mod does too.
- The page only works on port 8085. If you change the port in Telemachus Reborn it opens but gets no data.
- Times are in Kerbin days, even if your game is set to Earth time.

If something looks wrong or is not intuitive, please let me know. Put it on the [issue tracker](https://github.com/OrbitOpah/KerbalFlightDirector/issues) or in the [forum thread](https://forum.kerbalspaceprogram.com/topic/232427-112x-kerbal-flight-director-kfd-mission-control-on-any-screen/), with your `KSP.log` and the version of Telemachus Reborn. `KSP.log` is in your KSP folder.

## License

All Rights Reserved, see [LICENSE.txt](LICENSE.txt). You may use the mod in your own game. You may not change it, share it or use the code or the artwork in other work. Screenshots, videos and streams are fine.

The source code is in this repository: the plugin in `plugin`, the page in `ui`.

Telemachus Reborn (MIT license) and ModuleManager belong to their own authors and are not included in the download.

The typeface is DejaVu Sans Mono, by the DejaVu fonts team, under its own license.
