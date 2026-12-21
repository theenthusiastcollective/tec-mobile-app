package com.teccarclub.preview;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.TextUtils;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.ContextCompat;
import androidx.core.content.pm.PackageInfoCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import android.widget.FrameLayout;
import android.widget.Toast;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.FilterInputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Locale;
import java.util.UUID;
import org.json.JSONException;
import org.json.JSONObject;

public final class MemberPreviewActivity extends ComponentActivity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String HOME = "https://" + HOST + "/index.html";
    private static final String CLUB_HOST = "teccarclub.com";
    private static final String MEMBER_ROOT = "/_tec-android/";
    private static final String MEMBER = "https://" + CLUB_HOST + MEMBER_ROOT + "member.html";
    private static final String MEMBER_LAUNCH = MEMBER + "?launch";
    private WebView web;
    private TecGoogleMap googleMap;
    private String pendingEmailToken;
    private String pendingPushTarget;
    private String pendingPushMember;
    private boolean pendingDirectPush;
    private JavaScriptReplyProxy pendingPermissionReply;
    private int pendingPermissionRequest;
    private ValueCallback<Uri[]> pendingPhotos;
    private final ActivityResultLauncher<String> photoPicker = registerForActivityResult(
        new ActivityResultContracts.GetMultipleContents(), photos -> {
            if (pendingPhotos == null) return;
            pendingPhotos.onReceiveValue(photos.isEmpty() ? null : photos.toArray(new Uri[0]));
            pendingPhotos = null;
        });
    private final ActivityResultLauncher<String> notificationPermission = registerForActivityResult(
        new ActivityResultContracts.RequestPermission(), granted -> {
            JavaScriptReplyProxy reply = pendingPermissionReply;
            pendingPermissionReply = null;
            if (reply == null) return;
            if (granted) replyWithPushToken(reply, pendingPermissionRequest);
            else replyToPush(reply, pendingPermissionRequest, "error", "Allow TEC notifications in Android Settings, then try again.");
        });

    private JavaScriptReplyProxy pendingLiveReply;
    private String pendingLiveOwner;
    private int pendingLiveRequest;
    private final ActivityResultLauncher<String[]> livePermissions = registerForActivityResult(
        new ActivityResultContracts.RequestMultiplePermissions(), result -> {
            JavaScriptReplyProxy reply = pendingLiveReply;
            String owner = pendingLiveOwner;
            pendingLiveReply = null;
            pendingLiveOwner = null;
            if (reply != null) startLiveMap(reply,pendingLiveRequest,owner);
        });

    private void liveReply(JavaScriptReplyProxy reply,int id,JSONObject data) {
        try { reply.postMessage(data.put("requestId",id).toString()); }
        catch (JSONException ignored) {}
    }

    private void liveError(JavaScriptReplyProxy reply,int id,String message) {
        try { liveReply(reply,id,new JSONObject().put("error",message)); }
        catch (JSONException ignored) {}
    }

    private void startLiveMap(JavaScriptReplyProxy reply,int id,String owner) {
        if (!isMemberPage(web.getUrl())) { liveError(reply,id,"Open Live Map to start sharing."); return; }
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED
                && checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            liveError(reply,id,"Allow location for TEC in Android Settings to go live.");
            return;
        }
        if (!LiveMapService.noticeAllowed(this)) {
            liveError(reply,id,"Allow TEC notifications so you can stop sharing from any screen.");
            return;
        }
        try {
            ContextCompat.startForegroundService(this,new Intent(this,LiveMapService.class).putExtra(LiveMapService.OWNER,owner));
            liveReply(reply,id,new JSONObject().put("mode","starting"));
        } catch (Exception ignored) { liveError(reply,id,"Open Live Map to start sharing."); }
    }

    // Only the bundled member page can request a foreground weather fix.
    private android.webkit.GeolocationPermissions.Callback weatherCallback;
    private String weatherOrigin;
    private final ActivityResultLauncher<String> weatherPermission = registerForActivityResult(
        new ActivityResultContracts.RequestPermission(), granted -> {
            android.webkit.GeolocationPermissions.Callback callback = weatherCallback;
            weatherCallback = null;
            if (callback != null) callback.invoke(weatherOrigin,
                granted && web != null && isMemberPage(web.getUrl()), false);
        });

    private void requestWeatherFix(String origin, android.webkit.GeolocationPermissions.Callback callback) {
        String trusted = "https://" + CLUB_HOST;
        if (!(trusted.equals(origin) || (trusted + "/").equals(origin)) || !isMemberPage(web.getUrl())
                || weatherCallback != null || pendingLiveReply != null) {
            callback.invoke(origin, false, false);
        } else if (checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
            callback.invoke(origin, true, false);
        } else {
            weatherOrigin = origin;
            weatherCallback = callback;
            web.evaluateJavascript("window.tecWeatherUserRequest === true", allowed -> {
                if (weatherCallback != callback) return;
                if ("true".equals(allowed) && isMemberPage(web.getUrl())) {
                    weatherPermission.launch(Manifest.permission.ACCESS_COARSE_LOCATION);
                } else {
                    weatherCallback = null;
                    callback.invoke(origin, false, false);
                }
            });
        }
    }

    // Never load the private report in the network-enabled member browser.
    private WebView reportView;
    private boolean reportLoading;
    private void installGaragePrint() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        WebViewCompat.addWebMessageListener(web, "TecAndroidPrint", Collections.singleton("https://" + CLUB_HOST),
            (view, message, origin, mainFrame, reply) -> {
                if (!mainFrame || !isMemberPage(view.getUrl()) || reportLoading || !hasWindowFocus()) return;
                String html = message.getData();
                if (html == null || !html.startsWith("<!doctype html>") || html.length() > 5000000) {
                    Toast.makeText(this, "Could not prepare this service history.", Toast.LENGTH_LONG).show();
                    return;
                }
                if (reportView != null) reportView.destroy();
                WebView document = new WebView(this);
                reportView = document;
                reportLoading = true;
                document.getSettings().setJavaScriptEnabled(false);
                document.getSettings().setBlockNetworkLoads(true);
                document.getSettings().setAllowFileAccess(false);
                document.getSettings().setAllowContentAccess(false);
                document.setWebViewClient(new WebViewClient() {
                    @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest request) {
                        return true;
                    }
                    @Override public void onPageFinished(WebView w, String url) {
                        if (reportView != w || !reportLoading || isFinishing() || isDestroyed()) return;
                        reportLoading = false;
                        try {
                            android.print.PrintManager manager = (android.print.PrintManager) getSystemService(PRINT_SERVICE);
                            String title = "TEC Maintenance Log";
                            android.print.PrintAttributes settings = new android.print.PrintAttributes.Builder()
                                .setMediaSize(android.print.PrintAttributes.MediaSize.NA_LETTER).build();
                            manager.print(title, w.createPrintDocumentAdapter(title), settings);
                        } catch (RuntimeException error) {
                            Toast.makeText(MemberPreviewActivity.this, "Print service unavailable.", Toast.LENGTH_LONG).show();
                        }
                    }
                });
                document.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
            });
    }

    private boolean returningFromWeatherSettings;

    private void installWeatherSettingsBridge() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        WebViewCompat.addWebMessageListener(web, "TecAndroidWeather", Collections.singleton("https://" + CLUB_HOST),
            (view, message, origin, mainFrame, reply) -> {
                if (!mainFrame || !isMemberPage(view.getUrl()) || !"openSettings".equals(message.getData())
                        || returningFromWeatherSettings) return;
                // Only open a fixed Settings page. The WebView supplies no package, URL or intent.
                try {
                    Intent settings = new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.fromParts("package", getPackageName(), null));
                    android.location.LocationManager manager = getSystemService(android.location.LocationManager.class);
                    if (checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
                            && manager != null && !androidx.core.location.LocationManagerCompat.isLocationEnabled(manager)) {
                        settings = new Intent(android.provider.Settings.ACTION_LOCATION_SOURCE_SETTINGS);
                    }
                    startActivity(settings);
                    returningFromWeatherSettings = true;
                } catch (ActivityNotFoundException | SecurityException unavailable) {
                    Toast.makeText(this, "Open Settings, then Apps → The Enthusiast Collective → Permissions → Location.",
                            Toast.LENGTH_LONG).show();
                }
            });
    }

    private void installLiveMapBridge() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        try { getPackageManager().getServiceInfo(new ComponentName(this,LiveMapService.class),0); }
        catch (PackageManager.NameNotFoundException disabled) { return; }
        WebViewCompat.addWebMessageListener(web,"TecAndroidLiveMap",Collections.singleton("https://"+CLUB_HOST),
            (view,message,origin,mainFrame,reply) -> {
                if (!mainFrame || !isMemberPage(view.getUrl())) return;
                int id=0;
                try {
                    JSONObject input=new JSONObject(message.getData());
                    id=input.getInt("requestId");
                    String owner=input.getString("memberId");
                    if (!owner.matches("[A-Za-z0-9_-]{1,80}")) throw new JSONException("Invalid member");
                    switch (input.getString("action")) {
                        case "state":
                            LiveMapService.stopForAccountChange(owner);
                            liveReply(reply,id,LiveMapService.state(owner));
                            break;
                        case "skip":
                            final int skipRequest = id;
                            LiveMapService.skipCountdown(owner, skipped -> {
                                try {
                                    if (skipped) liveReply(reply,skipRequest,LiveMapService.state(owner));
                                    else liveError(reply,skipRequest,"Could not skip the countdown. You can wait for it to finish.");
                                } catch (Exception ignored) {
                                    liveError(reply,skipRequest,"Live Map could not update the countdown.");
                                }
                            });
                            break;
                        case "stop":
                            pendingLiveReply=null;
                            pendingLiveOwner=null;
                            LiveMapService.stopForAccountChange(null);
                            liveReply(reply,id,new JSONObject().put("mode","off"));
                            break;
                        case "start":
                            if (pendingLiveReply != null) { liveError(reply,id,"Complete the Android permissions prompt first."); break; }
                            if ((checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
                                 || checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED)
                                 && LiveMapService.noticeAllowed(this)) {
                                startLiveMap(reply,id,owner);
                            } else {
                                pendingLiveReply=reply;
                                pendingLiveOwner=owner;
                                pendingLiveRequest=id;
                                String[] permissions=Build.VERSION.SDK_INT>=33
                                    ? new String[]{Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION,Manifest.permission.POST_NOTIFICATIONS}
                                    : new String[]{Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION};
                                livePermissions.launch(permissions);
                            }
                            break;
                        default:
                            liveError(reply,id,"Unknown Live Map action.");
                    }
                } catch (Exception ignored) { liveError(reply,id,"Live Map could not complete this action."); }
            });
    }

    private void installGoogleMapBridge(FrameLayout frame) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        try {
            getPackageManager().getServiceInfo(new ComponentName(this, LiveMapService.class), 0);
            ApplicationInfo app = getPackageManager().getApplicationInfo(getPackageName(), PackageManager.GET_META_DATA);
            if (app.metaData == null || TextUtils.isEmpty(app.metaData.getString("com.google.android.geo.API_KEY"))) return;
        } catch (PackageManager.NameNotFoundException disabled) { return; }
        if (GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(this) != ConnectionResult.SUCCESS) return;
        googleMap = new TecGoogleMap(this, frame, web);
        WebViewCompat.addWebMessageListener(web, "TecGoogleMap", Collections.singleton("https://" + CLUB_HOST),
                (view, message, origin, mainFrame, reply) -> {
                    if (!mainFrame || !isMemberPage(view.getUrl())) return;
                    try { googleMap.handle(new JSONObject(message.getData()), reply); }
                    catch (JSONException | RuntimeException error) { googleMap.unavailable(); }
                });
    }

    private String installedVersion() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            long build = PackageInfoCompat.getLongVersionCode(info);
            return info.versionName == null ? "Build " + build : "Version " + info.versionName + " (" + build + ")";
        } catch (PackageManager.NameNotFoundException ignored) {
            return "";
        }
    }

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(Color.BLACK);
        ViewCompat.setOnApplyWindowInsetsListener(frame, (v, insets) -> {
            Insets area = insets.getInsets(WindowInsetsCompat.Type.systemBars()
                    | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            v.setPadding(area.left, area.top, area.right, area.bottom);
            return insets;
        });
        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        frame.addView(web);
        setContentView(frame);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setGeolocationEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setUserAgentString(web.getSettings().getUserAgentString()
                + " TEC-CarClub/1.0 (+https://teccarclub.com)");
        installPushBridge();
        installWeatherSettingsBridge();
        installGaragePrint();
        installLiveMapBridge();
        installGoogleMapBridge(frame);
        web.setWebViewClient(new WebViewClient() {
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                if (googleMap != null) googleMap.hide();
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (MEMBER.equals(url) && MEMBER.equals(view.getUrl()) && pendingEmailToken != null) {
                    String token = pendingEmailToken;
                    pendingEmailToken = null;
                    view.evaluateJavascript("window.tecReceiveEmailLink(" + org.json.JSONObject.quote(token) + ")", null);
                }
                if (MEMBER.equals(url) && MEMBER.equals(view.getUrl())) deliverPush();
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String path = uri.getPath();
                if ("https".equals(uri.getScheme()) && CLUB_HOST.equals(uri.getAuthority()) && path != null) {
                    if ("GET".equals(request.getMethod()) && path.startsWith(MEMBER_ROOT)) {
                        if (!request.isForMainFrame() && (MEMBER_ROOT+"stations.gz").equals(path))
                            return weatherStations();
                        return packaged(path.substring(MEMBER_ROOT.length() - 1));
                    }
                    // Let WebView handle HTTPS, request bodies and the club's HttpOnly session cookies.
                    if (!request.isForMainFrame() && (path.startsWith("/api/") || path.startsWith("/assets/"))) return null;
                }
                if (!request.isForMainFrame() && "GET".equals(request.getMethod())
                        && "https".equals(uri.getScheme()) && "tile.openstreetmap.org".equals(uri.getAuthority())
                        && path != null && path.matches("/[0-9]{1,2}/[0-9]+/[0-9]+\\.png")) return null;
                if (local(uri) && "GET".equals(request.getMethod()) && path != null
                        && (path.equals("/api/perks") || path.equals("/api/app-appearance")
                            || path.matches("/api/(media/[A-Za-z0-9_-]+|app-assets/(landing|custom)-[0-9a-f]{16})"))) {
                    return publishedResource(path);
                }
                return resource(uri);
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (isMemberPage(uri.toString()) || (MEMBER + "?register").equals(uri.toString())
                        || HOME.equals(uri.toString())
                        || (local(uri) && "/index.html".equals(uri.getPath()))) return false;
                if (request.isForMainFrame() && request.hasGesture() && "mailto".equals(uri.getScheme())
                        && uri.getQuery() == null && uri.getFragment() == null
                        && uri.getSchemeSpecificPart().matches("[^\\s@?#]+@[^\\s@?#]+[.][^\\s@?#]+")) {
                    try { startActivity(new Intent(Intent.ACTION_SENDTO, uri)); }
                    catch (ActivityNotFoundException error) {
                        Toast.makeText(MemberPreviewActivity.this, "No email app available.", Toast.LENGTH_SHORT).show();
                    }
                    return true;
                }
                if (request.isForMainFrame() && request.hasGesture() && uri.toString().matches("tel:[+]?[0-9]{3,15}")) {
                    try { startActivity(new Intent(Intent.ACTION_DIAL, uri)); }
                    catch (ActivityNotFoundException error) {
                        Toast.makeText(MemberPreviewActivity.this, "No phone app available.", Toast.LENGTH_SHORT).show();
                    }
                    return true;
                }
                if (request.isForMainFrame() && request.hasGesture() && "https".equals(uri.getScheme())
                        && !local(uri) && uri.getHost() != null && uri.getUserInfo() == null) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
                    catch (ActivityNotFoundException error) {
                        Toast.makeText(MemberPreviewActivity.this, "Install a browser to open this link.", Toast.LENGTH_LONG).show();
                    }
                }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onGeolocationPermissionsShowPrompt(String origin,
                    android.webkit.GeolocationPermissions.Callback callback) {
                requestWeatherFix(origin, callback);
            }
            @Override public void onGeolocationPermissionsHidePrompt() {
                weatherCallback = null;
            }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                                      FileChooserParams params) {
                if (pendingPhotos != null) pendingPhotos.onReceiveValue(null);
                pendingPhotos = callback;
                photoPicker.launch("image/*");
                return true;
            }
        });
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                web.evaluateJavascript("(function(){const dialog=document.querySelector('dialog[open]');"
                        + "if(dialog){dialog.close();return true;}"
                        + "if(typeof shrinkLiveMap==='function' && shrinkLiveMap())return true;"
                        + "if((location.hash==='#app' || location.pathname==='/_tec-android/member.html') && typeof view!=='undefined' && view!=='home'){go('home');return true;}"
                        + "if(typeof returnToLaunchScreen==='function' && returnToLaunchScreen())return true;"
                        + "return false;})()", handled -> {
                    if ("true".equals(handled)) return;
                    if (web.canGoBack()) web.goBack(); else finish();
                });
            }
        });
        if (!openPush(getIntent(), false) && !openEmailLink(getIntent())
                && (saved == null || web.restoreState(saved) == null)) web.loadUrl(MEMBER_LAUNCH);
    }

    @Override protected void onStart() { super.onStart(); if (googleMap != null) googleMap.onStart(); }
    @Override protected void onResume() {
        super.onResume();
        if (googleMap != null) googleMap.onResume();
        if (returningFromWeatherSettings) {
            returningFromWeatherSettings = false;
            if (web != null && isMemberPage(web.getUrl()))
                web.evaluateJavascript("window.dispatchEvent(new Event('tec-weather-resume'))", null);
        }
    }
    @Override protected void onPause() { if (googleMap != null) googleMap.onPause(); super.onPause(); }
    @Override protected void onStop() { if (googleMap != null) googleMap.onStop(); super.onStop(); }
    @Override public void onLowMemory() { super.onLowMemory(); if (googleMap != null) googleMap.onLowMemory(); }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (!openPush(intent, true)) openEmailLink(intent);
    }

    private boolean openPush(Intent intent, boolean existingWebView) {
        if (intent == null) return false;
        boolean direct = AnnouncementMessagingService.DIRECT_ACTION.equals(intent.getAction());
        if (!direct && !AnnouncementMessagingService.ACTION.equals(intent.getAction())) return false;
        String id = intent.getStringExtra(AnnouncementMessagingService.ID);
        String memberId = intent.getStringExtra(AnnouncementMessagingService.MEMBER);
        if ((direct ? !AnnouncementMessagingService.validPeer(id) : !AnnouncementMessagingService.validAnnouncement(id))
                || !AnnouncementMessagingService.optedIn(this, memberId, direct)) return false;
        pendingDirectPush = direct;
        pendingPushTarget = id;
        pendingPushMember = memberId;
        setIntent(new Intent(this, MemberPreviewActivity.class));
        if (existingWebView && MEMBER.equals(web.getUrl())) deliverPush();
        else web.loadUrl(MEMBER);
        return true;
    }

    private void deliverPush() {
        if (pendingPushTarget == null) return;
        String callback = pendingDirectPush ? "window.tecOpenDirectMessage" : "window.tecOpenAnnouncement";
        String script = "typeof " + callback + " === 'function' && (" + callback + "("
                + JSONObject.quote(pendingPushTarget) + "," + JSONObject.quote(pendingPushMember) + "), true)";
        String delivered = pendingPushTarget;
        web.evaluateJavascript(script, result -> {
            if ("true".equals(result) && delivered.equals(pendingPushTarget)) {
                pendingPushTarget = null;
                pendingPushMember = null;
            }
        });
    }

    private void installPushBridge() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
                || FirebaseApp.getApps(this).isEmpty()) return;
        WebViewCompat.addWebMessageListener(web, "TecAndroidPush", Collections.singleton("https://" + CLUB_HOST),
            (view, message, origin, mainFrame, reply) -> {
                if (!mainFrame || !isMemberPage(view.getUrl())) return;
                int requestId = 0;
                try {
                    JSONObject request = new JSONObject(message.getData());
                    requestId = request.getInt("requestId");
                    String memberId = request.getString("memberId");
                    if (!memberId.matches("[A-Za-z0-9_-]{1,80}")) throw new JSONException("Invalid member");
                    boolean direct = "direct-messages".equals(request.optString("channel"));
                    switch (request.getString("action")) {
                        case "state":
                            AnnouncementMessagingService.verifyMember(this, memberId);
                            reply.postMessage(new JSONObject().put("requestId", requestId).put("installationId", pushInstallationId())
                                    .put("enabled", AnnouncementMessagingService.optedIn(this, memberId, direct))
                                    .put("allowed", AnnouncementMessagingService.allowed(this, direct)).toString());
                            break;
                        case "enable":
                            AnnouncementMessagingService.createChannel(this, direct);
                            if (AnnouncementMessagingService.allowed(this, direct)) replyWithPushToken(reply, requestId);
                            else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                                    && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                                    && pendingPermissionReply == null) {
                                pendingPermissionReply = reply;
                                pendingPermissionRequest = requestId;
                                notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS);
                            } else replyToPush(reply, requestId, "error", "Allow TEC notifications in Android Settings, then try again.");
                            break;
                        case "sync":
                            if (AnnouncementMessagingService.optedIn(this, memberId, direct)
                                    && AnnouncementMessagingService.allowed(this, direct)) replyWithPushToken(reply, requestId);
                            else replyToPush(reply, requestId, "error", "Android push is disabled.");
                            break;
                        case "activate":
                        case "clear":
                            boolean enabled = "activate".equals(request.getString("action"));
                            if (enabled && !AnnouncementMessagingService.allowed(this, direct)) {
                                replyToPush(reply, requestId, "error", "Android notification permission changed.");
                                break;
                            }
                            AnnouncementMessagingService.setOptIn(this, memberId, enabled, direct);
                            replyToPush(reply, requestId, "installationId", pushInstallationId());
                            break;
                        case "signedOut":
                            AnnouncementMessagingService.verifyMember(this, null);
                            replyToPush(reply, requestId, "installationId", pushInstallationId());
                            break;
                        default:
                            replyToPush(reply, requestId, "error", "Unknown notification action.");
                    }
                } catch (JSONException | RuntimeException error) {
                    replyToPush(reply, requestId, "error", "Android could not update notifications.");
                }
            });
    }

    private String pushInstallationId() {
        SharedPreferences settings = AnnouncementMessagingService.settings(this);
        String id = settings.getString("installationId", null);
        if (id != null) return id;
        id = UUID.randomUUID().toString().replace("-", "");
        settings.edit().putString("installationId", id).apply();
        return id;
    }

    private void replyWithPushToken(JavaScriptReplyProxy reply, int requestId) {
        FirebaseMessaging.getInstance().getToken().addOnCompleteListener(this, task -> {
            if (!task.isSuccessful() || task.getResult() == null) {
                replyToPush(reply, requestId, "error", "Could not register this phone. Try again.");
                return;
            }
            try {
                reply.postMessage(new JSONObject().put("requestId", requestId).put("installationId", pushInstallationId())
                        .put("token", task.getResult()).toString());
            } catch (JSONException ignored) {}
        });
    }

    private static void replyToPush(JavaScriptReplyProxy reply, int requestId, String key, String value) {
        try {
            reply.postMessage(new JSONObject().put("requestId", requestId).put(key, value).toString());
        } catch (JSONException ignored) {}
    }

    private boolean openEmailLink(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return false;
        Uri uri = intent.getData();
        if (uri == null || !"https".equals(uri.getScheme()) || !CLUB_HOST.equals(uri.getEncodedAuthority())
                || !("/".equals(uri.getEncodedPath()) || "/android/reset".equals(uri.getEncodedPath()))) return false;
        String fragment = uri.getEncodedFragment();
        if (fragment == null || !fragment.matches("email-confirm/[A-Za-z0-9_-]{32,256}")) return false;
        pendingEmailToken = fragment.substring("email-confirm/".length());
        intent.setData(null);
        setIntent(new Intent(this, MemberPreviewActivity.class));
        web.loadUrl(MEMBER);
        return true;
    }

    private static boolean isMemberPage(String url) {
        return MEMBER.equals(url) || MEMBER_LAUNCH.equals(url);
    }

    private static boolean local(Uri uri) {
        return "https".equals(uri.getScheme()) && HOST.equals(uri.getAuthority());
    }

    // All users request exactly this public snapshot. No coordinates, station ID
    // or member data are included. The page finds the nearest station locally.
    private WebResourceResponse weatherStations() {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(
                "https://aviationweather.gov/data/cache/metars.cache.xml.gz").openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(8000);
            connection.setReadTimeout(14000);
            connection.setRequestProperty("User-Agent","TEC-Conditions/1.0 (+https://teccarclub.com)");
            if (connection.getResponseCode() == 200) {
                try (InputStream stream = connection.getInputStream();
                     ByteArrayOutputStream data = new ByteArrayOutputStream()) {
                    byte[] chunk = new byte[16384];
                    for (int count; (count=stream.read(chunk)) != -1;) {
                        if (data.size()+count > 16000000) throw new IOException("Invalid weather snapshot");
                        data.write(chunk,0,count);
                    }
                    return new WebResourceResponse("application/octet-stream", null, 200, "OK",
                        Collections.singletonMap("Cache-Control", "no-store"),
                        new ByteArrayInputStream(data.toByteArray()));
                }
            }
        } catch (IOException ignored) {
            // App provides a retry button.
        } finally {
            if (connection != null) connection.disconnect();
        }
        return new WebResourceResponse("text/plain", "UTF-8", 503, "Unavailable",
            Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private WebResourceResponse publishedResource(String path) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL("https://teccarclub.com" + path).openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(8000);
            connection.setReadTimeout(12000);
            boolean feed = path.equals("/api/perks") || path.equals("/api/app-appearance");
            connection.setRequestProperty("Accept", feed ? "application/json" : "image/*");
            String type = connection.getContentType();
            if (type != null) type = type.split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
            boolean valid = feed ? "application/json".equals(type)
                    : ("image/jpeg".equals(type) || "image/png".equals(type) || "image/webp".equals(type));
            if (connection.getResponseCode() == 200 && valid) {
                final HttpURLConnection opened = connection;
                InputStream body = new FilterInputStream(opened.getInputStream()) {
                    @Override public void close() throws IOException {
                        try { super.close(); } finally { opened.disconnect(); }
                    }
                };
                return new WebResourceResponse(type, feed ? "UTF-8" : null, 200, "OK",
                        Collections.singletonMap("Cache-Control", "no-store"), body);
            }
        } catch (IOException ignored) { /* Let the Perks page offer a retry. */ }
        if (connection != null) connection.disconnect();
        return new WebResourceResponse("text/plain", "UTF-8", 503, "Unavailable",
                Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private WebResourceResponse resource(Uri uri) {
        String path = uri.getPath();
        return packaged(local(uri) ? path : null);
    }

    private WebResourceResponse packaged(String path) {
        if (path != null && (path.matches("/(?:assets/)?[A-Za-z0-9_-]+\\.[A-Za-z0-9]+")
                || path.matches("/assets/map-icons/[a-z0-9-]+\\.png"))) {
            try {
                String ext = path.substring(path.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
                String type;
                switch (ext) {
                    case "html": type = "text/html"; break;
                    case "css": type = "text/css"; break;
                    case "js": type = "application/javascript"; break;
                    case "woff": case "otf": type = "font/" + ext; break;
                    case "jpg": type = "image/jpeg"; break;
                    case "png": case "webp": type = "image/" + ext; break;
                    default: type = "text/plain";
                }
                return new WebResourceResponse(type, type.startsWith("text/") || ext.equals("js") ? "UTF-8" : null,
                        packagedBody(path));
            } catch (IOException ignored) { /* Return a local 404. */ }
        }
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not found",
                Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private InputStream packagedBody(String path) throws IOException {
        InputStream asset = getAssets().open("member-preview" + path);
        if (!"/index.html".equals(path) && !"/member.html".equals(path)) return asset;

        String version = installedVersion();
        if (version.isEmpty()) return asset;

        try (InputStream input = asset; ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int count;
            while ((count = input.read(buffer)) != -1) bytes.write(buffer, 0, count);
            String html = new String(bytes.toByteArray(), StandardCharsets.UTF_8);
            String label = "id=\"tec-app-version\"";
            html = html.replace(label + " hidden></p>", label + ">" + TextUtils.htmlEncode(version) + "</p>");
            return new ByteArrayInputStream(html.getBytes(StandardCharsets.UTF_8));
        }
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        web.saveState(state);
    }

    @Override protected void onDestroy() {
        if (pendingPhotos != null) pendingPhotos.onReceiveValue(null);
        if (googleMap != null) googleMap.onDestroy();
        if (reportView != null) { reportView.destroy(); reportView = null; }
        web.destroy();
        super.onDestroy();
    }
}
