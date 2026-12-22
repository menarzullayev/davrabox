package uz.davrabox.app;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.net.Uri;
import android.provider.Settings;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.List;

/**
 * One fresh position for the employee check-in (apps/web/src/attendance/location.ts): {lat, lng, accuracy, mock}. The browser
 * cannot tell a mock location from a real one; here Location.isMock() (API 31+) / isFromMockProvider() says so, and the server
 * refuses a mock position. Foreground only: no background location, no tracking, nothing is read from the page.
 *
 * The check-in screen also uses the plugin's built-in checkPermissions / requestPermissions (aliases "location" and "camera") to
 * ask for both right after its explanation, and openLocationSettings / openAppSettings to send the person to the switch that fixes a refusal.
 *
 * Errors (the page maps them in apps/web/src/attendance/location.ts): permission_denied, approximate_only (Android 12+, the
 * person allowed only "Approximate"), location_disabled (the phone's location switch is off), timeout (no fix in 25 s).
 */
@CapacitorPlugin(
    name = "LocationCheck",
    permissions = {
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
        @Permission(alias = "camera", strings = { Manifest.permission.CAMERA })
    }
)
public class LocationCheckPlugin extends Plugin {
    @PluginMethod
    public void getLocation(final PluginCall call) {
        if (access() == ShellRules.LocationAccess.PRECISE) {
            read(call);
            return;
        }
        // None yet, or Android 12+ "Approximate" only: ask (Android shows its upgrade-to-precise dialog). If it was refused
        // for good, Android answers at once and the page sends the person to the app's permission screen.
        requestPermissionForAlias("location", call, "locationPermissionCallback");
    }

    /** Precise, approximate only (Android 12+ "Approximate"), or none; read from Android, not from the page. */
    private ShellRules.LocationAccess access() {
        Context c = getContext();
        boolean fine = ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        boolean coarse = ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        return ShellRules.locationAccess(fine, coarse);
    }

    /** Opens the system location switch. Takes nothing from the page. */
    @PluginMethod
    public void openLocationSettings(final PluginCall call) {
        open(call, new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS));
    }

    /** Opens this app's settings page (Permissions). Takes nothing from the page. */
    @PluginMethod
    public void openAppSettings(final PluginCall call) {
        open(call, new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null)));
    }

    private void open(final PluginCall call, final Intent intent) {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("unavailable");
        }
    }

    @PermissionCallback
    private void locationPermissionCallback(final PluginCall call) {
        switch (access()) {
            case PRECISE:
                read(call);
                break;
            case APPROXIMATE_ONLY:
                call.reject("approximate_only");
                break;
            default:
                call.reject("permission_denied");
        }
    }

    /**
     * Listens to GPS and the network provider at once and keeps the most accurate fresh fix. A fix within 25 m is taken at
     * once; after 8 s any fix the server accepts (100 m); after 25 s the best one so far, however coarse (the server then says
     * how far off it is). No fix at all by then: "timeout". The listeners are always removed: one check-in, no tracking.
     */
    @SuppressWarnings("deprecation")
    private void read(final PluginCall call) {
        final LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
        if (lm == null || !locationOn(lm)) {
            call.reject("location_disabled");
            return;
        }
        final List<String> providers = new ArrayList<>();
        for (String p : new String[] { LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER }) {
            try {
                if (lm.isProviderEnabled(p)) providers.add(p);
            } catch (RuntimeException ignored) {
                // a provider the phone does not have
            }
        }
        if (providers.isEmpty()) {
            call.reject("location_disabled");
            return;
        }
        final Handler main = new Handler(Looper.getMainLooper());
        final long started = SystemClock.elapsedRealtime();
        final boolean[] done = { false };
        final boolean[] anyMock = { false };
        final Location[] best = { null };
        final Runnable[] check = new Runnable[1];
        final Runnable[] tick = new Runnable[1];
        final LocationListener listener = new LocationListener() {
            @Override
            public void onLocationChanged(Location loc) {
                if (done[0] || loc == null) return;
                long ageMs = (SystemClock.elapsedRealtimeNanos() - loc.getElapsedRealtimeNanos()) / 1_000_000L;
                if (!ShellRules.fresh(ageMs)) return;
                if (isMock(loc)) anyMock[0] = true;
                float acc = loc.hasAccuracy() ? loc.getAccuracy() : Float.NaN;
                float bestAcc = best[0] == null ? Float.NaN : best[0].getAccuracy();
                if (ShellRules.better(acc, bestAcc)) best[0] = loc;
                main.post(check[0]);
            }

            @Override
            public void onStatusChanged(String p, int status, Bundle extras) {}

            @Override
            public void onProviderEnabled(String p) {}

            @Override
            public void onProviderDisabled(String p) {}
        };
        // Takes the best fix when it is good enough for the time waited; reports whether it did.
        check[0] = () -> {
            if (done[0]) return;
            long elapsed = SystemClock.elapsedRealtime() - started;
            float bestAcc = best[0] == null ? Float.NaN : best[0].getAccuracy();
            if (ShellRules.decide(bestAcc, elapsed) != ShellRules.FixDecision.TAKE) return;
            done[0] = true;
            lm.removeUpdates(listener);
            main.removeCallbacksAndMessages(null);
            Location loc = best[0];
            JSObject out = new JSObject();
            out.put("lat", loc.getLatitude());
            out.put("lng", loc.getLongitude());
            out.put("accuracy", (double) loc.getAccuracy());
            out.put("mock", anyMock[0] || isMock(loc));
            call.resolve(out);
        };
        // Once a second: the time-based steps of the decision, and the final timeout when no fix came at all.
        tick[0] = () -> {
            check[0].run();
            if (done[0]) return;
            if (SystemClock.elapsedRealtime() - started >= ShellRules.FIX_TIMEOUT_MS) {
                done[0] = true;
                lm.removeUpdates(listener);
                main.removeCallbacksAndMessages(null);
                call.reject("timeout");
            } else {
                main.postDelayed(tick[0], 1_000);
            }
        };
        main.post(() -> {
            try {
                for (String p : providers) lm.requestLocationUpdates(p, 1_000L, 0f, listener, Looper.getMainLooper());
                main.postDelayed(tick[0], 1_000);
            } catch (SecurityException e) {
                done[0] = true;
                lm.removeUpdates(listener);
                call.reject("permission_denied");
            } catch (IllegalArgumentException e) {
                done[0] = true;
                lm.removeUpdates(listener);
                call.reject("location_disabled");
            }
        });
    }

    /** The phone's main location switch (Android 9+), or "some provider on" before that. */
    private static boolean locationOn(LocationManager lm) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) return lm.isLocationEnabled();
        return lm.isProviderEnabled(LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
    }

    @SuppressWarnings("deprecation")
    private static boolean isMock(Location loc) {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? loc.isMock() : loc.isFromMockProvider();
    }
}
