using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;

namespace Halcyon
{
    [DataContract]
    public sealed class Settings
    {
        public static readonly int[] BreakChoices = { 0, 20, 30, 45, 60, 90 };

        public Settings() => Defaults(default);

        [DataMember] public string Engine { get; set; }
        /// <summary>Minutes of active browsing before the break reminder; 0 = off.</summary>
        [DataMember] public int BreakMinutes { get; set; }
        [DataMember] public bool BlockTrackers { get; set; }
        [DataMember] public bool RestoreTabs { get; set; }
        [DataMember] public int[] Bounds { get; set; }
        [DataMember] public bool Maximized { get; set; }

        [OnDeserializing]
        private void Defaults(StreamingContext context)
        {
            Engine = "duckduckgo";
            BreakMinutes = 45;
            BlockTrackers = true;
            RestoreTabs = true;
        }
    }

    [DataContract]
    public sealed class Entry
    {
        [DataMember(Name = "t")] public string Title { get; set; }
        [DataMember(Name = "u")] public string Url { get; set; }
        [DataMember(Name = "at")] public long Time { get; set; }

        public DateTime LocalTime => DateTimeOffset.FromUnixTimeMilliseconds(Time).LocalDateTime;
    }

    [DataContract]
    public sealed class Session
    {
        [DataMember] public List<string> Urls { get; set; } = new List<string>();
        [DataMember] public int Active { get; set; }
    }

    /// <summary>Settings, bookmarks, history and open tabs as small JSON files in %LOCALAPPDATA%\Halcyon.</summary>
    public sealed class Store
    {
        public const int MaxHistory = 2000;
        public static readonly string Dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Halcyon");

        public Settings Settings { get; }
        public List<Entry> Bookmarks { get; }
        public List<Entry> History { get; }
        private bool historyDirty;

        public Store()
        {
            Directory.CreateDirectory(Dir);
            Settings = Read<Settings>("settings.json") ?? new Settings();
            Bookmarks = Read<List<Entry>>("bookmarks.json") ?? new List<Entry>();
            History = Read<List<Entry>>("history.json") ?? new List<Entry>();
        }

        public void SaveSettings() => Write("settings.json", Settings);

        public bool IsBookmarked(string url) => Bookmarks.Exists(b => b.Url == url);

        public void AddBookmark(string title, string url)
        {
            if (IsBookmarked(url)) return;
            Bookmarks.Insert(0, new Entry { Title = title, Url = url, Time = Now() });
            Write("bookmarks.json", Bookmarks);
        }

        public void RemoveBookmark(string url)
        {
            Bookmarks.RemoveAll(b => b.Url == url);
            Write("bookmarks.json", Bookmarks);
        }

        public void Visit(string title, string url)
        {
            if (string.IsNullOrEmpty(url) || Web.IsStart(url) || url.StartsWith("about:") || url.StartsWith("data:")) return;
            // the same page again (title update, reload): refresh the newest entry
            if (History.Count > 0 && History[0].Url == url) History.RemoveAt(0);
            History.Insert(0, new Entry { Title = string.IsNullOrEmpty(title) ? Web.Display(url) : title, Url = url, Time = Now() });
            if (History.Count > MaxHistory) History.RemoveRange(MaxHistory, History.Count - MaxHistory);
            historyDirty = true;
        }

        public void RemoveHistory(Entry e)
        {
            History.Remove(e);
            historyDirty = true;
        }

        public void ClearHistory()
        {
            History.Clear();
            historyDirty = true;
            FlushHistory();
        }

        /// <summary>History is written in batches (MainForm calls this every few seconds and on exit).</summary>
        public void FlushHistory()
        {
            if (!historyDirty) return;
            historyDirty = false;
            Write("history.json", History);
        }

        public Session LoadSession() => Read<Session>("session.json");

        public void SaveSession(Session s) => Write("session.json", s);

        private static long Now() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

        private static T Read<T>(string name) where T : class
        {
            try
            {
                using (var fs = File.OpenRead(Path.Combine(Dir, name)))
                    return (T)new DataContractJsonSerializer(typeof(T)).ReadObject(fs);
            }
            catch (Exception)
            {
                return null; // missing or damaged: start fresh
            }
        }

        private static void Write<T>(string name, T value)
        {
            var path = Path.Combine(Dir, name);
            var tmp = path + ".tmp";
            try
            {
                using (var fs = File.Create(tmp))
                    new DataContractJsonSerializer(typeof(T)).WriteObject(fs, value);
                File.Copy(tmp, path, true);
                File.Delete(tmp);
            }
            catch (IOException)
            {
                // disk full or file locked: keep the old file
            }
            catch (UnauthorizedAccessException)
            {
            }
        }
    }
}
