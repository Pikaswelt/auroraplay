using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

// Windows tray owner between UI sessions. Receives only game signatures, no
// launcher configuration. The main store is written exclusively by Electron.
internal static class Tracker
{
    public sealed class Game
    {
        public string id, name;
        public string[] names, patterns;
        public bool optimize;
        public int trackedMinutes;
        public long lastPlayed, remainderMs;
        public bool running, credited;
        public Regex[] match;
    }
    public sealed class Snapshot
    {
        public string launcher, state;
        public Game[] games;
        public string[] pinned;
    }

    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 16777216 };
    static readonly Stopwatch Clock = Stopwatch.StartNew();
    static Snapshot data;
    static NotifyIcon tray;
    static long last;
    static bool paused, dirty, exiting;
    static string launchArgs;
    static readonly Encoding Utf8 = new UTF8Encoding(false);

    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length != 1 && args.Length != 2) return 1;
        string key = @"Local\AuroraPlay.Tracker." + args[0];
        if (args.Length == 2 && args[1] == "--stop")
        {
            EventWaitHandle found;
            if (!EventWaitHandle.TryOpenExisting(key, out found)) return 0;
            using (found)
            using (var done = EventWaitHandle.OpenExisting(key + ".done"))
            {
                found.Set();
                return done.WaitOne(5000) ? 0 : 2;
            }
        }
        bool created;
        using (var done = new EventWaitHandle(false, EventResetMode.ManualReset, key + ".done"))
        using (var stop = new EventWaitHandle(false, EventResetMode.ManualReset, key, out created))
        {
            if (!created) return 2;
            try
            {
                var input = new StreamReader(Console.OpenStandardInput(), Utf8);
                data = Json.Deserialize<Snapshot>(input.ReadLine());
                foreach (var g in data.games)
                    g.match = Array.ConvertAll(g.patterns, p => new Regex(p, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant));
                using (var icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath))
                using (tray = new NotifyIcon { Icon = icon, Text = "AuroraPlay – Spielzeit-Tracker" })
                using (var menu = new ContextMenuStrip())
                using (var timer = new System.Windows.Forms.Timer { Interval = 5000 })
                using (var context = new ApplicationContext())
                using (var dispatcher = new Control())
                {
                    var handle = dispatcher.Handle;
                    tray.MouseClick += (s,e) => { if (e.Button == MouseButtons.Left) Exit(""); };
                    menu.Items.Add("AuroraPlay öffnen", null, (s,e) => Exit(""));
                    if (data.pinned.Length > 0)
                    {
                        var quick = new ToolStripMenuItem("Schnellstart");
                        for (int i = 0; i < data.pinned.Length; i++)
                        {
                            int index = i;
                            quick.DropDownItems.Add(data.pinned[i], null, (s,e) => Exit("--background --tray-game=" + index));
                        }
                        menu.Items.Add(quick);
                    }
                    menu.Items.Add("Bibliothek neu scannen", null, (s,e) => Exit("--background"));
                    menu.Items.Add("Beenden", null, (s,e) => Exit(null));
                    tray.ContextMenuStrip = menu;
                    var output = new StreamWriter(Console.OpenStandardOutput(), Utf8) { AutoFlush = true };
                    output.WriteLine("ready");
                    if (input.ReadLine() != "start") return 0;
                    input.Dispose();
                    output.Dispose();
                    last = Clock.ElapsedMilliseconds;

                    var registration = ThreadPool.RegisterWaitForSingleObject(stop, (state, timeout) => {
                        try { dispatcher.BeginInvoke((Action)(() => Exit(null))); } catch (InvalidOperationException) {}
                    }, null, Timeout.Infinite, true);
                    SystemEvents.PowerModeChanged += Power;
                    timer.Tick += (s,e) => Poll();
                    tray.Visible = true;
                    timer.Start();
                    dispatcher.BeginInvoke((Action)Poll);
                    Application.Run(context);
                    registration.Unregister(null);
                    SystemEvents.PowerModeChanged -= Power;
                    Save();
                }
            }
            catch (Exception) { return 1; }
            finally { done.Set(); }
        }
        if (launchArgs != null)
            Process.Start(new ProcessStartInfo(data.launcher, launchArgs) { WorkingDirectory = Path.GetDirectoryName(data.launcher) });
        return 0;
    }

    static void Exit(string args)
    {
        if (exiting) return;
        exiting = true;
        launchArgs = args;
        if (!paused) Account();
        foreach (var g in data.games.Where(g => g.running)) g.lastPlayed = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        dirty = true;
        Application.ExitThread();
    }

    static void Power(object sender, PowerModeChangedEventArgs e)
    {
        if (e.Mode == PowerModes.Suspend) { paused = true; Save(); }
        if (e.Mode == PowerModes.Resume) { last = Clock.ElapsedMilliseconds; paused = false; }
    }

    static void Account()
    {
        long now = Clock.ElapsedMilliseconds;
        long elapsed = Math.Max(0, now - last);
        last = now;
        foreach (var g in data.games.Where(g => g.running))
        {
            g.remainderMs += elapsed;
            if (g.remainderMs < 60000) continue;
            g.credited = true;
            g.trackedMinutes += (int)(g.remainderMs / 60000);
            g.remainderMs %= 60000;
            g.lastPlayed = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            dirty = true;
        }
    }

    static void Poll()
    {
        if (paused || exiting || data.games.Length == 0) return;
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        try {
            foreach (var p in Process.GetProcesses())
                using (p) { try { names.Add(p.ProcessName + ".exe"); } catch (InvalidOperationException) {} }
        } catch { return; }
        Account();
        foreach (var g in data.games)
        {
            bool running = g.names.Any(names.Contains) || g.match.Any(rx => names.Any(n => rx.IsMatch(n)));
            if (running && g.optimize) { Exit("--background"); return; }
            if (g.running == running) continue;
            if (!running)
            {
                if (g.remainderMs >= (g.credited ? 30000 : 20000)) g.trackedMinutes++;
                g.credited = false;
                g.remainderMs = 0;
            }
            g.running = running;
            g.lastPlayed = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            dirty = true;
        }
        var active = data.games.Where(g => g.running).Select(g => g.name).ToArray();
        string label = active.Length == 0 ? "AuroraPlay – Spielzeit-Tracker" : "AuroraPlay – " + string.Join(", ", active);
        tray.Text = label.Substring(0, Math.Min(label.Length, 63));
        Save();
    }

    static void Save()
    {
        if (!dirty) return;
        try
        {
            var records = data.games.Where(g => g.lastPlayed > 0 || g.running).Select(g =>
                new { g.id, g.trackedMinutes, g.lastPlayed, g.running, g.remainderMs }).ToArray();
            string temp = data.state + ".tmp";
            File.WriteAllText(temp, Json.Serialize(records), Utf8);
            if (File.Exists(data.state)) File.Replace(temp, data.state, null);
            else File.Move(temp, data.state);
            dirty = false;
        }
        catch (IOException) { /* retry on next tick */ }
    }
}
