package uz.davrabox.app;

import java.net.URI;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The shell's decisions that need no Android device, kept in plain Java so the JVM unit tests (src/test) check them:
 * which WebView is new enough, which links the app opens, how far the page text follows the system font size, and when a
 * position fix is good enough for the check-in. Nothing here reads input from the page.
 */
final class ShellRules {
    private ShellRules() {}

    /**
     * The web client is built for Chrome 111 and newer (Vite 8 default target "baseline widely available": chrome111). An
     * older Android System WebView would fail on its JavaScript or CSS, so the app shows the "update WebView" screen instead.
     */
    static final int MIN_WEBVIEW_MAJOR = 111;

    /** Huawei's own WebView (phones without Google services) numbers its versions differently; only a missing one blocks. */
    static final String HUAWEI_WEBVIEW = "com.huawei.webview";

    /** The store page that updates the WebView in use; Google's package when the phone reports none. */
    static final String DEFAULT_WEBVIEW_PACKAGE = "com.google.android.webview";

    private static final Pattern LEADING_NUMBER = Pattern.compile("^\\s*(\\d+)");

    /** Major version of a WebView versionName such as "131.0.6778.135"; -1 when it has none. */
    static int webViewMajor(String versionName) {
        if (versionName == null) return -1;
        Matcher m = LEADING_NUMBER.matcher(versionName);
        if (!m.find()) return -1;
        try {
            return Integer.parseInt(m.group(1));
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    /** True when the page can run on this WebView. A missing WebView (package null: disabled or uninstalled) never can. */
    static boolean webViewSupported(String packageName, String versionName) {
        if (packageName == null) return false;
        if (HUAWEI_WEBVIEW.equals(packageName)) return true;
        return webViewMajor(versionName) >= MIN_WEBVIEW_MAJOR;
    }

    /** The largest text zoom (percent) the page gets. The system font size is followed up to here (1.5x), so 1.3x is whole. */
    static final int MAX_TEXT_ZOOM = 150;

    /** WebView text zoom for a system font scale: the scale itself, never below 85 % or above {@link #MAX_TEXT_ZOOM}. */
    static int textZoom(float fontScale) {
        if (Float.isNaN(fontScale) || fontScale <= 0f) return 100;
        int z = Math.round(fontScale * 100f);
        return Math.max(85, Math.min(MAX_TEXT_ZOOM, z));
    }

    /**
     * True for a link the app opens itself: https, the configured host, and the path /app, /app/... or /j/CODE (invite links).
     * Everything else stays in the browser.
     */
    static boolean isAppLink(String url, String appHost) {
        if (url == null || appHost == null || appHost.isEmpty()) return false;
        final URI u;
        try {
            u = new URI(url);
        } catch (Exception e) {
            return false;
        }
        if (!"https".equalsIgnoreCase(u.getScheme())) return false;
        if (u.getHost() == null || !u.getHost().equalsIgnoreCase(appHost)) return false;
        if (u.getPort() != -1 && u.getPort() != 443) return false;
        if (u.getRawUserInfo() != null) return false;
        String path = u.getPath();
        if (path == null) return false;
        return path.equals("/app") || path.startsWith("/app/") || (path.startsWith("/j/") && path.length() > 3);
    }

    /** True for pages of the hosted web client, which handle Back themselves; false for the sign-in pages under /auth/. */
    static boolean isWebClientPage(String url) {
        if (url == null) return false;
        final URI u;
        try {
            u = new URI(url);
        } catch (Exception e) {
            return false;
        }
        String path = u.getPath();
        return "https".equalsIgnoreCase(u.getScheme()) && path != null && !path.startsWith("/auth/");
    }

    /**
     * True when Back on this page would leave the sign-in pages (/auth/) for the web client, or there is nothing before it
     * (previous null). Signed out, the client only sends the person to the sign-in page again: the second such Back leaves the app.
     */
    static boolean leavesSignIn(String url, String previous) {
        return !isWebClientPage(url) && (previous == null || isWebClientPage(previous));
    }

    // --- Check-in position -------------------------------------------------------------------------------------------

    /** The server refuses a fix less accurate than this (apps/api/src/attendance/checkin.service.ts MAX_ACCURACY_M). */
    static final float SERVER_MAX_ACCURACY_M = 100f;
    /** A fix this good is taken at once. */
    static final float GOOD_ACCURACY_M = 25f;
    /** After this long, any fix the server accepts is taken (waiting longer rarely helps indoors). */
    static final long ACCEPTABLE_AFTER_MS = 8_000;
    /** The whole wait. At the end the best fix so far is returned even if it is too coarse (the server explains why). */
    static final long FIX_TIMEOUT_MS = 25_000;

    enum FixDecision { WAIT, TAKE }

    /** What to do with the best fix so far (accuracy in metres, or NaN for none yet) after elapsedMs of waiting. */
    static FixDecision decide(float bestAccuracyM, long elapsedMs) {
        if (Float.isNaN(bestAccuracyM) || bestAccuracyM <= 0f) return FixDecision.WAIT;
        if (bestAccuracyM <= GOOD_ACCURACY_M) return FixDecision.TAKE;
        if (elapsedMs >= ACCEPTABLE_AFTER_MS && bestAccuracyM <= SERVER_MAX_ACCURACY_M) return FixDecision.TAKE;
        if (elapsedMs >= FIX_TIMEOUT_MS) return FixDecision.TAKE;
        return FixDecision.WAIT;
    }

    /** True when a new fix should replace the best one: more accurate, or the same accuracy class but newer. */
    static boolean better(float newAccuracyM, float bestAccuracyM) {
        if (Float.isNaN(newAccuracyM) || newAccuracyM <= 0f) return false;
        return Float.isNaN(bestAccuracyM) || newAccuracyM <= bestAccuracyM;
    }

    /** Fixes older than this when they arrive (a cached position handed out again) are not used. */
    static final long MAX_FIX_AGE_MS = 10_000;

    static boolean fresh(long fixAgeMs) {
        return fixAgeMs >= 0 && fixAgeMs <= MAX_FIX_AGE_MS;
    }

    // --- Location permission on Android 12+ ------------------------------------------------------------------------

    enum LocationAccess { PRECISE, APPROXIMATE_ONLY, NONE }

    /** Precise wins; coarse alone (the "Approximate" choice of Android 12+) is not enough to check a geofence of an office. */
    static LocationAccess locationAccess(boolean fineGranted, boolean coarseGranted) {
        if (fineGranted) return LocationAccess.PRECISE;
        if (coarseGranted) return LocationAccess.APPROXIMATE_ONLY;
        return LocationAccess.NONE;
    }
}
