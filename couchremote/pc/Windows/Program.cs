using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using CouchRemote.Core;
using CouchRemote.Core.Net;
using CouchRemote.Core.Recognition;
using CouchRemote.Core.Skip;
using CouchRemote.PC;
using Microsoft.Win32;

// CouchRemote für Windows: Fernbedienung für alles, was am PC läuft – gesteuert vom Handy.
//
// Aufruf:  CouchRemote-PC.exe                 normal (Konsolenfenster mit PIN und Adresse)
//          CouchRemote-PC.exe --minimized     minimiert starten (für den Autostart)
//          CouchRemote-PC.exe --exit-after 60 nach 60 s beenden (für Tests)
//          CouchRemote-PC.exe --audio-check   Ton-Test: hört CouchRemote, was die Lautsprecher spielen?
//          CouchRemote-PC.exe --play x.wav    WAV in Schleife abspielen (für Tests, --seconds N, --device Name)

Console.OutputEncoding = Encoding.UTF8;
try { Console.Title = "CouchRemote"; } catch { }

int exitAfter = 0;
for (int i = 0; i < args.Length - 1; i++) if (args[i] == "--exit-after") int.TryParse(args[i + 1], out exitAfter);
string? configDirArg = null;
for (int i = 0; i < args.Length - 1; i++) if (args[i] == "--config-dir") configDirArg = args[i + 1];

string? Arg(string name)
{
    for (int i = 0; i < args.Length - 1; i++) if (args[i] == name) return args[i + 1];
    return null;
}

if (args.Contains("--audio-check"))
{
    int code = await AudioCheck.RunAsync();
    if (exitAfter == 0 && !Console.IsInputRedirected && !Console.IsOutputRedirected)
    {
        Console.WriteLine("Taste drücken zum Beenden …");
        Console.ReadKey(true);
    }
    return code;
}
if (Arg("--play") is { } playFile)
    return await AudioCheck.PlayFileAsync(playFile, int.TryParse(Arg("--seconds"), out var sec) ? sec : 30, Arg("--device"));

using var mutex = new Mutex(true, @"Local\CouchRemote.PC", out bool firstInstance);
if (!firstInstance)
{
    Console.WriteLine("CouchRemote läuft bereits (siehe Taskleiste).");
    if (exitAfter == 0) Thread.Sleep(4000);
    return 1;
}

if (args.Contains("--minimized")) Native.Minimize();

string dir = configDirArg ?? AppConfig.DefaultDirectory();
var cfg = AppConfig.LoadOrCreate(dir);
var log = new ConsoleLog();

var media = new GsmtcBackend();
try
{
    await media.InitAsync();
}
catch (Exception e)
{
    log.Error("Die Windows-Medienschnittstelle ist nicht verfügbar (Windows 10 Version 1809 oder neuer nötig): " + e.Message);
}

CoreAudioVolume? volume = null;
try { volume = new CoreAudioVolume(); } catch (Exception e) { log.Error("Lautstärke nicht verfügbar: " + e.Message); }

var http = new HttpClient { Timeout = TimeSpan.FromSeconds(15) };
var shazam = new ShazamClient(http);
Func<byte[], CancellationToken, Task<RecognizedSong?>>? audd = null;
if (!string.IsNullOrWhiteSpace(cfg.AuddToken))
{
    var client = new AuddClient(http, cfg.AuddToken!);
    audd = client.RecognizeAsync;
}
var recognition = new RecognitionService(new LoopbackCapture(), shazam.RecognizeAsync, audd);
var skip = new SkipManager(Path.Combine(dir, "skip-profiles.json"));
using var host = new RemoteHost(cfg, media, volume, new WinKeyboard(), recognition, skip, log.Info);
host.ClientConnected += ip => log.Good("Handy verbunden: " + ip);

try
{
    host.Start();
}
catch (System.Net.Sockets.SocketException e)
{
    log.Error($"Port {cfg.Port} ist belegt ({e.Message}). Läuft CouchRemote schon? Sonst in {cfg.FilePath} einen anderen \"port\" eintragen.");
    if (exitAfter == 0) { Console.WriteLine("Taste drücken zum Beenden …"); Console.ReadKey(true); }
    return 2;
}

PrintBanner();

if (exitAfter > 0)
{
    await Task.Delay(TimeSpan.FromSeconds(exitAfter));
    return 0;
}

var quit = new TaskCompletionSource();
Console.CancelKeyPress += (_, e) => { e.Cancel = true; quit.TrySetResult(); };
_ = Task.Run(() =>
{
    while (!quit.Task.IsCompleted)
    {
        ConsoleKeyInfo key;
        try
        {
            key = Console.ReadKey(true);
        }
        catch
        {
            return; // keine Konsole (z. B. umgeleitet)
        }
        switch (char.ToLowerInvariant(key.KeyChar))
        {
            case 'q':
                quit.TrySetResult();
                break;
            case 'p':
                cfg.Pin = AppConfig.NewPin();
                cfg.Save();
                log.Good("Neue PIN: " + cfg.Pin + " (das Handy muss sie neu eingeben)");
                break;
            case 'a':
                log.Info(Autostart.Toggle() ? "Autostart ist AN – CouchRemote startet mit Windows (minimiert)." : "Autostart ist AUS.");
                break;
            case 'f':
                log.Info(Firewall.Allow() ? "Firewall-Freigabe angefragt – bitte im Windows-Dialog bestätigen." : "Firewall-Freigabe abgebrochen.");
                break;
            case 'i':
            case 'h':
                PrintBanner();
                break;
        }
    }
});
await quit.Task;
log.Info("Beendet.");
return 0;

void PrintBanner()
{
    var ips = DiscoveryResponder.LocalAddresses();
    Console.WriteLine();
    ConsoleLog.Write(ConsoleColor.Cyan, "  ╔══════════════════════════════════════════════╗\n");
    ConsoleLog.Write(ConsoleColor.Cyan, "  ║            CouchRemote  –  PC-Teil           ║\n");
    ConsoleLog.Write(ConsoleColor.Cyan, "  ╚══════════════════════════════════════════════╝\n");
    Console.WriteLine();
    Console.WriteLine($"   PC-Name:   {cfg.DisplayName}");
    Console.WriteLine($"   Adresse:   {(ips.Count > 0 ? string.Join("  oder  ", ips.Take(3)) : "(kein Netzwerk gefunden)")}   Port {host.HttpPort}");
    Console.Write("   PIN:       ");
    ConsoleLog.Write(ConsoleColor.Yellow, cfg.Pin + "\n");
    Console.WriteLine();
    Console.WriteLine("   1. App „CouchRemote“ auf dem Handy öffnen (gleiches WLAN wie der PC).");
    Console.WriteLine("   2. Den PC in der Liste antippen und die PIN eingeben.");
    Console.WriteLine("   Fragt Windows nach der Firewall: „Private Netzwerke“ erlauben.");
    Console.WriteLine();
    ConsoleLog.Write(ConsoleColor.DarkGray, $"   [P] neue PIN   [A] Autostart {(Autostart.IsOn() ? "aus" : "an")}   [F] Firewall freigeben   [I] Info   [Q] Beenden\n");
    Console.WriteLine();
}

namespace CouchRemote.PC
{
    internal sealed class ConsoleLog
    {
        private static readonly object Gate = new();

        public static void Write(ConsoleColor color, string text)
        {
            lock (Gate)
            {
                var old = Console.ForegroundColor;
                Console.ForegroundColor = color;
                Console.Write(text);
                Console.ForegroundColor = old;
            }
        }

        public void Info(string text) => Write(ConsoleColor.Gray, $"   {DateTime.Now:HH:mm:ss}  {text}\n");
        public void Good(string text) => Write(ConsoleColor.Green, $"   {DateTime.Now:HH:mm:ss}  {text}\n");
        public void Error(string text) => Write(ConsoleColor.Red, $"   {DateTime.Now:HH:mm:ss}  {text}\n");
    }

    internal static class Native
    {
        [DllImport("kernel32.dll")]
        private static extern IntPtr GetConsoleWindow();

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        public static void Minimize()
        {
            var h = GetConsoleWindow();
            if (h != IntPtr.Zero) ShowWindow(h, 6); // SW_MINIMIZE
        }
    }

    /// <summary>Eintrag unter HKCU\…\Run, damit CouchRemote mit Windows startet.</summary>
    internal static class Autostart
    {
        private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        private const string Name = "CouchRemote";

        public static bool IsOn()
        {
            try
            {
                using var key = Registry.CurrentUser.OpenSubKey(RunKey);
                return key?.GetValue(Name) != null;
            }
            catch
            {
                return false;
            }
        }

        public static bool Toggle()
        {
            using var key = Registry.CurrentUser.CreateSubKey(RunKey);
            if (key.GetValue(Name) != null)
            {
                key.DeleteValue(Name, false);
                return false;
            }
            key.SetValue(Name, $"\"{Environment.ProcessPath}\" --minimized");
            return true;
        }
    }

    /// <summary>Legt (mit Admin-Abfrage) eine Firewall-Regel für dieses Programm an.</summary>
    internal static class Firewall
    {
        public static bool Allow()
        {
            string exe = Environment.ProcessPath ?? "";
            string cmd = $"/c netsh advfirewall firewall delete rule name=\"CouchRemote\" >nul 2>&1 & " +
                         $"netsh advfirewall firewall add rule name=\"CouchRemote\" dir=in action=allow program=\"{exe}\" enable=yes profile=private,domain,public";
            try
            {
                using var p = Process.Start(new ProcessStartInfo("cmd.exe", cmd) { Verb = "runas", UseShellExecute = true, WindowStyle = ProcessWindowStyle.Hidden });
                return p != null;
            }
            catch
            {
                return false; // Abfrage abgelehnt
            }
        }
    }
}
