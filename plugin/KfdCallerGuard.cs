// Caller guard: Telemachus's web server answers whoever reaches it. This lets in this PC and the home network, and refuses
// the rest, first of all a web page from the internet that is open in a browser on this PC.
// The plugin has no reference to Telemachus or its web library, so their classes and members are found by name.

using System;
using System.Collections;
using System.Collections.Generic;
using System.Collections.Specialized;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Reflection;
using System.Threading;
using UnityEngine;

namespace KerbalFlightDirector
{
    // Made by the game at the start of every scene. Only the first one that finds Telemachus's web server has work to do.
    [KSPAddon(KSPAddon.Startup.EveryScene, false)]
    public class KfdCallerGuard : MonoBehaviour
    {
        const BindingFlags HIDDEN = BindingFlags.Instance | BindingFlags.NonPublic;
        const BindingFlags HIDDEN_STATIC = BindingFlags.Static | BindingFlags.NonPublic;

        // The address of Telemachus's WebSocket.
        const string SOCKET = "/datalink";
        // What Telemachus answers with data and carries out actions for over HTTP. It matches the start of the address, in
        // this spelling only (read in Telemachus.dll).
        const string API = "/api/";
        const string BATCH = "/telemachus/datalink";

        // HTTP status code.
        const int FORBIDDEN = 403;

        // Static: Telemachus keeps its web server, and the guard on it, until the game closes.
        static bool tried;
        // 1 = that line is in the log already.
        static int saidRefusal;
        static int saidFault;

        // Telemachus's own handlers of a GET and a POST, called for a caller that is let in.
        static Delegate theirGet;
        static Delegate theirPost;

        // ALLOWED_ORIGINS of Telemachus's config.xml, as PageOf writes a page, and the names in it.
        static readonly HashSet<string> allowedPages = new HashSet<string>();
        static readonly HashSet<string> allowedNames = new HashSet<string>();
        // In small letters. Empty = not known: this PC is then let in by its address only.
        static string pcName = "";

        // The members of the web library the guard uses, found once. First those of a request over HTTP and its answer.
        static PropertyInfo requestOf;
        static PropertyInfo answerOf;
        static PropertyInfo headersOf;
        static PropertyInfo callerOf;
        static PropertyInfo methodOf;
        static PropertyInfo urlOf;
        static PropertyInfo rawUrlOf;
        static PropertyInfo statusOf;
        // Those of a WebSocket connection. validatorOf is the library's own question whether a new one is let in.
        static PropertyInfo contextOf;
        static PropertyInfo validatorOf;
        static PropertyInfo socketHeadersOf;
        static PropertyInfo socketCallerOf;
        static PropertyInfo socketOf;
        static MethodInfo closeSocket;

        void Awake()
        {
            if (tried) return;

            // null = no open connections to look at, because the guard is not on.
            IEnumerable open = null;
            // The names in PutOn are Telemachus's own and its web library's, some of them private: a Telemachus that is built
            // differently inside throws in there, before anything is changed.
            try
            {
                open = PutOn();
            }
            catch (Exception fault)
            {
                Debug.LogError("[KFD] caller guard off, Telemachus answers everyone: " + fault);
            }
            if (open == null) return;

            Debug.Log("[KFD] caller guard on: Telemachus answers this PC and the home network only");
            CloseRefused(open);
        }

        // Puts the guard in front of Telemachus's web server and returns the WebSocket connections that were open by then.
        // null = Telemachus is not there, or has not started its server yet. Every look-up comes before the first change.
        static IEnumerable PutOn()
        {
            Type start = KfdPartless.FindClass("Telemachus.TelemachusBehaviour");
            if (start == null) return null;
            object server = FieldOf(start, "webServer", HIDDEN_STATIC).GetValue(null);
            if (server == null) return null;
            tried = true;

            ReadAllowed(FieldOf(start, "serverConfig", HIDDEN_STATIC).GetValue(null));
            ReadPcName();

            FieldInfo get = FieldOf(server.GetType(), "OnGet", HIDDEN);
            FieldInfo post = FieldOf(server.GetType(), "OnPost", HIDDEN);
            FindHttpMembers(get.FieldType.GetGenericArguments()[0]);
            theirGet = (Delegate)get.GetValue(server);
            theirPost = (Delegate)post.GetValue(server);
            if (theirGet == null || theirPost == null) throw new MissingMemberException("Telemachus has no handler of its own");
            // The second parameter of OnRequest is an object: a handler may take less than the event hands it.
            MethodInfo onRequest = typeof(KfdCallerGuard).GetMethod("OnRequest", HIDDEN_STATIC);
            Delegate ourGet = Delegate.CreateDelegate(get.FieldType, onRequest);
            Delegate ourPost = Delegate.CreateDelegate(post.FieldType, onRequest);

            object services = Member(server.GetType(), "WebSocketServices").GetValue(server, null);
            object service = Member(services.GetType(), "Item").GetValue(services, new object[] { SOCKET });
            Type connection = service.GetType().GetGenericArguments()[0];
            FindSocketMembers(connection);
            FieldInfo maker = MakerOf(service.GetType(), connection);
            object ourMaker = typeof(KfdCallerGuard).GetMethod("Guarded", HIDDEN_STATIC).MakeGenericMethod(connection)
                .Invoke(null, new object[] { maker.GetValue(service) });
            object sessions = Member(service.GetType(), "Sessions").GetValue(service, null);
            PropertyInfo openOf = Member(sessions.GetType(), "Sessions");

            maker.SetValue(service, ourMaker);
            get.SetValue(server, ourGet);
            post.SetValue(server, ourPost);
            return (IEnumerable)openOf.GetValue(sessions, null);
        }

        static void ReadAllowed(object config)
        {
            foreach (string written in (IEnumerable<string>)Member(config.GetType(), "AllowedOrigins").GetValue(config, null))
            {
                Uri page;
                if (!Uri.TryCreate(written, UriKind.Absolute, out page) || page.Host.Length == 0) continue;
                allowedPages.Add(PageOf(page));
                allowedNames.Add(page.DnsSafeHost.ToLowerInvariant());
            }
        }

        // Some Linux systems name every PC "localhost". That is no name to know one by: "localhost.example.com" would be home.
        static void ReadPcName()
        {
            string name = KfdAddress.PcName().ToLowerInvariant();
            pcName = name == "localhost" ? "" : name;
        }

        static void FindHttpMembers(Type asked)
        {
            requestOf = Member(asked, "Request");
            answerOf = Member(asked, "Response");
            headersOf = Member(requestOf.PropertyType, "Headers");
            callerOf = Member(requestOf.PropertyType, "RemoteEndPoint");
            methodOf = Member(requestOf.PropertyType, "HttpMethod");
            urlOf = Member(requestOf.PropertyType, "Url");
            rawUrlOf = Member(requestOf.PropertyType, "RawUrl");
            statusOf = Member(answerOf.PropertyType, "StatusCode");
        }

        static void FindSocketMembers(Type connection)
        {
            contextOf = Member(connection, "Context");
            validatorOf = Member(connection, "OriginValidator");
            socketHeadersOf = Member(contextOf.PropertyType, "Headers");
            socketCallerOf = Member(contextOf.PropertyType, "UserEndPoint");
            socketOf = Member(contextOf.PropertyType, "WebSocket");
            closeSocket = socketOf.PropertyType.GetMethod("CloseAsync", Type.EmptyTypes);
            if (closeSocket == null) throw new MissingMethodException(socketOf.PropertyType.FullName, "CloseAsync");
        }

        // The field with the function that makes each new connection. Its name differs between versions of the library, its
        // type does not.
        static FieldInfo MakerOf(Type service, Type connection)
        {
            Type wanted = typeof(Func<>).MakeGenericType(connection);
            foreach (FieldInfo field in service.GetFields(HIDDEN))
            {
                if (field.FieldType == wanted) return field;
            }
            throw new MissingFieldException(service.FullName, "the maker of a connection");
        }

        static FieldInfo FieldOf(Type owner, string name, BindingFlags kind)
        {
            FieldInfo found = owner.GetField(name, kind);
            if (found == null) throw new MissingFieldException(owner.FullName, name);
            return found;
        }

        static PropertyInfo Member(Type owner, string name)
        {
            PropertyInfo found = owner.GetProperty(name);
            if (found == null) throw new MissingMemberException(owner.FullName, name);
            return found;
        }

        // Called by the web server for every GET and POST, on a thread of the server: nothing of the game is touched.
        static void OnRequest(object sender, object asked)
        {
            object request = requestOf.GetValue(asked, null);
            if (!IsLetIn(request))
            {
                statusOf.SetValue(answerOf.GetValue(asked, null), FORBIDDEN, null);
                return;
            }
            Delegate theirs = (string)methodOf.GetValue(request, null) == "POST" ? theirPost : theirGet;
            theirs.DynamicInvoke(sender, asked);
        }

        static bool IsLetIn(object request)
        {
            IPEndPoint caller = null;
            // A caller that cannot be judged is refused: what made it fail may have been sent for that.
            try
            {
                caller = (IPEndPoint)callerOf.GetValue(request, null);
                NameValueCollection headers = (NameValueCollection)headersOf.GetValue(request, null);
                string path = ((Uri)urlOf.GetValue(request, null)).AbsolutePath;
                string rawUrl = (string)rawUrlOf.GetValue(request, null);
                bool isData = path.StartsWith(API, StringComparison.Ordinal)
                    || rawUrl.StartsWith(BATCH, StringComparison.Ordinal);
                return Passes(WhyNot(headers, caller) ?? WhyNotFrom(headers, isData), caller);
            }
            catch (Exception fault)
            {
                SayFault(caller, fault);
                return false;
            }
        }

        // Wraps the maker of WebSocket connections: each new one asks IsLetInSocket before it is accepted. The library asks
        // once per connection and answers a refused one with status 400 (read in websocket-sharp.dll).
        static Func<T> Guarded<T>(Func<T> make)
        {
            return () =>
            {
                T connection = make();
                Func<string, bool> check = origin => IsLetInSocket(connection);
                validatorOf.SetValue(connection, check, null);
                return connection;
            };
        }

        static bool IsLetInSocket(object connection)
        {
            IPEndPoint caller = null;
            try
            {
                object context = contextOf.GetValue(connection, null);
                caller = (IPEndPoint)socketCallerOf.GetValue(context, null);
                return Passes(WhyNot((NameValueCollection)socketHeadersOf.GetValue(context, null), caller), caller);
            }
            catch (Exception fault)
            {
                SayFault(caller, fault);
                return false;
            }
        }

        // Telemachus's server is up before the main menu, the guard only from there: what came in between is judged here.
        // CloseAsync, because Close waits for the other side, and this is the game's thread.
        static void CloseRefused(IEnumerable open)
        {
            foreach (object connection in open)
            {
                if (IsLetInSocket(connection)) continue;
                closeSocket.Invoke(socketOf.GetValue(contextOf.GetValue(connection, null), null), null);
            }
        }

        // Why a caller is refused, in words for the log. null = nothing against it.
        static string WhyNot(NameValueCollection headers, IPEndPoint caller)
        {
            if (!IsHome(caller.Address)) return "the address is not on the home network";

            // The name the browser came by. A foreign one that leads to this PC is a page's way round the browser's own rules.
            string host = headers["Host"];
            if (!string.IsNullOrEmpty(host) && !IsOwnHost(host))
            {
                return "it came by the name \"" + host + "\", which is not a name of this PC";
            }

            // Sent by a browser for a page that opens a WebSocket or sends or reads something, never by a program. "null" is
            // a page without an address: a loose file or a frame that is shut in.
            string origin = headers["Origin"];
            if (!string.IsNullOrEmpty(origin) && !IsGoodPage(origin)) return "it is a page of " + origin;
            return null;
        }

        // The same for what a page can ask for without an Origin: an image, a frame or a link. A link that opens a page is
        // fine from anywhere, as long as it asks for no data and no action.
        static string WhyNotFrom(NameValueCollection headers, bool isData)
        {
            if (headers["Sec-Fetch-Site"] != "cross-site" || !string.IsNullOrEmpty(headers["Origin"])) return null;
            string from = headers["Referer"];
            if (!string.IsNullOrEmpty(from) && IsGoodPage(from)) return null;
            if (!isData && headers["Sec-Fetch-Mode"] == "navigate" && headers["Sec-Fetch-Dest"] == "document") return null;
            return "it was asked for by a page of another site";
        }

        static bool IsOwnHost(string host)
        {
            Uri address;
            if (!Uri.TryCreate("http://" + host, UriKind.Absolute, out address)) return false;
            return IsHomeName(address.DnsSafeHost) || allowedNames.Contains(address.DnsSafeHost.ToLowerInvariant());
        }

        static bool IsGoodPage(string address)
        {
            Uri page;
            if (!Uri.TryCreate(address, UriKind.Absolute, out page)) return false;
            return IsHomeName(page.DnsSafeHost) || allowedPages.Contains(PageOf(page));
        }

        // "https://name:port" in small letters, without the port where it is the usual one: the way a browser names a page.
        static string PageOf(Uri page)
        {
            return page.GetLeftPart(UriPartial.Authority).ToLowerInvariant();
        }

        // An address, or a name of this PC. The name counts with any ending: a router gives its own (".fritz.box", ".lan").
        static bool IsHomeName(string name)
        {
            IPAddress address;
            if (IPAddress.TryParse(name, out address)) return IsHome(address);
            name = name.ToLowerInvariant();
            if (name == "localhost") return true;
            return pcName.Length > 0 && (name == pcName || name.StartsWith(pcName + ".", StringComparison.Ordinal));
        }

        static bool IsHome(IPAddress address)
        {
            if (address.IsIPv4MappedToIPv6) address = address.MapToIPv4();
            if (IPAddress.IsLoopback(address)) return true;
            byte[] a = address.GetAddressBytes();
            // Of IPv6 the two ranges that are never on the internet: fe80::/10 and fc00::/7.
            if (a.Length != 4) return address.IsIPv6LinkLocal || (a[0] & 0xFE) == 0xFC;

            return a[0] == 10
                || (a[0] == 172 && a[1] >= 16 && a[1] <= 31)
                || (a[0] == 192 && a[1] == 168)
                || (a[0] == 169 && a[1] == 254)
                // 100.64.0.0/10: Tailscale and the like.
                || (a[0] == 100 && a[1] >= 64 && a[1] <= 127)
                || IsOnOwnNetwork(a);
        }

        // Some home networks use addresses of the internet: what shares a network with this PC is home too. Last in IsHome,
        // because it asks the system for its network cards.
        static bool IsOnOwnNetwork(byte[] address)
        {
            foreach (NetworkInterface card in NetworkInterface.GetAllNetworkInterfaces())
            {
                foreach (UnicastIPAddressInformation own in card.GetIPProperties().UnicastAddresses)
                {
                    if (own.Address.AddressFamily != AddressFamily.InterNetwork) continue;
                    if (IsSameNetwork(address, own.Address.GetAddressBytes(), own.IPv4Mask.GetAddressBytes())) return true;
                }
            }
            return false;
        }

        static bool IsSameNetwork(byte[] one, byte[] other, byte[] mask)
        {
            // A card without a mask would take in every address.
            if (mask[0] == 0) return false;
            for (int i = 0; i < mask.Length; i++)
            {
                if ((one[i] & mask[i]) != (other[i] & mask[i])) return false;
            }
            return true;
        }

        // One line in KSP.log for the first refusal, none for the next: a page that keeps asking would fill the log.
        static bool Passes(string whyNot, IPEndPoint caller)
        {
            if (whyNot == null) return true;
            if (Interlocked.Exchange(ref saidRefusal, 1) == 0)
            {
                Debug.LogWarning("[KFD] caller guard refused " + caller.Address + ": " + whyNot + ". A page or a name is let in" +
                    " by ALLOWED_ORIGINS in Telemachus's config.xml. Later refusals are not logged");
            }
            return false;
        }

        static void SayFault(IPEndPoint caller, Exception fault)
        {
            if (Interlocked.Exchange(ref saidFault, 1) != 0) return;
            Debug.LogError("[KFD] caller guard refused " + (caller == null ? "a caller" : caller.Address.ToString()) +
                " that it could not judge: " + fault);
        }
    }
}
