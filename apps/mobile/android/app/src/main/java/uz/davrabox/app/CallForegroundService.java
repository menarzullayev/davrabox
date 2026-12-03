package uz.davrabox.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;

/**
 * An ongoing call: while it runs, Android keeps the app's microphone and camera working with the screen off or another app in
 * front (decision 123). It only shows a notification; the media itself stays in the WebView. Started and stopped by
 * CallServicePlugin.
 */
public class CallForegroundService extends Service {
    private static final String CHANNEL = "davrabox_call";
    private static final int NOTIFICATION_ID = 4711;

    /** Foreground-service types for the permissions the person has granted (a type without its permission is refused). */
    static int grantedTypes(Context c) {
        int types = 0;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            if (granted(c, Manifest.permission.RECORD_AUDIO)) types |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
            if (granted(c, Manifest.permission.CAMERA)) types |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
        } else if (granted(c, Manifest.permission.RECORD_AUDIO) || granted(c, Manifest.permission.CAMERA)) {
            types = 1; // before Android 11 the type is not passed; any non-zero value means "start"
        }
        return types;
    }

    private static boolean granted(Context c, String permission) {
        return ContextCompat.checkSelfPermission(c, permission) == PackageManager.PERMISSION_GRANTED;
    }

    /** Starts the service only when there is something to keep alive; otherwise Android would refuse the start. */
    static void start(Context c) {
        if (grantedTypes(c) == 0) return;
        ContextCompat.startForegroundService(c, new Intent(c, CallForegroundService.class));
    }

    static void stop(Context c) {
        c.stopService(new Intent(c, CallForegroundService.class));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm != null) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, getString(R.string.call_channel_name), NotificationManager.IMPORTANCE_LOW));
        }
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        PendingIntent back = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification n = new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_call)
                .setContentTitle(getString(R.string.call_notification_title))
                .setContentText(getString(R.string.call_notification_text))
                .setOngoing(true)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setContentIntent(back)
                .build();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                ServiceCompat.startForeground(this, NOTIFICATION_ID, n, grantedTypes(this));
            } else {
                startForeground(NOTIFICATION_ID, n);
            }
        } catch (RuntimeException e) {
            // A permission was withdrawn between the check and the start, or the app was not in front: no background keep-alive.
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // The app was swiped away: the call is over, so is the notification.
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
