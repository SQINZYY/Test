using CouchRemote.Core.Audio;

namespace CouchRemote.Core.Recognition;

/// <summary>Nimmt den Ton auf, der gerade am PC läuft ("Was du hörst").</summary>
public interface IAudioCapture
{
    /// <summary>
    /// Startet die Aufnahme aller Quellen (unter Windows: jedes aktive Ausgabegerät). Liefert fortlaufend
    /// 16-kHz-Mono-Samples je Quelle. <paramref name="onSource"/> meldet jede Quelle beim Start
    /// (zweiter Wert null = läuft, sonst Fehlertext) und Abbrüche während der Aufnahme. Dispose beendet alles.
    /// </summary>
    IDisposable Start(Action<string, float[]> onSamples16kMono, Action<string, string?> onSource);
}

/// <summary>Ergebnis der Erkennung; <paramref name="Device"/> = Quelle, aus der der Ton kam.</summary>
public sealed record RecognitionResult(bool Ok, RecognizedSong? Song, string? Error, double SecondsListened, string? Device = null);

/// <summary>
/// Song-Erkennung: PC-Ton aufnehmen und nach 4, 7 und 11 Sekunden bei Shazam nachfragen
/// (meist reicht der erste Versuch). Optional danach AudD.
/// Laufen mehrere Ausgabegeräte (Lautsprecher, Headset, Monitor …), wird das mit dem meisten Ton genommen.
/// </summary>
public sealed class RecognitionService
{
    private static readonly double[] Attempts = { 4, 7, 11 };
    private const float SilencePeak = 0.0005f;
    private readonly IAudioCapture _capture;
    private readonly Func<ShazamSignature, CancellationToken, Task<RecognizedSong?>> _shazam;
    private readonly Func<byte[], CancellationToken, Task<RecognizedSong?>>? _audd;
    private readonly SemaphoreSlim _busy = new(1, 1);

    public bool IsRunning => _busy.CurrentCount == 0;

    /// <summary>Aktueller Pegel (0..1) der lautesten Quelle während der Aufnahme.</summary>
    public double CurrentLevel { get; private set; }

    public RecognitionService(IAudioCapture capture,
        Func<ShazamSignature, CancellationToken, Task<RecognizedSong?>> shazam,
        Func<byte[], CancellationToken, Task<RecognizedSong?>>? audd = null)
    {
        _capture = capture;
        _shazam = shazam;
        _audd = audd;
    }

    public async Task<RecognitionResult> RecognizeAsync(CancellationToken ct)
    {
        if (!await _busy.WaitAsync(0, ct).ConfigureAwait(false))
            return new RecognitionResult(false, null, "Die Erkennung läuft schon.", 0);
        try
        {
            return await RunAsync(ct).ConfigureAwait(false);
        }
        finally
        {
            CurrentLevel = 0;
            _busy.Release();
        }
    }

    private static ShazamSignature MakeSignature(float[] snapshot)
    {
        // Höchstens die letzten 12 Sekunden
        var window = snapshot.Length > 16000 * 12 ? snapshot.AsSpan(snapshot.Length - 16000 * 12) : snapshot.AsSpan();
        return SignatureGenerator.Generate(AudioUtil.ToPcm16Normalized(window));
    }

    private sealed class Source
    {
        public readonly List<float> Samples = new(16000 * 13);
        public string? Problem;
        public double Level;
    }

    /// <summary>Alle Quellen einer Aufnahme; Zugriffe nur unter dem eigenen Lock.</summary>
    private sealed class Sources
    {
        private readonly List<string> _order = new();
        private readonly Dictionary<string, Source> _map = new();

        private Source Get(string name)
        {
            if (!_map.TryGetValue(name, out var s))
            {
                _map[name] = s = new Source();
                _order.Add(name);
            }
            return s;
        }

        public double Add(string name, float[] samples)
        {
            lock (this)
            {
                var s = Get(name);
                s.Samples.AddRange(samples);
                s.Level = Math.Min(1, AudioUtil.Rms(samples) * 4);
                double max = 0;
                foreach (var x in _map.Values) max = Math.Max(max, x.Level);
                return max;
            }
        }

        public void Report(string name, string? problem)
        {
            lock (this)
            {
                var s = Get(name);
                if (problem != null) s.Problem = problem;
            }
        }

        public int MaxCount
        {
            get
            {
                lock (this)
                {
                    int max = 0;
                    foreach (var x in _map.Values) max = Math.Max(max, x.Samples.Count);
                    return max;
                }
            }
        }

        /// <summary>Quelle mit dem meisten Ton (bei Gleichstand die zuerst gemeldete, also das Standardgerät).</summary>
        public (string? Name, float[] Data) Best()
        {
            lock (this)
            {
                string? best = null;
                float[] data = Array.Empty<float>();
                double bestRms = -1;
                foreach (var name in _order)
                {
                    var s = _map[name];
                    if (s.Samples.Count < 16000 * 2) continue;
                    var arr = s.Samples.ToArray();
                    var tail = arr.Length > 16000 * 12 ? arr.AsSpan(arr.Length - 16000 * 12) : arr.AsSpan();
                    double rms = AudioUtil.Rms(tail);
                    if (rms > bestRms)
                    {
                        bestRms = rms;
                        best = name;
                        data = arr;
                    }
                }
                return (best, data);
            }
        }

        /// <summary>Kurzbericht für die Meldung, z. B. "Lautsprecher (Realtek) – nur Stille".</summary>
        public string Describe()
        {
            lock (this)
            {
                if (_order.Count == 0) return "";
                var parts = new List<string>();
                foreach (var name in _order)
                {
                    var s = _map[name];
                    string state;
                    if (s.Problem != null && s.Samples.Count == 0) state = "Fehler: " + s.Problem;
                    else if (s.Samples.Count == 0) state = "spielt nichts ab";
                    else
                    {
                        float peak = AudioUtil.Peak(s.Samples.ToArray());
                        state = peak < SilencePeak ? "nur Stille" : $"Ton (Pegel {Math.Round(peak * 100)} %)";
                    }
                    parts.Add(name + " – " + state);
                }
                return "Abgehört: " + string.Join(" · ", parts) + ".";
            }
        }
    }

    private async Task<RecognitionResult> RunAsync(CancellationToken ct)
    {
        var sources = new Sources();
        var started = DateTime.UtcNow;
        IDisposable session;
        try
        {
            session = _capture.Start(
                (name, samples) => CurrentLevel = sources.Add(name, samples),
                sources.Report);
        }
        catch (Exception e)
        {
            // 0x80070490 (E_NOTFOUND): Windows hat gar kein Wiedergabegerät
            string text = e.HResult == unchecked((int)0x80070490)
                ? "Am PC ist kein Lautsprecher oder Kopfhörer aktiv – ohne Wiedergabegerät kann CouchRemote nicht mithören."
                : "Der PC-Ton kann nicht aufgenommen werden (" + e.Message + ").";
            return new RecognitionResult(false, null, text, 0);
        }

        string? lastError = null;
        float[] snapshot = Array.Empty<float>();
        string? device = null;
        try
        {
            foreach (double seconds in Attempts)
            {
                // Warten, bis genug Ton da ist (WASAPI liefert bei Stille unter Umständen gar nichts)
                var deadline = started + TimeSpan.FromSeconds(seconds + 2);
                while (sources.MaxCount < seconds * 16000 && DateTime.UtcNow < deadline)
                    await Task.Delay(100, ct).ConfigureAwait(false);
                (device, snapshot) = sources.Best();
                if (device == null || AudioUtil.Peak(snapshot) < SilencePeak)
                {
                    lastError = "Am PC ist gerade kein Ton zu hören (oder er ist sehr leise). " + sources.Describe();
                    continue;
                }
                var sig = MakeSignature(snapshot);
                try
                {
                    var song = await _shazam(sig, ct).ConfigureAwait(false);
                    if (song != null) return new RecognitionResult(true, song, null, snapshot.Length / 16000.0, device);
                    lastError = "Kein Song erkannt.";
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested)
                {
                    throw;
                }
                catch (Exception e)
                {
                    lastError = "Shazam ist nicht erreichbar: " + e.Message;
                }
            }
        }
        finally
        {
            session.Dispose();
        }

        if (_audd != null && snapshot.Length >= 16000 * 3 && AudioUtil.Peak(snapshot) >= SilencePeak)
        {
            try
            {
                var pcm = AudioUtil.ToPcm16Normalized(snapshot);
                var song = await _audd(AudioUtil.ToWav(pcm, 16000), ct).ConfigureAwait(false);
                if (song != null) return new RecognitionResult(true, song, null, snapshot.Length / 16000.0, device);
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                lastError ??= "AudD: " + e.Message;
            }
        }
        return new RecognitionResult(false, null, (lastError ?? "Kein Song erkannt.").Trim(), snapshot.Length / 16000.0, device);
    }
}
