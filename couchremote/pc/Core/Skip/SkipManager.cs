using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using CouchRemote.Core.Media;

namespace CouchRemote.Core.Skip;

/// <summary>Gespeicherte Intro-/Abspann-Zeiten einer Serie (oder eines Kanals).</summary>
public sealed class SkipProfile
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N")[..12];
    /// <summary>Anzeigename, z. B. "Breaking Bad".</summary>
    public string Name { get; set; } = "";
    /// <summary>Suchtext: Das Profil gilt, wenn er in Titel, Interpret oder Album vorkommt (ohne Groß/klein).</summary>
    public string Match { get; set; } = "";
    public double? IntroStart { get; set; }
    public double? IntroEnd { get; set; }
    /// <summary>Länge des Abspanns in Sekunden (vom Ende gerechnet).</summary>
    public double? CreditsLength { get; set; }
    public bool AutoSkipIntro { get; set; }
    public bool AutoSkipCredits { get; set; }
    /// <summary>"next" = nächste Folge, "end" = ans Ende springen.</summary>
    public string CreditsAction { get; set; } = "next";

    [JsonIgnore]
    public double? IntroLength => IntroEnd is { } e && e > (IntroStart ?? 0) ? e - (IntroStart ?? 0) : null;
}

public sealed record SkipEvent(string Type, string Text, DateTime AtUtc);

public sealed record SkipStatus(string Series, SkipProfile? Profile, bool InIntro, bool InCredits, SkipEvent? LastEvent);

/// <summary>Errät aus einem Titel den Namen der Serie (für neue Profile).</summary>
public static partial class TitleParser
{
    [GeneratedRegex(@"\s*[-|–—:·]\s*(YouTube|Netflix|Prime Video|Amazon Prime Video|Amazon|Disney\+|Twitch|Joyn|RTL\+|ZDFmediathek|ZDF|ARD Mediathek|ARD|WOW|Sky|Crunchyroll|Paramount\+|Apple TV\+?|Max|HBO Max|Waipu\.tv|Zattoo|MagentaTV|Plex|Jellyfin)\s*$", RegexOptions.IgnoreCase)]
    private static partial Regex ServiceSuffix();

    [GeneratedRegex(@"(?:\b|^)(S\d{1,2}\s*[:.\-]?\s*E\d{1,3}|\d{1,2}x\d{1,3}|Staffel\s*\d+|Season\s*\d+|Folge\s*\d+|Episode\s*\d+|Ep\.?\s*\d+|Teil\s*\d+|Part\s*\d+|Kapitel\s*\d+|Chapter\s*\d+|E\d{1,3}\b|#\d+)", RegexOptions.IgnoreCase)]
    private static partial Regex EpisodeMarker();

    private static readonly char[] TrimChars = { ' ', '-', '–', '—', ':', '|', ',', '·', '(', '[', '/', '.', '"', '\'', '„', '“' };

    public static string CleanTitle(string title) => ServiceSuffix().Replace(title ?? "", "").Trim();

    public static string GuessSeries(string? title, string? artist, string? album)
    {
        string t = CleanTitle(title ?? "");
        var m = EpisodeMarker().Match(t);
        string guess;
        if (m.Success && m.Index > 0) guess = t[..m.Index];
        else if (m.Success) guess = !string.IsNullOrWhiteSpace(album) ? album! : (artist ?? "");
        else guess = !string.IsNullOrWhiteSpace(album) ? album! : t;
        guess = guess.Trim(TrimChars);
        if (guess.Length == 0) guess = (artist ?? t).Trim(TrimChars);
        if (guess.Length == 0) guess = t;
        return guess.Length > 80 ? guess[..80].Trim() : guess;
    }
}

/// <summary>Intro und Abspann: Profile verwalten, Überspringen, automatisches Überspringen.</summary>
public sealed class SkipManager
{
    private static readonly JsonSerializerOptions JsonOpts = new() { WriteIndented = true, PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
    private readonly string? _file;
    private readonly object _lock = new();
    private List<SkipProfile> _profiles = new();
    private readonly HashSet<string> _autoDone = new();
    private SkipEvent? _lastEvent;

    public SkipManager(string? file)
    {
        _file = file;
        if (file != null && File.Exists(file))
        {
            try
            {
                _profiles = JsonSerializer.Deserialize<List<SkipProfile>>(File.ReadAllText(file), JsonOpts) ?? new();
            }
            catch
            {
                _profiles = new();
            }
        }
    }

    public IReadOnlyList<SkipProfile> Profiles
    {
        get { lock (_lock) return _profiles.ToList(); }
    }

    public SkipProfile? FindProfile(MediaSnapshot? m)
    {
        if (m == null) return null;
        string hay = m.MatchText.ToLowerInvariant();
        lock (_lock)
        {
            return _profiles
                .Where(p => !string.IsNullOrWhiteSpace(p.Match) && hay.Contains(p.Match.Trim().ToLowerInvariant()))
                .OrderByDescending(p => p.Match.Length)
                .FirstOrDefault();
        }
    }

    public SkipStatus GetStatus(MediaSnapshot? m, DateTime nowUtc)
    {
        var ev = _lastEvent != null && (nowUtc - _lastEvent.AtUtc).TotalSeconds < 15 ? _lastEvent : null;
        if (m == null) return new SkipStatus("", null, false, false, ev);
        var p = FindProfile(m);
        double pos = m.CurrentPosition(nowUtc);
        return new SkipStatus(p?.Name ?? TitleParser.GuessSeries(m.Title, m.Artist, m.Album), p,
            InIntro(p, pos), InCredits(p, m, pos), ev);
    }

    private static bool InIntro(SkipProfile? p, double pos) =>
        p?.IntroEnd is { } end && pos >= (p.IntroStart ?? 0) - 0.5 && pos < end - 1;

    private static bool InCredits(SkipProfile? p, MediaSnapshot m, double pos) =>
        p?.CreditsLength is { } len && len > 0 && m.Duration > 0 && pos >= m.Duration - len && pos < m.Duration - 1;

    /// <summary>Alle 0,5 s aufrufen: überspringt automatisch, wenn im Profil eingeschaltet.</summary>
    public async Task TickAsync(IMediaBackend backend, DateTime nowUtc)
    {
        var m = backend.Active;
        if (m == null || !m.IsPlaying) return;
        var p = FindProfile(m);
        if (p == null) return;
        double pos = m.CurrentPosition(nowUtc);
        string key = m.Id + "|" + m.Title + "|" + m.Artist;

        if (p.AutoSkipIntro && m.CanSeek && InIntro(p, pos) && MarkDone("intro|" + key))
        {
            if (await backend.SeekAsync(p.IntroEnd!.Value).ConfigureAwait(false))
                SetEvent("intro", "Intro automatisch übersprungen");
        }
        else if (p.AutoSkipCredits && InCredits(p, m, pos) && MarkDone("credits|" + key))
        {
            if (await DoCreditsAsync(backend, m, p).ConfigureAwait(false))
                SetEvent("credits", "Abspann automatisch übersprungen");
        }
    }

    private bool MarkDone(string key)
    {
        lock (_lock)
        {
            if (_autoDone.Count > 500) _autoDone.Clear();
            return _autoDone.Add(key);
        }
    }

    private void SetEvent(string type, string text) => _lastEvent = new SkipEvent(type, text, DateTime.UtcNow);

    /// <summary>"Intro überspringen": bekannter Bereich → ans Ende des Intros; sonst um die Intro-Länge bzw. Standard vorspulen.</summary>
    public async Task<(bool Ok, string Message, double? Target)> SkipIntroAsync(IMediaBackend backend, IKeyboard? keyboard, double keySeconds, double defaultSeconds, DateTime nowUtc)
    {
        var m = backend.Active;
        if (m == null) return (false, "Keine Wiedergabe gefunden", null);
        var p = FindProfile(m);
        double pos = m.CurrentPosition(nowUtc);
        double target;
        if (p != null && InIntro(p, pos)) target = p.IntroEnd!.Value;
        else if (p?.IntroLength is { } len) target = pos + len;
        else target = pos + Math.Clamp(defaultSeconds, 5, 600);
        if (m.Duration > 0) target = Math.Min(target, m.Duration - 1);

        if (m.CanSeek && await backend.SeekAsync(target).ConfigureAwait(false))
        {
            SetEvent("intro", "Intro übersprungen");
            return (true, "Intro übersprungen", target);
        }
        if (keyboard != null && keyboard.Send("right", (int)Math.Max(1, Math.Round((target - pos) / Math.Max(1, keySeconds)))))
            return (true, "Vorgespult (Pfeiltasten)", null);
        return (false, "Dieser Player lässt sich nicht spulen", null);
    }

    /// <summary>"Abspann überspringen": nächste Folge bzw. ans Ende.</summary>
    public async Task<(bool Ok, string Message)> SkipCreditsAsync(IMediaBackend backend, IKeyboard? keyboard)
    {
        var m = backend.Active;
        if (m == null) return (false, "Keine Wiedergabe gefunden");
        var p = FindProfile(m);
        if (await DoCreditsAsync(backend, m, p).ConfigureAwait(false))
        {
            SetEvent("credits", "Abspann übersprungen");
            return (true, "Abspann übersprungen");
        }
        if (keyboard != null && keyboard.Send("shift+n")) return (true, "Nächstes Video (Umschalt+N)");
        return (false, "Weder „Weiter“ noch Spulen wird von diesem Player unterstützt");
    }

    private static async Task<bool> DoCreditsAsync(IMediaBackend backend, MediaSnapshot m, SkipProfile? p)
    {
        bool preferEnd = p?.CreditsAction == "end";
        if (!preferEnd && m.CanNext && await backend.NextAsync().ConfigureAwait(false)) return true;
        if (m.CanSeek && m.Duration > 0 && await backend.SeekAsync(Math.Max(0, m.Duration - 0.5)).ConfigureAwait(false)) return true;
        if (preferEnd && m.CanNext && await backend.NextAsync().ConfigureAwait(false)) return true;
        return false;
    }

    /// <summary>Markiert Intro-Anfang/-Ende oder Abspann-Beginn an der aktuellen Position.</summary>
    public SkipProfile Mark(MediaSnapshot m, string what, double pos, string? name, string? match)
    {
        lock (_lock)
        {
            var p = FindProfile(m);
            if (p == null)
            {
                string series = string.IsNullOrWhiteSpace(name) ? TitleParser.GuessSeries(m.Title, m.Artist, m.Album) : name!.Trim();
                p = new SkipProfile { Name = series, Match = string.IsNullOrWhiteSpace(match) ? series : match!.Trim() };
                _profiles.Add(p);
            }
            pos = Math.Round(pos, 1);
            switch (what)
            {
                case "introStart":
                    p.IntroStart = pos;
                    if (p.IntroEnd is { } e && e <= pos) p.IntroEnd = null;
                    break;
                case "introEnd":
                    p.IntroEnd = pos;
                    if (p.IntroStart is { } s && s >= pos) p.IntroStart = null;
                    break;
                case "creditsStart":
                    if (m.Duration <= 0) throw new InvalidOperationException("Die Länge des Videos ist unbekannt.");
                    p.CreditsLength = Math.Round(Math.Max(1, m.Duration - pos), 1);
                    break;
                default:
                    throw new ArgumentException("Unbekannte Markierung: " + what);
            }
            Save();
            return p;
        }
    }

    public SkipProfile Upsert(SkipProfile incoming)
    {
        lock (_lock)
        {
            var existing = _profiles.FirstOrDefault(p => p.Id == incoming.Id);
            if (string.IsNullOrWhiteSpace(incoming.Match)) incoming.Match = incoming.Name;
            if (string.IsNullOrWhiteSpace(incoming.Name)) incoming.Name = incoming.Match;
            if (incoming.CreditsAction != "end") incoming.CreditsAction = "next";
            if (existing != null) _profiles[_profiles.IndexOf(existing)] = incoming;
            else _profiles.Add(incoming);
            Save();
            return incoming;
        }
    }

    public bool Delete(string id)
    {
        lock (_lock)
        {
            int n = _profiles.RemoveAll(p => p.Id == id);
            if (n > 0) Save();
            return n > 0;
        }
    }

    private void Save()
    {
        if (_file == null) return;
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(_file)!);
            File.WriteAllText(_file, JsonSerializer.Serialize(_profiles, JsonOpts));
        }
        catch
        {
            // Speichern ist nicht kritisch
        }
    }
}
