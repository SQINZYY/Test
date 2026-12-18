namespace CouchRemote.Core.Media;

/// <summary>Momentaufnahme einer Wiedergabe (Browser-Tab, Spotify, Media Player …).</summary>
public sealed record MediaSnapshot
{
    public required string Id { get; init; }
    public required string App { get; init; }
    public string Title { get; init; } = "";
    public string Artist { get; init; } = "";
    public string Album { get; init; } = "";
    /// <summary>video, music oder unknown.</summary>
    public string Type { get; init; } = "unknown";
    /// <summary>playing, paused, stopped, changing, opened, closed.</summary>
    public string Status { get; init; } = "stopped";
    /// <summary>Position zum Zeitpunkt <see cref="PositionAtUtc"/> in Sekunden.</summary>
    public double Position { get; init; }
    public DateTime PositionAtUtc { get; init; } = DateTime.UtcNow;
    public double Duration { get; init; }
    public double Rate { get; init; } = 1.0;
    public bool CanSeek { get; init; }
    public bool CanPlay { get; init; } = true;
    public bool CanPause { get; init; } = true;
    public bool CanNext { get; init; }
    public bool CanPrevious { get; init; }
    /// <summary>Kennung des Vorschaubilds (ändert sich mit dem Bild); null = keins.</summary>
    public string? ThumbId { get; init; }

    public bool IsPlaying => Status == "playing";

    /// <summary>Aktuelle Position: läuft die Wiedergabe, wird seit der letzten Meldung hochgerechnet.</summary>
    public double CurrentPosition(DateTime nowUtc)
    {
        double pos = Position;
        if (IsPlaying)
        {
            double elapsed = (nowUtc - PositionAtUtc).TotalSeconds;
            if (elapsed > 0 && elapsed < 6 * 3600) pos += elapsed * (Rate > 0 ? Rate : 1.0);
        }
        if (Duration > 0) pos = Math.Min(pos, Duration);
        return Math.Max(0, pos);
    }

    /// <summary>Text, gegen den Intro-/Abspann-Profile geprüft werden.</summary>
    public string MatchText => $"{Title} | {Artist} | {Album}";
}

public sealed record SessionInfo(string Id, string App, string Title, string Status);

/// <summary>Zugriff auf die Wiedergaben des Systems (unter Windows: GSMTC).</summary>
public interface IMediaBackend
{
    /// <summary>Gewählte Wiedergabe oder automatisch die passendste (läuft gerade / zuletzt aktiv).</summary>
    MediaSnapshot? Active { get; }
    IReadOnlyList<SessionInfo> Sessions { get; }
    /// <summary>null = automatisch.</summary>
    string? SelectedId { get; set; }

    Task RefreshAsync();
    Task<bool> PlayAsync();
    Task<bool> PauseAsync();
    Task<bool> TogglePlayPauseAsync();
    Task<bool> StopAsync();
    Task<bool> NextAsync();
    Task<bool> PreviousAsync();
    Task<bool> SeekAsync(double seconds);
    Task<bool> SetRateAsync(double rate);
    (byte[] Data, string Mime)? GetThumbnail(string id);
}

public sealed record VolumeState(double Level, bool Muted);

public interface IVolumeControl
{
    VolumeState? Get();
    bool SetLevel(double level);
    bool SetMuted(bool muted);
}

/// <summary>Tastendrücke an das Fenster im Vordergrund (für Player ohne Spul-Unterstützung).</summary>
public interface IKeyboard
{
    /// <summary>Tasten: left, right, up, down, space, f, m, k, j, l, esc, shift+n, shift+p, media_playpause, media_next, media_prev, media_stop.</summary>
    bool Send(string key, int times = 1);
}

/// <summary>Bekannte Programme lesbar benennen.</summary>
public static class AppNames
{
    private static readonly (string Needle, string Name)[] Known =
    {
        ("chrome", "Google Chrome"),
        ("msedge", "Microsoft Edge"),
        ("308046B0AF4A39CB", "Firefox"),
        ("firefox", "Firefox"),
        ("opera", "Opera"),
        ("brave", "Brave"),
        ("vivaldi", "Vivaldi"),
        ("spotify", "Spotify"),
        ("Microsoft.ZuneVideo", "Filme & TV"),
        ("Microsoft.ZuneMusic", "Media Player"),
        ("Microsoft.Media.Player", "Media Player"),
        ("wmplayer", "Windows Media Player"),
        ("vlc", "VLC"),
        ("Netflix", "Netflix"),
        ("PrimeVideo", "Prime Video"),
        ("Disney", "Disney+"),
        ("AppleTV", "Apple TV"),
        ("AppleMusic", "Apple Music"),
        ("iTunes", "iTunes"),
        ("discord", "Discord"),
        ("Plex", "Plex"),
        ("Jellyfin", "Jellyfin"),
        ("mpc-hc", "MPC-HC"),
        ("mpc-be", "MPC-BE"),
        ("potplayer", "PotPlayer"),
        ("Deezer", "Deezer"),
        ("Tidal", "TIDAL"),
        ("AmazonMusic", "Amazon Music"),
        ("Twitch", "Twitch"),
    };

    public static string FromAppId(string? appId)
    {
        if (string.IsNullOrWhiteSpace(appId)) return "Unbekannt";
        foreach (var (needle, name) in Known)
            if (appId.Contains(needle, StringComparison.OrdinalIgnoreCase)) return name;
        string s = appId;
        int bang = s.LastIndexOf('!');
        if (bang >= 0 && bang < s.Length - 1) s = s[(bang + 1)..];
        s = Path.GetFileNameWithoutExtension(s.Replace('\\', '/').Split('/').Last());
        int dot = s.LastIndexOf('.');
        if (dot >= 0 && dot < s.Length - 1) s = s[(dot + 1)..];
        if (s.Length == 0) return appId;
        return char.ToUpperInvariant(s[0]) + s[1..];
    }
}
