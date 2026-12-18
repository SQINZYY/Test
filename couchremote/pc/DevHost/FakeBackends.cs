using CouchRemote.Core.Audio;
using CouchRemote.Core.Media;
using CouchRemote.Core.Recognition;

namespace CouchRemote.DevHost;

/// <summary>Simulierte Wiedergaben für Tests ohne Windows.</summary>
public sealed class FakeMediaBackend : IMediaBackend
{
    private sealed class Fake
    {
        public required string Id;
        public required string App;
        public string Title = "", Artist = "", Album = "", Type = "unknown";
        public string Status = "paused";
        public double Position, Duration;
        public DateTime At = DateTime.UtcNow;
        public bool CanSeek = true, CanNext = true, CanPrev = true;
        public string? Thumb;
        public int Episode = 1;
    }

    private readonly object _lock = new();
    private readonly List<Fake> _sessions = new();
    private readonly byte[]? _thumb;
    private readonly string? _thumbMime;
    public List<string> Log { get; } = new();

    public FakeMediaBackend(byte[]? thumb = null, string? thumbMime = null)
    {
        _thumb = thumb;
        _thumbMime = thumbMime;
        _sessions.Add(new Fake
        {
            Id = "chrome.exe",
            App = "Google Chrome",
            Title = "Nachtschicht S02E05 – Der Anruf",
            Artist = "Krimiserie",
            Type = "video",
            Status = "playing",
            Position = 42,
            Duration = 2640,
            Thumb = thumb != null ? "t1" : null,
            Episode = 5,
        });
        _sessions.Add(new Fake
        {
            Id = "Spotify.exe",
            App = "Spotify",
            Title = "Sommerregen",
            Artist = "Die Testband",
            Album = "Lieder für unterwegs",
            Type = "music",
            Status = "paused",
            Position = 61,
            Duration = 214,
        });
    }

    public string? SelectedId { get; set; }

    public MediaSnapshot? Active
    {
        get
        {
            lock (_lock)
            {
                var f = Pick();
                return f == null ? null : Snap(f);
            }
        }
    }

    public IReadOnlyList<SessionInfo> Sessions
    {
        get
        {
            lock (_lock) return _sessions.Select(s => new SessionInfo(s.Id, s.App, s.Title, s.Status)).ToList();
        }
    }

    private Fake? Pick()
    {
        if (SelectedId != null && _sessions.FirstOrDefault(s => s.Id == SelectedId) is { } sel) return sel;
        return _sessions.FirstOrDefault(s => s.Status == "playing") ?? _sessions.FirstOrDefault();
    }

    private static MediaSnapshot Snap(Fake f) => new()
    {
        Id = f.Id,
        App = f.App,
        Title = f.Title,
        Artist = f.Artist,
        Album = f.Album,
        Type = f.Type,
        Status = f.Status,
        Position = f.Position,
        PositionAtUtc = f.At,
        Duration = f.Duration,
        CanSeek = f.CanSeek,
        CanNext = f.CanNext,
        CanPrevious = f.CanPrev,
        ThumbId = f.Thumb,
    };

    private static double Now(Fake f) => f.Status == "playing" ? Math.Min(f.Duration, f.Position + (DateTime.UtcNow - f.At).TotalSeconds) : f.Position;

    private Task<bool> With(Func<Fake, bool> action, string log)
    {
        lock (_lock)
        {
            var f = Pick();
            if (f == null) return Task.FromResult(false);
            f.Position = Now(f);
            f.At = DateTime.UtcNow;
            bool ok = action(f);
            Log.Add(log);
            return Task.FromResult(ok);
        }
    }

    public Task RefreshAsync()
    {
        lock (_lock)
        {
            foreach (var f in _sessions)
            {
                if (f.Status == "playing" && Now(f) >= f.Duration)
                {
                    // Folge zu Ende → nächste Folge
                    NextEpisode(f);
                }
            }
        }
        return Task.CompletedTask;
    }

    private static void NextEpisode(Fake f)
    {
        f.Episode++;
        if (f.Type == "video") f.Title = $"Nachtschicht S02E{f.Episode:00} – Folge {f.Episode}";
        else f.Title = "Nächster Song " + f.Episode;
        f.Position = 0;
        f.At = DateTime.UtcNow;
    }

    public Task<bool> PlayAsync() => With(f => { f.Status = "playing"; return true; }, "play");
    public Task<bool> PauseAsync() => With(f => { f.Status = "paused"; return true; }, "pause");
    public Task<bool> TogglePlayPauseAsync() => With(f => { f.Status = f.Status == "playing" ? "paused" : "playing"; return true; }, "toggle");
    public Task<bool> StopAsync() => With(f => { f.Status = "stopped"; f.Position = 0; return true; }, "stop");
    public Task<bool> NextAsync() => With(f => { NextEpisode(f); return true; }, "next");
    public Task<bool> PreviousAsync() => With(f => { f.Position = 0; return true; }, "previous");
    public Task<bool> SeekAsync(double seconds) => With(f => { if (!f.CanSeek) return false; f.Position = Math.Clamp(seconds, 0, f.Duration); return true; }, "seek " + seconds.ToString("0.0", System.Globalization.CultureInfo.InvariantCulture));
    public Task<bool> SetRateAsync(double rate) => Task.FromResult(false);

    public (byte[] Data, string Mime)? GetThumbnail(string id)
    {
        if (_thumb == null) return null;
        return (_thumb, _thumbMime ?? "image/png");
    }

    /// <summary>Für Tests: Spulen abschalten (z. B. Player ohne Zeitleiste).</summary>
    public void SetCanSeek(bool canSeek)
    {
        lock (_lock) foreach (var s in _sessions) s.CanSeek = canSeek;
    }
}

public sealed class FakeVolume : IVolumeControl
{
    private double _level = 0.35;
    private bool _muted;
    public VolumeState? Get() => new(_level, _muted);
    public bool SetLevel(double level) { _level = level; return true; }
    public bool SetMuted(bool muted) { _muted = muted; return true; }
}

public sealed class FakeKeyboard : IKeyboard
{
    public List<string> Keys { get; } = new();
    public bool Send(string key, int times = 1)
    {
        lock (Keys) Keys.Add(times == 1 ? key : $"{key}x{times}");
        Console.WriteLine($"[Taste] {key} ×{times}");
        return true;
    }
}

/// <summary>Spielt eine WAV-Datei in Echtzeit als "PC-Ton" ab (oder Stille).</summary>
public sealed class FileAudioCapture : IAudioCapture
{
    private readonly float[] _samples;
    private readonly string _name;

    public FileAudioCapture(float[] samples16kMono, string name = "Testdatei")
    {
        _samples = samples16kMono;
        _name = name;
    }

    public IDisposable Start(Action<string, float[]> onSamples16kMono, Action<string, string?> onSource)
    {
        onSource(_name, null);
        var cts = new CancellationTokenSource();
        _ = Task.Run(async () =>
        {
            int pos = 0;
            const int chunk = 1600; // 100 ms
            while (!cts.IsCancellationRequested && _samples.Length > 0)
            {
                var part = new float[chunk];
                for (int i = 0; i < chunk; i++) part[i] = _samples[(pos + i) % _samples.Length];
                pos = (pos + chunk) % _samples.Length;
                onSamples16kMono(_name, part);
                try { await Task.Delay(100, cts.Token); } catch { return; }
            }
        });
        return cts;
    }
}

/// <summary>Mehrere "Ausgabegeräte" gleichzeitig – wie der Windows-Mitschnitt aller aktiven Geräte.</summary>
public sealed class MultiAudioCapture : IAudioCapture
{
    private readonly IAudioCapture[] _parts;
    public MultiAudioCapture(params IAudioCapture[] parts) => _parts = parts;

    public IDisposable Start(Action<string, float[]> onSamples16kMono, Action<string, string?> onSource)
    {
        var running = _parts.Select(p => p.Start(onSamples16kMono, onSource)).ToList();
        return new Stopper(running);
    }

    private sealed class Stopper(List<IDisposable> parts) : IDisposable
    {
        public void Dispose() { foreach (var p in parts) p.Dispose(); }
    }
}

/// <summary>Ein Gerät, das sich nicht öffnen lässt (z. B. exklusiv belegt).</summary>
public sealed class BrokenAudioCapture(string name, string error) : IAudioCapture
{
    public IDisposable Start(Action<string, float[]> onSamples16kMono, Action<string, string?> onSource)
    {
        onSource(name, error);
        return new CancellationTokenSource();
    }
}

public static class FakeSongs
{
    public static RecognizedSong Demo() => new()
    {
        Title = "Sommerregen",
        Artist = "Die Testband",
        Album = "Lieder für unterwegs",
        Year = "2024",
        Genre = "Pop",
        ShazamUrl = "https://www.shazam.com/",
        Source = "Test",
    };
}
