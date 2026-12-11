package de.tiefenuhr.app;

import android.app.KeyguardManager;
import android.app.WallpaperColors;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Shader;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.service.wallpaper.WallpaperService;
import android.text.format.DateFormat;
import android.view.SurfaceHolder;

import java.util.Date;

/**
 * Live-Hintergrund: Foto, darüber die Uhr, darüber das freigestellte Motiv.
 * Gezeichnet wird nur, wenn sich etwas ändert: jede Minute, beim Sperren/Entsperren und wenn ein neues Design gespeichert wurde.
 */
public class DepthWallpaper extends WallpaperService {

    @Override
    public Engine onCreateEngine() {
        return new DepthEngine();
    }

    private class DepthEngine extends Engine {
        private final Handler handler = new Handler(Looper.getMainLooper());
        private Scene scene;
        private boolean visible;
        private boolean registered;
        private int width, height;
        private final Runnable redraw = new Runnable() {
            @Override
            public void run() {
                draw();
            }
        };

        private final BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (!visible) return;
                draw();
                // Nach dem Entsperren/Einschalten ist der Sperrzustand manchmal erst kurz danach aktuell
                handler.removeCallbacks(redraw);
                handler.postDelayed(redraw, 400);
            }
        };

        @Override
        public void onCreate(SurfaceHolder surfaceHolder) {
            super.onCreate(surfaceHolder);
            setTouchEventsEnabled(false);
            scene = Scene.load(DepthWallpaper.this);
        }

        @Override
        public void onDestroy() {
            unregister();
            handler.removeCallbacksAndMessages(null);
            super.onDestroy();
        }

        private void register() {
            if (registered) return;
            IntentFilter f = new IntentFilter();
            f.addAction(Intent.ACTION_TIME_TICK);
            f.addAction(Intent.ACTION_TIME_CHANGED);
            f.addAction(Intent.ACTION_TIMEZONE_CHANGED);
            f.addAction(Intent.ACTION_SCREEN_ON);
            f.addAction(Intent.ACTION_SCREEN_OFF);
            f.addAction(Intent.ACTION_USER_PRESENT);
            if (Build.VERSION.SDK_INT >= 33) {
                registerReceiver(receiver, f, 4 /* Context.RECEIVER_NOT_EXPORTED */);
            } else {
                registerReceiver(receiver, f);
            }
            registered = true;
        }

        private void unregister() {
            if (!registered) return;
            try {
                unregisterReceiver(receiver);
            } catch (IllegalArgumentException ignored) {
            }
            registered = false;
        }

        @Override
        public void onVisibilityChanged(boolean v) {
            visible = v;
            if (v) {
                register();
                draw();
                handler.removeCallbacks(redraw);
                handler.postDelayed(redraw, 400);
            } else {
                unregister();
                handler.removeCallbacks(redraw);
            }
        }

        @Override
        public void onSurfaceChanged(SurfaceHolder holder, int format, int w, int h) {
            super.onSurfaceChanged(holder, format, w, h);
            width = w;
            height = h;
            draw();
        }

        @Override
        public void onSurfaceRedrawNeeded(SurfaceHolder holder) {
            super.onSurfaceRedrawNeeded(holder);
            draw();
        }

        @Override
        public void onSurfaceDestroyed(SurfaceHolder holder) {
            visible = false;
            unregister();
            super.onSurfaceDestroyed(holder);
        }

        @Override
        public WallpaperColors onComputeColors() {
            Scene s = scene;
            if (s == null || Build.VERSION.SDK_INT < 27) return null;
            try {
                Bitmap small = Bitmap.createScaledBitmap(s.bg, Math.max(1, s.bg.getWidth() / 8), Math.max(1, s.bg.getHeight() / 8), true);
                return WallpaperColors.fromBitmap(small);
            } catch (Exception e) {
                return null;
            }
        }

        private boolean locked() {
            KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
            return km != null && km.isKeyguardLocked();
        }

        private void draw() {
            // Neues Design gespeichert?
            long stamp = Scene.stampOf(DepthWallpaper.this);
            if (scene == null ? stamp != 0 : stamp != scene.stamp) {
                scene = Scene.load(DepthWallpaper.this);
                if (Build.VERSION.SDK_INT >= 27) notifyColorsChanged();
            }
            SurfaceHolder holder = getSurfaceHolder();
            int w = width > 0 ? width : holder.getSurfaceFrame().width();
            int h = height > 0 ? height : holder.getSurfaceFrame().height();
            if (w <= 0 || h <= 0) return;
            Canvas c = null;
            try {
                c = holder.lockCanvas();
                if (c == null) return;
                if (scene != null) {
                    scene.draw(c, w, h, scene.clockOn(locked(), isPreview()), DateFormat.is24HourFormat(DepthWallpaper.this), new Date());
                } else {
                    drawEmpty(c, w, h);
                }
            } catch (Exception ignored) {
            } finally {
                if (c != null) {
                    try {
                        holder.unlockCanvasAndPost(c);
                    } catch (Exception ignored) {
                    }
                }
            }
        }

        private void drawEmpty(Canvas c, int w, int h) {
            Paint bg = new Paint();
            bg.setShader(new LinearGradient(0, 0, 0, h, 0xFF2A1630, 0xFF0E0F13, Shader.TileMode.CLAMP));
            c.drawRect(0, 0, w, h, bg);
            Paint t = new Paint(Paint.ANTI_ALIAS_FLAG);
            t.setColor(Color.WHITE);
            t.setTextAlign(Paint.Align.CENTER);
            t.setTextSize(w * 0.05f);
            c.drawText("Tiefenuhr", w / 2f, h * 0.45f, t);
            t.setTextSize(w * 0.035f);
            t.setColor(0xB3FFFFFF);
            c.drawText("Öffne die App und gestalte dein Design", w / 2f, h * 0.5f, t);
        }
    }
}
