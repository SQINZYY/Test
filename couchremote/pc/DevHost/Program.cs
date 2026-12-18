using System.Text.Json;
using System.Text.Json.Nodes;
using CouchRemote.Core;
using CouchRemote.Core.Audio;
using CouchRemote.Core.Recognition;
using CouchRemote.Core.Skip;
using CouchRemote.DevHost;

// Entwicklungs- und Test-Programm (läuft auch unter Linux):
//   serve      – Server mit simulierten Wiedergaben (für App-/UI-Tests)
//   sign       – Fingerabdruck einer WAV-Datei ausgeben
//   recognize  – WAV-Datei bei Shazam erkennen lassen (echte Anfrage)

string mode = args.Length > 0 ? args[0] : "serve";
string? Opt(string name) { int i = Array.IndexOf(args, name); return i >= 0 && i + 1 < args.Length ? args[i + 1] : null; }
bool Flag(string name) => args.Contains(name);

switch (mode)
{
    case "sign":
        {
            var samples = WavReader.ReadAs16kMono(File.ReadAllBytes(args[1]));
            var pcm = AudioUtil.ToPcm16Normalized(samples);
            if (Flag("--raw"))
            {
                // Ohne Anhebung, für den Vergleich mit anderen Implementierungen
                pcm = samples.Select(s => (short)Math.Clamp(s * 32767f, -32768f, 32767f)).ToArray();
            }
            if (Opt("--pcm16") is { } raw)
            {
                // Direkt 16-Bit-Rohdaten lesen (16 kHz mono)
                var bytes = File.ReadAllBytes(raw);
                pcm = new short[bytes.Length / 2];
                Buffer.BlockCopy(bytes, 0, pcm, 0, pcm.Length * 2);
            }
            var sig = SignatureGenerator.Generate(pcm);
            Console.WriteLine(new JsonObject
            {
                ["uri"] = sig.ToUri(),
                ["samplems"] = sig.SampleMs,
                ["peaks"] = sig.PeakCount,
            }.ToJsonString());
            return 0;
        }
    case "recognize":
        {
            var samples = WavReader.ReadAs16kMono(File.ReadAllBytes(args[1]));
            int seconds = int.Parse(Opt("--seconds") ?? "10");
            int start = Math.Max(0, samples.Length / 2 - seconds * 8000);
            var window = samples.Skip(start).Take(Math.Min(seconds * 16000, samples.Length - start)).ToArray();
            var sig = SignatureGenerator.Generate(AudioUtil.ToPcm16Normalized(window));
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
            var client = new ShazamClient(http);
            var song = await client.RecognizeAsync(sig, CancellationToken.None);
            Console.WriteLine(song == null ? "{\"match\":false}" : JsonSerializer.Serialize(song, new JsonSerializerOptions { WriteIndented = true }));
            return song == null ? 2 : 0;
        }
    case "serve":
        {
            string dir = Opt("--config-dir") ?? Path.Combine(Path.GetTempPath(), "couchremote-dev");
            var cfg = AppConfig.LoadOrCreate(dir);
            if (Opt("--port") is { } p) cfg.Port = int.Parse(p);
            if (Opt("--discovery-port") is { } dp) cfg.DiscoveryPort = int.Parse(dp);
            if (Opt("--pin") is { } pin) cfg.Pin = pin;
            if (Flag("--no-pin")) cfg.RequirePin = false;
            cfg.Name = Opt("--name") ?? "Test-PC";

            byte[]? thumb = Opt("--thumb") is { } t ? File.ReadAllBytes(t) : null;
            var media = new FakeMediaBackend(thumb, Opt("--thumb") is { } tt && tt.EndsWith(".jpg") ? "image/jpeg" : "image/png");
            if (Flag("--no-seek")) media.SetCanSeek(false);
            var keyboard = new FakeKeyboard();
            float[] audio = Opt("--audio") is { } a ? WavReader.ReadAs16kMono(File.ReadAllBytes(a)) : Array.Empty<float>();
            var capture = new FileAudioCapture(audio);
            RecognitionService recognition;
            if (Flag("--fake-shazam"))
            {
                recognition = new RecognitionService(capture, async (sig, ct) =>
                {
                    await Task.Delay(1500, ct);
                    return sig.PeakCount > 0 ? FakeSongs.Demo() : null;
                });
            }
            else
            {
                var http = new HttpClient { Timeout = TimeSpan.FromSeconds(15) };
                var shazam = new ShazamClient(http);
                if (Opt("--shazam-url") is { } su) shazam.BaseUrl = su;
                recognition = new RecognitionService(capture, shazam.RecognizeAsync);
            }
            var skip = new SkipManager(Path.Combine(dir, "skip-profiles.json"));
            using var host = new RemoteHost(cfg, media, new FakeVolume(), keyboard, recognition, skip, Console.WriteLine);
            host.ClientConnected += ip => Console.WriteLine("Handy verbunden: " + ip);
            host.Start(!Flag("--no-discovery"));
            Console.WriteLine($"DevHost läuft auf Port {host.HttpPort} (Suche UDP {host.DiscoveryPort}), PIN {cfg.Pin}");
            Console.WriteLine("READY");
            var done = new TaskCompletionSource();
            Console.CancelKeyPress += (_, e) => { e.Cancel = true; done.TrySetResult(); };
            AppDomain.CurrentDomain.ProcessExit += (_, _) => done.TrySetResult();
            await done.Task;
            return 0;
        }
    default:
        Console.Error.WriteLine("Aufruf: DevHost serve|sign|recognize …");
        return 1;
}
