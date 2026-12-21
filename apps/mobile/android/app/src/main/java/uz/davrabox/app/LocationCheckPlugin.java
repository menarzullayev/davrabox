package uz.davrabox.app;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.net.Uri;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * One fresh position for the employee check-in (apps/web/src/attendance/location.ts): {lat, lng, accuracy, mock}. The browser
 * cannot tell a mock location from a real one; here Location.isMock() (API 31+) / isFromMockProvider() says so, and the server
 * refuses a mock position. Foreground only: no background location, no tracking, nothing is read from the page.
 *
 * The check-in screen also uses the plugin's built-in checkPermissions / requestPermissions (aliases "location" and "camera") to
 * ask for both right after its explanation, and openLocationSettings / openAppSettings to send the person to the switch that fixes a refusal.
 */
@CapacitorPlugin(
    name = "LocationCheck",
    permissions = {
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
        @Permission(alias = "camera", strings = { Manifest.permission.CAMERA })
    }
)
public class LocationCheckPlugin extends Plugin {
    private static final long TIMEOUT_MS = 20_000;

    @PluginMethod
    public void getLocation(final PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            requestPermissionForAlias("location", call, "locationPermissionCallback");
            return;
        }
        read(call);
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
        if (getPermissionState("location") == PermissionState.GRANTED) read(call);
        else call.reject("permission_denied");
    }

    @SuppressWarnings("deprecation")
    private void read(final PluginCall call) {
        final LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
        final String provider = lm == null ? null
            : lm.isProviderEnabled(LocationManager.GPS_PROVIDER) ? LocationManager.GPS_PROVIDER
            : lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER) ? LocationManager.NETWORK_PROVIDER : null;
        if (provider == null) {
            call.reject("location_disabled");
            return;
        }
        final Handler main = new Handler(Looper.getMainLooper());
        final boolean[] done = { false };
        final Runnable[] timeout = new Runnable[1];
        final LocationListener listener = new LocationListener() {
            @Override
            public void onLocationChanged(Location loc) {
                if (done[0]) return;
                done[0] = true;
                main.removeCallbacks(timeout[0]);
                JSObject out = new JSObject();
                out.put("lat", loc.getLatitude());
                out.put("lng", loc.getLongitude());
                out.put("accuracy", (double) loc.getAccuracy());
                out.put("mock", isMock(loc));
                call.resolve(out);
            }

            @Override
            public void onStatusChanged(String p, int status, Bundle extras) {}

            @Override
            public void onProviderEnabled(String p) {}

            @Override
            public void onProviderDisabled(String p) {}
        };
        timeout[0] = () -> {
            if (done[0]) return;
            done[0] = true;
            lm.removeUpdates(listener);
            call.reject("timeout");
        };
        main.post(() -> {
            try {
                lm.requestSingleUpdate(provider, listener, Looper.getMainLooper());
                main.postDelayed(timeout[0], TIMEOUT_MS);
            } catch (SecurityException e) {
                done[0] = true;
                call.reject("permission_denied");
            }
        });
    }

    @SuppressWarnings("deprecation")
    private static boolean isMock(Location loc) {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? loc.isMock() : loc.isFromMockProvider();
    }
}
