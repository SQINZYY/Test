using System.Security.Cryptography;
using System.Text.Json;

namespace CouchRemote.Core;

/// <summary>Einstellungen des PC-Programms (%APPDATA%\CouchRemote\config.json).</summary>
public sealed class AppConfig
{
    private static readonly JsonSerializerOptions JsonOpts = new() { WriteIndented = true, PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    /// <summary>4-stellige PIN, die das Handy einmalig eingeben muss.</summary>
    public string Pin { get; set; } = "";
    public int Port { get; set; } = 8765;
    public int DiscoveryPort { get; set; } = 8766;
    /// <summary>Name, unter dem der PC in der App erscheint (leer = Computername).</summary>
    public string? Name { get; set; }
    /// <summary>Wie weit eine Pfeiltaste im Player springt (Ersatz, wenn der Player kein Spulen meldet).</summary>
    public double KeySeekSeconds { get; set; } = 5;
    /// <summary>Optionaler Schlüssel für AudD (zweiter Erkennungsdienst), siehe https://audd.io.</summary>
    public string? AuddToken { get; set; }
    public bool RequirePin { get; set; } = true;
    /// <summary>Kennung dieses PCs (damit die App ihn wiedererkennt, auch wenn sich die IP ändert).</summary>
    public string Id { get; set; } = "";

    public static string DefaultDirectory()
    {
        string baseDir = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        if (string.IsNullOrEmpty(baseDir)) baseDir = AppContext.BaseDirectory;
        return Path.Combine(baseDir, "CouchRemote");
    }

    [System.Text.Json.Serialization.JsonIgnore]
    public string? FilePath { get; private set; }

    public static AppConfig LoadOrCreate(string directory)
    {
        Directory.CreateDirectory(directory);
        string file = Path.Combine(directory, "config.json");
        AppConfig cfg;
        try
        {
            cfg = File.Exists(file) ? JsonSerializer.Deserialize<AppConfig>(File.ReadAllText(file), JsonOpts) ?? new AppConfig() : new AppConfig();
        }
        catch
        {
            cfg = new AppConfig();
        }
        cfg.FilePath = file;
        bool changed = false;
        if (cfg.Pin.Length != 4 || !cfg.Pin.All(char.IsDigit))
        {
            cfg.Pin = NewPin();
            changed = true;
        }
        if (string.IsNullOrWhiteSpace(cfg.Id))
        {
            cfg.Id = Convert.ToHexString(RandomNumberGenerator.GetBytes(8)).ToLowerInvariant();
            changed = true;
        }
        if (cfg.Port is <= 0 or > 65535) { cfg.Port = 8765; changed = true; }
        if (cfg.DiscoveryPort is <= 0 or > 65535) { cfg.DiscoveryPort = 8766; changed = true; }
        if (cfg.KeySeekSeconds <= 0) { cfg.KeySeekSeconds = 5; changed = true; }
        if (changed || !File.Exists(file)) cfg.Save();
        return cfg;
    }

    public static string NewPin() => RandomNumberGenerator.GetInt32(0, 10000).ToString("D4");

    public void Save()
    {
        if (FilePath == null) return;
        try
        {
            File.WriteAllText(FilePath, JsonSerializer.Serialize(this, JsonOpts));
        }
        catch
        {
            // z. B. schreibgeschützt – dann eben nur für diese Sitzung
        }
    }

    public string DisplayName => string.IsNullOrWhiteSpace(Name) ? Environment.MachineName : Name!;
}
