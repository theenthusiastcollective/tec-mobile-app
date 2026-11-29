package com.teccarclub.preview;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Notification;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import com.teccarclub.app.R;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

public final class AnnouncementMessagingService extends FirebaseMessagingService {
    static final String CHANNEL = "tec-announcements";
    static final String DIRECT_CHANNEL = "tec-private-messages";
    static final String DIRECT_ACTION = "com.teccarclub.app.OPEN_DIRECT_MESSAGE";
    static final String ACTION = "com.teccarclub.app.OPEN_ANNOUNCEMENT";
    static final String MEMBER = "announcementMember";
    static final String ID = "announcementId";
    private static final String OWNER = "member";
    private static final String DIRECT_OWNER = "directMessageMember";
    private static final String GENERIC_TITLE = "New TEC announcement";
    private static final String GENERIC_BODY = "Tap to read the organizer’s update.";

    static SharedPreferences settings(Context context) {
        return context.getSharedPreferences("tec-android-push", Context.MODE_PRIVATE);
    }

    static boolean optedIn(Context context, String memberId, boolean direct) {
        return memberId != null && memberId.equals(settings(context).getString(direct ? DIRECT_OWNER : OWNER, null));
    }

    static synchronized void setOptIn(Context context, String memberId, boolean enabled, boolean direct) {
        SharedPreferences storage = settings(context);
        String ownerKey = direct ? DIRECT_OWNER : OWNER;
        if (enabled) {
            if (!optedIn(context, memberId, direct)) cancelChannelAlerts(context, direct);
            storage.edit().putString(ownerKey, memberId).apply();
        } else if (optedIn(context, memberId, direct)) {
            storage.edit().remove(ownerKey).apply();
            cancelChannelAlerts(context, direct);
        }
    }

    private static void cancelChannelAlerts(Context context, boolean direct) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        String prefix = direct ? "dm:" : "news_";
        for (StatusBarNotification alert : manager.getActiveNotifications()) {
            String tag = alert.getTag();
            if (tag != null && tag.startsWith(prefix)) manager.cancel(tag, alert.getId());
        }
    }

    static synchronized void verifyMember(Context context, String memberId) {
        SharedPreferences storage = settings(context);
        String announcements = storage.getString(OWNER, null);
        String directMessages = storage.getString(DIRECT_OWNER, null);
        if (announcements != null && !announcements.equals(memberId)) setOptIn(context, announcements, false, false);
        if (directMessages != null && !directMessages.equals(memberId)) setOptIn(context, directMessages, false, true);
    }

    static void createChannel(Context context, boolean direct) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(direct ? DIRECT_CHANNEL : CHANNEL,
                    direct ? "Private messages" : "TEC announcements", NotificationManager.IMPORTANCE_DEFAULT);
            channel.setDescription(direct ? "Private messages from other TEC members" : "Updates posted by the TEC organizer");
            context.getSystemService(NotificationManager.class).createNotificationChannel(channel);
        }
    }

    static boolean allowed(Context context, boolean direct) {
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
        NotificationChannel channel = context.getSystemService(NotificationManager.class)
                .getNotificationChannel(direct ? DIRECT_CHANNEL : CHANNEL);
        return channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    static boolean validAnnouncement(String id) {
        return id != null && id.matches("news_[a-f0-9]{32}");
    }

    static boolean validPeer(String id) {
        return id != null && id.matches("[A-Za-z0-9_-]{1,90}");
    }

    @Override public void onMessageReceived(RemoteMessage message) {
        Map<String, String> data = message.getData();
        String peer = data.get("directMessagePeer");
        boolean direct = peer != null;
        String target = direct ? peer : data.get(ID);
        String memberId = data.get("memberId");
        if ((direct ? !validPeer(target) : !validAnnouncement(target)) || !optedIn(this, memberId, direct)) return;
        createChannel(this, direct);
        if (!allowed(this, direct)) return;
        Intent intent = new Intent(this, MemberPreviewActivity.class)
                .setAction(direct ? DIRECT_ACTION : ACTION)
                .setData(Uri.parse((direct ? "tec-message:" : "tec-announcement:") + target))
                .putExtra(ID, target)
                .putExtra(MEMBER, memberId)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        String channel = direct ? DIRECT_CHANNEL : CHANNEL;
        String genericTitle = direct ? "New Private Message" : GENERIC_TITLE;
        String genericBody = direct ? "Tap to open your conversation." : GENERIC_BODY;
        String title = direct ? null : data.get("title");
        String body = direct ? null : data.get("body");
        Notification publicVersion = new NotificationCompat.Builder(this, channel)
                .setSmallIcon(R.drawable.ic_tec_announcement)
                .setContentTitle(genericTitle)
                .setContentText(genericBody)
                .build();
        NotificationCompat.Builder notification = new NotificationCompat.Builder(this, channel)
                .setSmallIcon(R.drawable.ic_tec_announcement)
                .setContentTitle(title == null || title.isEmpty() ? genericTitle : title)
                .setContentText(body == null || body.isEmpty() ? genericBody : body)
                .setContentIntent(tap)
                .setAutoCancel(true)
                .setOnlyAlertOnce(!direct)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setPublicVersion(publicVersion);
        if (body != null && !body.isEmpty()) {
            notification.setStyle(new NotificationCompat.BigTextStyle().bigText(body));
        }
        synchronized (AnnouncementMessagingService.class) {
            if (!optedIn(this, memberId, direct)) return;
            try {
                NotificationManagerCompat.from(this).notify(direct ? "dm:" + target : target, 1, notification.build());
            } catch (SecurityException ignored) {
                // Android permission may have changed after the earlier check.
            }
        }
    }
}
