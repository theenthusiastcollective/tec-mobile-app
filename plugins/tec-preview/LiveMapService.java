package com.teccarclub.preview;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.webkit.CookieManager;
import com.teccarclub.app.R;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import org.json.JSONArray;
import org.json.JSONObject;

public final class LiveMapService extends Service {
    static final String OWNER = "tec.live.owner";
    private static final String STOP = "com.teccarclub.preview.STOP_LIVE_MAP";
    private static final String CHANNEL = "tec-live-map";
    private static final String ORIGIN = "https://teccarclub.com";
    private static final int NOTIFICATION_ID = 31057;
    private static final int UPDATE_MS = 4500;
    private static final long LEASE_MS = 19000;
    private static final ExecutorService network = Executors.newSingleThreadExecutor();
    private static volatile LiveMapService active;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private LocationManager manager;
    private Location fix;
    private String owner;
    private String session;
    private long readyAt;
    private long lastReply;
    private boolean busy;
    private boolean canSkipCountdown;
    private final Runnable beginListening = this::listen;
    private JSONArray nearby = new JSONArray();
    private String mode = "starting";
    private final LocationListener listener = new LocationListener() {
        @Override public void onLocationChanged(Location location) {
            if (fix == null || location.getElapsedRealtimeNanos() >= fix.getElapsedRealtimeNanos()) fix = location;
        }
        @Override public void onProviderEnabled(String provider) {}
        @Override public void onProviderDisabled(String provider) {}
        @Override public void onStatusChanged(String provider,int status,Bundle extras) {}
    };

    static boolean noticeAllowed(MemberPreviewActivity activity) {
        NotificationManager notifications = activity.getSystemService(NotificationManager.class);
        if (!notifications.areNotificationsEnabled()) return false;
        if (Build.VERSION.SDK_INT < 26) return true;
        NotificationChannel channel = notifications.getNotificationChannel(CHANNEL);
        return channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    static JSONObject state(String memberId) throws Exception {
        LiveMapService live = active;
        JSONObject data = new JSONObject().put("mode","off");
        if (live == null || !memberId.equals(live.owner)) return data;
        long now = SystemClock.elapsedRealtime();
        long seconds = Math.max(0,(live.readyAt-now+999)/1000);
        boolean display = "live".equals(live.mode) && now-live.lastReply<LEASE_MS;
        return data.put("mode",display ? "live" : "live".equals(live.mode) ? "reconnecting" : live.mode)
            .put("seconds",seconds).put("members",display ? live.nearby : new JSONArray())
            .put("canSkipCountdown",live.canSkipCountdown && "countdown".equals(live.mode) && seconds>0);
    }

    static void skipCountdown(String memberId, Consumer<Boolean> complete) {
        LiveMapService live = active;
        if (live == null || !memberId.equals(live.owner) || !live.canSkipCountdown
                || !"countdown".equals(live.mode) || live.session == null) {
            complete.accept(false);
            return;
        }
        String current = live.session;
        live.send("skip",current,null,(reply,code) -> {
            if (!current.equals(live.session)) { complete.accept(false); return; }
            if (code != 200 || !reply.optBoolean("ok")) { complete.accept(false); return; }
            if ("countdown".equals(live.mode)) {
                live.handler.removeCallbacks(live.beginListening);
                live.readyAt = SystemClock.elapsedRealtime();
                live.listen();
            }
            complete.accept(true);
        });
    }

    static void stopForAccountChange(String memberId) {
        if (active != null && (memberId == null || !memberId.equals(active.owner))) active.finishSharing();
    }

    private Notification notification(boolean sharing) {
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26) manager.createNotificationChannel(
            new NotificationChannel(CHANNEL,"TEC Live Map",NotificationManager.IMPORTANCE_LOW));
        PendingIntent stop = PendingIntent.getService(this,1,new Intent(this,LiveMapService.class).setAction(STOP),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        PendingIntent open = PendingIntent.getActivity(this,0,new Intent(this,MemberPreviewActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder notification=Build.VERSION.SDK_INT>=26 ? new Notification.Builder(this,CHANNEL) : new Notification.Builder(this);
        return notification.setSmallIcon(R.drawable.ic_tec_announcement)
            .setContentTitle(sharing ? "TEC Live Map is on" : "Starting TEC Live Map")
            .setContentText(sharing ? "You’re sharing your live location." : "Preparing to share your live location.")
            .setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true)
            .addAction(new Notification.Action.Builder(null,sharing ? "Stop Sharing" : "Cancel",stop).build()).build();
    }

    @Override public int onStartCommand(Intent intent,int flags,int startId) {
        if (intent == null || STOP.equals(intent.getAction())) {
            finishSharing();
            return START_NOT_STICKY;
        }
        if (session != null) return START_NOT_STICKY;
        owner = intent.getStringExtra(OWNER);
        if (owner == null) { stopSelf(); return START_NOT_STICKY; }
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID,notification(false),ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            else startForeground(NOTIFICATION_ID,notification(false));
        } catch (RuntimeException denied) {
            stopSelf();
            return START_NOT_STICKY;
        }
        active = this;
        session = UUID.randomUUID().toString();
        String current = session;
        send("start",current,null,(reply,code) -> {
            if (!current.equals(session)) return;
            if (code != 200) { finishSharing(); return; }
            mode = "countdown";
            canSkipCountdown = reply.optBoolean("canSkipCountdown");
            readyAt = SystemClock.elapsedRealtime()+Math.max(30000,reply.optLong("waitMs"));
            handler.postDelayed(beginListening,readyAt-SystemClock.elapsedRealtime());
        });
        return START_NOT_STICKY;
    }

    private void listen() {
        if (session == null) return;
        mode = "locating";
        manager = getSystemService(LocationManager.class);
        boolean watching = false;
        try {
            for (String provider : new String[]{LocationManager.GPS_PROVIDER,LocationManager.NETWORK_PROVIDER}) {
                if (!manager.isProviderEnabled(provider)) continue;
                if (LocationManager.GPS_PROVIDER.equals(provider)
                        && checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) continue;
                manager.requestLocationUpdates(provider,UPDATE_MS,0,listener,Looper.getMainLooper());
                watching = true;
            }
        } catch (RuntimeException denied) { finishSharing(); return; }
        if (!watching) { finishSharing(); return; }
        report();
    }

    private void report() {
        if (session == null) return;
        long now = SystemClock.elapsedRealtime();
        if (!busy && fix != null && fix.getElapsedRealtimeNanos()/1000000>=readyAt
                && now-fix.getElapsedRealtimeNanos()/1000000<=LEASE_MS) {
            String current = session;
            busy = true;
            send("position",current,fix,(reply,code) -> {
                if (!current.equals(session)) return;
                busy = false;
                if (code == 409 || code == 401 || code == 403) { finishSharing(); return; }
                if (code != 200) { if (!"locating".equals(mode)) mode = "reconnecting"; return; }
                JSONArray pins = reply.optJSONArray("members");
                if (pins == null || pins.length() == 0) return;
                nearby = pins;
                lastReply = SystemClock.elapsedRealtime();
                if (!"live".equals(mode)) getSystemService(NotificationManager.class).notify(NOTIFICATION_ID,notification(true));
                mode = "live";
            });
        }
        handler.postDelayed(this::report,UPDATE_MS);
    }

    private void finishSharing() {
        clearSession();
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    private void clearSession() {
        String old = session;
        session = null;
        if (active == this) active = null;
        handler.removeCallbacksAndMessages(null);
        nearby = new JSONArray();
        fix = null;
        if (manager != null) {
            try { manager.removeUpdates(listener); } catch (SecurityException ignored) {}
        }
        if (old != null) send("stop",old,null,null);
    }

    @Override public void onDestroy() {
        clearSession();
        super.onDestroy();
    }
    @Override public IBinder onBind(Intent intent) { return null; }

    private interface Reply { void accept(JSONObject json,int code); }

    private void send(String action,String current,Location location,Reply callback) {
        String cookie = CookieManager.getInstance().getCookie(ORIGIN+"/api/live-map");
        String memberId = owner;
        network.execute(() -> {
            JSONObject result = new JSONObject();
            int code = 0;
            HttpURLConnection connection = null;
            try {
                if (cookie == null) throw new IllegalStateException();
                JSONObject payload = new JSONObject().put("action",action).put("owner",memberId).put("sessionId",current);
                if (location != null) payload.put("lat",location.getLatitude()).put("lng",location.getLongitude());
                connection = (HttpURLConnection)new URL(ORIGIN+"/api/live-map").openConnection();
                connection.setInstanceFollowRedirects(false);
                connection.setRequestMethod("POST");
                connection.setConnectTimeout(5000);
                connection.setReadTimeout(6000);
                connection.setRequestProperty("Content-Type","application/json");
                connection.setRequestProperty("Origin",ORIGIN);
                connection.setRequestProperty("X-TEC-Request","1");
                connection.setRequestProperty("Cookie",cookie);
                connection.setDoOutput(true);
                try (OutputStream output=connection.getOutputStream()) { output.write(payload.toString().getBytes(StandardCharsets.UTF_8)); }
                code = connection.getResponseCode();
                if (code == 200) {
                    try (InputStream input=connection.getInputStream()) {
                        ByteArrayOutputStream data = new ByteArrayOutputStream();
                        byte[] buffer = new byte[2048];
                        int size;
                        while ((size=input.read(buffer))!=-1 && data.size()+size<=65536) data.write(buffer,0,size);
                        result = new JSONObject(new String(data.toByteArray(),StandardCharsets.UTF_8));
                    }
                }
            } catch (Exception ignored) {
                if (code == 200) code = 0;
            } finally {
                if (connection != null) connection.disconnect();
            }
            if (callback != null) {
                JSONObject response=result;
                int status=code;
                handler.post(() -> callback.accept(response,status));
            }
        });
    }
}
