namespace CouchRemote.Core.Audio;

/// <summary>
/// Fortlaufender Abtastraten-Wandler (gefensterter Sinc, Blackman) für Mono-Audio.
/// Für die Erkennung reicht eine moderate Güte: Shazam wertet nur 250–5500 Hz aus.
/// </summary>
public sealed class StreamingResampler
{
    private const int Phases = 1024;
    private readonly double _step;      // Eingangs-Samples pro Ausgangs-Sample
    private readonly int _half;         // halbe Filterlänge in Eingangs-Samples
    private readonly float[] _table;    // [Phase * Taps + Tap]
    private readonly int _taps;
    private float[] _buf = new float[8192];
    private int _bufCount;              // gültige Samples in _buf
    private long _bufStart;             // absoluter Index von _buf[0]
    private double _next;               // absolute Eingangsposition des nächsten Ausgangs-Samples

    public int InputRate { get; }
    public int OutputRate { get; }

    public StreamingResampler(int inputRate, int outputRate)
    {
        if (inputRate <= 0 || outputRate <= 0) throw new ArgumentOutOfRangeException(nameof(inputRate));
        InputRate = inputRate;
        OutputRate = outputRate;
        _step = (double)inputRate / outputRate;
        double minRate = Math.Min(inputRate, outputRate);
        double cutoff = 0.4 * minRate / inputRate;       // Zyklen pro Eingangs-Sample
        double transition = 0.2 * minRate / inputRate;
        int n = (int)Math.Ceiling(5.5 / transition) | 1;
        _half = n / 2;
        _taps = 2 * _half;
        _table = new float[Phases * _taps];
        for (int ph = 0; ph < Phases; ph++)
        {
            double frac = (double)ph / Phases;
            double sum = 0;
            for (int t = 0; t < _taps; t++)
            {
                // Abstand des Eingangs-Samples (floor(pos) - _half + 1 + t) zur Position pos
                double d = (t - _half + 1) - frac;
                double x = 2 * cutoff * d;
                double sinc = Math.Abs(x) < 1e-12 ? 1.0 : Math.Sin(Math.PI * x) / (Math.PI * x);
                double w = d / (_half + 1);
                double win = Math.Abs(w) >= 1 ? 0 : 0.42 + 0.5 * Math.Cos(Math.PI * w) + 0.08 * Math.Cos(2 * Math.PI * w);
                double v = 2 * cutoff * sinc * win;
                _table[ph * _taps + t] = (float)v;
                sum += v;
            }
            // Verstärkung 1 bei Gleichanteil
            for (int t = 0; t < _taps; t++) _table[ph * _taps + t] /= (float)sum;
        }
        _next = 0;
    }

    /// <summary>Nimmt Eingangs-Samples und liefert alle Ausgangs-Samples, die schon berechnet werden können.</summary>
    public float[] Process(ReadOnlySpan<float> input)
    {
        if (InputRate == OutputRate) return input.ToArray();
        EnsureCapacity(_bufCount + input.Length);
        input.CopyTo(_buf.AsSpan(_bufCount));
        _bufCount += input.Length;

        var output = new List<float>((int)(input.Length / _step) + 2);
        long available = _bufStart + _bufCount;
        while (true)
        {
            long baseIndex = (long)Math.Floor(_next);
            long first = baseIndex - _half + 1;
            long last = first + _taps - 1;
            if (last >= available) break;
            int phase = (int)((_next - baseIndex) * Phases);
            if (phase >= Phases) phase = Phases - 1;
            double acc = 0;
            int row = phase * _taps;
            for (int t = 0; t < _taps; t++)
            {
                long idx = first + t - _bufStart;
                if (idx >= 0) acc += _buf[idx] * _table[row + t];
            }
            output.Add((float)acc);
            _next += _step;
        }

        // Verbrauchte Samples vorne abschneiden
        long keepFrom = (long)Math.Floor(_next) - _half;
        int drop = (int)Math.Clamp(keepFrom - _bufStart, 0, _bufCount);
        if (drop > 0)
        {
            Array.Copy(_buf, drop, _buf, 0, _bufCount - drop);
            _bufCount -= drop;
            _bufStart += drop;
        }
        return output.ToArray();
    }

    private void EnsureCapacity(int needed)
    {
        if (needed <= _buf.Length) return;
        int size = _buf.Length;
        while (size < needed) size *= 2;
        Array.Resize(ref _buf, size);
    }

    /// <summary>Wandelt einen ganzen Block auf einmal.</summary>
    public static float[] ResampleAll(float[] mono, int inputRate, int outputRate)
    {
        if (inputRate == outputRate) return mono;
        var r = new StreamingResampler(inputRate, outputRate);
        var head = r.Process(mono);
        // Mit Stille nachschieben, damit das Ende vollständig herauskommt
        var tail = r.Process(new float[r._half * 2 + 4]);
        int wanted = (int)Math.Round(mono.Length * (double)outputRate / inputRate);
        var all = new float[Math.Min(wanted, head.Length + tail.Length)];
        Array.Copy(head, all, Math.Min(head.Length, all.Length));
        if (all.Length > head.Length) Array.Copy(tail, 0, all, head.Length, all.Length - head.Length);
        return all;
    }
}

public static class AudioUtil
{
    /// <summary>Mischt verschachtelte Mehrkanal-Samples zu Mono.</summary>
    public static float[] ToMono(ReadOnlySpan<float> interleaved, int channels)
    {
        if (channels <= 1) return interleaved.ToArray();
        int frames = interleaved.Length / channels;
        var mono = new float[frames];
        for (int f = 0; f < frames; f++)
        {
            float sum = 0;
            int baseIdx = f * channels;
            for (int c = 0; c < channels; c++) sum += interleaved[baseIdx + c];
            mono[f] = sum / channels;
        }
        return mono;
    }

    public static float Peak(ReadOnlySpan<float> samples)
    {
        float peak = 0;
        foreach (var s in samples) { float a = Math.Abs(s); if (a > peak) peak = a; }
        return peak;
    }

    public static double Rms(ReadOnlySpan<float> samples)
    {
        if (samples.Length == 0) return 0;
        double sum = 0;
        foreach (var s in samples) sum += s * s;
        return Math.Sqrt(sum / samples.Length);
    }

    /// <summary>
    /// Wandelt in 16 Bit; leise Aufnahmen werden angehoben (Spitze ≈ 90 %, höchstens 30-fach),
    /// damit der Fingerabdruck genug Spitzen findet.
    /// </summary>
    public static short[] ToPcm16Normalized(ReadOnlySpan<float> samples)
    {
        float peak = Peak(samples);
        float gain = 1f;
        if (peak > 1e-5f && peak < 0.9f) gain = Math.Min(0.9f / peak, 30f);
        var pcm = new short[samples.Length];
        for (int i = 0; i < samples.Length; i++)
        {
            float v = samples[i] * gain * 32767f;
            pcm[i] = (short)Math.Clamp(v, -32768f, 32767f);
        }
        return pcm;
    }

    /// <summary>16-Bit-Mono-WAV (für AudD).</summary>
    public static byte[] ToWav(ReadOnlySpan<short> pcm, int rate)
    {
        using var ms = new MemoryStream();
        using var w = new BinaryWriter(ms);
        int dataLen = pcm.Length * 2;
        w.Write("RIFF"u8.ToArray());
        w.Write(36 + dataLen);
        w.Write("WAVE"u8.ToArray());
        w.Write("fmt "u8.ToArray());
        w.Write(16);
        w.Write((short)1);
        w.Write((short)1);
        w.Write(rate);
        w.Write(rate * 2);
        w.Write((short)2);
        w.Write((short)16);
        w.Write("data"u8.ToArray());
        w.Write(dataLen);
        foreach (var s in pcm) w.Write(s);
        w.Flush();
        return ms.ToArray();
    }
}

/// <summary>Liest WAV-Dateien (PCM 8/16/24/32 Bit oder Float) als verschachtelte Float-Samples.</summary>
public static class WavReader
{
    public sealed record WavData(float[] Samples, int Channels, int SampleRate);

    public static WavData Read(byte[] data)
    {
        if (data.Length < 12 || data[0] != 'R' || data[1] != 'I' || data[2] != 'F' || data[3] != 'F')
            throw new FormatException("Keine WAV-Datei");
        int pos = 12;
        int format = 0, channels = 0, rate = 0, bits = 0;
        while (pos + 8 <= data.Length)
        {
            string id = System.Text.Encoding.ASCII.GetString(data, pos, 4);
            int len = BitConverter.ToInt32(data, pos + 4);
            int body = pos + 8;
            if (id == "fmt ")
            {
                format = BitConverter.ToUInt16(data, body);
                channels = BitConverter.ToUInt16(data, body + 2);
                rate = BitConverter.ToInt32(data, body + 4);
                bits = BitConverter.ToUInt16(data, body + 14);
                if (format == 0xFFFE && len >= 40) format = BitConverter.ToUInt16(data, body + 24);
            }
            else if (id == "data")
            {
                if (channels == 0) throw new FormatException("fmt fehlt");
                int avail = Math.Min(len < 0 ? int.MaxValue : len, data.Length - body);
                int bytesPer = bits / 8;
                int count = avail / bytesPer;
                var samples = new float[count];
                for (int i = 0; i < count; i++)
                {
                    int o = body + i * bytesPer;
                    samples[i] = (format, bits) switch
                    {
                        (1, 8) => (data[o] - 128) / 128f,
                        (1, 16) => BitConverter.ToInt16(data, o) / 32768f,
                        (1, 24) => ((data[o] | (data[o + 1] << 8) | ((sbyte)data[o + 2] << 16))) / 8388608f,
                        (1, 32) => BitConverter.ToInt32(data, o) / 2147483648f,
                        (3, 32) => BitConverter.ToSingle(data, o),
                        (3, 64) => (float)BitConverter.ToDouble(data, o),
                        _ => throw new FormatException($"WAV-Format {format}/{bits} Bit wird nicht unterstützt"),
                    };
                }
                return new WavData(samples, channels, rate);
            }
            pos = body + len + (len & 1);
        }
        throw new FormatException("data fehlt");
    }

    /// <summary>WAV-Datei → 16 kHz Mono Float.</summary>
    public static float[] ReadAs16kMono(byte[] data)
    {
        var wav = Read(data);
        var mono = AudioUtil.ToMono(wav.Samples, wav.Channels);
        return StreamingResampler.ResampleAll(mono, wav.SampleRate, 16000);
    }
}
