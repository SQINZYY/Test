using System.Buffers.Binary;

namespace CouchRemote.Core.Recognition;

/// <summary>Ein Spitzenwert im Spektrogramm (so, wie Shazam ihn erwartet).</summary>
public readonly record struct FrequencyPeak(uint FftPassNumber, ushort PeakMagnitude, ushort CorrectedPeakFrequencyBin);

/// <summary>
/// Audio-Fingerabdruck im Shazam-Format ("data:audio/vnd.shazam.sig;base64,…").
/// Aufbau wie in den freien Nachbauten SongRec und shazamio-core.
/// </summary>
public sealed class ShazamSignature
{
    public const string UriPrefix = "data:audio/vnd.shazam.sig;base64,";

    public int SampleRateHz { get; init; } = 16000;
    public int NumberSamples { get; init; }

    /// <summary>Frequenzband (0 = 250–520 Hz … 3 = 3,5–5,5 kHz) → Spitzen in zeitlicher Reihenfolge.</summary>
    public SortedDictionary<int, List<FrequencyPeak>> Bands { get; } = new();

    /// <summary>Länge in Millisekunden (Feld "samplems" der Anfrage).</summary>
    public int SampleMs => (int)((float)NumberSamples / SampleRateHz * 1000f);

    public int PeakCount => Bands.Values.Sum(b => b.Count);

    public string ToUri() => UriPrefix + Convert.ToBase64String(Encode());

    public byte[] Encode()
    {
        using var ms = new MemoryStream();
        using (var w = new BinaryWriter(ms, System.Text.Encoding.ASCII, leaveOpen: true))
        {
            w.Write(0xcafe2580u);              // magic1
            w.Write(0u);                       // crc32 (später)
            w.Write(0u);                       // Größe ohne Kopf (später)
            w.Write(0x94119c00u);              // magic2
            w.Write(0u); w.Write(0u); w.Write(0u);
            w.Write((uint)SampleRateId(SampleRateHz) << 27);
            w.Write(0u); w.Write(0u);
            w.Write((uint)(NumberSamples + SampleRateHz * 24 / 100));
            w.Write((15u << 19) + 0x40000u);
            w.Write(0x40000000u);
            w.Write(0u);                       // Größe ohne Kopf (später)

            foreach (var (band, peaks) in Bands)
            {
                using var pb = new MemoryStream();
                using (var pw = new BinaryWriter(pb, System.Text.Encoding.ASCII, leaveOpen: true))
                {
                    uint pass = 0;
                    foreach (var p in peaks)
                    {
                        if (p.FftPassNumber - pass >= 255)
                        {
                            pw.Write((byte)0xff);
                            pw.Write(p.FftPassNumber);
                            pass = p.FftPassNumber;
                        }
                        pw.Write((byte)(p.FftPassNumber - pass));
                        pw.Write(p.PeakMagnitude);
                        pw.Write(p.CorrectedPeakFrequencyBin);
                        pass = p.FftPassNumber;
                    }
                }
                var bytes = pb.ToArray();
                w.Write(0x60030040u + (uint)band);
                w.Write((uint)bytes.Length);
                w.Write(bytes);
                for (int i = 0; i < (4 - bytes.Length % 4) % 4; i++) w.Write((byte)0);
            }
        }

        var buf = ms.ToArray();
        uint sizeMinusHeader = (uint)buf.Length - 48;
        BinaryPrimitives.WriteUInt32LittleEndian(buf.AsSpan(8), sizeMinusHeader);
        BinaryPrimitives.WriteUInt32LittleEndian(buf.AsSpan(52), sizeMinusHeader);
        BinaryPrimitives.WriteUInt32LittleEndian(buf.AsSpan(4), Crc32.Compute(buf.AsSpan(8)));
        return buf;
    }

    private static int SampleRateId(int rate) => rate switch
    {
        8000 => 1,
        11025 => 2,
        16000 => 3,
        32000 => 4,
        44100 => 5,
        48000 => 6,
        _ => throw new ArgumentException("Ungültige Abtastrate " + rate),
    };

    /// <summary>Liest einen Fingerabdruck wieder ein (für Tests).</summary>
    public static ShazamSignature Decode(byte[] data)
    {
        if (BinaryPrimitives.ReadUInt32LittleEndian(data) != 0xcafe2580u) throw new FormatException("magic1");
        if (BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(4)) != Crc32.Compute(data.AsSpan(8))) throw new FormatException("crc");
        int rateId = (int)(BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(28)) >> 27);
        int rate = rateId switch { 1 => 8000, 2 => 11025, 3 => 16000, 4 => 32000, 5 => 44100, 6 => 48000, _ => 0 };
        int samples = (int)BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(40)) - rate * 24 / 100;
        var sig = new ShazamSignature { SampleRateHz = rate, NumberSamples = samples };
        int pos = 56;
        while (pos + 8 <= data.Length)
        {
            int band = (int)(BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(pos)) - 0x60030040u);
            int len = (int)BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(pos + 4));
            pos += 8;
            var list = new List<FrequencyPeak>();
            int end = pos + len;
            uint pass = 0;
            while (pos < end)
            {
                byte b = data[pos++];
                if (b == 0xff)
                {
                    pass = BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(pos));
                    pos += 4;
                    b = data[pos++];
                }
                pass += b;
                ushort mag = BinaryPrimitives.ReadUInt16LittleEndian(data.AsSpan(pos));
                ushort bin = BinaryPrimitives.ReadUInt16LittleEndian(data.AsSpan(pos + 2));
                pos += 4;
                list.Add(new FrequencyPeak(pass, mag, bin));
            }
            pos = end + (4 - len % 4) % 4;
            sig.Bands[band] = list;
        }
        return sig;
    }
}

/// <summary>CRC-32 (IEEE 802.3), wie zlib.</summary>
public static class Crc32
{
    private static readonly uint[] Table = BuildTable();

    private static uint[] BuildTable()
    {
        var t = new uint[256];
        for (uint i = 0; i < 256; i++)
        {
            uint c = i;
            for (int k = 0; k < 8; k++) c = (c & 1) != 0 ? 0xEDB88320u ^ (c >> 1) : c >> 1;
            t[i] = c;
        }
        return t;
    }

    public static uint Compute(ReadOnlySpan<byte> data)
    {
        uint crc = 0xFFFFFFFFu;
        foreach (byte b in data) crc = Table[(crc ^ b) & 0xFF] ^ (crc >> 8);
        return crc ^ 0xFFFFFFFFu;
    }
}
