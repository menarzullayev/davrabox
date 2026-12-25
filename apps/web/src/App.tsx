import { PanelGuess, PlatformOwner, type PanelRights } from './shell/platform-owner';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'oidc-client-ts';
import { api, onSessionLost, type GuestMode } from './api';
import { appErrorKey as errorKey } from './errors';
import { consumeReturnPath, rememberReturnPath } from './admin/helpers';
import { needsOrganization } from './admin/jwt';
import { isActiveOrgAdmin, isActivePersonal } from './admin/helpers';
import { keepInvite, takeInvite } from './platform/pending-invite';
import { currentUser, freshToken, manager, rememberSignedIn, signIn, takeFreshStart, takeRefusedUrlState, takeReturnTo } from './auth';
import { HostWait, JoinNotice } from './settings/JoinRules';
import { carryPasscode, passcodeFromLocation, takeCarriedPasscode } from './home/link-passcode';
import { markSessionEnded, recoverSession, takeSessionEnded } from './session-recovery';
import { t, type Key } from './i18n';
import { BootScreen } from './ui/BootScreen';
import { useLastKnown } from './data/last-known';
import { AppReturnScreen, LoadingScreen, ReconnectingScreen, SignInScreen } from './home/AuthScreens';
import { FRESH, keys } from './data/freshness';
import { managedOrg, onOrgScreens, setManagedOrg } from './platform/manage';
import { activeOrg, bindOrgToUser, setActiveOrg } from './platform/org';
import { bindBoardsToUser } from './pages/boards-store';
import { loadActiveCall } from './session/activeCall';
import { admittedMedia, useMeetingFlow } from './session/useMeetingFlow';
import { JoinLinkPrompt } from './session/JoinLinkPrompt';
import { HomeContainer } from './home/HomeContainer';
import { useOnboarding } from './home/useOnboarding';
import { PersonalSetupScreen } from './home/PersonalSetup';
import { AccountBlockedScreen, blockedKey } from './home/AccountBlocked';
import { Waiting } from './home/Waiting';
import { PreJoin } from './home/PreJoin';
import { takeKeyFromLocation, storeKey } from './e2ee/keys';
import { joinLinkAction, watchJoinLinks, type JoinLink } from './platform/join-links';
import { isEntryPath, isLandingPath, meetingPath, parseAppRoute } from './routes';
import { appReturnUrl, watchSignInAnswer } from './platform/app-return';
import { isInstalledApp } from './platform/capacitor';
import { startPrefsSync, usePrefs } from './prefs';
import { AppearanceControls } from './home/AppearanceControls';
import { AppShell } from './shell/AppShell';
import { createHrClient } from './attendance/hrApi';
import { usePendingRequests } from './attendance/usePendingRequests';
import { navigate, sectionFromPath, useLocationPath } from './shell/nav';
import { LanguageMenu, ToastProvider } from './ui';
import { displayName } from './home/logic';

// The passcode of a join link, read when the module loads (before the join parameters are dropped from the address bar).
const LINK_PASSCODE = typeof location === 'undefined' ? null : passcodeFromLocation(location.search, location.hash);

// Loaded on demand so the home/call bundle does not grow for non-admins.
const AdminApp = lazy(() => import('./admin/AdminApp').then((m) => ({ default: m.AdminApp })));
// The call screen (and livekit-client with it) loads when a call starts, not with the home screen.
const Call = lazy(() => import('./Call').then((m) => ({ default: m.Call })));
// The platform console of the super admin: its own chunk, nobody else downloads it.
const PlatformConsole = lazy(() => import('./superadmin/PlatformConsole').then((m) => ({ default: m.PlatformConsole })));

/** Set while a silent sign-in started on "/" is away: when there is no session any more, the person gets the landing page back. */
const FROM_ROOT = 'davra.fromRoot';
function takeFromRoot(): boolean {
  try {
    const v = sessionStorage.getItem(FROM_ROOT) === '1';
    sessionStorage.removeItem(FROM_ROOT);
    return v;
  } catch {
    return false;
  }
}

export function App() {
  // Whether this account is the platform administrator: every AppShell reads it to show the "Platform" link.
  const [owner, setOwner] = useState(false);
  const [guess, setGuess] = useState<PanelRights | null>(null);
  return (
    <PlatformOwner.Provider value={owner}>
      <PanelGuess.Provider value={guess}>
        <AppScreens onPlatformOwner={setOwner} onPanelGuess={setGuess} />
      </PanelGuess.Provider>
    </PlatformOwner.Provider>
  );
}

function AppScreens({ onPlatformOwner, onPanelGuess }: { onPlatformOwner: (owner: boolean) => void; onPanelGuess: (g: PanelRights | null) => void }) {
  const { lang, theme, setLang: changeLang, setTheme: changeTheme } = usePrefs();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [relayMode, setRelayMode] = useState(() => {
    try {
      return localStorage.getItem('relayMode') === '1';
    } catch {
      return false;
    }
  });
  // A meeting link (?join=<code> or /m/<code>, e.g. from the desktop deep link) pre-fills the code field and survives the
  // sign-in redirect through sessionStorage. Only well-formed codes are accepted.
  const [pendingCode, setPendingCode] = useState(() => {
    try {
      // An E2EE link carries its key after the #: move it into sessionStorage and drop it from the address bar first.
      takeKeyFromLocation(location, history);
      // A passcode fragment (#pwd=) was read when the module loaded; do not leave it in the address bar (decision 59).
      if (/(^|[#&])pwd=/.test(location.hash)) history.replaceState({}, '', location.pathname + location.search);
      const q = new URLSearchParams(location.search).get('join');
      if (q && /^[0-9]{11,12}$/.test(q)) {
        sessionStorage.setItem('pendingJoin', q);
        // Opening a meeting link means "take me to that meeting" (owner request 2026-12-09): a signed-in person goes straight
        // on to the camera and microphone check, and someone who signs in first goes on there right after the sign-in.
        sessionStorage.setItem('autoJoin', '1');
        history.replaceState({}, document.title, location.pathname);
      }
      // A meeting address does the same, except for a reload inside that very meeting (the active-call marker brings it back).
      const r = parseAppRoute(location.pathname);
      if (r.kind === 'meeting' && loadActiveCall()?.code !== r.code) {
        sessionStorage.setItem('pendingJoin', r.code);
        sessionStorage.setItem('autoJoin', '1');
      }
      return sessionStorage.getItem('pendingJoin') ?? '';
    } catch {
      return '';
    }
  });
  // A passcode in the join link ("put the passcode in the link"), offered in the join form.
  // Read before the join parameter is dropped from the address bar; kept in memory, except while a sign-in redirect is away:
  // then it is sealed in this tab and its key rides in the OIDC state (carryPasscode, a split secret).
  const [pendingPwd, setPendingPwd] = useState(() => LINK_PASSCODE ?? '');
  // Why the sign-in screen is shown, when it is not a plain first visit: the session ended, or signing in failed.
  const [authNotice, setAuthNotice] = useState<Key | null>(() => (takeSessionEnded(sessionStorage) ? 'authSessionEnded' : null));

  // A sign-in the Android app started and this browser finished: nothing here can use the answer, the app can.
  const [appReturn, setAppReturn] = useState(() => appReturnUrl());
  useEffect(() => watchSignInAnswer(), []);

  const loc = useLocationPath();
  const route = parseAppRoute(loc.path);
  const section = sectionFromPath(loc.path);

  useEffect(() => {
    if (appReturn) {
      history.replaceState({}, '', location.pathname); // the answer leaves the address bar
      setLoading(false);
      return undefined;
    }
    // A link's passcode crosses the sign-in round trip as a split secret: sealed in this tab, its key in the OIDC state (a
    // query parameter the servers see, useless without the tab's ciphertext).
    currentUser({
      beforeSilent: () => {
        rememberReturnPath(location.pathname);
        if (isLandingPath(location.pathname)) {
          try {
            sessionStorage.setItem(FROM_ROOT, '1');
          } catch {
            /* the sign-in page is shown instead of the landing page */
          }
        }
        return carryPasscode(LINK_PASSCODE);
      },
    })
      .then(async (u) => {
        const fromRoot = takeFromRoot();
        // A person who opened an invitation and signed in for it goes back to it; one changing accounts signs in first.
        const invite = takeInvite();
        if (invite && u) {
          location.replace(`/join-org#${invite.token}`);
          return;
        }
        if (invite?.switchTo) {
          keepInvite({ token: invite.token });
          await signIn({ loginHint: invite.switchTo });
          return;
        }
        if (invite) keepInvite(invite); // the sign-in page is next: still wanted after it
        if (!u && !isInstalledApp() && (fromRoot || isLandingPath(location.pathname))) {
          // Nobody asked to sign in: the site's own address shows the landing page to a browser whose session is over.
          rememberSignedIn(false);
          location.replace('/');
          return;
        }
        // A refused silent sign-in (no session at the identity provider) brings no user but still the state: the passcode
        // is opened then too, so the sign-in that follows carries it again instead of asking for it.
        const urlState = u ? u.url_state : takeRefusedUrlState();
        if (urlState && !LINK_PASSCODE) {
          const carried = await takeCarriedPasscode(urlState);
          if (carried) setPendingPwd(carried);
        }
        // The Keycloak redirect always lands on /app: go back to the page the person was headed to, else to "/", the home screen.
        const headed = u ? consumeReturnPath() : null;
        if (headed) navigate(headed, { replace: true });
        // Back from an identity-provider page the profile opened (password, 2FA, passkey, account linking).
        const back = u ? takeReturnTo() : null;
        if (back) navigate(back, { replace: true });
        if (u && isEntryPath(location.pathname)) navigate(`/${location.hash}`, { replace: true });
        setUser(u);
        setLoading(false);
      })
      .catch(() => {
        // A failed return from the identity provider (expired or reused sign-in link) starts over once by itself: with a session
        // there the person is in without noticing. A second failure is said, not swallowed.
        setUser(null);
        if (!takeFreshStart()) setAuthNotice('authSignInFailed');
        setLoading(false);
      });
    const onRenew = (u: User) => setUser(u);
    manager.events.addUserLoaded(onRenew);
    return () => manager.events.removeUserLoaded(onRenew);
  }, []);

  // An account without any workspace (a first sign-in through Google or Microsoft) gets its personal workspace at once (owner
  // decision 2026-12-22, no organisation step) and none of the organisation's API calls meanwhile (they would answer 401).
  // An account without an organisation of its own is still fine once it has joined one by invitation (decision 94): the chosen
  // organisation (X-Org) then stands in for the token's.
  // Browser-kept choices (organisation, personal boards) belong to the account signed in now, not to the previous one.
  // Once per account, not on every render; before anything below reads the organisation or the boards in this same render.
  const sub = user?.profile.sub;
  useMemo(() => {
    bindOrgToUser(sub);
    bindBoardsToUser(sub);
  }, [sub]);
  const tokenNeedsOrg = useMemo(() => needsOrganization(user?.access_token), [user?.access_token]);
  const orgless = tokenNeedsOrg && !activeOrg();
  const token = user && !orgless ? user.access_token : '';
  const scope = user?.profile.sub ?? '';
  // Admin-ness comes from the role the API reads from the database, not from the token (docs/adr/0004). Same key as the switcher.
  const orgsQ = useQuery({ queryKey: ['orgs'], queryFn: async () => (await api.orgs(await freshToken())).items, enabled: Boolean(token), ...FRESH.quiet, retry: false });
  // Blocked in this organisation: the others of the account are asked for, so the person is not stuck on that screen.
  const blocked = blockedKey(orgsQ.error);
  const usableQ = useQuery({ queryKey: ['orgs', 'usable'], queryFn: async () => (await api.usableOrgs(await freshToken())).items, enabled: Boolean(token) && blocked !== null, ...FRESH.quiet, retry: false });
  // The platform administrator inside another organisation (its HR and administration only); leaving the admin panel ends it.
  const managed = managedOrg();
  const orgScreens = onOrgScreens(loc.path) || route.kind === 'platform';
  useEffect(() => {
    if (!orgScreens) setManagedOrg(null);
  }, [orgScreens]);
  const isAdmin = managed !== null || isActiveOrgAdmin(orgsQ.data);
  const personal = managed === null && isActivePersonal(orgsQ.data);
  // Asked of every signed-in account; the API answers {owner:false} for all but PLATFORM_OWNER_SUBS (the console itself is guarded there).
  const platformQ = useQuery({ queryKey: ['platform', 'me'], queryFn: async () => api.platformMe(await freshToken()), enabled: Boolean(token), ...FRESH.quiet, retry: false });
  const platformOwner = platformQ.data?.owner === true;
  // A device that never chose starts in the token's own workspace. Somebody whose own one is personal but who works for an
  // organisation (an employee's new phone) starts in that organisation; "Personal account" stays in the header's list.
  const landOrg = platformQ.isSuccess && !platformOwner && token && !pendingCode && route.kind === 'page' && isActivePersonal(orgsQ.data) && activeOrg() === null ? orgsQ.data?.find((o) => !o.disabled && o.kind !== 'personal')?.slug : undefined;
  useEffect(() => {
    if (!landOrg) return;
    setActiveOrg(landOrg);
    if (activeOrg() === landOrg) location.reload(); // not where the browser keeps nothing: that would reload for ever
  }, [landOrg]);
  // The side panel is the same on every page: the admin console and the platform ask for the attendance rights and waiting requests too.
  const hrClient = useMemo(() => createHrClient(freshToken), []);
  const orgPage = Boolean(token) && (route.kind === 'admin' || route.kind === 'platform');
  const hrQ = useQuery({ queryKey: ['hr-access', scope, managed?.slug ?? ''], queryFn: () => hrClient.access(), enabled: orgPage && !personal, ...FRESH.quiet, retry: 2 });
  const hrAccess = personal ? null : (hrQ.data ?? null);
  const hrPending = usePendingRequests(hrClient, hrAccess ?? undefined, scope, managed?.slug);
  // The header's picture on the admin console and the platform (the home screens load the profile themselves).
  const photoQ = useQuery({ queryKey: ['photo', scope], queryFn: async () => api.profile(await freshToken()), enabled: Boolean(token) && (route.kind === 'admin' || route.kind === 'platform'), ...FRESH.quiet, retry: false });
  // Before the paint: the first drawn panel is already the right one, and an answer replaces the guess in the same frame.
  useLayoutEffect(() => onPlatformOwner(platformOwner), [platformOwner, onPlatformOwner]);
  // The panel as it was last time stands in for the answers that are not here yet (display only).
  const orgsWait = orgsQ.isPending;
  const platformWait = platformQ.isPending;
  const hrWait = !personal && hrQ.isPending;
  const settled = Boolean(token) && !orgsWait && !platformWait && !hrWait && !orgsQ.isError && !platformQ.isError && !hrQ.isError;
  const last = useLastKnown<PanelRights>('panel', scope && `${scope}|${managed?.slug ?? activeOrg() ?? ''}`, settled ? { platform: platformOwner, isAdmin, access: hrAccess } : undefined);
  useLayoutEffect(() => {
    onPanelGuess(last && (orgsWait || platformWait || hrWait) ? { platform: platformWait && last.platform, isAdmin: orgsWait && last.isAdmin, access: hrWait ? last.access : null } : null);
  }, [last, orgsWait, platformWait, hrWait, onPanelGuess]);
  const settingsQ = useQuery({ queryKey: keys.settings(scope), queryFn: () => api.settings(token), enabled: Boolean(token), ...FRESH.quiet, retry: false });
  const guestMax: GuestMode = settingsQ.data?.guestPolicy ?? 'off';

  const flow = useMeetingFlow({ token, loading, pendingCode, setPendingCode, pendingPwd, displayName: user ? displayName(user.profile) : '' });
  const { joined, setJoined, waiting, setWaiting, guestJoined, setGuestJoined, guestWaiting, setGuestWaiting, ended, setEnded, err, setErr } = flow;
  const guestToken = guestJoined?.result.guestToken ?? '';
  const guestGetToken = useCallback(async () => guestToken, [guestToken]);
  const qc = useQueryClient();
  // Being in a call (one's own or a colleague's) completes "first meeting" (decision 5).
  const { onboarding, mark: markOnboarding } = useOnboarding(token, scope);
  const inMemberCall = Boolean(joined?.media);
  useEffect(() => {
    if (inMemberCall && onboarding && onboarding.steps.some((s) => s.id === 'meeting' && !s.done)) markOnboarding({ meetingJoined: true });
  }, [inMemberCall, onboarding, markOnboarding]);

  // The identity provider lost the session (API answers 401 to our own token): back to the sign-in screen. Never during a call:
  // the call has its own connection and goes on; the sign-in screen comes once it is over.
  const inCall = useRef(false);
  inCall.current = Boolean(joined?.media ?? guestJoined?.media);
  const lostInCall = useRef<string | null>(null);
  const endSession = useRef<(sent: string) => void>(() => undefined);
  const callOver = !inCall.current;
  useEffect(() => {
    const sent = lostInCall.current;
    if (!callOver || sent === null) return;
    lostInCall.current = null;
    endSession.current(sent);
  }, [callOver]);
  useEffect(() => {
    endSession.current = (sent) => {
      if (!sent || sent !== token) return;
      if (inCall.current) {
        lostInCall.current = sent;
        return;
      }
      // http.ts already renewed once and retried: this token is dead, the identity provider refused.
      const started = recoverSession({
        now: Date.now,
        store: sessionStorage,
        removeUser: () => manager.removeUser(),
        goHome: () => {
          markSessionEnded(sessionStorage);
          location.assign('/app');
        },
      });
      // A second refusal right after a reload: no new reload (no loop), but no dead session left on screen either.
      if (!started) {
        void manager.removeUser().finally(() => {
          setUser(null);
          setAuthNotice('authSessionEnded');
        });
      }
    };
    onSessionLost((sent) => endSession.current(sent));
    return () => onSessionLost(null);
  }, [token]);
  // The person's saved look follows them to every device, inside the organization's rules.
  useEffect(() => {
    if (!token) return undefined;
    let stop: (() => void) | undefined;
    let gone = false;
    void startPrefsSync(freshToken).then((s) => (gone ? s() : (stop = s)));
    return () => {
      gone = true;
      stop?.();
    };
  }, [token]);

  // Meeting links that reach the running page from the app shells (desktop: a code; Android: the link). Heard once, here.
  const [linkPrompt, setLinkPrompt] = useState<string | null>(null);
  const onLink = useRef<(l: JoinLink) => void>(() => undefined);
  onLink.current = (l) => {
    if (l.key) storeKey(l.code, l.key);
    if (l.passcode) setPendingPwd(l.passcode);
    const what = joinLinkAction(flow.inCall, Boolean(token));
    if (what === 'ask') return setLinkPrompt(l.code); // never leaves a call without asking
    if (what === 'open') return navigate(meetingPath(l.code, 'prejoin')); // the address enters the meeting (useMeetingFlow)
    try {
      sessionStorage.setItem('pendingJoin', l.code);
      sessionStorage.setItem('autoJoin', '1');
    } catch {
      /* the code is asked for again */
    }
    setPendingCode(l.code);
  };
  useEffect(() => watchJoinLinks((l) => onLink.current(l)), []);
  const prompt = linkPrompt ? (
    <JoinLinkPrompt
      lang={lang}
      code={linkPrompt}
      onDismiss={() => setLinkPrompt(null)}
      onConfirm={() => {
        const code = linkPrompt;
        setLinkPrompt(null);
        flow.leaveFlow();
        navigate(meetingPath(code, 'prejoin'));
      }}
    />
  ) : null;

  const changeRelay = (v: boolean) => {
    setRelayMode(v);
    try {
      localStorage.setItem('relayMode', v ? '1' : '0');
    } catch {
      /* ignore */
    }
  };

  // The admin console header shows the same appearance controls as every other screen.
  const langPicker = (
    <>
      <LanguageMenu lang={lang} onLang={changeLang} />
      <AppearanceControls lang={lang} onLang={changeLang} theme={theme} onTheme={changeTheme} />
    </>
  );

  // One sign-in window (owner decision 2026-12-21): with nothing else to show (no meeting link, no notice), /app goes straight to
  // the identity provider's sign-in page instead of a screen of its own with a "Sign in" button in front of it.
  // A tab that went through the guest flow (incl. one restored after a reload) stays off it: a guest who left the meeting,
  // cancelled the device check or the waiting room gets the sign-in card, not the identity provider's page.
  const guestUsed = useRef(false);
  if (guestJoined || guestWaiting) guestUsed.current = true;
  const autoSignIn =
    !loading && !user && !appReturn && !guestUsed.current && !flow.restoring && !flow.hostWait && !flow.notice && !guestJoined && !guestWaiting && !pendingCode && !ended && !authNotice && !linkPrompt;
  const autoSignInStarted = useRef(false);
  // Back from the identity provider through the back-forward cache: the page comes back frozen on the spinner, so load it anew.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted && autoSignInStarted.current) location.reload();
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);
  useEffect(() => {
    if (!autoSignIn || autoSignInStarted.current) return;
    autoSignInStarted.current = true;
    rememberReturnPath(location.pathname);
    void carryPasscode(pendingPwd).then((urlState) => signIn({ lang, urlState }).catch(() => setAuthNotice('authSignInFailed')));
  }, [autoSignIn, lang, pendingPwd]);

  if (appReturn) return <AppReturnScreen lang={lang} url={appReturn} onStay={() => setAppReturn(null)} />;
  if (loading || autoSignIn) return <BootScreen label={t(lang, 'signingIn')} />; // the very screen index.html shows, so nothing changes until the page is there
  if (flow.restoring) return <ReconnectingScreen lang={lang} onCancel={flow.cancelRejoin} />;

  if (flow.hostWait && !joined && !guestJoined) return <HostWait lang={lang} title={flow.hostWait.title} onRetry={flow.hostWait.retry} onCancel={flow.cancelPending} />;
  const noticeDialog = (
    <JoinNotice
      lang={lang}
      text={flow.notice?.text ?? null}
      onCancel={flow.cancelPending}
      onAccept={() => {
        const n = flow.notice;
        flow.setNotice(null);
        n?.retry();
      }}
    />
  );

  if (guestJoined && !guestJoined.media) {
    return <PreJoin lang={lang} title={guestJoined.result.title} onJoin={(media) => void flow.enter(media)} onCancel={() => setGuestJoined(null)} />;
  }
  if (guestJoined) {
    return (
      <>
        <Suspense fallback={<LoadingScreen lang={lang} />}>
          <Call join={guestJoined.result} code={guestJoined.code} guest initialMedia={guestJoined.media} getToken={guestGetToken} lang={lang} onLeave={(info) => { if (flow.rejoin(info?.notice)) return; setGuestJoined(null); setEnded(info?.notice ?? null); }} />
        </Suspense>
        {prompt}
      </>
    );
  }
  if (guestWaiting) {
    return (
      <Waiting
        lang={lang}
        code={guestWaiting.code}
        title={guestWaiting.title}
        requestId={guestWaiting.requestId}
        guestToken={guestWaiting.guestToken}
        onAdmitted={(r) => {
          setGuestJoined(admittedMedia({ result: r, code: guestWaiting.code }));
          setGuestWaiting(null);
        }}
        onFailed={(e) => {
          setGuestWaiting(null);
          // Say why (declined, removed, the meeting ended) on the screen the person lands on, not a silent return. A signed-in
          // person (another account joining a "for everyone" meeting) lands on the home screen, which shows `err`; the
          // sign-in screen's notice would never be seen there.
          if (user) {
            setErr(errorKey(e));
            return;
          }
          setAuthNotice(errorKey(e));
          // Back to the guest form with the code still in it, so the guest can try again.
          setPendingCode(guestWaiting.code);
        }}
        onCancel={() => setGuestWaiting(null)}
      />
    );
  }

  if (!user) {
    return (
      <>
      {noticeDialog}
      <SignInScreen
        lang={lang}
        notice={ended ? t(lang, ended) : authNotice ? t(lang, authNotice) : null}
        onLang={changeLang}
        theme={theme}
        onTheme={changeTheme}
        onSignIn={() => {
          // Marked first: clearing the notice must not start the automatic sign-in a second time.
          autoSignInStarted.current = true;
          rememberReturnPath(location.pathname);
          setAuthNotice(null);
          void carryPasscode(pendingPwd).then((urlState) => signIn({ lang, urlState }).catch(() => setAuthNotice('authSignInFailed')));
        }}
        initialCode={pendingCode}
        initialPasscode={pendingPwd}
        onGuestJoin={flow.doGuestJoin}
        onSignInToJoin={(code) => {
          try {
            sessionStorage.setItem('pendingJoin', code);
            sessionStorage.setItem('autoJoin', '1'); // "Sign in and join" was pressed: join as soon as the sign-in is back (decision pending)
          } catch {
            /* storage unavailable: the code is simply asked for again after sign-in */
          }
          autoSignInStarted.current = true;
          rememberReturnPath(location.pathname);
          setAuthNotice(null);
          void carryPasscode(pendingPwd).then((urlState) => signIn({ lang, urlState }).catch(() => setAuthNotice('authSignInFailed')));
        }}
      />
      </>
    );
  }

  if (orgless) {
    const profile = user.profile as { email?: string };
    return (
      <PersonalSetupScreen
        lang={lang}
        onLang={changeLang}
        theme={theme}
        onTheme={changeTheme}
        email={profile.email ?? ''}
        onSignOut={() => void manager.signoutRedirect()}
        onEnsure={async () => {
          await api.ensurePersonal(user.access_token, lang);
          // The workspace and the role are in the account now: a refreshed token carries them.
          try {
            setUser(await manager.signinSilent());
          } catch {
            await signIn({ lang });
          }
        }}
      />
    );
  }

  // The API refuses every call of a suspended organisation or a blocked account: say so instead of a home where nothing works.
  // The platform administrator keeps the console, which is how a suspension is lifted.
  if (blocked && !joined && !waiting && !(platformOwner && (route.kind === 'platform' || managed))) {
    return (
      <AccountBlockedScreen
        lang={lang}
        onLang={changeLang}
        theme={theme}
        onTheme={changeTheme}
        reason={blocked}
        busy={orgsQ.isFetching}
        onRetry={() => void qc.invalidateQueries()}
        onSignOut={() => void manager.signoutRedirect()}
        others={usableQ.data}
        onOrg={(slug) => {
          setActiveOrg(slug);
          location.assign('/'); // as the organisation switcher does: nothing of the previous one stays in a cache
        }}
      />
    );
  }

  if (route.kind === 'admin' && !joined && !waiting) {
    return (
      <ToastProvider dismissLabel={t(lang, 'uiDismiss')} regionLabel={t(lang, 'hToasts')}>
        <AppShell
          lang={lang}
          onLang={changeLang}
          theme={theme}
          onTheme={changeTheme}
          relay={{ value: relayMode, onChange: changeRelay }}
          assistant
          current="admin"
          isAdmin={isAdmin}
          access={hrAccess}
          pending={hrPending}
          who={displayName(user.profile)}
          whoId={user.profile.sub}
          whoAvatar={photoQ.data?.avatarUrl ?? undefined}
          whoEmail={user.profile.email}
          onSignOut={() => void manager.signoutRedirect()}
          onNew={() => navigate('/#new')}
        >
          {orgsQ.isPending ? (
            <LoadingScreen lang={lang} />
          ) : (
            <Suspense fallback={<main className="center">{t(lang, 'admLoading')}</main>}>
              {/* A known non-administrator is told so at once, without the console's sections showing until the first refusal. */}
              <AdminApp lang={lang} langPicker={langPicker} user={user} denied={orgsQ.data !== undefined && !isAdmin && !(platformOwner && route.section === 'assistant')} onSignOut={() => void manager.signoutRedirect()} />
            </Suspense>
          )}
        </AppShell>
        {prompt}
      </ToastProvider>
    );
  }

  if (route.kind === 'platform' && !joined && !waiting) {
    return (
      <ToastProvider dismissLabel={t(lang, 'uiDismiss')} regionLabel={t(lang, 'hToasts')}>
        <AppShell
          lang={lang}
          onLang={changeLang}
          theme={theme}
          onTheme={changeTheme}
          relay={{ value: relayMode, onChange: changeRelay }}
          assistant
          current="platform"
          isAdmin={isAdmin}
          access={hrAccess}
          pending={hrPending}
          who={displayName(user.profile)}
          whoId={user.profile.sub}
          whoAvatar={photoQ.data?.avatarUrl ?? undefined}
          whoEmail={user.profile.email}
          onSignOut={() => void manager.signoutRedirect()}
          onNew={() => navigate('/#new')}
        >
          {platformQ.isPending ? (
            <LoadingScreen lang={lang} />
          ) : platformOwner ? (
            <Suspense fallback={<LoadingScreen lang={lang} />}>
              <PlatformConsole lang={lang} getToken={freshToken} />
            </Suspense>
          ) : (
            <main className="center" id="main" data-testid="platform-denied">
              <p>{t(lang, 'saNotAllowed')}</p>
            </main>
          )}
        </AppShell>
        {prompt}
      </ToastProvider>
    );
  }

  if (joined && !joined.media) {
    return <PreJoin lang={lang} title={joined.result.title} onJoin={(media) => void flow.enter(media)} onCancel={() => setJoined(null)} />;
  }

  if (joined) {
    return (
      <>
        <Suspense fallback={<LoadingScreen lang={lang} />}>
        <Call
          join={joined.result}
          initialMedia={joined.media}
          code={joined.code}
          getToken={freshToken}
          lang={lang}
          guestMax={guestMax}
          account={scope}
          onLeave={(info) => {
            if (flow.rejoin(info?.notice)) return;
            setJoined(null);
            setEnded(info?.notice ?? null);
            void qc.invalidateQueries({ queryKey: keys.meetings(scope) });
          }}
        />
        </Suspense>
        {prompt}
      </>
    );
  }

  if (waiting) {
    return (
      <Waiting
        lang={lang}
        code={waiting.code}
        title={waiting.title}
        requestId={waiting.requestId}
        onAdmitted={(r) => {
          setJoined(admittedMedia({ result: r, code: waiting.code }));
          setWaiting(null);
        }}
        onFailed={(e) => {
          setErr(errorKey(e));
          setWaiting(null);
        }}
        onCancel={() => setWaiting(null)}
      />
    );
  }

  return (
    <>
    {noticeDialog}
    <HomeContainer
      lang={lang}
      onLang={changeLang}
      theme={theme}
      onTheme={changeTheme}
      relayMode={relayMode}
      onRelayMode={changeRelay}
      user={user}
      token={token}
      isAdmin={isAdmin}
      personal={personal}
      managed={managed?.slug}
      guestMax={guestMax}
      section={section}
      path={loc.path}
      error={err}
      onDismissError={() => setErr(null)}
      notice={ended ? t(lang, ended) : null}
      onDismissNotice={() => setEnded(null)}
      pendingCode={pendingCode}
      pendingPwd={pendingPwd}
      onJoin={flow.doJoin}
    />
    {prompt}
    </>
  );
}
