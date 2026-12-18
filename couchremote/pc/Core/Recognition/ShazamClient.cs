using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Encodings.Web;
using System.Text.Json.Nodes;

namespace CouchRemote.Core.Recognition;

public sealed class RecognizedSong
{
    public string Title { get; set; } = "";
    public string Artist { get; set; } = "";
    public string? Album { get; set; }
    public string? Year { get; set; }
    public string? Genre { get; set; }
    public string? Label { get; set; }
    public string? CoverUrl { get; set; }
    public string? ShazamUrl { get; set; }
    public string? AppleMusicUrl { get; set; }
    public string? SpotifyUrl { get; set; }
    public string? DeezerUrl { get; set; }
    public string? YouTubeUrl { get; set; }
    public double? OffsetSeconds { get; set; }
    public string Source { get; set; } = "Shazam";
}

/// <summary>
/// Fragt den (inoffiziellen) Erkennungsdienst von Shazam ab – so wie die App bzw. SongRec und shazamio.
/// </summary>
public sealed class ShazamClient
{
    private static readonly string[] UserAgents =
    {
        "Dalvik/2.1.0 (Linux; U; Android 5.0.2; VS980 4G Build/LRX22G)",
        "Dalvik/2.1.0 (Linux; U; Android 5.1.1; SM-P905V Build/LMY47X)",
        "Dalvik/2.1.0 (Linux; U; Android 6.0.1; SM-G920F Build/MMB29K)",
        "Dalvik/2.1.0 (Linux; U; Android 7.0; SM-G930F Build/NRD90M)",
        "Dalvik/2.1.0 (Linux; U; Android 8.0.0; SM-G950F Build/R16NW)",
    };

    private readonly HttpClient _http;
    public string BaseUrl { get; set; } = "https://amp.shazam.com";

    public ShazamClient(HttpClient http) => _http = http;

    public async Task<RecognizedSong?> RecognizeAsync(ShazamSignature sig, CancellationToken ct)
    {
        string url = $"{BaseUrl}/discovery/v5/en-US/DE/iphone/-/tag/{Guid.NewGuid().ToString().ToUpperInvariant()}/{Guid.NewGuid().ToString().ToUpperInvariant()}" +
                     "?sync=true&webv3=true&sampling=true&connected=&shazamapiversion=v3&sharehub=true&hubv5minorversion=v5.1&hidelb=true&video=v3";
        long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var body = new JsonObject
        {
            ["timezone"] = "Europe/Berlin",
            ["signature"] = new JsonObject { ["uri"] = sig.ToUri(), ["samplems"] = sig.SampleMs },
            ["timestamp"] = now,
            ["context"] = new JsonObject(),
            ["geolocation"] = new JsonObject(),
        };
        using var req = new HttpRequestMessage(HttpMethod.Post, url)
        {
            Content = new StringContent(body.ToJsonString(new JsonSerializerOptions { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping }), Encoding.UTF8, "application/json"),
        };
        req.Headers.TryAddWithoutValidation("X-Shazam-Platform", "IPHONE");
        req.Headers.TryAddWithoutValidation("X-Shazam-AppVersion", "14.1.0");
        req.Headers.TryAddWithoutValidation("Accept", "*/*");
        req.Headers.TryAddWithoutValidation("Accept-Language", "en-US");
        req.Headers.TryAddWithoutValidation("User-Agent", UserAgents[Random.Shared.Next(UserAgents.Length)]);
        using var resp = await _http.SendAsync(req, ct).ConfigureAwait(false);
        string text = await resp.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
        if (!resp.IsSuccessStatusCode)
            throw new HttpRequestException($"Shazam antwortet mit {(int)resp.StatusCode}");
        return Parse(text);
    }

    /// <summary>Liest die Antwort von Shazam; null = kein Treffer.</summary>
    public static RecognizedSong? Parse(string json)
    {
        var root = JsonNode.Parse(json) as JsonObject;
        var track = root?["track"] as JsonObject;
        if (track == null) return null;
        var song = new RecognizedSong
        {
            Title = Str(track["title"]) ?? "",
            Artist = Str(track["subtitle"]) ?? "",
            CoverUrl = Str(track["images"]?["coverarthq"]) ?? Str(track["images"]?["coverart"]),
            ShazamUrl = Str(track["url"]) ?? Str(track["share"]?["href"]),
            Genre = Str(track["genres"]?["primary"]),
            Source = "Shazam",
        };
        if (root!["matches"] is JsonArray matches && matches.Count > 0)
        {
            if (matches[0]?["offset"] is JsonValue off && off.TryGetValue(out double o)) song.OffsetSeconds = o;
        }
        if (track["sections"] is JsonArray sections)
        {
            foreach (var section in sections)
            {
                if (Str(section?["type"]) != "SONG" || section?["metadata"] is not JsonArray meta) continue;
                foreach (var m in meta)
                {
                    string? title = Str(m?["title"]);
                    string? text = Str(m?["text"]);
                    if (text == null) continue;
                    switch (title)
                    {
                        case "Album": song.Album ??= text; break;
                        case "Label": song.Label ??= text; break;
                        case "Released": song.Year ??= text; break;
                    }
                }
            }
        }
        // Alle Links aus "hub" einsammeln (Apple Music, Spotify, Deezer, YouTube Music …)
        foreach (var uri in CollectUris(track["hub"]))
        {
            if (song.AppleMusicUrl == null && uri.Contains("music.apple.com", StringComparison.OrdinalIgnoreCase)) song.AppleMusicUrl = uri;
            else if (song.SpotifyUrl == null && (uri.StartsWith("spotify:", StringComparison.OrdinalIgnoreCase) || uri.Contains("open.spotify.com", StringComparison.OrdinalIgnoreCase))) song.SpotifyUrl = uri;
            else if (song.DeezerUrl == null && uri.Contains("deezer", StringComparison.OrdinalIgnoreCase)) song.DeezerUrl = uri;
            else if (song.YouTubeUrl == null && uri.Contains("youtube", StringComparison.OrdinalIgnoreCase) && uri.StartsWith("http", StringComparison.OrdinalIgnoreCase)) song.YouTubeUrl = uri;
        }
        if (string.IsNullOrWhiteSpace(song.Title)) return null;
        return song;
    }

    private static IEnumerable<string> CollectUris(JsonNode? node)
    {
        if (node is JsonObject obj)
        {
            foreach (var (key, value) in obj)
            {
                if ((key == "uri" || key == "href") && Str(value) is { } s) yield return s;
                foreach (var u in CollectUris(value)) yield return u;
            }
        }
        else if (node is JsonArray arr)
        {
            foreach (var item in arr)
                foreach (var u in CollectUris(item)) yield return u;
        }
    }

    internal static string? Str(JsonNode? n)
    {
        if (n is JsonValue v && v.TryGetValue(out string? s) && !string.IsNullOrWhiteSpace(s)) return s;
        return null;
    }
}

/// <summary>Optionaler zweiter Dienst: AudD (offizielle API, braucht einen eigenen Schlüssel).</summary>
public sealed class AuddClient
{
    private readonly HttpClient _http;
    private readonly string _token;

    public AuddClient(HttpClient http, string token)
    {
        _http = http;
        _token = token;
    }

    public async Task<RecognizedSong?> RecognizeAsync(byte[] wav, CancellationToken ct)
    {
        using var form = new MultipartFormDataContent();
        form.Add(new StringContent(_token), "api_token");
        form.Add(new StringContent("apple_music,spotify"), "return");
        var file = new ByteArrayContent(wav);
        file.Headers.ContentType = new MediaTypeHeaderValue("audio/wav");
        form.Add(file, "file", "clip.wav");
        using var resp = await _http.PostAsync("https://api.audd.io/", form, ct).ConfigureAwait(false);
        string text = await resp.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
        var root = JsonNode.Parse(text);
        if (ShazamClient.Str(root?["status"]) != "success")
            throw new HttpRequestException("AudD: " + (ShazamClient.Str(root?["error"]?["error_message"]) ?? "Fehler"));
        var r = root?["result"] as JsonObject;
        if (r == null) return null;
        return new RecognizedSong
        {
            Title = ShazamClient.Str(r["title"]) ?? "",
            Artist = ShazamClient.Str(r["artist"]) ?? "",
            Album = ShazamClient.Str(r["album"]),
            Year = ShazamClient.Str(r["release_date"]),
            Label = ShazamClient.Str(r["label"]),
            CoverUrl = ShazamClient.Str(r["spotify"]?["album"]?["images"]?[0]?["url"]) ?? ShazamClient.Str(r["apple_music"]?["artwork"]?["url"])?.Replace("{w}", "600").Replace("{h}", "600"),
            AppleMusicUrl = ShazamClient.Str(r["apple_music"]?["url"]),
            SpotifyUrl = ShazamClient.Str(r["spotify"]?["external_urls"]?["spotify"]),
            ShazamUrl = ShazamClient.Str(r["song_link"]),
            Source = "AudD",
        };
    }
}
