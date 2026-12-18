using System.Runtime.InteropServices;
using CouchRemote.Core.Audio;
using CouchRemote.Core.Media;
using CouchRemote.Core.Recognition;
using NAudio.CoreAudioApi;
using NAudio.Wave;

namespace CouchRemote.PC;

/// <summary>
/// Nimmt auf, was aus Lautsprechern und Kopfhörern kommt (WASAPI-Loopback) – und zwar von allen aktiven
/// Ausgabegeräten gleichzeitig. So klappt es auch, wenn der Browser über ein anderes Gerät als das
/// Windows-Standardgerät spielt (Headset, Monitor/TV per HDMI, USB-DAC, App-eigene Geräteauswahl).
/// </summary>
public sealed class LoopbackCapture : IAudioCapture
{
    /// <summary>Für den Ton-Test: Spitzenpegel jedes Pakets direkt von Windows, vor der Umwandlung.</summary>
    public Action<string, float>? RawPeak { get; set; }

    public IDisposable Start(Action<string, float[]> onSamples16kMono, Action<string, string?> onSource)
    {
        var enumerator = new MMDeviceEnumerator();
        var devices = new List<MMDevice>();
        string? defaultId = null;
        try { defaultId = enumerator.GetDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia).ID; } catch { }
        foreach (var d in enumerator.EnumerateAudioEndPoints(DataFlow.Render, DeviceState.Active))
        {
            // Standardgerät zuerst (gewinnt bei Gleichstand)
            if (d.ID == defaultId) devices.Insert(0, d);
            else devices.Add(d);
        }
        if (devices.Count == 0)
        {
            enumerator.Dispose();
            throw new COMException("Kein aktives Wiedergabegerät", unchecked((int)0x80070490));
        }

        var running = new List<IDisposable>();
        var names = new HashSet<string>();
        Exception? lastError = null;
        foreach (var device in devices)
        {
            string name = Name(device);
            for (int n = 2; !names.Add(name); n++) name = Name(device) + " #" + n;
            try
            {
                running.Add(StartDevice(device, name, onSamples16kMono, onSource, RawPeak));
                onSource(name, null);
            }
            catch (Exception e)
            {
                lastError = e;
                onSource(name, Friendly(e));
            }
        }
        if (running.Count == 0)
        {
            enumerator.Dispose();
            throw lastError ?? new COMException("Kein aktives Wiedergabegerät", unchecked((int)0x80070490));
        }
        return new StopAll(running, enumerator);
    }

    private static string Name(MMDevice d)
    {
        try { return d.FriendlyName; } catch { return "Ausgabegerät"; }
    }

    /// <summary>Windows-Audio-Fehlercodes in verständliche Sätze übersetzen.</summary>
    internal static string Friendly(Exception e) => unchecked((uint)e.HResult) switch
    {
        0x8889000A => "von einem anderen Programm exklusiv belegt",
        0x88890004 => "Gerät wurde getrennt",
        0x88890008 => "Tonformat wird nicht unterstützt",
        0x88890001 => "Gerät nicht bereit",
        0x80070005 => "Zugriff verweigert",
        _ => e.Message,
    };

    private static IDisposable StartDevice(MMDevice device, string name, Action<string, float[]> onSamples, Action<string, string?> onSource,
        Action<string, float>? rawPeak)
    {
        var capture = new WasapiLoopbackCapture(device);
        var format = capture.WaveFormat;
        var resampler = new StreamingResampler(format.SampleRate, 16000);
        capture.DataAvailable += (_, e) =>
        {
            if (e.BytesRecorded <= 0) return;
            try
            {
                var interleaved = ToFloat(e.Buffer, e.BytesRecorded, format);
                rawPeak?.Invoke(name, AudioUtil.Peak(interleaved));
                var mono = AudioUtil.ToMono(interleaved, format.Channels);
                var out16 = resampler.Process(mono);
                if (out16.Length > 0) onSamples(name, out16);
            }
            catch
            {
                // Einzelne kaputte Pakete ignorieren
            }
        };
        capture.RecordingStopped += (_, e) =>
        {
            // z. B. Gerät abgesteckt – fürs Protokoll und die Meldung in der App
            if (e.Exception != null) onSource(name, Friendly(e.Exception));
        };
        capture.StartRecording();
        return new Stopper(capture);
    }

    private sealed class StopAll : IDisposable
    {
        private readonly List<IDisposable> _parts;
        private readonly MMDeviceEnumerator _enumerator;
        private int _done;

        public StopAll(List<IDisposable> parts, MMDeviceEnumerator enumerator)
        {
            _parts = parts;
            _enumerator = enumerator;
        }

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _done, 1) == 1) return;
            foreach (var p in _parts)
            {
                try { p.Dispose(); } catch { }
            }
            _ = Task.Run(async () =>
            {
                await Task.Delay(1000).ConfigureAwait(false);
                try { _enumerator.Dispose(); } catch { }
            });
        }
    }

    private static bool IsFloat(WaveFormat f)
    {
        if (f.Encoding == WaveFormatEncoding.IeeeFloat) return true;
        if (f is WaveFormatExtensible ext) return ext.SubFormat == NAudio.Dmo.AudioMediaSubtypes.MEDIASUBTYPE_IEEE_FLOAT;
        return false;
    }

    internal static float[] ToFloat(byte[] buffer, int bytes, WaveFormat f)
    {
        int bits = f.BitsPerSample;
        if (IsFloat(f) && bits == 32)
        {
            var result = new float[bytes / 4];
            Buffer.BlockCopy(buffer, 0, result, 0, result.Length * 4);
            return result;
        }
        int bytesPer = bits / 8;
        int count = bytes / bytesPer;
        var samples = new float[count];
        for (int i = 0; i < count; i++)
        {
            int o = i * bytesPer;
            samples[i] = bits switch
            {
                8 => (buffer[o] - 128) / 128f,
                16 => BitConverter.ToInt16(buffer, o) / 32768f,
                24 => (buffer[o] | (buffer[o + 1] << 8) | ((sbyte)buffer[o + 2] << 16)) / 8388608f,
                32 => BitConverter.ToInt32(buffer, o) / 2147483648f,
                _ => 0f,
            };
        }
        return samples;
    }

    private sealed class Stopper : IDisposable
    {
        private WasapiLoopbackCapture? _capture;
        public Stopper(WasapiLoopbackCapture capture) => _capture = capture;

        public void Dispose()
        {
            var c = Interlocked.Exchange(ref _capture, null);
            if (c == null) return;
            try { c.StopRecording(); } catch { }
            // Dispose erst, wenn die Aufnahme wirklich beendet ist
            _ = Task.Run(async () =>
            {
                await Task.Delay(500).ConfigureAwait(false);
                try { c.Dispose(); } catch { }
            });
        }
    }
}

/// <summary>Gesamtlautstärke des Standard-Ausgabegeräts.</summary>
public sealed class CoreAudioVolume : IVolumeControl
{
    private readonly MMDeviceEnumerator _enumerator = new();
    private readonly object _lock = new();

    private AudioEndpointVolume? Endpoint()
    {
        try
        {
            return _enumerator.GetDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia).AudioEndpointVolume;
        }
        catch
        {
            return null;
        }
    }

    public VolumeState? Get()
    {
        lock (_lock)
        {
            var ep = Endpoint();
            if (ep == null) return null;
            return new VolumeState(ep.MasterVolumeLevelScalar, ep.Mute);
        }
    }

    public bool SetLevel(double level)
    {
        lock (_lock)
        {
            var ep = Endpoint();
            if (ep == null) return false;
            ep.MasterVolumeLevelScalar = (float)Math.Clamp(level, 0, 1);
            return true;
        }
    }

    public bool SetMuted(bool muted)
    {
        lock (_lock)
        {
            var ep = Endpoint();
            if (ep == null) return false;
            ep.Mute = muted;
            return true;
        }
    }
}

/// <summary>Simuliert Tastendrücke (für Player ohne Medienschnittstelle, z. B. VLC 3, oder Vollbild per F).</summary>
public sealed class WinKeyboard : IKeyboard
{
    private const uint INPUT_KEYBOARD = 1;
    private const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
    private const uint KEYEVENTF_KEYUP = 0x0002;

    [StructLayout(LayoutKind.Sequential)]
    private struct INPUT
    {
        public uint type;
        public InputUnion U;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct InputUnion
    {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MOUSEINPUT
    {
        public int dx, dy;
        public uint mouseData, dwFlags, time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KEYBDINPUT
    {
        public ushort wVk, wScan;
        public uint dwFlags, time;
        public IntPtr dwExtraInfo;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    [DllImport("user32.dll")]
    private static extern uint MapVirtualKey(uint uCode, uint uMapType);

    private static readonly Dictionary<string, (ushort Vk, bool Extended)> Keys = new()
    {
        ["left"] = (0x25, true),
        ["up"] = (0x26, true),
        ["right"] = (0x27, true),
        ["down"] = (0x28, true),
        ["space"] = (0x20, false),
        ["enter"] = (0x0D, false),
        ["esc"] = (0x1B, false),
        ["f"] = (0x46, false),
        ["m"] = (0x4D, false),
        ["k"] = (0x4B, false),
        ["j"] = (0x4A, false),
        ["l"] = (0x4C, false),
        ["n"] = (0x4E, false),
        ["p"] = (0x50, false),
        ["c"] = (0x43, false),
        ["s"] = (0x53, false),
        ["media_playpause"] = (0xB3, true),
        ["media_next"] = (0xB0, true),
        ["media_prev"] = (0xB1, true),
        ["media_stop"] = (0xB2, true),
        ["volume_up"] = (0xAF, true),
        ["volume_down"] = (0xAE, true),
        ["volume_mute"] = (0xAD, true),
    };

    private const ushort VK_SHIFT = 0x10;

    public bool Send(string key, int times = 1)
    {
        var parts = key.ToLowerInvariant().Split('+');
        var modifiers = new List<ushort>();
        foreach (var m in parts[..^1])
        {
            switch (m)
            {
                // Nur Umschalt (z. B. Umschalt+N = nächstes Video); Strg/Alt bewusst nicht,
                // damit übers Netz keine Programm-Kürzel ausgelöst werden können.
                case "shift": modifiers.Add(VK_SHIFT); break;
                default: return false;
            }
        }
        if (!Keys.TryGetValue(parts[^1], out var k)) return false;
        times = Math.Clamp(times, 1, 60);
        for (int i = 0; i < times; i++)
        {
            var inputs = new List<INPUT>();
            foreach (var m in modifiers) inputs.Add(Key(m, false, false));
            inputs.Add(Key(k.Vk, k.Extended, false));
            inputs.Add(Key(k.Vk, k.Extended, true));
            for (int j = modifiers.Count - 1; j >= 0; j--) inputs.Add(Key(modifiers[j], false, true));
            var arr = inputs.ToArray();
            if (SendInput((uint)arr.Length, arr, Marshal.SizeOf<INPUT>()) == 0) return false;
            if (times > 1) Thread.Sleep(35);
        }
        return true;
    }

    private static INPUT Key(ushort vk, bool extended, bool up) => new()
    {
        type = INPUT_KEYBOARD,
        U = new InputUnion
        {
            ki = new KEYBDINPUT
            {
                wVk = vk,
                wScan = (ushort)MapVirtualKey(vk, 0),
                dwFlags = (extended ? KEYEVENTF_EXTENDEDKEY : 0) | (up ? KEYEVENTF_KEYUP : 0),
            },
        },
    };
}
