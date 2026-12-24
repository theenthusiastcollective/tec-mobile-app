package com.teccarclub.preview;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Point;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.net.Uri;
import android.text.TextPaint;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.Toast;
import androidx.webkit.JavaScriptReplyProxy;
import com.google.android.gms.maps.CameraUpdateFactory;
import com.google.android.gms.maps.GoogleMap;
import com.google.android.gms.maps.MapView;
import com.google.android.gms.maps.model.BitmapDescriptorFactory;
import com.google.android.gms.maps.model.LatLng;
import com.google.android.gms.maps.model.MapStyleOptions;
import com.google.android.gms.maps.model.Marker;
import com.google.android.gms.maps.model.MarkerOptions;
import com.google.android.gms.maps.model.TileOverlay;
import com.google.android.gms.maps.model.TileOverlayOptions;
import com.google.android.gms.maps.model.UrlTileProvider;
import java.net.HttpURLConnection;
import java.net.MalformedURLException;
import java.net.URL;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class TecGoogleMap {
    private static final String STREET_STYLE = "["
            + "{\"elementType\":\"geometry\",\"stylers\":[{\"color\":\"#22282e\"}]},"
            + "{\"elementType\":\"labels.text.fill\",\"stylers\":[{\"color\":\"#e0e7ec\"}]},"
            + "{\"elementType\":\"labels.text.stroke\",\"stylers\":[{\"color\":\"#22282e\"}]},"
            + "{\"featureType\":\"poi\",\"elementType\":\"labels\",\"stylers\":[{\"visibility\":\"off\"}]},"
            + "{\"featureType\":\"transit\",\"stylers\":[{\"visibility\":\"off\"}]},"
            + "{\"featureType\":\"water\",\"elementType\":\"geometry\",\"stylers\":[{\"color\":\"#132e43\"}]},"
            + "{\"featureType\":\"poi.park\",\"elementType\":\"geometry\",\"stylers\":[{\"color\":\"#203a32\"}]},"
            + "{\"featureType\":\"road\",\"elementType\":\"geometry.fill\",\"stylers\":[{\"color\":\"#454f59\"}]},"
            + "{\"featureType\":\"road.highway\",\"elementType\":\"geometry.fill\",\"stylers\":[{\"color\":\"#8b714e\"}]}]";

    private TileOverlay radar;
    private int radarFrame;
    private final Context context;
    private final FrameLayout host;
    private final WebView web;
    private final Map<String, Marker> markers = new HashMap<>();
    private final Map<String, Bitmap> markerImages = new HashMap<>();
    private final Set<String> pendingIconImages = new HashSet<>();
    private final ExecutorService iconLoader = Executors.newFixedThreadPool(2);
    private final Rect mapBounds = new Rect();
    private final Rect visibleBounds = new Rect();
    private FrameLayout overlay;
    private MapView view;
    private TecMapControls controls;
    private GoogleMap map;
    private JavaScriptReplyProxy reply;
    private JSONObject lastUpdate;
    private int cameraVersion = -1;
    private boolean follow = true;
    private boolean nightStyle;
    private int bottomPadding;
    private boolean started, resumed, loaded, failed;
    private final Runnable loadTimeout = () -> {
        if (map == null) unavailable();
        else notifyWeb("tiles-pending");
    };

    TecGoogleMap(Context context, FrameLayout host, WebView web) {
        this.context = context;
        this.host = host;
        this.web = web;
    }

    void handle(JSONObject message, JavaScriptReplyProxy reply) throws JSONException {
        this.reply = reply;
        switch (message.getString("action")) {
            case "cover": cover(); break;
            case "hide": hide(); break;
            case "update": show(message); break;
            case "zoom":
                if (map != null) {
                    int delta = message.getInt("delta");
                    follow = false;
                    map.animateCamera(CameraUpdateFactory.zoomBy(delta));
                }
                break;
        }
    }

    private void show(JSONObject update) throws JSONException {
        if (failed) { unavailable(); return; }
        JSONObject area = update.getJSONObject("area");
        JSONObject clip = update.getJSONObject("clip");
        double scale = web.getWidth() / update.getDouble("viewportWidth");
        if (!Double.isFinite(scale) || scale <= 0) { hide(); return; }
        Rect bounds = toPixels(area, scale);
        Rect visible = toPixels(clip, scale);
        if (!visible.intersect(bounds) || !visible.intersect(0, 0, web.getWidth(), web.getHeight())) {
            hide();
            return;
        }
        lastUpdate = update;
        if (view == null) createView();
        if (overlay.getVisibility() != View.VISIBLE && !loaded && resumed) {
            overlay.postDelayed(loadTimeout, 15000);
        }
        if (!bounds.equals(mapBounds) || !visible.equals(visibleBounds)) {
            mapBounds.set(bounds);
            visibleBounds.set(visible);
            FrameLayout.LayoutParams outer = new FrameLayout.LayoutParams(visible.width(), visible.height(), Gravity.TOP | Gravity.LEFT);
            outer.leftMargin = visible.left;
            outer.topMargin = visible.top;
            overlay.setLayoutParams(outer);
            FrameLayout.LayoutParams inner = new FrameLayout.LayoutParams(bounds.width(), bounds.height(), Gravity.TOP | Gravity.LEFT);
            inner.leftMargin = bounds.left - visible.left;
            inner.topMargin = bounds.top - visible.top;
            view.setLayoutParams(inner);
        }
        overlay.setVisibility(View.VISIBLE);
        controls.update(update.optJSONObject("controls"), update.optBoolean("satellite"), update.optBoolean("daylight"));
        updateMap();
    }

    private static Rect toPixels(JSONObject bounds, double scale) throws JSONException {
        return new Rect((int) Math.round(bounds.getDouble("left") * scale),
                (int) Math.round(bounds.getDouble("top") * scale),
                (int) Math.round(bounds.getDouble("right") * scale),
                (int) Math.round(bounds.getDouble("bottom") * scale));
    }

    private void createView() {
        overlay = new FrameLayout(context);
        overlay.setVisibility(View.GONE);
        host.addView(overlay);
        view = new MapView(context);
        overlay.addView(view);
        controls = new TecMapControls(context, action -> notifyWeb("control:" + action));
        overlay.addView(controls, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT));
        controls.setVisibility(View.GONE);
        view.onCreate(null);
        if (started) view.onStart();
        if (resumed) view.onResume();
        view.getMapAsync(googleMap -> {
            map = googleMap;
            map.getUiSettings().setMapToolbarEnabled(false);
            map.getUiSettings().setTiltGesturesEnabled(false);
            map.setMinZoomPreference(5);
            map.setMaxZoomPreference(18);
            map.setOnInfoWindowClickListener(marker -> {
                if (marker.getSnippet() != null) openStationInMaps(marker.getPosition());
            });
            map.setOnCameraMoveStartedListener(reason -> {
                if (reason == GoogleMap.OnCameraMoveStartedListener.REASON_GESTURE) follow = false;
            });
            map.setOnMapLoadedCallback(() -> {
                loaded = true;
                overlay.removeCallbacks(loadTimeout);
                notifyWeb("ready");
            });
            updateMap();
        });
    }

    private void updateMap() {
        if (map == null || lastUpdate == null || failed) return;
        int type = lastUpdate.optBoolean("satellite") ? GoogleMap.MAP_TYPE_HYBRID : GoogleMap.MAP_TYPE_NORMAL;
        boolean applyNight = type == GoogleMap.MAP_TYPE_NORMAL && !lastUpdate.optBoolean("daylight");
        if (map.getMapType() != type || nightStyle != applyNight || cameraVersion == -1) {
            map.setMapType(type);
            map.setMapStyle(applyNight ? new MapStyleOptions(STREET_STYLE) : null);
            nightStyle = applyNight;
        }
        JSONObject mapControls = lastUpdate.optJSONObject("controls");
        int padding = mapControls == null ? 0 : dp(mapControls.optBoolean("backup") ? 166 : 118);
        if (bottomPadding != padding) {
            map.setPadding(0, 0, 0, padding);
            bottomPadding = padding;
        }
        int requestedCamera = lastUpdate.optInt("cameraVersion");
        if (requestedCamera != cameraVersion) {
            JSONObject center = lastUpdate.optJSONObject("center");
            float zoom = lastUpdate.optBoolean("keepZoom") && cameraVersion != -1
                    ? map.getCameraPosition().zoom : (float) lastUpdate.optDouble("zoom", 11);
            if (center != null) map.moveCamera(CameraUpdateFactory.newLatLngZoom(position(center), zoom));
            cameraVersion = requestedCamera;
            follow = lastUpdate.optBoolean("followOwn", true);
        }
        setRadarFrame(lastUpdate.optInt("radarFrame"));
        LatLng own = updateMarkers(lastUpdate.optJSONArray("pins"), lastUpdate.optString("selectedId", ""));
        if (follow && own != null) keepInView(own, mapControls != null);
    }

    private void setRadarFrame(int frame) {
        if (frame == radarFrame) return;
        radarFrame = frame;
        if (radar != null) radar.remove();
        radar = null;
        if (frame <= 0) return;
        radar = map.addTileOverlay(new TileOverlayOptions().transparency(0.5f).tileProvider(new UrlTileProvider(256, 256) {
            @Override public URL getTileUrl(int x, int y, int zoom) {
                double half = 20037508.342789244;
                double step = 2 * half / Math.pow(2, zoom);
                String bbox = (-half + x * step) + "," + (half - (y + 1) * step) + ","
                        + (-half + (x + 1) * step) + "," + (half - y * step);
                try {
                    return new URL("https://mapservices.weather.noaa.gov/eventdriven/rest/services/radar/radar_base_reflectivity/MapServer/export"
                            + "?bbox=" + bbox + "&bboxSR=3857&imageSR=3857&size=256,256&format=png32&transparent=true&f=image&frame=" + frame);
                } catch (MalformedURLException exception) {
                    return null;
                }
            }
        }));
    }

    private void openStationInMaps(LatLng point) {
        String coordinates = point.latitude + "," + point.longitude;
        Intent maps = new Intent(Intent.ACTION_VIEW, Uri.parse("geo:0,0?q=" + Uri.encode(coordinates)));
        try {
            context.startActivity(maps);
        } catch (ActivityNotFoundException missingMaps) {
            Intent web = new Intent(Intent.ACTION_VIEW,
                    Uri.parse("https://www.google.com/maps/search/?api=1&query=" + Uri.encode(coordinates)));
            try {
                context.startActivity(web);
            } catch (ActivityNotFoundException missingBrowser) {
                Toast.makeText(context, "No map app is available.", Toast.LENGTH_SHORT).show();
            }
        }
    }

    private static LatLng position(JSONObject point) {
        return new LatLng(point.optDouble("lat", 0), point.optDouble("lng", 0));
    }

    private LatLng updateMarkers(JSONArray pins, String selectedId) {
        Set<String> seen = new HashSet<>();
        LatLng ownPosition = null;
        for (int i = 0; pins != null && i < pins.length(); i++) {
            JSONObject pin = pins.optJSONObject(i);
            if (pin == null) continue;
            String id = pin.optString("id");
            String name = pin.optString("label");
            String icon = pin.isNull("icon") ? "" : pin.optString("icon");
            String address = null;
            if (pin.optBoolean("opensMaps") || "e85-station".equals(icon)) {
                String key = "e85-station".equals(icon) ? "address" : "note";
                String detail = pin.isNull(key) ? "" : pin.optString(key);
                address = detail.isEmpty() ? "Tap to open in Maps" : detail + "\nTap to open in Maps";
            }
            boolean own = pin.optBoolean("own");
            float zIndex = id.equals(selectedId) ? 2 : own ? 1 : 0;
            LatLng point = position(pin);
            if (own) ownPosition = point;
            seen.add(id);
            Marker marker = markers.get(id);
            if (marker == null) {
                marker = map.addMarker(new MarkerOptions().position(point).title(name).snippet(address).anchor(.5f, 1f)
                        .zIndex(zIndex).icon(BitmapDescriptorFactory.fromBitmap(memberMarker(name, own, icon))));
                if (marker != null) {
                    marker.setTag(icon);
                    markers.put(id, marker);
                }
            } else {
                if (!point.equals(marker.getPosition())) marker.setPosition(point);
                if (marker.getZIndex() != zIndex) marker.setZIndex(zIndex);
                if (!java.util.Objects.equals(address, marker.getSnippet())) {
                    marker.setSnippet(address);
                    if (marker.isInfoWindowShown()) marker.showInfoWindow();
                }
                if (!name.equals(marker.getTitle()) || !icon.equals(marker.getTag())) {
                    marker.setTitle(name);
                    marker.setIcon(BitmapDescriptorFactory.fromBitmap(memberMarker(name, own, icon)));
                    marker.setTag(icon);
                }
            }
        }
        Iterator<Map.Entry<String, Marker>> entries = markers.entrySet().iterator();
        while (entries.hasNext()) {
            Map.Entry<String, Marker> entry = entries.next();
            if (!seen.contains(entry.getKey())) {
                entry.getValue().remove();
                entries.remove();
            }
        }
        return ownPosition;
    }

    private void keepInView(LatLng own, boolean expanded) {
        if (view.getWidth() <= 0 || view.getHeight() <= 0) return;
        Rect usable = new Rect(visibleBounds);
        usable.offset(-mapBounds.left, -mapBounds.top);
        usable.inset(usable.width() / 7, usable.height() / 7);
        if (expanded) {
            usable.top = Math.max(usable.top, Math.max(dp(110), controls.headerBottom()));
            usable.bottom = Math.min(usable.bottom, view.getHeight() - bottomPadding - dp(16));
            usable.right = Math.min(usable.right, view.getWidth() - dp(90));
        }
        if (usable.width() < dp(70) || usable.height() < dp(70)) return;
        Point pin = map.getProjection().toScreenLocation(own);
        if (!usable.contains(pin.x, pin.y)) map.animateCamera(CameraUpdateFactory.newLatLng(own));
    }

    private int dp(int value) {
        return Math.round(value * context.getResources().getDisplayMetrics().density);
    }

    private Bitmap memberMarker(String label, boolean own, String icon) {
        Bitmap art = markerArtwork(icon);
        if (art == null) return memberLabel(label, own);
        TextPaint paint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        paint.setTypeface(Typeface.DEFAULT_BOLD);
        paint.setTextSize(dp(10));
        int padding = dp(5);
        int width = Math.min(dp(110), Math.max(art.getWidth(), (int) Math.ceil(paint.measureText(label)) + 2 * padding));
        int artHeight = art.getHeight();
        int height = artHeight + (int) Math.ceil(paint.descent() - paint.ascent()) + dp(4);
        Bitmap bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        canvas.drawBitmap(art, (width - art.getWidth()) / 2f, 0, null);
        paint.setColor(0xd1000000);
        canvas.drawRoundRect(0, artHeight, width, height, dp(5), dp(5), paint);
        paint.setColor(Color.WHITE);
        paint.setTextAlign(Paint.Align.CENTER);
        String shown = TextUtils.ellipsize(label, paint, width - 2f * padding, TextUtils.TruncateAt.END).toString();
        canvas.drawText(shown, width / 2f, artHeight + dp(2) - paint.ascent(), paint);
        return bitmap;
    }

    private Bitmap markerArtwork(String icon) {
        Bitmap cached = markerImages.get(icon);
        if (cached != null) return cached;
        if (icon.matches("custom-[0-9a-f]{16}")) {
            loadCustomIcon(icon);
            return null;
        }
        if (!icon.matches("[a-z0-9-]{1,24}")) return null;
        try (InputStream stream = context.getAssets().open("member-preview/assets/map-icons/" + icon + ".png")) {
            Bitmap artwork = BitmapFactory.decodeStream(stream);
            if (artwork == null) return null;
            int width = dp(56);
            int height = Math.max(1, Math.round((float) width * artwork.getHeight() / artwork.getWidth()));
            Bitmap scaled = Bitmap.createScaledBitmap(artwork, width, height, true);
            markerImages.put(icon, scaled);
            return scaled;
        } catch (IOException ignored) {
            return null;
        }
    }

    private void loadCustomIcon(String icon) {
        if (iconLoader.isShutdown() || !pendingIconImages.add(icon)) return;
        iconLoader.execute(() -> {
            Bitmap decoded = null;
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL("https://teccarclub.com/api/app-assets/" + icon).openConnection();
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(5000);
                connection.setReadTimeout(5000);
                if (connection.getResponseCode() == 200 && "image/png".equals(connection.getContentType())) {
                    try (InputStream stream = connection.getInputStream()) {
                        Bitmap source = BitmapFactory.decodeStream(stream);
                        if (source != null) {
                            float ratio = Math.min((float) dp(56) / source.getWidth(), (float) dp(42) / source.getHeight());
                            decoded = Bitmap.createScaledBitmap(source,
                                    Math.max(1, Math.round(source.getWidth() * ratio)),
                                    Math.max(1, Math.round(source.getHeight() * ratio)), true);
                        }
                    }
                }
            } catch (IOException ignored) {
                // The default map label remains visible until artwork arrives.
            } finally {
                if (connection != null) connection.disconnect();
            }
            Bitmap image = decoded;
            web.post(() -> {
                if (image == null) {
                    web.postDelayed(() -> pendingIconImages.remove(icon), 30000);
                    return;
                }
                pendingIconImages.remove(icon);
                if (iconLoader.isShutdown()) return;
                markerImages.put(icon,image);
                for (Marker marker : markers.values()) {
                    if (icon.equals(marker.getTag())) {
                        marker.setIcon(BitmapDescriptorFactory.fromBitmap(memberMarker(marker.getTitle(), false, icon)));
                    }
                }
            });
        });
    }

    private Bitmap memberLabel(String label, boolean own) {
        float density = context.getResources().getDisplayMetrics().density;
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setTypeface(Typeface.DEFAULT_BOLD);
        paint.setTextSize(13 * density);
        int width = (int) Math.ceil(paint.measureText(label) + 18 * density);
        int height = (int) Math.ceil(27 * density);
        Bitmap bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        paint.setColor(0xff3a2700);
        canvas.drawRoundRect(0, 0, width, height, 8 * density, 8 * density, paint);
        paint.setColor(own ? 0xffffb137 : 0xffffc857);
        canvas.drawRoundRect(density, density, width - density, height - density, 7 * density, 7 * density, paint);
        paint.setColor(0xff211600);
        canvas.drawText(label, 9 * density, (height - paint.ascent() - paint.descent()) / 2, paint);
        return bitmap;
    }

    // A temporary alert should not remove and rebuild all markers on the UI thread.
    private void cover() {
        lastUpdate = null;
        if (overlay != null) {
            overlay.removeCallbacks(loadTimeout);
            overlay.setVisibility(View.INVISIBLE);
        }
    }

    void hide() {
        lastUpdate = null;
        if (overlay != null) {
            overlay.removeCallbacks(loadTimeout);
            overlay.setVisibility(View.GONE);
        }
        updateMarkers(null, "");
    }

    void unavailable() {
        failed = true;
        hide();
        notifyWeb("unavailable");
    }

    private void notifyWeb(String message) {
        if (reply != null) reply.postMessage(message);
    }

    void onStart() { started = true; if (view != null) view.onStart(); }
    void onResume() {
        resumed = true;
        if (view != null) {
            view.onResume();
            if (!loaded && overlay.getVisibility() == View.VISIBLE) overlay.postDelayed(loadTimeout, 15000);
        }
    }
    void onPause() {
        resumed = false;
        if (view != null) { overlay.removeCallbacks(loadTimeout); view.onPause(); }
    }
    void onStop() { started = false; if (view != null) view.onStop(); }
    void onDestroy() { hide(); iconLoader.shutdownNow(); if (view != null) view.onDestroy(); }
    void onLowMemory() { if (view != null) view.onLowMemory(); }
}
