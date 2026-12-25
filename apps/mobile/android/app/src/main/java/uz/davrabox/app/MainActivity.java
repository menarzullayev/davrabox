package uz.davrabox.app;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.LayoutInflater;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebBackForwardList;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.TextView;

import org.json.JSONObject;

import androidx.activity.OnBackPressedCallback;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.WindowCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

/**
 * The web client is loaded from server.url. An Android App Link (https://HOST/app?join=CODE#k=KEY) must land on that
 * exact page, so the activity forwards it to the WebView. Invite links (https://HOST/j/CODE) work the same way. Only the
 * configured host and paths under /app or /j/ are accepted; anything else is ignored (the WebView keeps its current page).
 *
 * Two native screens cover what the page cannot show itself (layout shell_message): the WebView is too old or missing
 * ("update Android System WebView", checked before the bridge starts), and the page could not be loaded (no connection or a
 * server error; retried by the button and by itself when the network comes back).
 */
public class MainActivity extends BridgeActivity {

    /** The launch screen is released after at most this long even if the page never paints (offline, slow network). */
    private static final long SPLASH_MAX_MS = 8000;

    private volatile boolean pageVisible = false;
    /** Decided once, before the bridge starts: false keeps the bridge from loading the page at all (see load()). */
    private boolean webViewOk = true;
    private String webViewPackage = null;
    /** The page that failed to load (retried by the button and when the network returns); null when none failed. */
    private String failedUrl = null;
    private View messageView = null;
    /** Back was just pressed on a sign-in page and nothing touched since: if that led to the sign-in page again, Back leaves the app. */
    private boolean leftSignIn = false;
    private ConnectivityManager.NetworkCallback networkCallback = null;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Keep the branded launch screen up until the hosted page paints its first frame, so there is no empty window in between.
        registerPlugin(ThemeBarsPlugin.class); // system bars follow the page theme
        registerPlugin(PowerSavePlugin.class); // battery saver on/off for the page (liquid-glass falls back to CSS glass)
        registerPlugin(FileSavePlugin.class); // files made in the page (exports, recordings) go to Downloads
        registerPlugin(CallServicePlugin.class); // an ongoing call keeps microphone and camera alive in the background
        registerPlugin(LocationCheckPlugin.class); // one fresh position with mock detection for the employee check-in
        checkWebView();
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        splash.setKeepOnScreenCondition(() -> !pageVisible);
        new Handler(Looper.getMainLooper()).postDelayed(() -> pageVisible = true, SPLASH_MAX_MS);
        super.onCreate(savedInstanceState);
        // The app starts dark: light status-bar icons from the first frame; the web client changes this with its theme (SystemBars plugin).
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView()).setAppearanceLightStatusBars(false);
        if (!webViewOk || getBridge() == null) {
            pageVisible = true;
            showWebViewUpdate();
            return;
        }
        WebView web = getBridge().getWebView();
        // Text follows the phone's font size up to 1.5x (ShellRules.textZoom); beyond that the layout of the page would break.
        web.getSettings().setTextZoom(ShellRules.textZoom(getResources().getConfiguration().fontScale));
        getBridge().setWebViewClient(new BridgeWebViewClient(getBridge()) {
            @Override
            public void onPageCommitVisible(WebView view, String url) {
                super.onPageCommitVisible(view, url);
                pageVisible = true;
                if (failedUrl == null) hideMessage();
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                pageVisible = true;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request != null && request.isForMainFrame()) showOffline(String.valueOf(request.getUrl()));
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                super.onReceivedHttpError(view, request, response);
                // A server or tunnel error page for the app itself (502/503/504) gets the same retry screen.
                if (request != null && request.isForMainFrame() && response != null && response.getStatusCode() >= 500) {
                    showOffline(String.valueOf(request.getUrl()));
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                super.onRenderProcessGone(view, detail);
                // The page's process was killed (low memory) or crashed. Without this the whole app would close; the
                // activity is recreated with a new WebView instead, which loads the app page again.
                runOnUiThread(MainActivity.this::recreate);
                return true;
            }
        });
        // Back. This callback is added after the App plugin's, so it runs first. On the web client's own pages the press goes
        // on to the App plugin, whose listener in the page decides (close a menu or panel, ask before leaving a call, go back,
        // leave the app). Pages without that listener (the sign-in pages under /auth/) go back in the WebView history; with
        // nothing to go back to (the sign-in redirect may leave no entry) they return to the app's start page.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView web = getBridge() != null ? getBridge().getWebView() : null;
                if (messageView != null) {
                    finish(); // the "no connection" screen: Back leaves the app
                } else if (web != null && ShellRules.isWebClientPage(web.getUrl())) {
                    setEnabled(false);
                    try {
                        getOnBackPressedDispatcher().onBackPressed();
                    } finally {
                        setEnabled(true);
                    }
                } else if (web != null && leftSignIn && ShellRules.leavesSignIn(web.getUrl(), previousUrl(web))) {
                    finish();
                } else if (web != null && web.canGoBack()) {
                    leftSignIn = ShellRules.leavesSignIn(web.getUrl(), previousUrl(web));
                    web.goBack();
                } else if (web != null && getBridge().getServerUrl() != null) {
                    leftSignIn = true;
                    web.loadUrl(getBridge().getServerUrl());
                } else {
                    finish();
                }
            }
        });
        watchNetwork();
        routeAppLink(getIntent());
    }

    /** The page Back would show; null when there is none. */
    private static String previousUrl(WebView web) {
        WebBackForwardList list = web.copyBackForwardList();
        int i = list.getCurrentIndex() - 1;
        return i >= 0 ? list.getItemAtIndex(i).getUrl() : null;
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent event) {
        if (event.getActionMasked() == MotionEvent.ACTION_UP) leftSignIn = false; // a tap in the page: Back starts over
        return super.dispatchTouchEvent(event);
    }

    /** The bridge loads the page only on a WebView that can run it; otherwise the update screen stays. */
    @Override
    protected void load() {
        if (!webViewOk) return;
        super.load();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        routeAppLink(intent);
    }

    @Override
    public void onDestroy() {
        if (networkCallback != null) {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            try {
                if (cm != null) cm.unregisterNetworkCallback(networkCallback);
            } catch (IllegalArgumentException ignored) {
                // never registered
            }
            networkCallback = null;
        }
        super.onDestroy();
    }

    /** True for pages of the hosted web client, which handle Back themselves; false for the sign-in pages under /auth/. */
    static boolean isWebClientPage(String url) {
        return ShellRules.isWebClientPage(url);
    }

    private void checkWebView() {
        PackageInfo info = null;
        try {
            info = WebView.getCurrentWebViewPackage();
        } catch (RuntimeException ignored) {
            // some vendor builds throw when no WebView provider is enabled
        }
        webViewPackage = info == null ? null : info.packageName;
        webViewOk = ShellRules.webViewSupported(webViewPackage, info == null ? null : info.versionName);
    }

    private void showWebViewUpdate() {
        final String pkg = webViewPackage != null ? webViewPackage : ShellRules.DEFAULT_WEBVIEW_PACKAGE;
        showMessage(R.string.webview_title, webViewPackage == null ? R.string.webview_missing_text : R.string.webview_text, R.string.webview_button, () -> {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + pkg)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } catch (ActivityNotFoundException e) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=" + pkg)));
                } catch (ActivityNotFoundException ignored) {
                    // no store and no browser: the text says what to do
                }
            }
        });
    }

    private void showOffline(String url) {
        runOnUiThread(() -> {
            failedUrl = url;
            pageVisible = true;
            showMessage(R.string.offline_title, R.string.offline_text, R.string.offline_button, this::retry);
        });
    }

    private void retry() {
        if (getBridge() == null) return;
        String target = failedUrl != null ? failedUrl : getBridge().getServerUrl();
        failedUrl = null;
        hideMessage();
        if (target != null) getBridge().getWebView().loadUrl(target);
    }

    /** When the phone gets a network back while the "no connection" screen shows, the page is loaded again by itself. */
    private void watchNetwork() {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return;
        networkCallback = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(Network network) {
                runOnUiThread(() -> {
                    if (failedUrl != null && messageView != null) retry();
                });
            }
        };
        try {
            cm.registerDefaultNetworkCallback(networkCallback);
        } catch (RuntimeException e) {
            networkCallback = null; // too many callbacks or no permission: the button still works
        }
    }

    private void showMessage(int title, int text, int button, Runnable action) {
        ViewGroup root = findViewById(android.R.id.content);
        if (root == null) return;
        if (messageView == null) {
            messageView = LayoutInflater.from(this).inflate(R.layout.shell_message, root, false);
            root.addView(messageView);
        }
        ((TextView) messageView.findViewById(R.id.shell_message_title)).setText(title);
        ((TextView) messageView.findViewById(R.id.shell_message_text)).setText(text);
        Button b = messageView.findViewById(R.id.shell_message_button);
        b.setText(button);
        b.setOnClickListener(v -> action.run());
        messageView.bringToFront();
        messageView.findViewById(R.id.shell_message_title).sendAccessibilityEvent(android.view.accessibility.AccessibilityEvent.TYPE_VIEW_FOCUSED);
    }

    private void hideMessage() {
        if (messageView == null) return;
        ViewGroup parent = (ViewGroup) messageView.getParent();
        if (parent != null) parent.removeView(messageView);
        messageView = null;
    }

    private void routeAppLink(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return;
        Uri data = intent.getData();
        if (data == null || !ShellRules.isAppLink(data.toString(), BuildConfig.APP_HOST)) return;
        if (getBridge() == null) return;
        final String host = data.getHost();
        final WebView webView = getBridge().getWebView();
        final String target = data.toString();
        // A running page (maybe an active call) is never reloaded: it gets the window event "sammeet:join" with detail {url}
        // and the web client decides. Only a cold start (no page of the app origin yet) or the "no connection" screen loads the link.
        webView.post(() -> {
            Uri cur = Uri.parse(String.valueOf(webView.getUrl()));
            if (failedUrl == null && "https".equals(cur.getScheme()) && host.equalsIgnoreCase(cur.getHost())) {
                webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('sammeet:join',{detail:{url:" + JSONObject.quote(target) + "}}))", null);
            } else {
                failedUrl = null;
                hideMessage();
                webView.loadUrl(target);
            }
        });
    }
}
