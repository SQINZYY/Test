import de.halcyon.browser.Web;

import java.io.FileReader;

/** Plain-Java tests for the address bar and the blocklist. Run by android/build.sh. */
public class WebTest {
    private static int failures;

    private static void eq(String expected, String actual) {
        boolean ok = expected == null ? actual == null : expected.equals(actual);
        System.out.println((ok ? "  ok   " : "  FAIL ") + actual + (ok ? "" : "   (expected " + expected + ")"));
        if (!ok) failures++;
    }

    private static void is(boolean cond, String what) {
        System.out.println((cond ? "  ok   " : "  FAIL ") + what);
        if (!cond) failures++;
    }

    public static void main(String[] args) throws Exception {
        eq("https://example.com", Web.toUrl("example.com", "duckduckgo"));
        eq("https://example.com/a?b=1", Web.toUrl("  example.com/a?b=1 ", "duckduckgo"));
        eq("http://localhost:8080/x", Web.toUrl("localhost:8080/x", "duckduckgo"));
        eq("http://192.168.0.10", Web.toUrl("192.168.0.10", "google"));
        eq("https://en.wikipedia.org/wiki/Kingfisher", Web.toUrl("https://en.wikipedia.org/wiki/Kingfisher", "google"));
        eq("mailto:someone@example.com", Web.toUrl("mailto:someone@example.com", "google"));
        eq("https://duckduckgo.com/?q=calm+breathing", Web.toUrl("calm breathing", "duckduckgo"));
        eq("https://www.google.com/search?q=what+is+example.com", Web.toUrl("what is example.com", "google"));
        eq("https://www.bing.com/search?q=javascript%3Aalert%281%29", Web.toUrl("javascript:alert(1)", "bing"));
        eq("https://www.ecosia.org/search?q=%C3%BCber+uns", Web.toUrl("über uns", "ecosia"));
        eq("https://duckduckgo.com/?q=hello", Web.toUrl("hello", "unknown-engine"));
        eq(null, Web.toUrl("   ", "google"));

        eq("https://halcyon.local/start.html?se=brave#breathe", Web.startUrl("brave", "breathe"));
        is(Web.isStart("https://halcyon.local/start.html?se=google"), "start page is recognised");
        eq("", Web.display("https://halcyon.local/start.html?se=google"));
        eq("github.com", Web.display("https://www.github.com/some/path"));

        Web web = Web.withBlocklist(new FileReader(args[0]));
        is(web.blocklistSize() > 50, "blocklist loaded: " + web.blocklistSize() + " domains");
        is(web.isBlocked("doubleclick.net"), "doubleclick.net blocked");
        is(web.isBlocked("stats.g.DoubleClick.net"), "subdomain blocked (case-insensitive)");
        is(web.isBlocked("www.google-analytics.com"), "www.google-analytics.com blocked");
        is(!web.isBlocked("google.com"), "google.com allowed");
        is(!web.isBlocked("notdoubleclick.net"), "lookalike domain allowed");
        is(!web.isBlocked("facebook.net"), "only connect.facebook.net listed, not the parent");
        is(!web.isBlocked(null), "null host allowed");

        System.out.println(failures == 0 ? "All Web tests passed" : failures + " Web test(s) failed");
        System.exit(failures == 0 ? 0 : 1);
    }
}
