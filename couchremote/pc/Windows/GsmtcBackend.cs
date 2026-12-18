using System.Security.Cryptography;
using CouchRemote.Core.Media;
using Windows.Media.Control;
using Windows.Storage.Streams;

namespace CouchRemote.PC;

/// <summary>
/// Liest und steuert alle Wiedergaben über die Windows-Medienschnittstelle
/// (Global System Media Transport Controls – dieselbe wie das Lautstärke-Popup von Windows).
/// Funktioniert mit Chrome, Edge, Firefox (YouTube, Netflix, Twitch …), Spotify, Media Player, Filme &amp; TV u. v. m.
/// </summary>
public sealed class GsmtcBackend : IMediaBackend
{
    private sealed class Entry
    {
        public required GlobalSystemMediaTransportControlsSession Session;
        public required string Id;
        public required string AppId;
        public string Title = "", Artist = "", Album = "", Type = "unknown";
        public string? ThumbId;
        public bool PropsDirty = true;
        public DateTime PropsFetchedUtc = DateTime.MinValue;
        public string Status = "stopped";
        public double Position, Duration, Rate = 1;
        public DateTime PositionAtUtc = DateTime.UtcNow;
        public double LastRawPosition = double.NaN;
        public bool CanSeek, CanPlay, CanPause, CanNext, CanPrevious;
        public bool Subscribed;
        // Nach eigenem Spulen: Position merken, bis der Player die neue meldet
        public DateTime SeekAtUtc = DateTime.MinValue;
        public double SeekTarget;
    }

    private GlobalSystemMediaTransportControlsSessionManager? _mgr;
    private readonly object _lock = new();
    private readonly SemaphoreSlim _refreshGate = new(1, 1);
    private List<Entry> _entries = new();
    private Entry? _active;
    private readonly Dictionary<string, (byte[] Data, string Mime)> _thumbs = new();
    private readonly Queue<string> _thumbOrder = new();

    public string? SelectedId { get; set; }

    public async Task InitAsync()
    {
        _mgr = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
    }

    public MediaSnapshot? Active
    {
        get
        {
            lock (_lock) return _active == null ? null : Snap(_active);
        }
    }

    public IReadOnlyList<SessionInfo> Sessions
    {
        get
        {
            lock (_lock) return _entries.Select(e => new SessionInfo(e.Id, AppNames.FromAppId(e.AppId), e.Title, e.Status)).ToList();
        }
    }

    private static MediaSnapshot Snap(Entry e) => new()
    {
        Id = e.Id,
        App = AppNames.FromAppId(e.AppId),
        Title = e.Title,
        Artist = e.Artist,
        Album = e.Album,
        Type = e.Type,
        Status = e.Status,
        Position = e.Position,
        PositionAtUtc = e.PositionAtUtc,
        Duration = e.Duration,
        Rate = e.Rate,
        CanSeek = e.CanSeek,
        CanPlay = e.CanPlay,
        CanPause = e.CanPause,
        CanNext = e.CanNext,
        CanPrevious = e.CanPrevious,
        ThumbId = e.ThumbId,
    };

    public async Task RefreshAsync()
    {
        if (!await _refreshGate.WaitAsync(0).ConfigureAwait(false)) return;
        try
        {
            if (_mgr == null) await InitAsync().ConfigureAwait(false);
            var sessions = _mgr!.GetSessions();
            var current = _mgr.GetCurrentSession();
            string? currentAppId = SafeAppId(current);

            List<Entry> old;
            lock (_lock) old = _entries;
            var fresh = new List<Entry>();
            var idCount = new Dictionary<string, int>();
            foreach (var s in sessions)
            {
                string appId = SafeAppId(s) ?? "unbekannt";
                idCount[appId] = idCount.GetValueOrDefault(appId) + 1;
                string id = idCount[appId] == 1 ? appId : $"{appId}#{idCount[appId]}";
                // Gleiche Wiedergabe wie beim letzten Mal? (Projektionsobjekte können neu sein, die Kennung bleibt)
                var e = old.FirstOrDefault(x => x.Id == id) ?? new Entry { Session = s, Id = id, AppId = appId };
                e.Session = s;
                Subscribe(e);
                await UpdateEntryAsync(e).ConfigureAwait(false);
                fresh.Add(e);
            }

            Entry? active = null;
            if (SelectedId != null) active = fresh.FirstOrDefault(e => e.Id == SelectedId);
            active ??= fresh.FirstOrDefault(e => e.AppId == currentAppId && e.Status == "playing");
            active ??= fresh.Where(e => e.Status == "playing").OrderByDescending(e => e.Type == "video").FirstOrDefault();
            // Sonst die zuletzt aktive Wiedergabe behalten, damit die App nicht springt
            lock (_lock) if (active == null && _active != null) active = fresh.FirstOrDefault(e => e.Id == _active.Id);
            active ??= fresh.FirstOrDefault(e => e.AppId == currentAppId);
            active ??= fresh.FirstOrDefault();

            lock (_lock)
            {
                _entries = fresh;
                _active = active;
            }
        }
        finally
        {
            _refreshGate.Release();
        }
    }

    private static string? SafeAppId(GlobalSystemMediaTransportControlsSession? s)
    {
        try
        {
            return s?.SourceAppUserModelId;
        }
        catch
        {
            return null;
        }
    }

    private void Subscribe(Entry e)
    {
        if (e.Subscribed) return;
        e.Subscribed = true;
        try
        {
            e.Session.MediaPropertiesChanged += (_, _) => e.PropsDirty = true;
        }
        catch
        {
            // Ohne Ereignis wird eben regelmäßig nachgefragt
        }
    }

    private async Task UpdateEntryAsync(Entry e)
    {
        var s = e.Session;
        try
        {
            var info = s.GetPlaybackInfo();
            e.Status = info.PlaybackStatus switch
            {
                GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing => "playing",
                GlobalSystemMediaTransportControlsSessionPlaybackStatus.Paused => "paused",
                GlobalSystemMediaTransportControlsSessionPlaybackStatus.Stopped => "stopped",
                GlobalSystemMediaTransportControlsSessionPlaybackStatus.Changing => "changing",
                GlobalSystemMediaTransportControlsSessionPlaybackStatus.Opened => "opened",
                _ => "closed",
            };
            var c = info.Controls;
            e.CanPlay = c.IsPlayEnabled || c.IsPlayPauseToggleEnabled;
            e.CanPause = c.IsPauseEnabled || c.IsPlayPauseToggleEnabled;
            e.CanNext = c.IsNextEnabled;
            e.CanPrevious = c.IsPreviousEnabled;
            e.Rate = info.PlaybackRate is { } r && r > 0 ? r : 1.0;
            if (info.PlaybackType is { } pt) e.Type = TypeName(pt);

            var tl = s.GetTimelineProperties();
            double start = tl.StartTime.TotalSeconds;
            double end = tl.EndTime.TotalSeconds;
            double duration = Math.Max(0, end - start);
            double raw = Math.Max(0, tl.Position.TotalSeconds - start);
            var updated = tl.LastUpdatedTime;
            DateTime at;
            if (updated.Year > 2000 && updated <= DateTimeOffset.Now.AddSeconds(10))
                at = updated.UtcDateTime;
            else if (double.IsNaN(e.LastRawPosition) || Math.Abs(raw - e.LastRawPosition) > 0.01)
                at = DateTime.UtcNow;
            else
                at = e.PositionAtUtc;
            e.LastRawPosition = raw;
            bool seekPending = (DateTime.UtcNow - e.SeekAtUtc).TotalSeconds < 3 && at < e.SeekAtUtc && Math.Abs(raw - e.SeekTarget) > 2;
            if (!seekPending)
            {
                e.Position = raw;
                e.PositionAtUtc = at;
            }
            e.Duration = duration;
            e.CanSeek = c.IsPlaybackPositionEnabled && duration > 0;

            bool stale = (DateTime.UtcNow - e.PropsFetchedUtc).TotalSeconds > 3;
            if (e.PropsDirty || stale)
            {
                e.PropsDirty = false;
                e.PropsFetchedUtc = DateTime.UtcNow;
                var props = await s.TryGetMediaPropertiesAsync().AsTask().WaitAsync(TimeSpan.FromSeconds(2)).ConfigureAwait(false);
                if (props != null)
                {
                    string key = e.Title + "|" + e.Artist + "|" + e.Album;
                    e.Title = props.Title ?? "";
                    e.Artist = !string.IsNullOrWhiteSpace(props.Artist) ? props.Artist : props.AlbumArtist ?? "";
                    e.Album = props.AlbumTitle ?? "";
                    if (props.PlaybackType is { } ppt && e.Type == "unknown") e.Type = TypeName(ppt);
                    string newKey = e.Title + "|" + e.Artist + "|" + e.Album;
                    if (newKey != key || e.ThumbId == null || stale)
                        e.ThumbId = await ReadThumbnailAsync(props.Thumbnail).ConfigureAwait(false) ?? (newKey != key ? null : e.ThumbId);
                }
            }
        }
        catch
        {
            // Sitzung inzwischen geschlossen o. Ä. – beim nächsten Durchlauf erneut
        }
    }

    private static string TypeName(Windows.Media.MediaPlaybackType t) => t switch
    {
        Windows.Media.MediaPlaybackType.Music => "music",
        Windows.Media.MediaPlaybackType.Video => "video",
        _ => "unknown",
    };

    private async Task<string?> ReadThumbnailAsync(IRandomAccessStreamReference? reference)
    {
        if (reference == null) return null;
        try
        {
            using var stream = await reference.OpenReadAsync().AsTask().WaitAsync(TimeSpan.FromSeconds(2)).ConfigureAwait(false);
            if (stream.Size == 0 || stream.Size > 8 * 1024 * 1024) return null;
            using var input = stream.GetInputStreamAt(0);
            using var reader = new DataReader(input);
            uint size = (uint)stream.Size;
            await reader.LoadAsync(size).AsTask().WaitAsync(TimeSpan.FromSeconds(2)).ConfigureAwait(false);
            var data = new byte[size];
            reader.ReadBytes(data);
            string mime = data.Length > 3 && data[0] == 0x89 && data[1] == 0x50 ? "image/png"
                : data.Length > 2 && data[0] == 0xFF && data[1] == 0xD8 ? "image/jpeg"
                : data.Length > 12 && data[8] == 'W' && data[9] == 'E' && data[10] == 'B' ? "image/webp"
                : data.Length > 2 && data[0] == 'B' && data[1] == 'M' ? "image/bmp"
                : "image/jpeg";
            string id = Convert.ToHexString(SHA1.HashData(data))[..12].ToLowerInvariant();
            lock (_thumbs)
            {
                if (!_thumbs.ContainsKey(id))
                {
                    _thumbs[id] = (data, mime);
                    _thumbOrder.Enqueue(id);
                    while (_thumbOrder.Count > 16) _thumbs.Remove(_thumbOrder.Dequeue());
                }
            }
            return id;
        }
        catch
        {
            return null;
        }
    }

    public (byte[] Data, string Mime)? GetThumbnail(string id)
    {
        lock (_thumbs) return _thumbs.TryGetValue(id, out var t) ? t : null;
    }

    private GlobalSystemMediaTransportControlsSession? ActiveSession
    {
        get
        {
            lock (_lock) return _active?.Session;
        }
    }

    private async Task<bool> Do(Func<GlobalSystemMediaTransportControlsSession, Windows.Foundation.IAsyncOperation<bool>> op)
    {
        var s = ActiveSession;
        if (s == null) return false;
        try
        {
            return await op(s).AsTask().WaitAsync(TimeSpan.FromSeconds(3)).ConfigureAwait(false);
        }
        catch
        {
            return false;
        }
    }

    public Task<bool> PlayAsync() => Do(s => s.TryPlayAsync());
    public Task<bool> PauseAsync() => Do(s => s.TryPauseAsync());
    public Task<bool> TogglePlayPauseAsync() => Do(s => s.TryTogglePlayPauseAsync());
    public Task<bool> StopAsync() => Do(s => s.TryStopAsync());
    public Task<bool> NextAsync() => Do(s => s.TrySkipNextAsync());
    public Task<bool> PreviousAsync() => Do(s => s.TrySkipPreviousAsync());
    public Task<bool> SetRateAsync(double rate) => Do(s => s.TryChangePlaybackRateAsync(rate));

    public async Task<bool> SeekAsync(double seconds)
    {
        var s = ActiveSession;
        if (s == null) return false;
        try
        {
            var tl = s.GetTimelineProperties();
            long ticks = TimeSpan.FromSeconds(seconds).Ticks + tl.StartTime.Ticks;
            bool ok = await s.TryChangePlaybackPositionAsync(ticks).AsTask().WaitAsync(TimeSpan.FromSeconds(3)).ConfigureAwait(false);
            if (ok)
            {
                // Sofort lokal übernehmen, bis der Player die neue Position meldet
                lock (_lock)
                {
                    if (_active != null && ReferenceEquals(_active.Session, s))
                    {
                        _active.Position = seconds;
                        _active.PositionAtUtc = DateTime.UtcNow;
                        _active.SeekAtUtc = DateTime.UtcNow;
                        _active.SeekTarget = seconds;
                    }
                }
            }
            return ok;
        }
        catch
        {
            return false;
        }
    }
}
