package de.tiefenuhr.app;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

/**
 * Ein gespeichertes Design: Hintergrund, freigestelltes Motiv und Uhr-Einstellungen.
 * Zeichnet in derselben Reihenfolge und mit denselben Maßen wie www/js/clock.js:
 * Foto → Uhr → Motiv (das Motiv liegt also vor der Uhr).
 */
final class Scene {

    static final String DIR = "design";

    final long stamp;
    final Bitmap bg;
    final Bitmap fg; // kann null sein
    final RectF fgRect;
    final Bitmap blur; // für die Füllung „Glas“
    final float W, H; // Bildschirmgröße, für die das Design gemacht wurde

    final String style, fill, datePos, showOn;
    final float size, x, y, gap, opacity, outline;
    final int color;
    final boolean shadow, date;
    final Typeface font, dateFont;

    static File dir(Context ctx) {
        return new File(ctx.getFilesDir(), DIR);
    }

    static long stampOf(Context ctx) {
        File f = new File(dir(ctx), "settings.json");
        return f.exists() ? f.lastModified() : 0;
    }

    /** Lädt das Design oder liefert null, wenn noch keins gespeichert ist. */
    static Scene load(Context ctx) {
        File d = dir(ctx);
        File sf = new File(d, "settings.json");
        File bf = new File(d, "bg.jpg");
        if (!sf.exists() || !bf.exists()) return null;
        try {
            long stamp = sf.lastModified();
            JSONObject s = new JSONObject(readText(sf));
            Bitmap bg = BitmapFactory.decodeFile(bf.getPath());
            if (bg == null) return null;
            Bitmap fg = null;
            RectF rect = null;
            JSONObject r = s.optJSONObject("fg");
            File ff = new File(d, "fg.png");
            if (r != null && ff.exists()) {
                fg = BitmapFactory.decodeFile(ff.getPath());
                rect = new RectF((float) r.getDouble("x"), (float) r.getDouble("y"),
                        (float) (r.getDouble("x") + r.getDouble("w")), (float) (r.getDouble("y") + r.getDouble("h")));
            }
            return new Scene(ctx, s, stamp, bg, fg, rect);
        } catch (Exception | OutOfMemoryError e) {
            return null;
        }
    }

    private Scene(Context ctx, JSONObject s, long stamp, Bitmap bg, Bitmap fg, RectF fgRect) {
        this.stamp = stamp;
        this.bg = bg;
        this.fg = fg;
        this.fgRect = fgRect;
        W = (float) s.optDouble("screenW", bg.getWidth());
        H = (float) s.optDouble("screenH", bg.getHeight());
        style = s.optString("style", "stack");
        fill = s.optString("fill", "solid");
        datePos = s.optString("datePos", "above");
        showOn = s.optString("showOn", "both");
        size = (float) s.optDouble("size", 0.5);
        x = (float) s.optDouble("x", 0.5);
        y = (float) s.optDouble("y", 0.3);
        gap = (float) s.optDouble("gap", 0.05);
        opacity = Math.max(0f, Math.min(1f, (float) s.optDouble("opacity", 1)));
        outline = (float) s.optDouble("outline", 0.03);
        int c;
        try {
            c = Color.parseColor(s.optString("color", "#ffffff"));
        } catch (Exception e) {
            c = Color.WHITE;
        }
        color = c;
        shadow = s.optBoolean("shadow", false);
        date = s.optBoolean("date", true);
        font = typeface(ctx, s.optString("fontFile", "SixCaps.ttf"));
        dateFont = typeface(ctx, s.optString("dateFont", "Barlow-Medium.ttf"));
        blur = "glass".equals(fill) ? makeBlur(bg, W) : null;
    }

    private static Typeface typeface(Context ctx, String file) {
        try {
            if (file.contains("/") || file.contains("..")) return Typeface.DEFAULT;
            return Typeface.createFromAsset(ctx.getAssets(), "www/fonts/" + file);
        } catch (Exception e) {
            return Typeface.DEFAULT;
        }
    }

    private static String readText(File f) throws Exception {
        try (InputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[(int) f.length()];
            int n = 0;
            while (n < buf.length) {
                int r = in.read(buf, n, buf.length - n);
                if (r < 0) break;
                n += r;
            }
            return new String(buf, 0, n, "UTF-8");
        }
    }

    /** Hintergrund auf 1/10 verkleinert und weichgezeichnet (σ ≈ 2 % der Breite, wie in der Vorschau). */
    private static Bitmap makeBlur(Bitmap bg, float W) {
        int w = Math.max(1, Math.round(bg.getWidth() / 10f));
        int h = Math.max(1, Math.round(bg.getHeight() / 10f));
        Bitmap small = Bitmap.createScaledBitmap(bg, w, h, true).copy(Bitmap.Config.ARGB_8888, true);
        int[] px = new int[w * h];
        small.getPixels(px, 0, w, 0, 0, w, h);
        double sigma = 0.02 * W / 10.0 * (w / (bg.getWidth() / 10f));
        int r = Math.max(1, (int) Math.round((-1 + Math.sqrt(1 + 4 * sigma * sigma)) / 2));
        int[] tmp = new int[w * h];
        for (int pass = 0; pass < 3; pass++) {
            boxBlur(px, tmp, w, h, r, true);
            boxBlur(tmp, px, w, h, r, false);
        }
        small.setPixels(px, 0, w, 0, 0, w, h);
        return small;
    }

    // Kastenfilter in eine Richtung, Ränder werden fortgesetzt
    private static void boxBlur(int[] src, int[] dst, int w, int h, int r, boolean horizontal) {
        int len = horizontal ? w : h;
        int lines = horizontal ? h : w;
        int div = 2 * r + 1;
        for (int line = 0; line < lines; line++) {
            int sa = 0, sr = 0, sg = 0, sb = 0;
            for (int k = -r; k <= r; k++) {
                int c = src[idx(line, clamp(k, len), w, horizontal)];
                sa += c >>> 24;
                sr += (c >> 16) & 255;
                sg += (c >> 8) & 255;
                sb += c & 255;
            }
            for (int i = 0; i < len; i++) {
                dst[idx(line, i, w, horizontal)] = ((sa / div) << 24) | ((sr / div) << 16) | ((sg / div) << 8) | (sb / div);
                int add = src[idx(line, clamp(i + r + 1, len), w, horizontal)];
                int rem = src[idx(line, clamp(i - r, len), w, horizontal)];
                sa += (add >>> 24) - (rem >>> 24);
                sr += ((add >> 16) & 255) - ((rem >> 16) & 255);
                sg += ((add >> 8) & 255) - ((rem >> 8) & 255);
                sb += (add & 255) - (rem & 255);
            }
        }
    }

    private static int clamp(int i, int len) {
        return i < 0 ? 0 : i >= len ? len - 1 : i;
    }

    private static int idx(int line, int i, int w, boolean horizontal) {
        return horizontal ? line * w + i : i * w + line;
    }

    boolean clockOn(boolean locked, boolean preview) {
        if (preview || "both".equals(showOn)) return true;
        return "lock".equals(showOn) == locked;
    }

    /** Zeichnet das Design bildschirmfüllend (zugeschnitten wie „cover“) auf eine Fläche w × h. */
    void draw(Canvas c, int w, int h, boolean showClock, boolean is24, Date now) {
        c.drawColor(Color.BLACK);
        float s = Math.max(w / W, h / H);
        c.save();
        c.translate((w - W * s) / 2f, (h - H * s) / 2f);
        c.scale(s, s);
        Paint img = new Paint(Paint.FILTER_BITMAP_FLAG | Paint.ANTI_ALIAS_FLAG);
        c.drawBitmap(bg, null, new RectF(0, 0, W, H), img);
        if (showClock) drawClock(c, now, is24);
        if (fg != null && fgRect != null) c.drawBitmap(fg, null, fgRect, img);
        c.restore();
    }

    private static String two(int v) {
        return v < 10 ? "0" + v : String.valueOf(v);
    }

    private String[] lines(Date now, boolean is24) {
        Calendar cal = Calendar.getInstance();
        cal.setTime(now);
        int h = cal.get(Calendar.HOUR_OF_DAY);
        if (!is24) h = h % 12 == 0 ? 12 : h % 12;
        String mm = two(cal.get(Calendar.MINUTE));
        if ("stack".equals(style)) return new String[]{two(h), mm};
        return new String[]{(is24 ? two(h) : String.valueOf(h)) + ":" + mm};
    }

    private static String dateText(Date now) {
        Locale loc = Locale.getDefault();
        String pattern = android.text.format.DateFormat.getBestDateTimePattern(loc, "EEEdMMMM");
        return new SimpleDateFormat(pattern, loc).format(now);
    }

    private static int withAlpha(int color, float a) {
        return (Math.round(Math.max(0f, Math.min(1f, a)) * 255) << 24) | (color & 0xFFFFFF);
    }

    private void drawClock(Canvas c, Date now, boolean is24) {
        float fpx = size * W;
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setTypeface(font);
        p.setTextSize(fpx);
        p.setTextAlign(Paint.Align.CENTER);
        p.setStrokeJoin(Paint.Join.ROUND);
        // Höhe der Ziffern wie measureText(...).actualBoundingBox* im Browser
        Path path = new Path();
        p.getTextPath("0123456789", 0, 10, 0, 0, path);
        RectF b = new RectF();
        path.computeBounds(b, true);
        float asc = -b.top, desc = b.bottom;
        float lineH = asc + desc;
        String[] ls = lines(now, is24);
        float g = "stack".equals(style) ? gap * fpx : 0;
        float blockH = ls.length * lineH + (ls.length - 1) * g;
        float cx = x * W;
        float top = y * H - blockH / 2f;

        if (shadow) p.setShadowLayer(0.0125f * W, 0, 0.004f * W, 0x59000000);
        for (int i = 0; i < ls.length; i++) {
            float base = top + i * (lineH + g) + asc;
            if ("outline".equals(fill)) {
                p.setStyle(Paint.Style.STROKE);
                p.setStrokeWidth(outline * fpx);
                p.setColor(withAlpha(color, opacity));
                c.drawText(ls[i], cx, base, p);
            } else if ("glass".equals(fill)) {
                Paint gp = new Paint(p);
                gp.setStyle(Paint.Style.FILL);
                if (blur != null) {
                    BitmapShader sh = new BitmapShader(blur, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
                    Matrix m = new Matrix();
                    m.setScale(W / blur.getWidth(), H / blur.getHeight());
                    sh.setLocalMatrix(m);
                    gp.setShader(sh);
                    gp.setAlpha(Math.round(opacity * 255));
                    c.drawText(ls[i], cx, base, gp);
                }
                Paint tint = new Paint(p);
                tint.clearShadowLayer();
                tint.setStyle(Paint.Style.FILL);
                tint.setColor(withAlpha(color, 0.28f * opacity));
                c.drawText(ls[i], cx, base, tint);
                Paint edge = new Paint(tint);
                edge.setStyle(Paint.Style.STROKE);
                edge.setStrokeWidth(Math.max(1f, 0.012f * fpx));
                edge.setColor(withAlpha(Color.WHITE, 0.55f * opacity));
                c.drawText(ls[i], cx, base, edge);
            } else {
                p.setStyle(Paint.Style.FILL);
                p.setColor(withAlpha(color, opacity));
                c.drawText(ls[i], cx, base, p);
            }
        }
        if (date) {
            float ds = Math.max(0.034f * W, fpx * 0.09f);
            float dateBase = "below".equals(datePos) ? top + blockH + ds * 1.2f : top - ds * 0.5f;
            Paint dp = new Paint(Paint.ANTI_ALIAS_FLAG);
            dp.setTypeface(dateFont);
            dp.setTextSize(ds);
            dp.setTextAlign(Paint.Align.CENTER);
            if (shadow) dp.setShadowLayer(0.0125f * W, 0, 0.004f * W, 0x59000000);
            dp.setColor("glass".equals(fill) ? withAlpha(Color.WHITE, 0.92f * opacity) : withAlpha(color, opacity));
            c.drawText(dateText(now), cx, dateBase, dp);
        }
    }
}
