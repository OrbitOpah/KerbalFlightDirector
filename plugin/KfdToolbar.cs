// The mod's button in the game's own toolbar. A click opens the page or brings its window to the front.
// Needs the icon GameData/KerbalFlightDirector/Icons/kfd.png.

using System;
using System.Collections;
using KSP.UI.Screens;
using UnityEngine;

namespace KerbalFlightDirector
{
    // Made by the game once, at the first main menu, and kept until the game closes.
    [KSPAddon(KSPAddon.Startup.MainMenu, true)]
    public class KfdToolbar : MonoBehaviour
    {
        // The icon's path under GameData, without its extension: the way the game names a picture.
        const string ICON = "KerbalFlightDirector/Icons/kfd";

        const ApplicationLauncher.AppScenes SCENES =
            ApplicationLauncher.AppScenes.SPACECENTER | ApplicationLauncher.AppScenes.FLIGHT |
            ApplicationLauncher.AppScenes.MAPVIEW | ApplicationLauncher.AppScenes.TRACKSTATION;

        // Seconds between two looks at the page's window: while it is being opened, and after that.
        const float OPENING_LOOK = 0.25f;
        const float LOOK = 1f;

        // Seconds. Long enough to read what is wrong with Telemachus and where to get it.
        const float TROUBLE_SECONDS = 10f;

        readonly KfdPageWindow page = new KfdPageWindow();
        // null while there is no toolbar.
        ApplicationLauncherButton button;
        bool following;
        bool opening;

        void Awake()
        {
            DontDestroyOnLoad(gameObject);
            GameEvents.onGUIApplicationLauncherReady.Add(AddButton);
            GameEvents.onGUIApplicationLauncherDestroyed.Add(ForgetButton);
            if (ApplicationLauncher.Ready) AddButton();
        }

        void OnDestroy()
        {
            GameEvents.onGUIApplicationLauncherReady.Remove(AddButton);
            GameEvents.onGUIApplicationLauncherDestroyed.Remove(ForgetButton);
        }

        /// <summary>Called by Unity when the player quits the game.</summary>
        void OnApplicationQuit()
        {
            try
            {
                page.Close();
            }
            catch (Exception fault)
            {
                Debug.LogError("[KFD] the page's window could not be closed: " + fault);
            }
        }

        // The game says "ready" at every scene and keeps the buttons in between, so all but the first call find it there.
        void AddButton()
        {
            if (button != null) return;
            Texture icon = GameDatabase.Instance.GetTexture(ICON, false);
            if (icon == null) Debug.LogError("[KFD] the toolbar icon is missing: GameData/" + ICON + ".png");
            button = ApplicationLauncher.Instance.AddModApplication(Click, null, null, null, null, null, SCENES, icon);
        }

        void ForgetButton()
        {
            button = null;
        }

        void Click()
        {
            // The game's button is a switch that stays lit when pressed. false = without a call of its own for the release.
            button.SetFalse(false);
            if (KfdTelemachusCheck.Trouble != null)
            {
                ScreenMessages.PostScreenMessage(KfdTelemachusCheck.Trouble, TROUBLE_SECONDS,
                    ScreenMessageStyle.UPPER_CENTER);
                return;
            }
            if (!opening) StartCoroutine(OpenPage());
        }

        // In full screen the game would minimise as the page's window comes up, so it leaves full screen first.
        IEnumerator OpenPage()
        {
            opening = true;
            if (KfdGameWindow.InFullScreen) yield return KfdGameWindow.LeaveFullScreen();
            opening = false;

            try
            {
                if (page.Open() && !following) StartCoroutine(Follow());
            }
            catch (Exception fault)
            {
                Debug.LogError("[KFD] the page could not be opened: " + fault);
            }
        }

        // Runs only while the page's window is there or on its way. Real seconds: a paused game stops the others.
        IEnumerator Follow()
        {
            following = true;
            while (LookAtWindow()) yield return new WaitForSecondsRealtime(page.Opening ? OPENING_LOOK : LOOK);
            following = false;
        }

        // false = no window to follow any more.
        bool LookAtWindow()
        {
            try
            {
                return page.Look();
            }
            catch (Exception fault)
            {
                Debug.LogError("[KFD] the page's window is no longer followed: " + fault);
                return false;
            }
        }
    }
}
