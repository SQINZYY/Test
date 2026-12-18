using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using CouchRemote.Core.Media;
using CouchRemote.Core.Net;
using CouchRemote.Core.Recognition;
using CouchRemote.Core.Skip;

namespace CouchRemote.Core;

/// <summary>
/// Herzstück des PC-Programms: HTTP-Schnittstelle für die App, Suche im WLAN,
/// regelmäßiges Abfragen der Wiedergabe und automatisches Überspringen.
/// </summary>
public sealed class RemoteHost : IDisposable
{
    public const string Version = "1.0.1";

    private static readonly JsonSerializerOptions JsonOpts = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
    private readonly AppConfig _cfg;
    private readonly IMediaBackend _media;
    private readonly IVolumeControl? _volume;
    private readonly IKeyboard? _keyboard;
    private readonly RecognitionService? _recognition;
    private readonly SkipManager _skip;
    private readonly Action<string> _log;
    private readonly Func<DateTime> _clock;
    private MiniHttpServer? _http;
    private DiscoveryResponder? _discovery;
    private readonly CancellationTokenSource _cts = new();
    private readonly Queue<DateTime> _pinFailures = new();
    private DateTime _blockedUntil = DateTime.MinValue;
    private readonly Dictionary<string, DateTime> _clients = new();
    private RecognitionResult? _lastRecognition;

    public int HttpPort => _http?.Port ?? _cfg.Port;
    public int DiscoveryPort => _discovery?.Port ?? _cfg.DiscoveryPort;

    /// <summary>Wird aufgerufen, wenn sich ein Handy zum ersten Mal (oder nach längerer Pause) meldet.</summary>
    public event Action<string>? ClientConnected;

    public RemoteHost(AppConfig cfg, IMediaBackend media, IVolumeControl? volume, IKeyboard? keyboard,
        RecognitionService? recognition, SkipManager skip, Action<string>? log = null, Func<DateTime>? clock = null)
    {
        _cfg = cfg;
        _media = media;
        _volume = volume;
        _keyboard = keyboard;
        _recognition = recognition;
        _skip = skip;
        _log = log ?? (_ => { });
        _clock = clock ?? (() => DateTime.UtcNow);
    }

    public void Start(bool withDiscovery = true)
    {
        _http = new MiniHttpServer(IPAddress.Any, _cfg.Port, HandleAsync);
        _http.Start();
        if (withDiscovery)
        {
            try
            {
                _discovery = new DiscoveryResponder(_cfg.DiscoveryPort,
                    () => DiscoveryResponder.BuildPayload(_cfg.DisplayName, HttpPort, Version, _cfg.Id));
                _discovery.Start();
            }
            catch (Exception e)
            {
                _log("Automatische Suche nicht verfügbar (UDP " + _cfg.DiscoveryPort + "): " + e.Message);
            }
        }
        _ = PollLoopAsync();
    }

    private async Task PollLoopAsync()
    {
        DateTime lastError = DateTime.MinValue;
        while (!_cts.IsCancellationRequested)
        {
            try
            {
                await _media.RefreshAsync().ConfigureAwait(false);
                await _skip.TickAsync(_media, _clock()).ConfigureAwait(false);
            }
            catch (Exception e)
            {
                if ((DateTime.UtcNow - lastError).TotalSeconds > 30)
                {
                    _log("Fehler beim Abfragen der Wiedergabe: " + e.Message);
                    lastError = DateTime.UtcNow;
                }
            }
            try
            {
                await Task.Delay(500, _cts.Token).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                return;
            }
        }
    }

    // ---------------------------------------------------------------- HTTP

    public async Task<HttpResponse> HandleAsync(HttpRequest r)
    {
        if (r.Method == "OPTIONS") return new HttpResponse { Status = 204 };
        string path = r.Path.TrimEnd('/');
        if (path is "" or "/") return HttpResponse.Json(Hello().ToJsonString());
        if (path == "/api/hello") return HttpResponse.Json(Hello().ToJsonString());

        var auth = CheckPin(r);
        if (auth != null) return auth;
        NoteClient(r);

        try
        {
            switch (r.Method, path)
            {
                case ("GET", "/api/state"):
                    return HttpResponse.Json(BuildState().ToJsonString());
                case ("GET", "/api/thumb"):
                    {
                        var t = _media.GetThumbnail(r.Query.GetValueOrDefault("id") ?? "");
                        if (t == null) return HttpResponse.Json("{\"ok\":false}", 404);
                        var resp = HttpResponse.Bytes(t.Value.Data, t.Value.Mime);
                        resp.Headers["Cache-Control"] = "max-age=86400";
                        return resp;
                    }
                case ("POST", "/api/control"):
                    return HttpResponse.Json((await ControlAsync(ParseBody(r)).ConfigureAwait(false)).ToJsonString());
                case ("POST", "/api/skip"):
                    return HttpResponse.Json((await SkipAsync(ParseBody(r)).ConfigureAwait(false)).ToJsonString());
                case ("GET", "/api/profiles"):
                    return HttpResponse.Json(new JsonObject { ["ok"] = true, ["profiles"] = ProfilesJson() }.ToJsonString());
                case ("POST", "/api/profiles/mark"):
                    return HttpResponse.Json(Mark(ParseBody(r)).ToJsonString());
                case ("POST", "/api/profiles/save"):
                    {
                        var body = ParseBody(r);
                        var p = (body["profile"] ?? body).Deserialize<SkipProfile>(JsonOpts) ?? throw new ArgumentException("Profil fehlt");
                        var saved = _skip.Upsert(p);
                        return HttpResponse.Json(new JsonObject { ["ok"] = true, ["profile"] = ProfileJson(saved) }.ToJsonString());
                    }
                case ("POST", "/api/profiles/delete"):
                    {
                        string id = Str(ParseBody(r)["id"]) ?? "";
                        return HttpResponse.Json(new JsonObject { ["ok"] = _skip.Delete(id) }.ToJsonString());
                    }
                case ("POST", "/api/recognize"):
                    return HttpResponse.Json((await RecognizeAsync().ConfigureAwait(false)).ToJsonString());
                default:
                    return HttpResponse.Json("{\"ok\":false,\"error\":\"Unbekannte Adresse\"}", 404);
            }
        }
        catch (Exception e) when (e is ArgumentException or InvalidOperationException or JsonException or FormatException)
        {
            return HttpResponse.Json(new JsonObject { ["ok"] = false, ["error"] = e.Message }.ToJsonString(), 400);
        }
    }

    private JsonObject Hello() => new()
    {
        ["app"] = "CouchRemote",
        ["name"] = _cfg.DisplayName,
        ["version"] = Version,
        ["id"] = _cfg.Id,
        ["pinRequired"] = _cfg.RequirePin,
    };

    private HttpResponse? CheckPin(HttpRequest r)
    {
        if (!_cfg.RequirePin) return null;
        var now = DateTime.UtcNow;
        lock (_pinFailures)
        {
            if (now < _blockedUntil)
                return HttpResponse.Json("{\"ok\":false,\"error\":\"blocked\",\"retryAfter\":" + (int)Math.Ceiling((_blockedUntil - now).TotalSeconds) + "}", 429);
        }
        string? pin = r.Header("X-Pin") ?? r.Query.GetValueOrDefault("pin");
        if (pin != null && FixedEquals(pin.Trim(), _cfg.Pin)) return null;
        if (pin == null) return HttpResponse.Json("{\"ok\":false,\"error\":\"pin\"}", 401);
        lock (_pinFailures)
        {
            _pinFailures.Enqueue(now);
            while (_pinFailures.Count > 0 && (now - _pinFailures.Peek()).TotalSeconds > 60) _pinFailures.Dequeue();
            if (_pinFailures.Count >= 5)
            {
                _blockedUntil = now.AddSeconds(60);
                _pinFailures.Clear();
                _log("Zu viele falsche PINs – eine Minute gesperrt (" + r.Remote?.Address + ")");
            }
        }
        return HttpResponse.Json("{\"ok\":false,\"error\":\"pin\"}", 401);
    }

    private static bool FixedEquals(string a, string b)
    {
        if (a.Length != b.Length) return false;
        int diff = 0;
        for (int i = 0; i < a.Length; i++) diff |= a[i] ^ b[i];
        return diff == 0;
    }

    private void NoteClient(HttpRequest r)
    {
        string ip = r.Remote?.Address.ToString() ?? "?";
        if (ip.StartsWith("::ffff:")) ip = ip[7..];
        bool isNew;
        lock (_clients)
        {
            isNew = !_clients.TryGetValue(ip, out var last) || (DateTime.UtcNow - last).TotalMinutes > 10;
            _clients[ip] = DateTime.UtcNow;
        }
        if (isNew) ClientConnected?.Invoke(ip);
    }

    private static JsonObject ParseBody(HttpRequest r)
    {
        if (r.Body.Length == 0) return new JsonObject();
        return JsonNode.Parse(r.BodyText) as JsonObject ?? new JsonObject();
    }

    private static string? Str(JsonNode? n) => n is JsonValue v && v.TryGetValue(out string? s) ? s : null;

    private static double? Num(JsonNode? n)
    {
        if (n is not JsonValue v) return null;
        if (v.TryGetValue(out double d)) return d;
        if (v.TryGetValue(out string? s) && double.TryParse(s, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out d)) return d;
        return null;
    }

    private static bool? Bool(JsonNode? n) => n is JsonValue v && v.TryGetValue(out bool b) ? b : null;

    // ---------------------------------------------------------------- Zustand

    public JsonObject BuildState()
    {
        var now = _clock();
        var m = _media.Active;
        var state = new JsonObject
        {
            ["ok"] = true,
            ["name"] = _cfg.DisplayName,
            ["version"] = Version,
            ["serverTime"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            ["keySeekSeconds"] = _cfg.KeySeekSeconds,
            ["selected"] = _media.SelectedId,
        };
        if (m != null)
        {
            state["media"] = new JsonObject
            {
                ["id"] = m.Id,
                ["app"] = m.App,
                ["title"] = m.Title,
                ["artist"] = m.Artist,
                ["album"] = m.Album,
                ["type"] = m.Type,
                ["status"] = m.Status,
                ["position"] = Math.Round(m.CurrentPosition(now), 2),
                ["duration"] = Math.Round(m.Duration, 2),
                ["rate"] = m.Rate,
                ["canSeek"] = m.CanSeek,
                ["canPlay"] = m.CanPlay,
                ["canPause"] = m.CanPause,
                ["canNext"] = m.CanNext,
                ["canPrev"] = m.CanPrevious,
                ["thumb"] = m.ThumbId,
            };
        }
        else
        {
            state["media"] = null;
        }
        var sessions = new JsonArray();
        foreach (var s in _media.Sessions)
            sessions.Add(new JsonObject { ["id"] = s.Id, ["app"] = s.App, ["title"] = s.Title, ["status"] = s.Status, ["active"] = m != null && s.Id == m.Id });
        state["sessions"] = sessions;

        var vol = SafeVolume();
        state["volume"] = vol == null ? null : new JsonObject { ["level"] = Math.Round(vol.Level, 3), ["muted"] = vol.Muted };

        var skip = _skip.GetStatus(m, now);
        state["skip"] = new JsonObject
        {
            ["series"] = skip.Series,
            ["profile"] = skip.Profile == null ? null : ProfileJson(skip.Profile),
            ["inIntro"] = skip.InIntro,
            ["inCredits"] = skip.InCredits,
            ["event"] = skip.LastEvent == null ? null : new JsonObject
            {
                ["type"] = skip.LastEvent.Type,
                ["text"] = skip.LastEvent.Text,
                ["at"] = new DateTimeOffset(skip.LastEvent.AtUtc).ToUnixTimeMilliseconds(),
            },
        };
        state["recognizing"] = _recognition?.IsRunning ?? false;
        state["level"] = Math.Round(_recognition?.CurrentLevel ?? 0, 2);
        state["recognitionAvailable"] = _recognition != null;
        return state;
    }

    private VolumeState? SafeVolume()
    {
        try
        {
            return _volume?.Get();
        }
        catch
        {
            return null;
        }
    }

    private static JsonObject ProfileJson(SkipProfile p) => new()
    {
        ["id"] = p.Id,
        ["name"] = p.Name,
        ["match"] = p.Match,
        ["introStart"] = p.IntroStart,
        ["introEnd"] = p.IntroEnd,
        ["creditsLength"] = p.CreditsLength,
        ["autoSkipIntro"] = p.AutoSkipIntro,
        ["autoSkipCredits"] = p.AutoSkipCredits,
        ["creditsAction"] = p.CreditsAction,
    };

    private JsonArray ProfilesJson()
    {
        var arr = new JsonArray();
        foreach (var p in _skip.Profiles.OrderBy(p => p.Name, StringComparer.CurrentCultureIgnoreCase)) arr.Add(ProfileJson(p));
        return arr;
    }

    // ---------------------------------------------------------------- Steuerung

    private async Task<JsonObject> ControlAsync(JsonObject body)
    {
        string action = Str(body["action"]) ?? throw new ArgumentException("action fehlt");
        var m = _media.Active;
        bool ok;
        string? via = null;
        switch (action)
        {
            case "play":
                ok = m != null && await _media.PlayAsync().ConfigureAwait(false);
                if (!ok && Key("media_playpause")) { ok = true; via = "keys"; }
                break;
            case "pause":
                ok = m != null && await _media.PauseAsync().ConfigureAwait(false);
                if (!ok && Key("media_playpause")) { ok = true; via = "keys"; }
                break;
            case "toggle":
                ok = m != null && await _media.TogglePlayPauseAsync().ConfigureAwait(false);
                if (!ok && Key("media_playpause")) { ok = true; via = "keys"; }
                break;
            case "stop":
                ok = m != null && await _media.StopAsync().ConfigureAwait(false);
                if (!ok && Key("media_stop")) { ok = true; via = "keys"; }
                break;
            case "next":
                ok = m != null && await _media.NextAsync().ConfigureAwait(false);
                if (!ok && Key("media_next")) { ok = true; via = "keys"; }
                break;
            case "previous":
                ok = m != null && await _media.PreviousAsync().ConfigureAwait(false);
                if (!ok && Key("media_prev")) { ok = true; via = "keys"; }
                break;
            case "seek":
                {
                    double target = Num(body["position"]) ?? throw new ArgumentException("position fehlt");
                    ok = m != null && m.CanSeek && await _media.SeekAsync(Clamp(target, m)).ConfigureAwait(false);
                    if (!ok && m != null)
                    {
                        double delta = target - m.CurrentPosition(_clock());
                        ok = SeekWithKeys(delta);
                        if (ok) via = "keys";
                    }
                    break;
                }
            case "seekBy":
                {
                    double delta = Num(body["seconds"]) ?? throw new ArgumentException("seconds fehlt");
                    ok = false;
                    if (m != null && m.CanSeek)
                        ok = await _media.SeekAsync(Clamp(m.CurrentPosition(_clock()) + delta, m)).ConfigureAwait(false);
                    if (!ok)
                    {
                        ok = SeekWithKeys(delta);
                        if (ok) via = "keys";
                    }
                    break;
                }
            case "rate":
                ok = m != null && await _media.SetRateAsync(Math.Clamp(Num(body["rate"]) ?? 1, 0.25, 4)).ConfigureAwait(false);
                break;
            case "select":
                {
                    string? id = Str(body["id"]);
                    _media.SelectedId = string.IsNullOrEmpty(id) ? null : id;
                    await _media.RefreshAsync().ConfigureAwait(false);
                    ok = true;
                    break;
                }
            case "key":
                {
                    string key = Str(body["key"]) ?? throw new ArgumentException("key fehlt");
                    int times = (int)Math.Clamp(Num(body["times"]) ?? 1, 1, 60);
                    ok = Key(key, times);
                    via = "keys";
                    break;
                }
            case "volume":
                ok = _volume != null && _volume.SetLevel(Math.Clamp(Num(body["level"]) ?? 0, 0, 1));
                break;
            case "volumeBy":
                {
                    var v = SafeVolume();
                    ok = v != null && _volume!.SetLevel(Math.Clamp(v.Level + (Num(body["delta"]) ?? 0), 0, 1));
                    if (ok && v!.Muted && (Num(body["delta"]) ?? 0) > 0) _volume!.SetMuted(false);
                    break;
                }
            case "mute":
                {
                    var v = SafeVolume();
                    bool target = Bool(body["muted"]) ?? !(v?.Muted ?? false);
                    ok = _volume != null && _volume.SetMuted(target);
                    break;
                }
            default:
                throw new ArgumentException("Unbekannte Aktion: " + action);
        }
        if (ok && via == null)
        {
            // Kurz warten, damit der Player den neuen Zustand meldet
            await Task.Delay(120).ConfigureAwait(false);
            try { await _media.RefreshAsync().ConfigureAwait(false); } catch { }
        }
        var result = new JsonObject { ["ok"] = ok, ["state"] = BuildState() };
        if (via != null) result["via"] = via;
        if (!ok) result["error"] = m == null ? "Am PC läuft gerade nichts, das sich steuern lässt." : "Der Player hat den Befehl abgelehnt.";
        return result;
    }

    private static double Clamp(double target, MediaSnapshot m)
    {
        target = Math.Max(0, target);
        if (m.Duration > 0) target = Math.Min(target, Math.Max(0, m.Duration - 0.5));
        return target;
    }

    private bool Key(string key, int times = 1)
    {
        try
        {
            return _keyboard?.Send(key, times) ?? false;
        }
        catch
        {
            return false;
        }
    }

    private bool SeekWithKeys(double delta)
    {
        if (Math.Abs(delta) < 0.5) return true;
        int times = (int)Math.Clamp(Math.Round(Math.Abs(delta) / Math.Max(1, _cfg.KeySeekSeconds)), 1, 60);
        return Key(delta > 0 ? "right" : "left", times);
    }

    private async Task<JsonObject> SkipAsync(JsonObject body)
    {
        string what = Str(body["what"]) ?? "intro";
        if (what == "credits")
        {
            var (ok, msg) = await _skip.SkipCreditsAsync(_media, _keyboard).ConfigureAwait(false);
            await RefreshQuietly().ConfigureAwait(false);
            return new JsonObject { ["ok"] = ok, ["message"] = msg, ["state"] = BuildState() };
        }
        double def = Num(body["defaultSeconds"]) ?? 85;
        var r = await _skip.SkipIntroAsync(_media, _keyboard, _cfg.KeySeekSeconds, def, _clock()).ConfigureAwait(false);
        await RefreshQuietly().ConfigureAwait(false);
        return new JsonObject { ["ok"] = r.Ok, ["message"] = r.Message, ["target"] = r.Target, ["state"] = BuildState() };
    }

    private async Task RefreshQuietly()
    {
        await Task.Delay(120).ConfigureAwait(false);
        try { await _media.RefreshAsync().ConfigureAwait(false); } catch { }
    }

    private JsonObject Mark(JsonObject body)
    {
        var m = _media.Active ?? throw new InvalidOperationException("Am PC läuft gerade nichts.");
        string what = Str(body["what"]) ?? throw new ArgumentException("what fehlt");
        double pos = Num(body["position"]) ?? m.CurrentPosition(_clock());
        var p = _skip.Mark(m, what, pos, Str(body["name"]), Str(body["match"]));
        return new JsonObject { ["ok"] = true, ["profile"] = ProfileJson(p), ["state"] = BuildState() };
    }

    private async Task<JsonObject> RecognizeAsync()
    {
        if (_recognition == null)
            return new JsonObject { ["ok"] = false, ["error"] = "Die Song-Erkennung ist auf diesem PC nicht verfügbar." };
        _log("Song-Erkennung gestartet …");
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(_cts.Token);
        timeout.CancelAfter(TimeSpan.FromSeconds(30));
        RecognitionResult result;
        try
        {
            result = await _recognition.RecognizeAsync(timeout.Token).ConfigureAwait(false);
        }
        catch (OperationCanceledException)
        {
            result = new RecognitionResult(false, null, "Zeitüberschreitung bei der Erkennung.", 0);
        }
        _lastRecognition = result;
        if (result.Ok && result.Song != null)
            _log($"Erkannt: {result.Song.Artist} – {result.Song.Title}" + (result.Device != null ? $" (Ton von: {result.Device})" : ""));
        else
            _log("Nicht erkannt: " + result.Error);
        var json = new JsonObject
        {
            ["ok"] = result.Ok,
            ["error"] = result.Error,
            ["seconds"] = Math.Round(result.SecondsListened, 1),
            ["device"] = result.Device,
        };
        if (result.Song != null) json["song"] = JsonSerializer.SerializeToNode(result.Song, JsonOpts);
        return json;
    }

    public void Dispose()
    {
        _cts.Cancel();
        _http?.Dispose();
        _discovery?.Dispose();
    }
}
