using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using System.Text.Json.Nodes;

namespace CouchRemote.Core.Net;

/// <summary>
/// Antwortet auf UDP-Rundrufe der App ("COUCHREMOTE_DISCOVER"), damit das Handy den PC ohne IP-Eingabe findet.
/// </summary>
public sealed class DiscoveryResponder : IDisposable
{
    public const string Probe = "COUCHREMOTE_DISCOVER";
    private readonly UdpClient _udp;
    private readonly Func<string> _payload;
    private readonly CancellationTokenSource _cts = new();

    public int Port { get; }

    public DiscoveryResponder(int port, Func<string> payload)
    {
        _payload = payload;
        _udp = new UdpClient(AddressFamily.InterNetwork);
        _udp.Client.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);
        _udp.EnableBroadcast = true;
        _udp.Client.Bind(new IPEndPoint(IPAddress.Any, port));
        Port = ((IPEndPoint)_udp.Client.LocalEndPoint!).Port;
    }

    public void Start() => _ = LoopAsync();

    private async Task LoopAsync()
    {
        while (!_cts.IsCancellationRequested)
        {
            try
            {
                var result = await _udp.ReceiveAsync(_cts.Token).ConfigureAwait(false);
                string text = Encoding.UTF8.GetString(result.Buffer);
                if (!text.StartsWith(Probe, StringComparison.Ordinal)) continue;
                var reply = Encoding.UTF8.GetBytes(_payload());
                await _udp.SendAsync(reply, reply.Length, result.RemoteEndPoint).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                return;
            }
            catch (ObjectDisposedException)
            {
                return;
            }
            catch
            {
                await Task.Delay(200).ConfigureAwait(false);
            }
        }
    }

    public void Dispose()
    {
        _cts.Cancel();
        _udp.Dispose();
    }

    /// <summary>IPv4-Adressen dieses PCs im lokalen Netz (für die Anzeige).</summary>
    public static List<string> LocalAddresses()
    {
        var list = new List<(int Rank, string Ip)>();
        try
        {
            foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (ni.OperationalStatus != OperationalStatus.Up) continue;
                if (ni.NetworkInterfaceType is NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel) continue;
                string desc = (ni.Description + " " + ni.Name).ToLowerInvariant();
                bool virtualAdapter = desc.Contains("virtual") || desc.Contains("vmware") || desc.Contains("hyper-v") ||
                                      desc.Contains("vethernet") || desc.Contains("wsl") || desc.Contains("vpn") ||
                                      desc.Contains("tap") || desc.Contains("docker") || desc.Contains("bluetooth");
                foreach (var ua in ni.GetIPProperties().UnicastAddresses)
                {
                    if (ua.Address.AddressFamily != AddressFamily.InterNetwork || IPAddress.IsLoopback(ua.Address)) continue;
                    var b = ua.Address.GetAddressBytes();
                    if (b[0] == 169 && b[1] == 254) continue;
                    bool privateNet = b[0] == 10 || (b[0] == 172 && b[1] >= 16 && b[1] <= 31) || (b[0] == 192 && b[1] == 168);
                    int rank = (virtualAdapter ? 2 : 0) + (privateNet ? 0 : 1);
                    list.Add((rank, ua.Address.ToString()));
                }
            }
        }
        catch
        {
            // Netzwerkinfos sind nur für die Anzeige
        }
        return list.OrderBy(x => x.Rank).Select(x => x.Ip).Distinct().ToList();
    }

    public static string BuildPayload(string name, int port, string version, string id) => new JsonObject
    {
        ["app"] = "CouchRemote",
        ["name"] = name,
        ["port"] = port,
        ["version"] = version,
        ["id"] = id,
    }.ToJsonString();
}
