package de.couchremote.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadata;
import android.media.VolumeProvider;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;

import org.json.JSONObject;

import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

/**
 * Zeigt das, was am PC läuft, als Medien-Benachrichtigung – mit Play/Pause, Spulen und "Weiter"
 * auf dem Sperrbildschirm, in der Benachrichtigungsleiste, auf Bluetooth-Kopfhörern und Smartwatches.
 */
public class RemoteService extends Service {

    public static final String ACTION_START = "de.couchremote.app.START";
    public static final String ACTION_STOP = "de.couchremote.app.STOP";
    static final String ACTION_TOGGLE = "de.couchremote.app.TOGGLE";
    static final String ACTION_BACK = "de.couchremote.app.BACK";
    static final String ACTION_FORWARD = "de.couchremote.app.FORWARD";
    static final String ACTION_NEXT = "de.couchremote.app.NEXT";
    private static final String CHANNEL = "remote";
    private static final int NOTIFICATION_ID = 7;
    private static final String CUSTOM_BACK = "back10";
    private static final String CUSTOM_FORWARD = "forward10";
    private static final String CUSTOM_INTRO = "intro";

    private PcClient client;
    private MediaSession session;
    private NotificationManager notifications;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService commands = Executors.newSingleThreadExecutor();
    private ScheduledExecutorService poller;
    private ScheduledFuture<?> pollTask;
    RemoteVolume volumeProvider;

    // Zuletzt bekannter Zustand
    private String title = "", subtitle = "", app = "", thumbId, artThumbId;
    private Bitmap art;
    private boolean playing, connected, canSeek, canNext, canPrev;
    private long positionMs, durationMs;
    private float rate = 1f;
    private int failures;
    private long firstFailure;
    private String lastKey = "";
    /** Läuft der Dienst gerade? (Damit die App ihn nicht nur zum Beenden startet.) */
    static volatile boolean running;

    /** Knöpfe aus Benachrichtigung, Sperrbildschirm, Kopfhörern und Uhr → Befehle an den PC. */
    final MediaSession.Callback sessionCallback = new MediaSession.Callback() {
        @Override
        public void onPlay() {
            send("{\"action\":\"play\"}");
        }

        @Override
        public void onPause() {
            send("{\"action\":\"pause\"}");
        }

        @Override
        public void onStop() {
            send("{\"action\":\"pause\"}");
        }

        @Override
        public void onSkipToNext() {
            send("{\"action\":\"next\"}");
        }

        @Override
        public void onSkipToPrevious() {
            send("{\"action\":\"previous\"}");
        }

        @Override
        public void onFastForward() {
            send("{\"action\":\"seekBy\",\"seconds\":10}");
        }

        @Override
        public void onRewind() {
            send("{\"action\":\"seekBy\",\"seconds\":-10}");
        }

        @Override
        public void onSeekTo(long pos) {
            positionMs = pos;
            send("{\"action\":\"seek\",\"position\":" + String.format(Locale.US, "%.2f", pos / 1000.0) + "}");
        }

        @Override
        public void onCustomAction(String action, Bundle extras) {
            if (CUSTOM_BACK.equals(action)) onRewind();
            else if (CUSTOM_FORWARD.equals(action)) onFastForward();
            else if (CUSTOM_INTRO.equals(action)) sendPath("/api/skip", "{\"what\":\"intro\"}");
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
        client = new PcClient(this);
        notifications = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "PC-Steuerung", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Steuerung der PC-Wiedergabe in der Benachrichtigung und auf dem Sperrbildschirm");
            ch.setShowBadge(false);
            notifications.createNotificationChannel(ch);
        }
        session = new MediaSession(this, "CouchRemote");
        session.setCallback(sessionCallback);
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        session.setSessionActivity(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        volumeProvider = new RemoteVolume();
        session.setPlaybackToRemote(volumeProvider);
        session.setActive(true);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? ACTION_START : intent.getAction();
        if (ACTION_STOP.equals(action) || !client.hasServer() || !client.notificationEnabled()) {
            // Auch beim Beenden kurz in den Vordergrund, sonst beschwert sich Android über startForegroundService
            goForeground();
            stopEverything();
            return START_NOT_STICKY;
        }
        goForeground();
        if (ACTION_TOGGLE.equals(action)) send("{\"action\":\"toggle\"}");
        else if (ACTION_BACK.equals(action)) send("{\"action\":\"seekBy\",\"seconds\":-10}");
        else if (ACTION_FORWARD.equals(action)) send("{\"action\":\"seekBy\",\"seconds\":10}");
        else if (ACTION_NEXT.equals(action)) send("{\"action\":\"next\"}");
        startPolling();
        return START_STICKY;
    }

    private void goForeground() {
        Notification n = buildNotification();
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
        } else {
            startForeground(NOTIFICATION_ID, n);
        }
    }

    private void stopEverything() {
        if (pollTask != null) pollTask.cancel(true);
        if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        running = false;
        if (poller != null) poller.shutdownNow();
        commands.shutdownNow();
        if (session != null) {
            session.setActive(false);
            session.release();
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    // ------------------------------------------------------------ Abfrage

    private void startPolling() {
        if (poller == null) poller = Executors.newSingleThreadScheduledExecutor();
        if (pollTask != null && !pollTask.isDone()) return;
        pollTask = poller.scheduleWithFixedDelay(new Runnable() {
            @Override
            public void run() {
                poll();
            }
        }, 0, 1500, TimeUnit.MILLISECONDS);
    }

    private void poll() {
        if (!client.hasServer()) {
            main.post(new Runnable() {
                @Override
                public void run() {
                    stopEverything();
                }
            });
            return;
        }
        PcClient.Response r = client.request("GET", "/api/state", null, 4000);
        if (!r.ok()) {
            failures++;
            if (failures == 1) firstFailure = SystemClock.elapsedRealtime();
            if (failures >= 2) applyDisconnected();
            // PC lange nicht erreichbar (ausgeschaltet?) → Benachrichtigung entfernen
            if (SystemClock.elapsedRealtime() - firstFailure > 15 * 60 * 1000L) {
                main.post(new Runnable() {
                    @Override
                    public void run() {
                        stopEverything();
                    }
                });
            }
            return;
        }
        failures = 0;
        try {
            apply(new JSONObject(r.body));
        } catch (Exception ignored) {
        }
    }

    private void applyDisconnected() {
        if (!connected && failures > 2) return;
        connected = false;
        main.post(new Runnable() {
            @Override
            public void run() {
                updateSession();
            }
        });
    }

    private synchronized void apply(JSONObject state) {
        connected = true;
        JSONObject m = state.optJSONObject("media");
        JSONObject vol = state.optJSONObject("volume");
        if (vol != null) volumeProvider.update((int) Math.round(vol.optDouble("level", 0) * 100));
        if (m == null) {
            title = "Am PC läuft gerade nichts";
            subtitle = client.name();
            app = "";
            playing = false;
            canSeek = canNext = canPrev = false;
            positionMs = durationMs = 0;
            thumbId = null;
        } else {
            title = m.optString("title", "");
            if (title.isEmpty()) title = m.optString("app", "Wiedergabe");
            String artist = m.optString("artist", "");
            app = m.optString("app", "");
            subtitle = artist.isEmpty() ? app : artist + " · " + app;
            playing = "playing".equals(m.optString("status"));
            canSeek = m.optBoolean("canSeek");
            canNext = m.optBoolean("canNext");
            canPrev = m.optBoolean("canPrev");
            positionMs = (long) (m.optDouble("position", 0) * 1000);
            durationMs = (long) (m.optDouble("duration", 0) * 1000);
            rate = (float) m.optDouble("rate", 1);
            thumbId = m.isNull("thumb") ? null : m.optString("thumb", null);
        }
        if (thumbId != null && !thumbId.equals(artThumbId)) {
            PcClient.Response t = client.request("GET", "/api/thumb?id=" + Uri.encode(thumbId), null, 5000);
            if (t.ok() && t.bytes != null) {
                Bitmap b = BitmapFactory.decodeByteArray(t.bytes, 0, t.bytes.length);
                if (b != null) {
                    art = scale(b, 512);
                    artThumbId = thumbId;
                }
            }
        } else if (thumbId == null) {
            art = null;
            artThumbId = null;
        }
        main.post(new Runnable() {
            @Override
            public void run() {
                updateSession();
            }
        });
    }

    private static Bitmap scale(Bitmap b, int max) {
        int w = b.getWidth(), h = b.getHeight();
        if (w <= max && h <= max) return b;
        float f = Math.min((float) max / w, (float) max / h);
        return Bitmap.createScaledBitmap(b, Math.max(1, Math.round(w * f)), Math.max(1, Math.round(h * f)), true);
    }

    private void updateSession() {
        MediaMetadata.Builder meta = new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, connected ? title : "PC nicht erreichbar")
                .putString(MediaMetadata.METADATA_KEY_ARTIST, connected ? subtitle : "CouchRemote verbindet erneut …")
                .putString(MediaMetadata.METADATA_KEY_ALBUM, app)
                .putLong(MediaMetadata.METADATA_KEY_DURATION, canSeek ? durationMs : -1);
        if (art != null) meta.putBitmap(MediaMetadata.METADATA_KEY_ART, art);
        session.setMetadata(meta.build());

        long actions = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE
                | PlaybackState.ACTION_STOP | PlaybackState.ACTION_FAST_FORWARD | PlaybackState.ACTION_REWIND
                | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS;
        if (canSeek) actions |= PlaybackState.ACTION_SEEK_TO;
        PlaybackState.Builder st = new PlaybackState.Builder()
                .setActions(actions)
                .setState(playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                        canSeek ? positionMs : PlaybackState.PLAYBACK_POSITION_UNKNOWN, playing ? rate : 0f, SystemClock.elapsedRealtime())
                .addCustomAction(new PlaybackState.CustomAction.Builder(CUSTOM_BACK, "10 s zurück", R.drawable.ic_replay10).build())
                .addCustomAction(new PlaybackState.CustomAction.Builder(CUSTOM_FORWARD, "10 s vor", R.drawable.ic_forward10).build())
                .addCustomAction(new PlaybackState.CustomAction.Builder(CUSTOM_INTRO, "Intro überspringen", R.drawable.ic_skip).build());
        session.setPlaybackState(st.build());

        String key = title + "|" + subtitle + "|" + playing + "|" + connected + "|" + artThumbId;
        if (!key.equals(lastKey)) {
            lastKey = key;
            try {
                notifications.notify(NOTIFICATION_ID, buildNotification());
            } catch (Exception ignored) {
            }
        }
    }

    private PendingIntent servicePI(String action, int code) {
        Intent i = new Intent(this, RemoteService.class).setAction(action);
        return PendingIntent.getService(this, code, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    @SuppressWarnings("deprecation")
    private Notification buildNotification() {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        b.setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(connected ? title : (title.isEmpty() ? "CouchRemote" : "PC nicht erreichbar"))
                .setContentText(connected ? subtitle : "Verbinde mit " + client.name() + " …")
                .setContentIntent(PendingIntent.getActivity(this, 1, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT))
                .setOngoing(true)
                .setShowWhen(false)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setColor(0xFF7C5CFF);
        if (art != null) b.setLargeIcon(art);
        b.addAction(new Notification.Action.Builder(R.drawable.ic_replay10, "10 s zurück", servicePI(ACTION_BACK, 11)).build());
        b.addAction(new Notification.Action.Builder(playing ? R.drawable.ic_pause : R.drawable.ic_play,
                playing ? "Pause" : "Abspielen", servicePI(ACTION_TOGGLE, 12)).build());
        b.addAction(new Notification.Action.Builder(R.drawable.ic_forward10, "10 s vor", servicePI(ACTION_FORWARD, 13)).build());
        b.addAction(new Notification.Action.Builder(R.drawable.ic_next, "Weiter", servicePI(ACTION_NEXT, 14)).build());
        b.addAction(new Notification.Action.Builder(R.drawable.ic_close, "Beenden", servicePI(ACTION_STOP, 15)).build());
        b.setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0, 1, 2));
        return b.build();
    }

    // ------------------------------------------------------------ Befehle

    private void send(final String json) {
        sendPath("/api/control", json);
    }

    private void sendPath(final String path, final String json) {
        commands.execute(new Runnable() {
            @Override
            public void run() {
                PcClient.Response r = client.request("POST", path, json, 6000);
                if (r.ok()) {
                    try {
                        JSONObject o = new JSONObject(r.body);
                        JSONObject state = o.optJSONObject("state");
                        if (state != null) apply(state);
                    } catch (Exception ignored) {
                    }
                }
            }
        });
    }

    /** Lautstärketasten (auch bei gesperrtem Bildschirm) → PC-Lautstärke. */
    final class RemoteVolume extends VolumeProvider {
        RemoteVolume() {
            super(VolumeProvider.VOLUME_CONTROL_ABSOLUTE, 100, 30);
        }

        void update(final int level) {
            main.post(new Runnable() {
                @Override
                public void run() {
                    if (getCurrentVolume() != level) setCurrentVolume(level);
                }
            });
        }

        @Override
        public void onAdjustVolume(int direction) {
            if (direction == 0) return;
            int target = Math.max(0, Math.min(100, getCurrentVolume() + direction * 4));
            setCurrentVolume(target);
            send("{\"action\":\"volume\",\"level\":" + String.format(Locale.US, "%.2f", target / 100.0) + "}");
        }

        @Override
        public void onSetVolumeTo(int volume) {
            setCurrentVolume(volume);
            send("{\"action\":\"volume\",\"level\":" + String.format(Locale.US, "%.2f", volume / 100.0) + "}");
        }
    }
}
