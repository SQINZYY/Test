using System.Net;
using System.Net.Sockets;
using System.Text;

namespace CouchRemote.Core.Net;

public sealed class HttpRequest
{
    public required string Method { get; init; }
    public required string Path { get; init; }
    public required Dictionary<string, string> Query { get; init; }
    public required Dictionary<string, string> Headers { get; init; }
    public byte[] Body { get; init; } = Array.Empty<byte>();
    public IPEndPoint? Remote { get; init; }

    public string? Header(string name) => Headers.TryGetValue(name, out var v) ? v : null;
    public string BodyText => Encoding.UTF8.GetString(Body);
}

public sealed class HttpResponse
{
    public int Status { get; init; } = 200;
    public string ContentType { get; init; } = "application/json; charset=utf-8";
    public byte[] Body { get; init; } = Array.Empty<byte>();
    public Dictionary<string, string> Headers { get; } = new(StringComparer.OrdinalIgnoreCase);

    public static HttpResponse Json(string json, int status = 200) =>
        new() { Status = status, Body = Encoding.UTF8.GetBytes(json) };

    public static HttpResponse Bytes(byte[] data, string mime) => new() { Body = data, ContentType = mime };
}

/// <summary>
/// Kleiner HTTP/1.1-Server ohne Abhängigkeiten. Braucht unter Windows keine Admin-Rechte
/// (anders als HttpListener mit http://+:port/). Eine Anfrage pro Verbindung.
/// </summary>
public sealed class MiniHttpServer : IDisposable
{
    private const int MaxHeaderBytes = 32 * 1024;
    private const int MaxBodyBytes = 2 * 1024 * 1024;
    private readonly TcpListener _listener;
    private readonly Func<HttpRequest, Task<HttpResponse>> _handler;
    private readonly CancellationTokenSource _cts = new();

    public int Port => ((IPEndPoint)_listener.LocalEndpoint).Port;

    public MiniHttpServer(IPAddress address, int port, Func<HttpRequest, Task<HttpResponse>> handler)
    {
        _listener = new TcpListener(address, port);
        _handler = handler;
    }

    public void Start()
    {
        _listener.Start(64);
        _ = AcceptLoopAsync();
    }

    private async Task AcceptLoopAsync()
    {
        while (!_cts.IsCancellationRequested)
        {
            TcpClient client;
            try
            {
                client = await _listener.AcceptTcpClientAsync(_cts.Token).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                return;
            }
            catch (ObjectDisposedException)
            {
                return;
            }
            catch (SocketException)
            {
                continue;
            }
            _ = Task.Run(() => HandleClientAsync(client));
        }
    }

    private async Task HandleClientAsync(TcpClient client)
    {
        using (client)
        {
            client.NoDelay = true;
            try
            {
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(_cts.Token);
                timeout.CancelAfter(TimeSpan.FromSeconds(15));
                var stream = client.GetStream();
                var request = await ReadRequestAsync(stream, (IPEndPoint?)client.Client.RemoteEndPoint, timeout.Token).ConfigureAwait(false);
                if (request == null) return;
                HttpResponse response;
                try
                {
                    response = await _handler(request).ConfigureAwait(false);
                }
                catch (Exception e)
                {
                    response = HttpResponse.Json("{\"ok\":false,\"error\":" + System.Text.Json.JsonSerializer.Serialize(e.Message) + "}", 500);
                }
                await WriteResponseAsync(stream, response, request.Method == "HEAD", _cts.Token).ConfigureAwait(false);
            }
            catch
            {
                // Verbindung abgebrochen o. Ä.
            }
        }
    }

    internal static async Task<HttpRequest?> ReadRequestAsync(Stream stream, IPEndPoint? remote, CancellationToken ct)
    {
        var buffer = new byte[8192];
        var head = new MemoryStream();
        int headerEnd = -1;
        byte[] leftover = Array.Empty<byte>();
        while (headerEnd < 0)
        {
            int n = await stream.ReadAsync(buffer, ct).ConfigureAwait(false);
            if (n <= 0) return null;
            head.Write(buffer, 0, n);
            if (head.Length > MaxHeaderBytes) return null;
            var all = head.GetBuffer();
            int len = (int)head.Length;
            for (int i = Math.Max(0, len - n - 3); i + 3 < len; i++)
            {
                if (all[i] == '\r' && all[i + 1] == '\n' && all[i + 2] == '\r' && all[i + 3] == '\n')
                {
                    headerEnd = i;
                    leftover = all.AsSpan(i + 4, len - i - 4).ToArray();
                    break;
                }
            }
        }
        string headerText = Encoding.ASCII.GetString(head.GetBuffer(), 0, headerEnd);
        var lines = headerText.Split("\r\n");
        var first = lines[0].Split(' ');
        if (first.Length < 2) return null;
        var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        for (int i = 1; i < lines.Length; i++)
        {
            int colon = lines[i].IndexOf(':');
            if (colon > 0) headers[lines[i][..colon].Trim()] = lines[i][(colon + 1)..].Trim();
        }
        byte[] body;
        if (headers.TryGetValue("Transfer-Encoding", out var te) && te.Contains("chunked", StringComparison.OrdinalIgnoreCase))
        {
            var chunked = await ReadChunkedAsync(stream, leftover, ct).ConfigureAwait(false);
            if (chunked == null) return null;
            body = chunked;
        }
        else
        {
            int contentLength = 0;
            if (headers.TryGetValue("Content-Length", out var cl) && int.TryParse(cl, out var parsed)) contentLength = parsed;
            if (contentLength < 0 || contentLength > MaxBodyBytes) return null;
            body = new byte[contentLength];
            int have = Math.Min(leftover.Length, contentLength);
            Array.Copy(leftover, body, have);
            while (have < contentLength)
            {
                int n = await stream.ReadAsync(body.AsMemory(have, contentLength - have), ct).ConfigureAwait(false);
                if (n <= 0) return null;
                have += n;
            }
        }
        string target = first[1];
        string path = target;
        var query = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        int q = target.IndexOf('?');
        if (q >= 0)
        {
            path = target[..q];
            foreach (var part in target[(q + 1)..].Split('&', StringSplitOptions.RemoveEmptyEntries))
            {
                int eq = part.IndexOf('=');
                string k = Uri.UnescapeDataString((eq >= 0 ? part[..eq] : part).Replace('+', ' '));
                string v = eq >= 0 ? Uri.UnescapeDataString(part[(eq + 1)..].Replace('+', ' ')) : "";
                query[k] = v;
            }
        }
        return new HttpRequest
        {
            Method = first[0].ToUpperInvariant(),
            Path = Uri.UnescapeDataString(path),
            Query = query,
            Headers = headers,
            Body = body,
            Remote = remote,
        };
    }

    private static async Task WriteResponseAsync(Stream stream, HttpResponse r, bool headOnly, CancellationToken ct)
    {
        var sb = new StringBuilder();
        sb.Append("HTTP/1.1 ").Append(r.Status).Append(' ').Append(Reason(r.Status)).Append("\r\n");
        sb.Append("Content-Type: ").Append(r.ContentType).Append("\r\n");
        sb.Append("Content-Length: ").Append(r.Body.Length).Append("\r\n");
        sb.Append("Connection: close\r\n");
        sb.Append("Cache-Control: no-store\r\n");
        sb.Append("Access-Control-Allow-Origin: *\r\n");
        sb.Append("Access-Control-Allow-Headers: Content-Type, X-Pin\r\n");
        sb.Append("Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n");
        foreach (var (k, v) in r.Headers) sb.Append(k).Append(": ").Append(v).Append("\r\n");
        sb.Append("\r\n");
        var headBytes = Encoding.ASCII.GetBytes(sb.ToString());
        await stream.WriteAsync(headBytes, ct).ConfigureAwait(false);
        if (!headOnly && r.Body.Length > 0) await stream.WriteAsync(r.Body, ct).ConfigureAwait(false);
        await stream.FlushAsync(ct).ConfigureAwait(false);
    }

    private static string Reason(int status) => status switch
    {
        200 => "OK",
        204 => "No Content",
        400 => "Bad Request",
        401 => "Unauthorized",
        404 => "Not Found",
        409 => "Conflict",
        429 => "Too Many Requests",
        500 => "Internal Server Error",
        _ => "Status",
    };

    public void Dispose()
    {
        _cts.Cancel();
        try { _listener.Stop(); } catch { }
    }

    /// <summary>Liest einen Körper mit "Transfer-Encoding: chunked" (z. B. von Node oder curl).</summary>
    private static async Task<byte[]?> ReadChunkedAsync(Stream stream, byte[] leftover, CancellationToken ct)
    {
        var input = new MemoryStream();
        input.Write(leftover, 0, leftover.Length);
        long pos = 0;
        var buf = new byte[4096];
        async Task<bool> Ensure(long count)
        {
            while (input.Length - pos < count)
            {
                int n = await stream.ReadAsync(buf, ct).ConfigureAwait(false);
                if (n <= 0) return false;
                input.Seek(0, SeekOrigin.End);
                input.Write(buf, 0, n);
                if (input.Length > MaxBodyBytes + 64 * 1024) return false;
            }
            return true;
        }
        async Task<string?> Line()
        {
            var sb = new StringBuilder();
            while (true)
            {
                if (!await Ensure(1).ConfigureAwait(false)) return null;
                byte b = input.GetBuffer()[pos++];
                if (b == (byte)'\n') return sb.ToString().TrimEnd('\r');
                if (sb.Length > 256) return null;
                sb.Append((char)b);
            }
        }
        var body = new MemoryStream();
        while (true)
        {
            string? sizeLine = await Line().ConfigureAwait(false);
            if (sizeLine == null) return null;
            int semi = sizeLine.IndexOf(';');
            if (semi >= 0) sizeLine = sizeLine[..semi];
            if (!int.TryParse(sizeLine.Trim(), System.Globalization.NumberStyles.HexNumber, null, out int size) || size < 0) return null;
            if (size == 0)
            {
                // Trailer bis zur Leerzeile überspringen
                while (true)
                {
                    string? t = await Line().ConfigureAwait(false);
                    if (t == null || t.Length == 0) return body.ToArray();
                }
            }
            if (body.Length + size > MaxBodyBytes) return null;
            if (!await Ensure(size + 2).ConfigureAwait(false)) return null;
            body.Write(input.GetBuffer(), (int)pos, size);
            pos += size + 2;
        }
    }
}
