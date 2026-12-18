using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json.Nodes;
using CouchRemote.Core;
using CouchRemote.Core.Audio;
using CouchRemote.Core.Media;
using CouchRemote.Core.Net;
using CouchRemote.Core.Recognition;
using CouchRemote.Core.Skip;
using CouchRemote.DevHost;
using Xunit;

namespace CouchRemote.Tests;

public class SignatureTests
{
    private static short[] ToneBursts(double hz, double seconds)
    {
        var s = new short[(int)(16000 * seconds)];
        for (int i = 0; i < s.Length; i++)
        {
            double t = i / 16000.0;
            double env = Math.Exp(-(t % 0.5) * 8); // angeschlagene Töne, zwei pro Sekunde
            s[i] = (short)(env * 12000 * Math.Sin(2 * Math.PI * hz * t));
        }
        return s;
    }

    [Fact]
    public void EncodeDecodeRoundTrip()
    {
        var sig = SignatureGenerator.Generate(ToneBursts(1000, 6));
        Assert.True(sig.PeakCount > 0);
        var bytes = sig.Encode();
        var back = ShazamSignature.Decode(bytes);
        Assert.Equal(sig.NumberSamples, back.NumberSamples);
        Assert.Equal(sig.PeakCount, back.PeakCount);
        Assert.Equal(bytes, back.Encode());
        Assert.StartsWith(ShazamSignature.UriPrefix, sig.ToUri());
        Assert.Equal(6000, sig.SampleMs);
    }

    [Fact]
    public void ToneLandsInRightBandAndBin()
    {
        var sig = SignatureGenerator.Generate(ToneBursts(1000, 6));
        // 1000 Hz liegt im Band 520–1450 Hz (Index 1); Bin = Hz / (16000/2/1024/64)
        Assert.True(sig.Bands.ContainsKey(1));
        foreach (var p in sig.Bands[1])
        {
            double hz = p.CorrectedPeakFrequencyBin * (16000.0 / 2 / 1024 / 64);
            Assert.InRange(hz, 980, 1020);
        }
    }

    [Fact]
    public void HeaderFieldsMatchFormat()
    {
        var bytes = SignatureGenerator.Generate(ToneBursts(700, 3)).Encode();
        Assert.Equal(0xcafe2580u, BitConverter.ToUInt32(bytes, 0));
        Assert.Equal(0x94119c00u, BitConverter.ToUInt32(bytes, 12));
        Assert.Equal(3u << 27, BitConverter.ToUInt32(bytes, 28));
        Assert.Equal((uint)(48000 + 3840), BitConverter.ToUInt32(bytes, 40));
        Assert.Equal((15u << 19) + 0x40000u, BitConverter.ToUInt32(bytes, 44));
        Assert.Equal((uint)bytes.Length - 48, BitConverter.ToUInt32(bytes, 8));
        Assert.Equal(Crc32.Compute(bytes.AsSpan(8)), BitConverter.ToUInt32(bytes, 4));
    }

    [Fact]
    public void Crc32MatchesZlib()
    {
        Assert.Equal(0xCBF43926u, Crc32.Compute("123456789"u8));
    }
}

public class AudioTests
{
    [Fact]
    public void ResamplerKeepsFrequencyAndLevel()
    {
        int inRate = 48000;
        var input = new float[inRate * 2];
        for (int i = 0; i < input.Length; i++) input[i] = 0.5f * MathF.Sin(2 * MathF.PI * 1000 * i / inRate);
        var outp = StreamingResampler.ResampleAll(input, inRate, 16000);
        Assert.InRange(outp.Length, 31990, 32010);
        int crossings = 0;
        for (int i = 1000; i < 31000; i++) if (outp[i - 1] < 0 && outp[i] >= 0) crossings++;
        Assert.InRange(crossings, 1870, 1880); // 1000 Hz über 1,875 s
        Assert.InRange(AudioUtil.Peak(outp.AsSpan(1000, 30000)), 0.47f, 0.53f);
    }

    [Fact]
    public void ResamplerStreamingEqualsBlock()
    {
        var input = new float[44100];
        var rng = new Random(3);
        for (int i = 0; i < input.Length; i++) input[i] = (float)(rng.NextDouble() * 2 - 1) * 0.3f;
        var r = new StreamingResampler(44100, 16000);
        var parts = new List<float>();
        for (int off = 0; off < input.Length; off += 441) parts.AddRange(r.Process(input.AsSpan(off, Math.Min(441, input.Length - off))));
        var block = new StreamingResampler(44100, 16000).Process(input);
        Assert.Equal(block.Length, parts.Count);
        for (int i = 0; i < block.Length; i++) Assert.Equal(block[i], parts[i], 5);
    }

    [Fact]
    public void QuietAudioIsNormalized()
    {
        var quiet = Enumerable.Range(0, 1000).Select(i => 0.01f * MathF.Sin(i * 0.1f)).ToArray();
        var pcm = AudioUtil.ToPcm16Normalized(quiet);
        Assert.InRange(pcm.Max(), 9000, 9900); // 30-fach begrenzt → 0,3
    }

    [Fact]
    public void WavRoundTrip()
    {
        var pcm = Enumerable.Range(0, 32000).Select(i => (short)(8000 * Math.Sin(i * 0.05))).ToArray();
        var wav = AudioUtil.ToWav(pcm, 16000);
        var back = WavReader.ReadAs16kMono(wav);
        Assert.Equal(32000, back.Length);
        Assert.Equal(pcm[100] / 32768f, back[100], 4);
    }
}

public class TitleParserTests
{
    [Theory]
    [InlineData("Nachtschicht S02E05 – Der Anruf", "", "", "Nachtschicht")]
    [InlineData("Breaking Bad: Staffel 2, Folge 3 | Netflix", "", "", "Breaking Bad")]
    [InlineData("Dark - Episode 4 - YouTube", "", "", "Dark")]
    [InlineData("One Piece Folge 1071", "Crunchyroll", "", "One Piece")]
    [InlineData("S1:E3 Pilot", "Netflix", "Stranger Things", "Stranger Things")]
    [InlineData("Mein Lieblingsvideo", "Kanal", "", "Mein Lieblingsvideo")]
    [InlineData("The Office 3x07 The Merger", "", "", "The Office")]
    public void GuessesSeries(string title, string artist, string album, string expected)
    {
        Assert.Equal(expected, TitleParser.GuessSeries(title, artist, album));
    }

    [Fact]
    public void AppNamesAreReadable()
    {
        Assert.Equal("Google Chrome", AppNames.FromAppId("chrome.exe"));
        Assert.Equal("Spotify", AppNames.FromAppId("Spotify.exe"));
        Assert.Equal("Firefox", AppNames.FromAppId("308046B0AF4A39CB"));
        Assert.Equal("Media Player", AppNames.FromAppId("Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic"));
        Assert.Equal("Mpv", AppNames.FromAppId(@"C:\Tools\mpv.exe"));
    }
}

public class SkipTests
{
    [Fact]
    public async Task MarkAndSkipIntro()
    {
        var media = new FakeMediaBackend();
        var skip = new SkipManager(null);
        var m = media.Active!;
        var p = skip.Mark(m, "introStart", 60, null, null);
        Assert.Equal("Nachtschicht", p.Name);
        p = skip.Mark(m, "introEnd", 140, null, null);
        Assert.Equal(60, p.IntroStart);
        Assert.Equal(140, p.IntroEnd);
        Assert.Equal(80, p.IntroLength);

        // Mitten im Intro → ans Intro-Ende
        await media.SeekAsync(70);
        var status = skip.GetStatus(media.Active, DateTime.UtcNow);
        Assert.True(status.InIntro);
        var r = await skip.SkipIntroAsync(media, null, 5, 85, DateTime.UtcNow);
        Assert.True(r.Ok);
        Assert.Equal(140, r.Target);

        // Außerhalb (Intro kommt in dieser Folge später) → um Intro-Länge vorspulen
        await media.SeekAsync(300);
        r = await skip.SkipIntroAsync(media, null, 5, 85, DateTime.UtcNow);
        Assert.InRange(r.Target!.Value, 379.5, 381);
    }

    [Fact]
    public async Task DefaultSkipWithoutProfileAndKeyFallback()
    {
        var media = new FakeMediaBackend();
        var skip = new SkipManager(null);
        await media.SeekAsync(10);
        var r = await skip.SkipIntroAsync(media, null, 5, 85, DateTime.UtcNow);
        Assert.InRange(r.Target!.Value, 94.5, 96);

        media.SetCanSeek(false);
        var kb = new FakeKeyboard();
        r = await skip.SkipIntroAsync(media, kb, 5, 85, DateTime.UtcNow);
        Assert.True(r.Ok);
        Assert.Equal("rightx17", kb.Keys.Single());
    }

    [Fact]
    public async Task AutoSkipOnlyOncePerEpisode()
    {
        var media = new FakeMediaBackend();
        var skip = new SkipManager(null);
        var p = skip.Mark(media.Active!, "introStart", 50, null, null);
        p = skip.Mark(media.Active!, "introEnd", 100, null, null);
        p.AutoSkipIntro = true;
        skip.Upsert(p);
        await media.SeekAsync(55);
        await skip.TickAsync(media, DateTime.UtcNow);
        Assert.InRange(media.Active!.CurrentPosition(DateTime.UtcNow), 99.9, 101);
        Assert.NotNull(skip.GetStatus(media.Active, DateTime.UtcNow).LastEvent);
        // Zurück ins Intro gespult: nicht noch einmal überspringen
        await media.SeekAsync(60);
        await skip.TickAsync(media, DateTime.UtcNow);
        Assert.InRange(media.Active!.CurrentPosition(DateTime.UtcNow), 59.9, 61);
    }

    [Fact]
    public async Task CreditsGoToNextEpisode()
    {
        var media = new FakeMediaBackend();
        var skip = new SkipManager(null);
        await media.SeekAsync(2580);
        var p = skip.Mark(media.Active!, "creditsStart", 2580, null, null);
        Assert.Equal(60, p.CreditsLength);
        Assert.True(skip.GetStatus(media.Active, DateTime.UtcNow).InCredits);
        var r = await skip.SkipCreditsAsync(media, null);
        Assert.True(r.Ok);
        Assert.Contains("E06", media.Active!.Title);
        // Profil gilt auch für die nächste Folge
        Assert.Equal(p.Id, skip.FindProfile(media.Active)!.Id);
    }

    [Fact]
    public void ProfilesArePersisted()
    {
        string file = Path.Combine(Path.GetTempPath(), "cr-test-" + Guid.NewGuid() + ".json");
        try
        {
            var skip = new SkipManager(file);
            skip.Upsert(new SkipProfile { Name = "Serie X", Match = "serie x", IntroStart = 5, IntroEnd = 65, AutoSkipIntro = true });
            var again = new SkipManager(file);
            var p = Assert.Single(again.Profiles);
            Assert.Equal(65, p.IntroEnd);
            Assert.True(p.AutoSkipIntro);
            Assert.True(again.Delete(p.Id));
            Assert.Empty(new SkipManager(file).Profiles);
        }
        finally
        {
            File.Delete(file);
        }
    }
}

public class ShazamParseTests
{
    [Fact]
    public void ParsesTrack()
    {
        const string json = """
        {"matches":[{"id":"1","offset":42.5}],
         "track":{"title":"Sommerregen","subtitle":"Die Testband","url":"https://www.shazam.com/track/1/x",
           "images":{"coverart":"https://img/c.jpg","coverarthq":"https://img/hq.jpg"},
           "genres":{"primary":"Pop"},
           "sections":[{"type":"SONG","metadata":[{"title":"Album","text":"Lieder"},{"title":"Label","text":"Lbl"},{"title":"Released","text":"2024"}]}],
           "hub":{"options":[{"actions":[{"uri":"https://music.apple.com/de/album/x"}]}],
                  "providers":[{"type":"SPOTIFY","actions":[{"uri":"spotify:search:Sommerregen"}]},{"type":"DEEZER","actions":[{"uri":"deezer-query://www.deezer.com/x"}]}]}}}
        """;
        var s = ShazamClient.Parse(json)!;
        Assert.Equal("Sommerregen", s.Title);
        Assert.Equal("Die Testband", s.Artist);
        Assert.Equal("Lieder", s.Album);
        Assert.Equal("2024", s.Year);
        Assert.Equal("https://img/hq.jpg", s.CoverUrl);
        Assert.Equal("https://music.apple.com/de/album/x", s.AppleMusicUrl);
        Assert.Equal("spotify:search:Sommerregen", s.SpotifyUrl);
        Assert.Equal(42.5, s.OffsetSeconds);
    }

    [Fact]
    public void NoMatchIsNull()
    {
        Assert.Null(ShazamClient.Parse("""{"matches":[],"retryms":3000,"tagid":"X"}"""));
    }
}

public sealed class ApiTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "cr-api-" + Guid.NewGuid());
    private readonly FakeMediaBackend _media = new(new byte[] { 0x89, 0x50, 0x4E, 0x47, 1, 2, 3 }, "image/png");
    private readonly FakeKeyboard _keys = new();
    private readonly RemoteHost _host;
    private readonly HttpClient _http = new();
    private readonly AppConfig _cfg;
    private int _shazamCalls;

    public ApiTests()
    {
        _cfg = AppConfig.LoadOrCreate(_dir);
        _cfg.Port = 0;
        _cfg.DiscoveryPort = 0;
        var tone = Enumerable.Range(0, 16000 * 3).Select(i => 0.4f * MathF.Sin(2 * MathF.PI * 880 * i / 16000f) * ((i / 4000) % 2)).ToArray();
        var recognition = new RecognitionService(new FileAudioCapture(tone), (sig, ct) =>
        {
            Interlocked.Increment(ref _shazamCalls);
            return Task.FromResult<RecognizedSong?>(sig.PeakCount > 0 ? FakeSongs.Demo() : null);
        });
        _host = new RemoteHost(_cfg, _media, new FakeVolume(), _keys, recognition, new SkipManager(Path.Combine(_dir, "p.json")));
        _host.Start();
        _http.BaseAddress = new Uri($"http://127.0.0.1:{_host.HttpPort}");
    }

    private async Task<(int Status, JsonObject Json)> Call(string method, string path, object? body = null, string? pin = "default")
    {
        var req = new HttpRequestMessage(new HttpMethod(method), path);
        if (pin != null) req.Headers.Add("X-Pin", pin == "default" ? _cfg.Pin : pin);
        if (body != null) req.Content = new StringContent(System.Text.Json.JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");
        var resp = await _http.SendAsync(req);
        var text = await resp.Content.ReadAsStringAsync();
        return ((int)resp.StatusCode, (JsonNode.Parse(text) as JsonObject)!);
    }

    [Fact]
    public async Task HelloNeedsNoPinButStateDoes()
    {
        var (s, hello) = await Call("GET", "/api/hello", pin: null);
        Assert.Equal(200, s);
        Assert.Equal("CouchRemote", (string?)hello["app"]);
        Assert.True((bool)hello["pinRequired"]!);
        (s, _) = await Call("GET", "/api/state", pin: null);
        Assert.Equal(401, s);
        (s, var state) = await Call("GET", "/api/state");
        Assert.Equal(200, s);
        Assert.Equal("Google Chrome", (string?)state["media"]!["app"]);
        Assert.Equal(2, state["sessions"]!.AsArray().Count);
        Assert.Equal("Nachtschicht", (string?)state["skip"]!["series"]);
    }

    [Fact]
    public async Task WrongPinIsThrottled()
    {
        for (int i = 0; i < 5; i++)
        {
            var (s, _) = await Call("GET", "/api/state", pin: "0000" == _cfg.Pin ? "1111" : "0000");
            Assert.Equal(401, s);
        }
        var (blocked, _) = await Call("GET", "/api/state");
        Assert.Equal(429, blocked);
    }

    [Fact]
    public async Task ControlsWork()
    {
        var (_, r) = await Call("POST", "/api/control", new { action = "toggle" });
        Assert.True((bool)r["ok"]!);
        Assert.Equal("paused", (string?)r["state"]!["media"]!["status"]);
        (_, r) = await Call("POST", "/api/control", new { action = "seek", position = 600 });
        Assert.InRange((double)r["state"]!["media"]!["position"]!, 599.9, 600.1);
        (_, r) = await Call("POST", "/api/control", new { action = "seekBy", seconds = -30 });
        Assert.InRange((double)r["state"]!["media"]!["position"]!, 569.9, 570.1);
        (_, r) = await Call("POST", "/api/control", new { action = "volume", level = 0.8 });
        Assert.Equal(0.8, (double)r["state"]!["volume"]!["level"]!, 3);
        (_, r) = await Call("POST", "/api/control", new { action = "mute" });
        Assert.True((bool)r["state"]!["volume"]!["muted"]!);
        (_, r) = await Call("POST", "/api/control", new { action = "select", id = "Spotify.exe" });
        Assert.Equal("Spotify", (string?)r["state"]!["media"]!["app"]);
        (_, r) = await Call("POST", "/api/control", new { action = "key", key = "f" });
        Assert.Equal("keys", (string?)r["via"]);
        Assert.Contains("f", _keys.Keys);
    }

    [Fact]
    public async Task SeekFallsBackToArrowKeys()
    {
        _media.SetCanSeek(false);
        var (_, r) = await Call("POST", "/api/control", new { action = "seekBy", seconds = 10 });
        Assert.True((bool)r["ok"]!);
        Assert.Equal("keys", (string?)r["via"]);
        Assert.Equal("rightx2", _keys.Keys.Last());
    }

    [Fact]
    public async Task ProfilesAndSkipViaApi()
    {
        await Call("POST", "/api/control", new { action = "seek", position = 30 });
        var (_, r) = await Call("POST", "/api/profiles/mark", new { what = "introStart" });
        Assert.True((bool)r["ok"]!);
        await Call("POST", "/api/control", new { action = "seek", position = 95 });
        (_, r) = await Call("POST", "/api/profiles/mark", new { what = "introEnd" });
        string id = (string)r["profile"]!["id"]!;
        Assert.Equal(95, (double)r["profile"]!["introEnd"]!, 0);
        await Call("POST", "/api/control", new { action = "seek", position = 40 });
        (_, r) = await Call("GET", "/api/state");
        Assert.True((bool)r["skip"]!["inIntro"]!);
        (_, r) = await Call("POST", "/api/skip", new { what = "intro" });
        Assert.True((bool)r["ok"]!);
        Assert.InRange((double)r["state"]!["media"]!["position"]!, 94.9, 95.5);

        var profile = new { id, name = "Nachtschicht", match = "nachtschicht", introStart = 30.0, introEnd = 95.0, creditsLength = 70.0, autoSkipIntro = true, autoSkipCredits = false, creditsAction = "next" };
        (_, r) = await Call("POST", "/api/profiles/save", new { profile });
        Assert.True((bool)r["profile"]!["autoSkipIntro"]!);
        (_, r) = await Call("GET", "/api/profiles");
        Assert.Single(r["profiles"]!.AsArray());
        (_, r) = await Call("POST", "/api/profiles/delete", new { id });
        Assert.True((bool)r["ok"]!);
    }

    [Fact]
    public async Task RecognitionReturnsSong()
    {
        var (s, r) = await Call("POST", "/api/recognize");
        Assert.Equal(200, s);
        Assert.True((bool)r["ok"]!, r.ToJsonString());
        Assert.Equal("Sommerregen", (string?)r["song"]!["title"]);
        Assert.Equal(1, _shazamCalls); // erster Versuch nach 4 s reicht
    }

    [Fact]
    public async Task ThumbnailNeedsPin()
    {
        var resp = await _http.GetAsync("/api/thumb?id=t1");
        Assert.Equal(HttpStatusCode.Unauthorized, resp.StatusCode);
        resp = await _http.GetAsync("/api/thumb?id=t1&pin=" + _cfg.Pin);
        Assert.Equal("image/png", resp.Content.Headers.ContentType!.MediaType);
        Assert.Equal(7, (await resp.Content.ReadAsByteArrayAsync()).Length);
    }

    [Fact]
    public async Task DiscoveryAnswers()
    {
        using var udp = new UdpClient(AddressFamily.InterNetwork);
        var probe = Encoding.UTF8.GetBytes(DiscoveryResponder.Probe);
        await udp.SendAsync(probe, probe.Length, new IPEndPoint(IPAddress.Loopback, _host.DiscoveryPort));
        var receive = udp.ReceiveAsync();
        Assert.Same(receive, await Task.WhenAny(receive, Task.Delay(3000)));
        var json = JsonNode.Parse(Encoding.UTF8.GetString((await receive).Buffer))!;
        Assert.Equal("CouchRemote", (string?)json["app"]);
        Assert.Equal(_host.HttpPort, (int)json["port"]!);
    }

    [Fact]
    public async Task CorsPreflight()
    {
        var resp = await _http.SendAsync(new HttpRequestMessage(HttpMethod.Options, "/api/state"));
        Assert.Equal(HttpStatusCode.NoContent, resp.StatusCode);
        Assert.Contains("X-Pin", resp.Headers.GetValues("Access-Control-Allow-Headers").First());
    }

    [Fact]
    public async Task ChunkedBodyIsAccepted()
    {
        using var tcp = new TcpClient();
        await tcp.ConnectAsync(IPAddress.Loopback, _host.HttpPort);
        var stream = tcp.GetStream();
        string json = "{\"action\":\"pause\"}";
        string raw = "POST /api/control HTTP/1.1\r\nHost: x\r\nX-Pin: " + _cfg.Pin + "\r\nTransfer-Encoding: chunked\r\n\r\n" +
            "5\r\n" + json[..5] + "\r\n" + (json.Length - 5).ToString("x") + "\r\n" + json[5..] + "\r\n0\r\n\r\n";
        await stream.WriteAsync(Encoding.ASCII.GetBytes(raw));
        var reply = await new StreamReader(stream).ReadToEndAsync();
        Assert.Contains("200", reply.Split("\r\n")[0]);
        Assert.Equal("paused", _media.Active!.Status);
    }

    public void Dispose()
    {
        _host.Dispose();
        try { Directory.Delete(_dir, true); } catch { }
    }
}

public sealed class RecognitionTests
{
    private static float[] Tone(float amp) =>
        Enumerable.Range(0, 16000 * 3).Select(i => amp * MathF.Sin(2 * MathF.PI * 880 * i / 16000f) * ((i / 4000) % 2)).ToArray();

    private static RecognitionService Service(IAudioCapture capture) =>
        new(capture, (sig, ct) => Task.FromResult<RecognizedSong?>(sig.PeakCount > 0 ? FakeSongs.Demo() : null));

    [Fact]
    public async Task TakesTheOutputDeviceThatActuallyPlays()
    {
        // Standardgerät still, Ton läuft übers Headset, ein drittes Gerät lässt sich nicht öffnen
        var capture = new MultiAudioCapture(
            new FileAudioCapture(new float[16000], "Lautsprecher (Realtek)"),
            new BrokenAudioCapture("HDMI-Monitor", "Gerät wird exklusiv verwendet"),
            new FileAudioCapture(Tone(0.4f), "Kopfhörer (USB)"));
        var result = await Service(capture).RecognizeAsync(CancellationToken.None);
        Assert.True(result.Ok, result.Error);
        Assert.Equal("Kopfhörer (USB)", result.Device);
        Assert.Equal("Sommerregen", result.Song!.Title);
    }

    [Fact]
    public async Task SilenceMessageNamesEveryDevice()
    {
        var capture = new MultiAudioCapture(
            new FileAudioCapture(new float[16000], "Lautsprecher (Realtek)"),
            new BrokenAudioCapture("HDMI-Monitor", "Gerät wird exklusiv verwendet"));
        var result = await Service(capture).RecognizeAsync(CancellationToken.None);
        Assert.False(result.Ok);
        Assert.Contains("kein Ton", result.Error);
        Assert.Contains("Lautsprecher (Realtek) – nur Stille", result.Error);
        Assert.Contains("HDMI-Monitor – Fehler: Gerät wird exklusiv verwendet", result.Error);
    }

    private sealed class NoDevice : IAudioCapture
    {
        public IDisposable Start(Action<string, float[]> a, Action<string, string?> b) =>
            throw new System.Runtime.InteropServices.COMException("not found", unchecked((int)0x80070490));
    }

    [Fact]
    public async Task NoOutputDeviceGivesClearMessage()
    {
        var result = await Service(new NoDevice()).RecognizeAsync(CancellationToken.None);
        Assert.False(result.Ok);
        Assert.Contains("kein Lautsprecher oder Kopfhörer aktiv", result.Error);
    }
}
