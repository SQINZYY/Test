using CouchRemote.Core.Audio;
using NAudio.CoreAudioApi;
using NAudio.Wave;
using NAudio.Wave.SampleProviders;

namespace CouchRemote.PC;

/// <summary>
/// Ton-Test für die Fehlersuche:
///   --audio-check          spielt auf jedem Ausgabegerät kurz einen Ton und prüft, ob das Mithören ihn hört.
///   --play datei.wav [--seconds N] [--device Teilname]
///                          spielt eine WAV-Datei in Schleife ab (für automatische Tests der Song-Erkennung).
/// </summary>
public static class AudioCheck
{
    /// <summary>Eine Quelle, die Mono-Samples in Schleife auf alle Kanäle des Geräts gibt.</summary>
    private sealed class LoopProvider : ISampleProvider
    {
        private readonly float[] _mono;
        private int _pos;
        public WaveFormat WaveFormat { get; }

        public LoopProvider(float[] mono, int rate, int channels)
        {
            _mono = mono;
            WaveFormat = WaveFormat.CreateIeeeFloatWaveFormat(rate, channels);
        }

        public int Read(float[] buffer, int offset, int count)
        {
            int ch = WaveFormat.Channels;
            int frames = count / ch;
            for (int f = 0; f < frames; f++)
            {
                float v = _mono[_pos];
                _pos = (_pos + 1) % _mono.Length;
                for (int c = 0; c < ch; c++) buffer[offset + f * ch + c] = v;
            }
            return frames * ch;
        }
    }

    private static string Name(MMDevice d)
    {
        try { return d.FriendlyName; } catch { return "Ausgabegerät"; }
    }

    /// <summary>Spielt Mono-Samples (beliebige Rate) auf dem Gerät ab; Dispose stoppt.</summary>
    private static IDisposable Play(MMDevice device, float[] mono, int rate)
    {
        var mix = device.AudioClient.MixFormat;
        var samples = rate == mix.SampleRate ? mono : StreamingResampler.ResampleAll(mono, rate, mix.SampleRate);
        var output = new WasapiOut(device, AudioClientShareMode.Shared, false, 100);
        output.Init(new SampleToWaveProvider(new LoopProvider(samples, mix.SampleRate, mix.Channels)));
        output.Play();
        return output;
    }

    private static List<MMDevice> Devices(MMDeviceEnumerator enumerator)
    {
        string? defaultId = null;
        try { defaultId = enumerator.GetDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia).ID; } catch { }
        var list = new List<MMDevice>();
        foreach (var d in enumerator.EnumerateAudioEndPoints(DataFlow.Render, DeviceState.Active))
        {
            if (d.ID == defaultId) list.Insert(0, d);
            else list.Add(d);
        }
        return list;
    }

    /// <summary>--play: WAV-Datei in Schleife abspielen.</summary>
    public static async Task<int> PlayFileAsync(string path, int seconds, string? deviceFilter)
    {
        var wav = WavReader.Read(await File.ReadAllBytesAsync(path));
        var mono = AudioUtil.ToMono(wav.Samples, wav.Channels);
        using var enumerator = new MMDeviceEnumerator();
        var device = Devices(enumerator).FirstOrDefault(d => deviceFilter == null || Name(d).Contains(deviceFilter, StringComparison.OrdinalIgnoreCase));
        if (device == null)
        {
            Console.WriteLine("Kein passendes Ausgabegerät gefunden.");
            return 2;
        }
        Console.WriteLine($"Spiele {Path.GetFileName(path)} auf „{Name(device)}“ für {seconds} s …");
        using (Play(device, mono, wav.SampleRate))
            await Task.Delay(TimeSpan.FromSeconds(seconds));
        Console.WriteLine("Fertig.");
        return 0;
    }

    /// <summary>--audio-check: jedes Gerät kurz anspielen und mithören.</summary>
    public static async Task<int> RunAsync()
    {
        using var enumerator = new MMDeviceEnumerator();
        var devices = Devices(enumerator);
        Console.WriteLine($"Ton-Test: {devices.Count} aktive(s) Ausgabegerät(e). Auf jedem ertönt kurz ein leiser Piepton.");
        if (devices.Count == 0) return 2;

        // 440 Hz, eine Sekunde, wird in Schleife gespielt
        var tone = Enumerable.Range(0, 48000).Select(i => 0.2f * MathF.Sin(2 * MathF.PI * 440 * i / 48000f)).ToArray();
        var raw = new Dictionary<string, float>();
        var converted = new Dictionary<string, float>();
        var problems = new Dictionary<string, string>();
        var capture = new LoopbackCapture
        {
            RawPeak = (name, peak) => { lock (raw) raw[name] = Math.Max(raw.GetValueOrDefault(name), peak); },
        };

        bool allHeard = true;
        int index = 0;
        foreach (var device in devices)
        {
            index++;
            string name = Name(device);
            lock (raw) { raw.Clear(); converted.Clear(); problems.Clear(); }
            using var session = capture.Start(
                (n, s) => { lock (raw) converted[n] = Math.Max(converted.GetValueOrDefault(n), AudioUtil.Peak(s)); },
                (n, p) => { if (p != null) lock (raw) problems[n] = p; });
            await Task.Delay(800);
            string before;
            lock (raw) before = Describe(name, raw, converted, problems);

            string played;
            lock (raw) { raw.Remove(name); converted.Remove(name); }
            try
            {
                using (Play(device, tone, 48000))
                    await Task.Delay(2500);
                played = "Ton abgespielt";
            }
            catch (Exception e)
            {
                played = "Abspielen fehlgeschlagen: " + e.Message;
            }
            await Task.Delay(300);
            string during;
            bool heard;
            lock (raw)
            {
                during = Describe(name, raw, converted, problems);
                heard = converted.GetValueOrDefault(name) > 0.01f;
            }
            if (played == "Ton abgespielt" && !heard) allHeard = false;
            string fmt;
            try
            {
                var mf = device.AudioClient.MixFormat;
                fmt = $"{mf.SampleRate} Hz, {mf.Channels} Kanäle, {mf.BitsPerSample} Bit {mf.Encoding}";
            }
            catch (Exception e)
            {
                fmt = "Format unbekannt (" + e.Message + ")";
            }
            Console.WriteLine($"[{index}] {name}{(index == 1 ? " (Standardgerät)" : "")} – {fmt}");
            Console.WriteLine($"    vorher:    {before}");
            Console.WriteLine($"    {played}: {during} → {(heard ? "GEHÖRT ✓" : "NICHT gehört ✗")}");
        }
        Console.WriteLine(allHeard ? "Ergebnis: Mithören funktioniert." : "Ergebnis: Mindestens ein Gerät wurde nicht gehört.");
        return allHeard ? 0 : 3;
    }

    private static string Describe(string name, Dictionary<string, float> raw, Dictionary<string, float> converted, Dictionary<string, string> problems)
    {
        if (problems.TryGetValue(name, out var p)) return "Fehler beim Mithören: " + p;
        if (!raw.ContainsKey(name)) return "keine Daten (nichts spielt)";
        return $"Rohpegel {Math.Round(raw[name] * 100, 1)} %, umgewandelt {Math.Round(converted.GetValueOrDefault(name) * 100, 1)} %";
    }
}
