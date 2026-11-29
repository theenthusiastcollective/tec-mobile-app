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
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import com.teccarclub.app.R;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

public final class AnnouncementMessagingService extends FirebaseMessagingService {
    static final String CHANNEL = "tec-announcements";
    static final String ACTION = "com.teccarclub.app.OPEN_ANNOUNCEMENT";
    static final String MEMBER = "announcementMember";
    static final String ID = "announcementId";
    private static final String OWNER = "member";
    private static final String GENERIC_TITLE = "New TEC announcement";
    private static final String GENERIC_BODY = "Tap to read the organizer’s update.";

    static SharedPreferences settings(Context context) {
        return context.getSharedPreferences("tec-android-push", Context.MODE_PRIVATE);
    }

    static boolean optedIn(Context context, String memberId) {
        return memberId != null && memberId.equals(settings(context).getString(OWNER, null));
    }

    static synchronized void setOptIn(Context context, String memberId, boolean enabled) {
        SharedPreferences storage = settings(context);
        if (enabled) {
            if (!optedIn(context, memberId)) NotificationManagerCompat.from(context).cancelAll();
            storage.edit().putString(OWNER, memberId).apply();
        } else if (optedIn(context, memberId)) {
            storage.edit().remove(OWNER).apply();
            NotificationManagerCompat.from(context).cancelAll();
        }
    }

    static synchronized void verifyMember(Context context, String memberId) {
        String optedInMember = settings(context).getString(OWNER, null);
        if (optedInMember != null && !optedInMember.equals(memberId)) {
            setOptIn(context, optedInMember, false);
        }
    }

    static void createChannel(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "TEC announcements", NotificationManager.IMPORTANCE_DEFAULT);
            channel.setDescription("Updates posted by the TEC organizer");
            context.getSystemService(NotificationManager.class).createNotificationChannel(channel);
        }
    }

    static boolean allowed(Context context) {
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
        NotificationChannel channel = context.getSystemService(NotificationManager.class).getNotificationChannel(CHANNEL);
        return channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    static boolean validAnnouncement(String id) {
        return id != null && id.matches("news_[a-f0-9]{32}");
    }

    @Override public void onMessageReceived(RemoteMessage message) {
        Map<String, String> data = message.getData();
        String announcementId = data.get(ID);
        String memberId = data.get("memberId");
        if (!validAnnouncement(announcementId) || !optedIn(this, memberId)) return;
        createChannel(this);
        if (!allowed(this)) return;
        Intent intent = new Intent(this, MemberPreviewActivity.class)
                .setAction(ACTION)
                .setData(Uri.parse("tec-announcement:" + announcementId))
                .putExtra(ID, announcementId)
                .putExtra(MEMBER, memberId)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        String title = data.get("title");
        String body = data.get("body");
        Notification publicVersion = new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_tec_announcement)
                .setContentTitle(GENERIC_TITLE)
                .setContentText(GENERIC_BODY)
                .build();
        NotificationCompat.Builder notification = new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_tec_announcement)
                .setContentTitle(title == null || title.isEmpty() ? GENERIC_TITLE : title)
                .setContentText(body == null || body.isEmpty() ? GENERIC_BODY : body)
                .setContentIntent(tap)
                .setAutoCancel(true)
                .setOnlyAlertOnce(true)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setPublicVersion(publicVersion);
        if (body != null && !body.isEmpty()) {
            notification.setStyle(new NotificationCompat.BigTextStyle().bigText(body));
        }
        synchronized (AnnouncementMessagingService.class) {
            if (!optedIn(this, memberId)) return;
            try {
                NotificationManagerCompat.from(this).notify(announcementId, 1, notification.build());
            } catch (SecurityException ignored) {
                // Android permission may have changed after the earlier check.
            }
        }
    }
}
