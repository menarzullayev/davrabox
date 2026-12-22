package uz.davrabox.app;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.view.WindowManager;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Lets the hosted web client say "a call is on" and "the call is over" (apps/web/src/platform/call-service.ts). Nothing from
 * the page is read: the service decides itself which media to keep alive from the permissions already granted.
 */
@CapacitorPlugin(name = "CallService")
public class CallServicePlugin extends Plugin {
    private static final int NOTIFICATION_PERMISSION_REQUEST = 4712;

    @PluginMethod
    public void start(final PluginCall call) {
        // Android 13+: the ongoing-call notification needs this permission. Without it the service still runs; only the
        // notification is hidden, so the request is a one-time ask, never a condition.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && getActivity() != null
                && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(getActivity(), new String[] { Manifest.permission.POST_NOTIFICATIONS }, NOTIFICATION_PERMISSION_REQUEST);
        }
        CallForegroundService.start(getContext());
        keepScreenOn(true);
        call.resolve();
    }

    @PluginMethod
    public void stop(final PluginCall call) {
        CallForegroundService.stop(getContext());
        keepScreenOn(false);
        call.resolve();
    }

    /** During a call the screen does not dim or lock by itself (only while the app is in front; Android drops the flag otherwise). */
    private void keepScreenOn(final boolean on) {
        final android.app.Activity a = getActivity();
        if (a == null) return;
        a.runOnUiThread(() -> {
            if (on) a.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else a.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
    }

    @Override
    protected void handleOnDestroy() {
        CallForegroundService.stop(getContext());
        super.handleOnDestroy();
    }
}
