namespace CouchRemote.Core.Recognition;

/// <summary>
/// Erzeugt aus 16-kHz-Mono-Audio einen Shazam-Fingerabdruck.
/// Schritt für Schritt wie shazamio-core (Rust, MIT) bzw. SongRec (GPL-3.0, marin-m):
/// Hann-Fenster über 2048 Samples alle 128 Samples, FFT, Spitzen verbreitern, lokale Maxima suchen.
/// </summary>
public sealed class SignatureGenerator
{
    private static readonly float[] Hanning = BuildHanning();
    private static readonly int[] NeighborOffsets = { -10, -7, -4, -3, 1, 2, 5, 8 };
    private static readonly int[] OtherOffsets = { -53, -45, 165, 172, 179, 186, 193, 200, 214, 221, 228, 235, 242, 249 };

    private readonly short[] _ring = new short[2048];
    private int _ringIndex;
    private readonly float[][] _fftOutputs = NewMatrix();
    private int _fftIndex;
    private readonly float[][] _spreadOutputs = NewMatrix();
    private int _spreadIndex;
    private uint _numSpreadDone;
    private readonly Fft2048 _fft = new();
    private readonly double[] _re = new double[2048];
    private readonly double[] _im = new double[2048];
    private readonly ShazamSignature _sig;

    private SignatureGenerator(int numberSamples)
    {
        _sig = new ShazamSignature { SampleRateHz = 16000, NumberSamples = numberSamples };
    }

    /// <summary>Fingerabdruck aus 16 kHz, mono, 16 Bit.</summary>
    public static ShazamSignature Generate(ReadOnlySpan<short> samples16kMono)
    {
        var g = new SignatureGenerator(samples16kMono.Length);
        for (int off = 0; off + 128 <= samples16kMono.Length; off += 128)
        {
            g.DoFft(samples16kMono.Slice(off, 128));
            g.DoPeakSpreading();
            g._numSpreadDone++;
            if (g._numSpreadDone >= 46) g.DoPeakRecognition();
        }
        return g._sig;
    }

    private static float[][] NewMatrix()
    {
        var m = new float[256][];
        for (int i = 0; i < 256; i++) m[i] = new float[1025];
        return m;
    }

    private static float[] BuildHanning()
    {
        // numpy.hanning(2050)[1:-1]: Hann-Fenster ohne die Nullen an den Rändern
        var w = new float[2048];
        for (int i = 0; i < 2048; i++) w[i] = (float)(0.5 - 0.5 * Math.Cos(2.0 * Math.PI * (i + 1) / 2049.0));
        return w;
    }

    private void DoFft(ReadOnlySpan<short> chunk)
    {
        chunk.CopyTo(_ring.AsSpan(_ringIndex, 128));
        _ringIndex = (_ringIndex + 128) & 2047;

        for (int i = 0; i < 2048; i++)
        {
            _re[i] = _ring[(i + _ringIndex) & 2047] * Hanning[i];
            _im[i] = 0;
        }
        _fft.Transform(_re, _im);

        var output = _fftOutputs[_fftIndex];
        for (int i = 0; i <= 1024; i++)
        {
            float v = (float)((_re[i] * _re[i] + _im[i] * _im[i]) / 131072.0);
            output[i] = Math.Max(v, 0.0000000001f);
        }
        _fftIndex = (_fftIndex + 1) & 255;
    }

    private void DoPeakSpreading()
    {
        var real = _fftOutputs[(_fftIndex - 1) & 255];
        var spread = _spreadOutputs[_spreadIndex];
        Array.Copy(real, spread, 1025);

        for (int p = 0; p <= 1022; p++)
            spread[p] = Math.Max(Math.Max(spread[p], spread[p + 1]), spread[p + 2]);

        var f1 = _spreadOutputs[(_spreadIndex - 1) & 255];
        var f3 = _spreadOutputs[(_spreadIndex - 3) & 255];
        var f6 = _spreadOutputs[(_spreadIndex - 6) & 255];
        for (int p = 0; p <= 1024; p++)
        {
            float v = spread[p];
            if (v > f1[p]) f1[p] = v;
            if (v > f3[p]) f3[p] = v;
            if (v > f6[p]) f6[p] = v;
        }
        _spreadIndex = (_spreadIndex + 1) & 255;
    }

    private void DoPeakRecognition()
    {
        var f46 = _fftOutputs[(_fftIndex - 46) & 255];
        var f49 = _spreadOutputs[(_spreadIndex - 49) & 255];

        for (int bin = 10; bin <= 1014; bin++)
        {
            float value = f46[bin];
            if (!(value >= 1f / 64f && value >= f49[bin - 1])) continue;

            float maxNeighbor = 0f;
            foreach (int off in NeighborOffsets) maxNeighbor = Math.Max(maxNeighbor, f49[bin + off]);
            if (!(value > maxNeighbor)) continue;

            float maxOther = maxNeighbor;
            foreach (int off in OtherOffsets)
                maxOther = Math.Max(maxOther, _spreadOutputs[(_spreadIndex + off) & 255][bin - 1]);
            if (!(value > maxOther)) continue;

            uint fftPass = _numSpreadDone - 46;
            float mag = Magnitude(value);
            float before = Magnitude(f46[bin - 1]);
            float after = Magnitude(f46[bin + 1]);
            float variation1 = mag * 2f - before - after;
            float variation2 = (after - before) * 32f / variation1;
            if (float.IsNaN(variation2)) variation2 = 0;
            variation2 = Math.Clamp(variation2, -32768f, 32767f);
            ushort corrected = (ushort)(bin * 64 + (int)variation2);
            float hz = corrected * (16000f / 2f / 1024f / 64f);

            int band;
            int hzInt = (int)hz;
            if (hzInt >= 250 && hzInt <= 519) band = 0;
            else if (hzInt >= 520 && hzInt <= 1449) band = 1;
            else if (hzInt >= 1450 && hzInt <= 3499) band = 2;
            else if (hzInt >= 3500 && hzInt <= 5500) band = 3;
            else continue;

            if (!_sig.Bands.TryGetValue(band, out var list)) _sig.Bands[band] = list = new List<FrequencyPeak>();
            list.Add(new FrequencyPeak(fftPass, (ushort)mag, corrected));
        }
    }

    private static float Magnitude(float power) => Math.Max(MathF.Log(power), 1f / 64f) * 1477.3f + 6144f;
}

/// <summary>Einfache Radix-2-FFT für genau 2048 Punkte.</summary>
internal sealed class Fft2048
{
    private const int N = 2048;
    private readonly double[] _cos = new double[N / 2];
    private readonly double[] _sin = new double[N / 2];
    private readonly int[] _rev = new int[N];

    public Fft2048()
    {
        for (int i = 0; i < N / 2; i++)
        {
            _cos[i] = Math.Cos(-2 * Math.PI * i / N);
            _sin[i] = Math.Sin(-2 * Math.PI * i / N);
        }
        int bits = 11;
        for (int i = 0; i < N; i++)
        {
            int r = 0;
            for (int b = 0; b < bits; b++) if ((i & (1 << b)) != 0) r |= 1 << (bits - 1 - b);
            _rev[i] = r;
        }
    }

    public void Transform(double[] re, double[] im)
    {
        for (int i = 0; i < N; i++)
        {
            int j = _rev[i];
            if (j > i)
            {
                (re[i], re[j]) = (re[j], re[i]);
                (im[i], im[j]) = (im[j], im[i]);
            }
        }
        for (int size = 2; size <= N; size <<= 1)
        {
            int half = size >> 1;
            int step = N / size;
            for (int start = 0; start < N; start += size)
            {
                for (int k = 0; k < half; k++)
                {
                    double wr = _cos[k * step], wi = _sin[k * step];
                    int a = start + k, b = a + half;
                    double tr = re[b] * wr - im[b] * wi;
                    double ti = re[b] * wi + im[b] * wr;
                    re[b] = re[a] - tr;
                    im[b] = im[a] - ti;
                    re[a] += tr;
                    im[a] += ti;
                }
            }
        }
    }
}
