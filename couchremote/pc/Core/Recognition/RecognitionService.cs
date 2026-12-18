using CouchRemote.Core.Audio;

namespace CouchRemote.Core.Recognition;

/// <summary>Nimmt den Ton auf, der gerade am PC läuft ("Was du hörst").</summary>
public interface IAudioCapture
{
    /// <summary>Startet die Aufnahme; liefert fortlaufend 16-kHz-Mono-Samples. Dispose beendet sie.</summary>
    IDisposable Start(Action<float[]> onSamples16kMono);
}

public sealed record RecognitionResult(bool Ok, RecognizedSong? Song, string? Error, double SecondsListened);

/// <summary>
/// Song-Erkennung: PC-Ton aufnehmen und nach 4, 7 und 11 Sekunden bei Shazam nachfragen
/// (meist reicht der erste Versuch). Optional danach AudD.
/// </summary>
public sealed class RecognitionService
{
    private static readonly double[] Attempts = { 4, 7, 11 };
    private readonly IAudioCapture _capture;
    private readonly Func<ShazamSignature, CancellationToken, Task<RecognizedSong?>> _shazam;
    private readonly Func<byte[], CancellationToken, Task<RecognizedSong?>>? _audd;
    private readonly SemaphoreSlim _busy = new(1, 1);

    public bool IsRunning => _busy.CurrentCount == 0;

    /// <summary>Wird während der Aufnahme mit dem aktuellen Pegel (0..1) aufgerufen.</summary>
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

    private async Task<RecognitionResult> RunAsync(CancellationToken ct)
    {
        var buffer = new List<float>(16000 * 12);
        var gate = new object();
        var started = DateTime.UtcNow;
        IDisposable session;
        try
        {
            session = _capture.Start(samples =>
            {
                lock (gate) buffer.AddRange(samples);
                CurrentLevel = Math.Min(1, AudioUtil.Rms(samples) * 4);
            });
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
        try
        {
            foreach (double seconds in Attempts)
            {
                // Warten, bis genug Ton da ist (WASAPI liefert bei Stille unter Umständen gar nichts)
                var deadline = started + TimeSpan.FromSeconds(seconds + 2);
                while (true)
                {
                    int count;
                    lock (gate) count = buffer.Count;
                    if (count >= seconds * 16000 || DateTime.UtcNow >= deadline) break;
                    await Task.Delay(100, ct).ConfigureAwait(false);
                }
                lock (gate) snapshot = buffer.ToArray();
                if (snapshot.Length < 16000 * 2 || AudioUtil.Peak(snapshot) < 0.0005f)
                {
                    lastError = "Am PC ist gerade kein Ton zu hören (oder er ist sehr leise).";
                    continue;
                }
                var sig = MakeSignature(snapshot);
                try
                {
                    var song = await _shazam(sig, ct).ConfigureAwait(false);
                    if (song != null) return new RecognitionResult(true, song, null, snapshot.Length / 16000.0);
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

        if (_audd != null && snapshot.Length >= 16000 * 3 && AudioUtil.Peak(snapshot) >= 0.0005f)
        {
            try
            {
                var pcm = AudioUtil.ToPcm16Normalized(snapshot);
                var song = await _audd(AudioUtil.ToWav(pcm, 16000), ct).ConfigureAwait(false);
                if (song != null) return new RecognitionResult(true, song, null, snapshot.Length / 16000.0);
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                lastError ??= "AudD: " + e.Message;
            }
        }
        return new RecognitionResult(false, null, lastError ?? "Kein Song erkannt.", snapshot.Length / 16000.0);
    }
}
