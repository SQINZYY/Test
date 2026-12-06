using System;
using System.IO;
using Halcyon;

internal static class WebTests
{
    private static int failures;

    private static void Eq(string expected, string actual)
    {
        bool ok = expected == actual;
        Console.WriteLine((ok ? "  ok   " : "  FAIL ") + actual + (ok ? "" : "   (expected " + expected + ")"));
        if (!ok) failures++;
    }

    private static void Is(bool cond, string what)
    {
        Console.WriteLine((cond ? "  ok   " : "  FAIL ") + what);
        if (!cond) failures++;
    }

    private static int Main()
    {
        Eq("https://example.com", Web.ToUrl("example.com", "duckduckgo"));
        Eq("https://example.com/a?b=1", Web.ToUrl("  example.com/a?b=1 ", "duckduckgo"));
        Eq("http://localhost:8080/x", Web.ToUrl("localhost:8080/x", "duckduckgo"));
        Eq("http://192.168.0.10", Web.ToUrl("192.168.0.10", "google"));
        Eq("https://en.wikipedia.org/wiki/Kingfisher", Web.ToUrl("https://en.wikipedia.org/wiki/Kingfisher", "google"));
        Eq("https://duckduckgo.com/?q=calm%20breathing", Web.ToUrl("calm breathing", "duckduckgo"));
        Eq("https://www.google.com/search?q=what%20is%20example.com", Web.ToUrl("what is example.com", "google"));
        Eq("https://www.bing.com/search?q=javascript%3Aalert%281%29", Web.ToUrl("javascript:alert(1)", "bing"));
        Eq("https://www.ecosia.org/search?q=%C3%BCber%20uns", Web.ToUrl("über uns", "ecosia"));
        Eq(null, Web.ToUrl("   ", "google"));
        Eq("https://halcyon.local/start.html?se=brave#breathe", Web.StartUrl("brave", "breathe"));
        Eq("https://halcyon.local/start.html?se=duckduckgo", Web.StartUrl("nonsense"));
        Is(Web.IsStart("https://halcyon.local/start.html?se=google"), "start page recognised");
        Eq("github.com", Web.Display("https://www.github.com/some/path"));

        var path = Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "..", "shared", "blocklist.txt");
        var list = Blocklist.Load(new StreamReader(path));
        Is(list.Count > 50, "blocklist loaded: " + list.Count + " domains");
        Is(list.IsBlocked("doubleclick.net"), "doubleclick.net blocked");
        Is(list.IsBlocked("stats.g.DoubleClick.net"), "subdomain blocked (case-insensitive)");
        Is(!list.IsBlocked("google.com"), "google.com allowed");
        Is(!list.IsBlocked("notdoubleclick.net"), "lookalike domain allowed");
        Is(!list.IsBlocked(null), "null host allowed");

        Console.WriteLine(failures == 0 ? "All C# Web tests passed" : failures + " C# Web test(s) failed");
        return failures == 0 ? 0 : 1;
    }
}
