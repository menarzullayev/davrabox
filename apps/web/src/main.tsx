import { installKeyboardInset } from './ui/keyboard-inset';
import { BootScreen } from './ui/BootScreen';
import { AppErrorBoundary, NotFound } from './ui/PageProblem';
import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { loadLang } from './i18n';
import { getPrefs } from './prefs/store';
import { canonicalPath, isHelpPath, isJoinOrgPath, isKioskPath, isKnownPath, isLandingPath, isPrivacyPath, isSignupPath, isTermsPath, legacyAdminRedirect, legacyJoinRedirect, rootIsApp } from './routes';
import { signedInHere } from './landing/session';
import { isInstalledApp } from './platform/capacitor';
import '@davrabox/design-tokens/tokens.css';
import './fonts.css';
import './styles.css';
import './ui/ui.css';
import './shell/shared.css';
import './glass/liquid-glass.css';
import { initErrorTracking } from './observability/errorTracking';
import { initRawLog } from './observability/rawlog';
import { watchDesktopTitleBar, watchSystemBars } from './platform/system-bars';
import { watchBackButton } from './platform/back-button';
import { openLinksHere } from './platform/page-links';
import { reloadOnMissingChunk, watchForUpdates } from './platform/update-check';
import { watchGlass } from './glass/runtime';

// Device test log: inert unless this device was opened with ?rawlog=<token> (docs/rawlog.md). Must run before the redirects below.
initRawLog();

// Error tracking (GlitchTip) is off unless the deployment serves a DSN in /runtime-config.json; see docs/observability.md.
void initErrorTracking();

// /styleguide is a separate lazy chunk: it needs no sign-in and no backend, and costs the product screens nothing.
// Like the labs below it is compiled out of a normal production build (development or VITE_CALL_LAB=1 only).
const STYLEGUIDE_ENABLED = import.meta.env.DEV || import.meta.env.VITE_CALL_LAB === '1';
const Styleguide = STYLEGUIDE_ENABLED ? lazy(() => import('./styleguide/Styleguide')) : null;
const isStyleguide = Styleguide !== null && location.pathname.replace(/\/+$/, '') === '/styleguide';
// /lab/call renders the call screen with fake participants. Development builds (or VITE_CALL_LAB=1) only: in a normal
// production build the condition is a compile-time false and the whole lab is dropped from the bundle.
const LAB_ENABLED = import.meta.env.DEV || import.meta.env.VITE_CALL_LAB === '1';
const CallLab = LAB_ENABLED ? lazy(() => import('./call/lab/CallLab')) : null;
const isCallLab = LAB_ENABLED && location.pathname.replace(/\/+$/, '') === '/lab/call';

// /lab/home renders the home, sign-in and waiting screens with fake data (see home/HomeLab.tsx). The condition is a
// build-time constant: a normal production build drops the import, so the lab and its fake data are not shipped.
const Lab = import.meta.env.DEV || import.meta.env.VITE_HOME_LAB === '1' ? lazy(() => import('./home/HomeLab')) : null;
const isLab = Lab !== null && location.pathname.replace(/\/+$/, '') === '/lab/home';
// /lab/admin renders the admin console with fake data (admin/AdminLab.tsx) for the landing demo clips; same build gate.
const AdminLab = import.meta.env.DEV || import.meta.env.VITE_HOME_LAB === '1' ? lazy(() => import('./admin/AdminLab')) : null;
const isAdminLab = AdminLab !== null && location.pathname.replace(/\/+$/, '') === '/lab/admin';
// /lab/hr renders the attendance tabs, check-in-first screen, platform console and kiosk with fake data; same build gate.
const HrLab = import.meta.env.DEV || import.meta.env.VITE_HOME_LAB === '1' ? lazy(() => import('./attendance/AttendanceLab')) : null;
const isHrLab = HrLab !== null && location.pathname.replace(/\/+$/, '') === '/lab/hr';

// "/" is the application for a signed-in browser and the landing page for everybody else; "/signup" is the sign-up. The public
// pages are lazy chunks that cost the application nothing; every other path (/meetings, /hr, /admin) is the application. Old meeting links (/j/<code>, /?join=<code>, /?code=<code>) are sent to /app.
const legacy = legacyJoinRedirect(location) ?? legacyAdminRedirect(location); // old meeting links and the old /admin console address
if (legacy) location.replace(legacy);
// An old "/app/..." address becomes today's one before anything reads it.
else if (isKnownPath(location.pathname) && canonicalPath(location.pathname) !== location.pathname.replace(/(.)\/+$/, '$1') && !/^\/j\//.test(location.pathname)) {
  history.replaceState(history.state, '', canonicalPath(location.pathname) + location.search + location.hash);
}
// The application (call SDK, admin, OIDC) is a chunk of its own, so a visitor of the landing page does not download it.
const App = lazy(() => import('./AppWithData'));
const Landing = lazy(() => import('./landing/Landing'));
const Signup = lazy(() => import('./landing/Signup'));
const JoinOrg = lazy(() => import('./landing/JoinOrg'));
// /privacy and /terms: static legal pages (a lazy chunk of their own, no sign-in, no backend call).
const PrivacyPage = lazy(() => import('./privacy/PrivacyPage').then((m) => ({ default: m.PrivacyPage })));
// /help: the help centre (FAQ, guides, help assistant), a lazy chunk of its own like the legal pages.
const HelpPage = lazy(() => import('./help/HelpPage'));
// /kiosk: the office check-in kiosk (a paired device, no user sign-in), a lazy chunk of its own.
const KioskPage = lazy(() => import('./kiosk/KioskPage'));
const isKiosk = isKioskPath(location.pathname);
const isHelp = isHelpPath(location.pathname);
const legalKind = isPrivacyPath(location.pathname) ? 'privacy' : isTermsPath(location.pathname) ? 'terms' : null;
const isLanding = !legacy && isLandingPath(location.pathname) && !rootIsApp(location, signedInHere() || isInstalledApp());
const isSignup = isSignupPath(location.pathname);
const isJoinOrg = isJoinOrgPath(location.pathname);
const isUnknown = !legacy && !isKnownPath(location.pathname);

watchSystemBars(); // Android shell only: status-bar icons that match the page theme
watchDesktopTitleBar(); // Windows/macOS app only: the native title bar follows the page theme
watchBackButton(); // Android shell only: Back closes the innermost layer, then goes back, then leaves the app
if (isHelp || legalKind || isJoinOrg || isSignup || isLanding || isUnknown) openLinksHere(); // Android shell only: a meeting link opened over these pages
reloadOnMissingChunk(); // a page older than the last deploy loads the new one
watchForUpdates(); // a page left open picks up a new deploy when the person returns to it (never during a call)
watchGlass(); // liquid-glass style only: refraction filters and automatic degradation (does nothing in the other styles)
installKeyboardInset(); // phone browsers that do not resize the layout for the keyboard: sheets read --kb-inset

const mount = () =>
  createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
    {isCallLab && CallLab ? (
      <Suspense fallback={null}>
        <CallLab />
      </Suspense>
    ) : isStyleguide && Styleguide ? (
      <Suspense fallback={null}>
        <Styleguide />
      </Suspense>
    ) : isAdminLab && AdminLab ? (
      <Suspense fallback={null}>
        <AdminLab />
      </Suspense>
    ) : isHrLab && HrLab ? (
      <Suspense fallback={null}>
        <HrLab />
      </Suspense>
    ) : isLab && Lab ? (
      <Suspense fallback={null}>
        <Lab />
      </Suspense>
    ) : isKiosk ? (
      <Suspense fallback={<BootScreen />}>
        <KioskPage />
      </Suspense>
    ) : isHelp ? (
      <Suspense fallback={<BootScreen />}>
        <HelpPage />
      </Suspense>
    ) : legalKind ? (
      <Suspense fallback={<BootScreen />}>
        <PrivacyPage kind={legalKind} />
      </Suspense>
    ) : isJoinOrg ? (
      <Suspense fallback={<BootScreen />}>
        <JoinOrg />
      </Suspense>
    ) : isSignup ? (
      <Suspense fallback={<BootScreen />}>
        <Signup />
      </Suspense>
    ) : isLanding ? (
      <Suspense fallback={<BootScreen />}>
        <Landing />
      </Suspense>
    ) : legacy ? null : isUnknown ? (
      <NotFound />
    ) : (
      <Suspense fallback={<BootScreen />}>
        <App />
      </Suspense>
    )}
    </AppErrorBoundary>
  </StrictMode>,
);

// The page's language is loaded before the first paint (Uzbek is built in; Russian and English are their own chunks).
loadLang(getPrefs().lang).then(mount, mount);
