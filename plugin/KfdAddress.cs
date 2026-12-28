// The plugin's own answers on Telemachus's web server, in every scene: the short address of the page, the name of this PC,
// and whether Windows Firewall blocks the game.
// The plugin has no reference to Telemachus or its web library, so their classes and members are found by name.

using System;
using System.IO;
using System.Net;
using System.Reflection;
using System.Text;
using UnityEngine;

namespace KerbalFlightDirector
{
    // Made by the game at the start of every scene. Only the first one that finds Telemachus's web server has work to do.
    [KSPAddon(KSPAddon.Startup.EveryScene, false)]
    public class KfdAddress : MonoBehaviour
    {
        const BindingFlags HIDDEN_STATIC = BindingFlags.Static | BindingFlags.NonPublic;

        // The short addresses of the page, in small letters, and the page they send the browser on to.
        const string SHORT_PAGE = "/kfd.html";
        const string SHORT_FOLDER = "/kfd";
        const string PAGE = "/telemachus/kfd/index.html";
        // The address that answers the name of this PC as plain text.
        const string NAME = "/kfd/pc-name";
        // The address that answers what KfdFirewall.State says.
        const string FIREWALL = "/kfd/firewall";

        // HTTP status codes. NOT_FOUND is what Telemachus leaves on an address it does not know.
        const int OK = 200;
        const int NOT_FOUND = 404;

        // Static: Telemachus keeps its web server, and the handler on it, until the game closes.
        static bool added;
        static bool saidFault;
        // Empty = not known: its address then stays unanswered.
        static string pcName = "";

        // The members of the web library that Answer uses, found once. Of a request: its address as it was sent, and as a
        // whole. Of an answer: its status, its kind of content, its length in bytes, its body and the way to send a browser on.
        static PropertyInfo requestOf;
        static PropertyInfo answerOf;
        static PropertyInfo rawUrlOf;
        static PropertyInfo urlOf;
        static PropertyInfo statusOf;
        static PropertyInfo contentTypeOf;
        static PropertyInfo lengthOf;
        static PropertyInfo bodyOf;
        static MethodInfo redirect;

        void Awake()
        {
            if (added) return;

            // The names in AddAnswers are Telemachus's own and its web library's, one of them private: a Telemachus that is
            // built differently inside throws in there.
            try
            {
                AddAnswers();
            }
            catch (Exception fault)
            {
                SayFault("no short address, the page stays at its long one", fault);
            }
        }

        // Adds Answer to the GET event of Telemachus's web server. Telemachus's own handler was added first and so runs first,
        // and the server sends an answer only after every handler has run (read in Telemachus.dll and websocket-sharp.dll).
        static void AddAnswers()
        {
            Type start = KfdPartless.FindClass("Telemachus.TelemachusBehaviour");
            if (start == null) return;
            // null until Telemachus has started its server.
            object server = start.GetField("webServer", HIDDEN_STATIC).GetValue(null);
            if (server == null) return;

            EventInfo onGet = server.GetType().GetEvent("OnGet");
            Type asked = onGet.EventHandlerType.GetGenericArguments()[0];
            requestOf = asked.GetProperty("Request");
            answerOf = asked.GetProperty("Response");
            rawUrlOf = requestOf.PropertyType.GetProperty("RawUrl");
            urlOf = requestOf.PropertyType.GetProperty("Url");
            Type answer = answerOf.PropertyType;
            statusOf = answer.GetProperty("StatusCode");
            contentTypeOf = answer.GetProperty("ContentType");
            lengthOf = answer.GetProperty("ContentLength64");
            bodyOf = answer.GetProperty("OutputStream");
            redirect = answer.GetMethod("Redirect", new Type[] { typeof(string) });
            // A member that is gone has to fail here, not at the first request on the server's thread.
            if (rawUrlOf == null || urlOf == null || statusOf == null || contentTypeOf == null || lengthOf == null
                || bodyOf == null || redirect == null)
            {
                throw new MissingMemberException("Telemachus's web library lacks a member the short address needs");
            }

            pcName = PcName();
            KfdFirewall.FindProgram();
            // The second parameter of Answer is an object: a handler may take less than the event hands it.
            MethodInfo handler = typeof(KfdAddress).GetMethod("Answer", HIDDEN_STATIC);
            onGet.AddEventHandler(server, Delegate.CreateDelegate(onGet.EventHandlerType, handler));
            added = true;
            Debug.Log("[KFD] short address added: /KFD.html on Telemachus's port. The name of this PC: " +
                (pcName.Length > 0 ? pcName : "not known"));
        }

        // Called by the web server for every GET, after Telemachus's own handler, on a thread of the server: nothing of the
        // game is touched. An answer that is not 404 is Telemachus's own and stays as it is.
        static void Answer(object sender, object asked)
        {
            // An exception left loose in here would end up in the web server.
            try
            {
                object answer = answerOf.GetValue(asked, null);
                if ((int)statusOf.GetValue(answer, null) != NOT_FOUND) return;

                object request = requestOf.GetValue(asked, null);
                string address = ((string)rawUrlOf.GetValue(request, null)).ToLowerInvariant();
                if (address == SHORT_PAGE || address == SHORT_FOLDER)
                {
                    // Redirect refuses an address without its host. The host is the one the browser came by: a name stays a name.
                    Uri page = new Uri((Uri)urlOf.GetValue(request, null), PAGE);
                    redirect.Invoke(answer, new object[] { page.ToString() });
                }
                else if (address == NAME && pcName.Length > 0)
                {
                    SendText(answer, pcName);
                }
                else if (address == FIREWALL)
                {
                    string state = KfdFirewall.State();
                    if (state != null) SendText(answer, state);
                }
            }
            catch (Exception fault)
            {
                SayFault("the short address did not answer", fault);
            }
        }

        // Writes a text as the whole answer, the way the web library's own WriteContent does it (read in websocket-sharp.dll).
        static void SendText(object answer, string text)
        {
            byte[] bytes = Encoding.UTF8.GetBytes(text);
            statusOf.SetValue(answer, OK, null);
            contentTypeOf.SetValue(answer, "text/plain; charset=utf-8", null);
            lengthOf.SetValue(answer, (long)bytes.Length, null);
            Stream body = (Stream)bodyOf.GetValue(answer, null);
            body.Write(bytes, 0, bytes.Length);
            body.Close();
        }

        // The name another device finds this PC by, without what follows its first point: a Mac answers with ".local" at the
        // end. UNVERIFIED: that it is the whole name on Windows, where Environment.MachineName is cut at 15 characters.
        internal static string PcName()
        {
            // Its own try/catch: without the name the short address still works.
            try
            {
                string name = Dns.GetHostName();
                int point = name.IndexOf('.');
                return point < 0 ? name : name.Substring(0, point);
            }
            catch (Exception fault)
            {
                SayFault("the name of this PC could not be read", fault);
                return "";
            }
        }

        // One line in KSP.log for the first fault, none for the next: Answer runs for every file the page loads.
        static void SayFault(string what, Exception fault)
        {
            if (saidFault) return;
            saidFault = true;
            Debug.LogError("[KFD] " + what + ": " + fault);
        }
    }
}
