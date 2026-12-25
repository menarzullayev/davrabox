package uz.davrabox.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class ShellRulesTest {

    // --- WebView ---------------------------------------------------------------------------------------------------

    @Test
    public void readsTheMajorVersionOfAWebView() {
        assertEquals(131, ShellRules.webViewMajor("131.0.6778.135"));
        assertEquals(111, ShellRules.webViewMajor("111.0.5563.116"));
        assertEquals(-1, ShellRules.webViewMajor(null));
        assertEquals(-1, ShellRules.webViewMajor(""));
        assertEquals(-1, ShellRules.webViewMajor("beta"));
    }

    @Test
    public void acceptsChrome111AndNewerOnly() {
        assertTrue(ShellRules.webViewSupported("com.google.android.webview", "111.0.5563.116"));
        assertTrue(ShellRules.webViewSupported("com.android.chrome", "140.0.1.2"));
        assertFalse(ShellRules.webViewSupported("com.google.android.webview", "110.0.5481.153"));
        // Android 8.0 as shipped, never updated.
        assertFalse(ShellRules.webViewSupported("com.android.webview", "58.0.3029.125"));
        assertFalse(ShellRules.webViewSupported("com.google.android.webview", "garbage"));
    }

    @Test
    public void aMissingWebViewIsNeverSupported() {
        assertFalse(ShellRules.webViewSupported(null, null));
        assertFalse(ShellRules.webViewSupported(null, "140.0"));
    }

    @Test
    public void huaweiWebViewIsNotJudgedByChromeNumbers() {
        assertTrue(ShellRules.webViewSupported("com.huawei.webview", "14.0.0.331"));
    }

    @Test
    public void theMinimumMatchesTheWebBuildTarget() {
        // Vite 8 default target "baseline widely available" = chrome111. Raise both together.
        assertEquals(111, ShellRules.MIN_WEBVIEW_MAJOR);
    }

    // --- Text size -------------------------------------------------------------------------------------------------

    @Test
    public void textFollowsTheSystemFontSizeUpToOneAndAHalf() {
        assertEquals(100, ShellRules.textZoom(1.0f));
        assertEquals(130, ShellRules.textZoom(1.3f));
        assertEquals(115, ShellRules.textZoom(1.15f));
        assertEquals(150, ShellRules.textZoom(1.5f));
        assertEquals(150, ShellRules.textZoom(2.0f));
        assertEquals(85, ShellRules.textZoom(0.85f));
        assertEquals(85, ShellRules.textZoom(0.5f));
        assertEquals(100, ShellRules.textZoom(0f));
        assertEquals(100, ShellRules.textZoom(Float.NaN));
    }

    // --- Links -----------------------------------------------------------------------------------------------------

    @Test
    public void opensAppAndInviteLinksOfTheConfiguredHost() {
        assertTrue(ShellRules.isAppLink("https://sammeet.uz/app", "sammeet.uz"));
        assertTrue(ShellRules.isAppLink("https://sammeet.uz/app?join=abc-def#k=xyz", "sammeet.uz"));
        assertTrue(ShellRules.isAppLink("https://sammeet.uz/app/attendance", "sammeet.uz"));
        assertTrue(ShellRules.isAppLink("https://sammeet.uz/j/abc-defg-hij#k=key", "sammeet.uz"));
        assertTrue(ShellRules.isAppLink("https://SAMMEET.uz/j/abc", "sammeet.uz"));
        assertTrue(ShellRules.isAppLink("https://sammeet.uz:443/j/abc", "sammeet.uz"));
    }

    @Test
    public void leavesEveryOtherLinkToTheBrowser() {
        assertFalse(ShellRules.isAppLink("http://sammeet.uz/app", "sammeet.uz"));
        assertFalse(ShellRules.isAppLink("https://evil.example/app", "sammeet.uz"));
        assertFalse(ShellRules.isAppLink("https://sammeet.uz.evil.example/app", "sammeet.uz"));
        assertFalse(ShellRules.isAppLink("https://sammeet.uz/", "sammeet.uz"));
        assertFalse(ShellRules.isAppLink("https://sammeet.uz/apple", "sammeet.uz"));
        assertFalse(ShellRules.isAppLink("https://sammeet.uz/j/", "sammeet.uz"));
        assertFalse(ShellRules.isAppLink("https://sammeet.uz/auth/realms/x", "sammeet.uz"));
        assertFalse(ShellRules.isAppLink("https://sammeet.uz:8443/app", "sammeet.uz"));
        assertFalse(ShellRules.isAppLink("https://user@sammeet.uz/app", "sammeet.uz"));
        assertFalse(ShellRules.isAppLink("intent://sammeet.uz/app", "sammeet.uz"));
        assertFalse(ShellRules.isAppLink("not a url", "sammeet.uz"));
        assertFalse(ShellRules.isAppLink(null, "sammeet.uz"));
        assertFalse(ShellRules.isAppLink("https://sammeet.uz/app", ""));
    }

    @Test
    public void signInPagesAreNotWebClientPages() {
        assertTrue(ShellRules.isWebClientPage("https://sammeet.uz/app"));
        assertTrue(ShellRules.isWebClientPage("https://sammeet.uz/app/meetings"));
        assertFalse(ShellRules.isWebClientPage("https://sammeet.uz/auth/realms/davrabox/protocol/openid-connect/auth"));
        assertFalse(ShellRules.isWebClientPage("about:blank"));
        assertFalse(ShellRules.isWebClientPage(null));
    }

    @Test
    public void backLeavesTheSignInPagesOnlyTowardsTheWebClient() {
        String login = "https://sammeet.uz/auth/realms/davrabox/protocol/openid-connect/auth";
        assertTrue(ShellRules.leavesSignIn(login, null));
        assertTrue(ShellRules.leavesSignIn(login, "https://sammeet.uz/app"));
        assertFalse(ShellRules.leavesSignIn("https://sammeet.uz/auth/realms/davrabox/login-actions/reset-credentials", login));
        assertFalse(ShellRules.leavesSignIn("https://sammeet.uz/", login));
    }

    // --- Check-in position -----------------------------------------------------------------------------------------

    @Test
    public void waitsWhileThereIsNoFix() {
        assertEquals(ShellRules.FixDecision.WAIT, ShellRules.decide(Float.NaN, 0));
        assertEquals(ShellRules.FixDecision.WAIT, ShellRules.decide(Float.NaN, 30_000));
    }

    @Test
    public void takesAGoodFixAtOnce() {
        assertEquals(ShellRules.FixDecision.TAKE, ShellRules.decide(12f, 500));
        assertEquals(ShellRules.FixDecision.TAKE, ShellRules.decide(25f, 0));
    }

    @Test
    public void takesAFixTheServerAcceptsAfterEightSeconds() {
        assertEquals(ShellRules.FixDecision.WAIT, ShellRules.decide(60f, 7_999));
        assertEquals(ShellRules.FixDecision.TAKE, ShellRules.decide(60f, 8_000));
        assertEquals(ShellRules.FixDecision.TAKE, ShellRules.decide(100f, 9_000));
        assertEquals(ShellRules.FixDecision.WAIT, ShellRules.decide(101f, 9_000));
    }

    @Test
    public void takesTheBestFixAtTheEndEvenIfCoarse() {
        // The server then refuses it with "low accuracy, X m", which tells the person more than "timeout".
        assertEquals(ShellRules.FixDecision.TAKE, ShellRules.decide(800f, ShellRules.FIX_TIMEOUT_MS));
    }

    @Test
    public void theServerLimitMatchesTheApi() {
        // apps/api/src/attendance/checkin.service.ts MAX_ACCURACY_M
        assertEquals(100f, ShellRules.SERVER_MAX_ACCURACY_M, 0f);
    }

    @Test
    public void keepsTheMoreAccurateFix() {
        assertTrue(ShellRules.better(30f, Float.NaN));
        assertTrue(ShellRules.better(20f, 30f));
        assertTrue(ShellRules.better(30f, 30f));
        assertFalse(ShellRules.better(40f, 30f));
        assertFalse(ShellRules.better(Float.NaN, 30f));
        assertFalse(ShellRules.better(0f, 30f));
    }

    @Test
    public void ignoresCachedFixes() {
        assertTrue(ShellRules.fresh(0));
        assertTrue(ShellRules.fresh(10_000));
        assertFalse(ShellRules.fresh(10_001));
        assertFalse(ShellRules.fresh(-1));
    }

    @Test
    public void approximateOnlyIsNotEnoughForACheckIn() {
        assertEquals(ShellRules.LocationAccess.PRECISE, ShellRules.locationAccess(true, true));
        assertEquals(ShellRules.LocationAccess.PRECISE, ShellRules.locationAccess(true, false));
        assertEquals(ShellRules.LocationAccess.APPROXIMATE_ONLY, ShellRules.locationAccess(false, true));
        assertEquals(ShellRules.LocationAccess.NONE, ShellRules.locationAccess(false, false));
    }
}
