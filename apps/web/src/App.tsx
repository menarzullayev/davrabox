import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'oidc-client-ts';
import { api, onSessionLost, type OrgMembership, type GuestMode, type JoinedResult, type Meeting, type OnboardingView, type TrialStatus } from './api';
import { appErrorKey as errorKey } from './errors';
import { trialBanner } from './landing/trial';
import { consumeReturnPath, isAdminPath, rememberReturnPath } from './admin/helpers';
import { isOrgAdmin, needsOrganization } from './admin/jwt';
import { currentUser, freshToken, manager, renewAfterRefusal, signIn, takeRefusedUrlState, takeReturnTo } from './auth';
import { profileApiFor } from './profile/profileApi';
import { setDisplay } from './profile/display';
import { HostWait, JoinNotice } from './settings/JoinRules';
import { carryPasscode, passcodeFromLocation, takeCarriedPasscode } from './home/link-passcode';
import { ApiError } from './api';
import { markSessionEnded, recoverSession, takeSessionEnded } from './session-recovery';
import { t, type Key, type Lang } from './i18n';
import { CallLoadingScreen, LoadingScreen, ReconnectingScreen, SignInScreen } from './home/AuthScreens';
import { FRESH, keys } from './data/freshness';
import { activeOrg, bindOrgToUser, setActiveOrg } from './platform/org';
import { bindBoardsToUser } from './pages/boards-store';
import { clearActiveCall, loadActiveCall, saveActiveCall, type ActiveCall } from './session/activeCall';
import { HomeScreen } from './home/HomeScreen';
import { OrgSetupScreen } from './home/OrgSetup';
import type { NewMeetingData } from './home/NewMeetingDialog';
import { Waiting } from './home/Waiting';
import { PreJoin, readMediaChoice, readSkipPreJoin, type MediaChoice } from './home/PreJoin';
import { createMeetingWithKey } from './e2ee/create';
import { takeKeyFromLocation } from './e2ee/keys';
import { startPrefsSync, usePrefs } from './prefs';
import { AppearanceControls } from './home/AppearanceControls';
import { homeApiFor } from './home/homeApi';
import { AppShell } from './shell/AppShell';
import { navigate, sectionFromPath, useLocationPath } from './shell/nav';
import { ToastProvider } from './ui';
import { displayName } from './home/logic';

// The passcode of a join link, read when the module loads (before the join parameters are dropped from the address bar).
const LINK_PASSCODE = typeof location === 'undefined' ? null : passcodeFromLocation(location.search, location.hash);

// Loaded on demand so the home/call bundle does not grow for non-admins.
const AdminApp = lazy(() => import('./admin/AdminApp').then((m) => ({ default: m.AdminApp })));
// The call screen (LiveKit SDK, camera effects) is a chunk of its own: the home screen does not download it. It is fetched in
// advance as soon as a join is under way (pre-join check, waiting room, a reload back into a call), so entering is not delayed.
const loadCall = () => import('./Call');
const Call = lazy(() => loadCall().then((m) => ({ default: m.Call })));

/** Skips the pre-join screen for someone who ticked "do not show this next time"; they join with what they last left switched on or off (decision 42). */
function withMedia(v: { result: JoinedResult; code: string; media?: MediaChoice }): { result: JoinedResult; code: string; media?: MediaChoice } {
  return readSkipPreJoin() ? { ...v, media: readMediaChoice() } : v;
}

/**
 * Let in from the waiting room: straight into the call with the switches the person last used. The pre-join check after
 * minutes of waiting made them wait a second time (and the host saw an admitted person who never arrived).
 */
function admittedMedia(v: { result: JoinedResult; code: string }): { result: JoinedResult; code: string; media: MediaChoice } {
  return { ...v, media: readMediaChoice() };
}

/** The meeting title the API sent with a "host has not started" refusal (absent when a passcode guards it). */
function titleOf(e: ApiError): string | undefined {
  const v = e.extra?.['title'];
  return typeof v === 'string' && v ? v : undefined;
}

export function App() {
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
  // A meeting link (?join=<code>, e.g. from the desktop deep link davrabox://join/<code>) pre-fills the code field and
  // survives the sign-in redirect through sessionStorage. Only well-formed codes are accepted.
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
      return sessionStorage.getItem('pendingJoin') ?? '';
    } catch {
      return '';
    }
  });
  // A passcode in the join link ("put the passcode in the link"), offered in the join form.
  // Read before the join parameter is dropped from the address bar; kept in memory, except while a sign-in redirect is away:
  // then it is sealed in this tab and its key rides in the OIDC state (carryPasscode, a split secret).
  const [pendingPwd, setPendingPwd] = useState(() => LINK_PASSCODE ?? '');
  const [err, setErr] = useState<Key | null>(null);
  // Organization join rules (settings package): the notice to accept, and waiting while the host has not started.
  const [notice, setNotice] = useState<{ text: string; retry: () => void } | null>(null);
  const [hostWait, setHostWait] = useState<{ retry: () => void; title?: string } | null>(null);
  const [joined, setJoined] = useState<{ result: JoinedResult; code: string; media?: MediaChoice } | null>(null);
  const [waiting, setWaiting] = useState<{ code: string; requestId: string; title?: string } | null>(null);
  // Guest (no account) state: a joined call or a waiting request with its own session token.
  const [guestJoined, setGuestJoined] = useState<{ result: JoinedResult; code: string; media?: MediaChoice } | null>(null);
  const [guestWaiting, setGuestWaiting] = useState<{ code: string; requestId: string; guestToken: string; title?: string } | null>(null);
  const guestGetToken = useCallback(async () => guestJoined?.result.guestToken ?? '', [guestJoined]);
  // Set when the host ended the call for everyone; shown once on the screen the person lands on.
  const [ended, setEnded] = useState<Key | null>(null);
  // Why the sign-in screen is shown, when it is not a plain first visit: the session ended, or signing in failed.
  const [authNotice, setAuthNotice] = useState<Key | null>(() => (takeSessionEnded(sessionStorage) ? 'authSessionEnded' : null));

  const loc = useLocationPath();
  const adminView = isAdminPath(loc.path);
  const section = sectionFromPath(loc.path);

  useEffect(() => {
    // A link's passcode crosses the sign-in round trip as a split secret: sealed in this tab, its key in the OIDC state (a
    // query parameter the servers see, useless without the tab's ciphertext).
    currentUser({
      beforeSilent: () => {
        rememberReturnPath(location.pathname);
        return carryPasscode(LINK_PASSCODE);
      },
    })
      .then(async (u) => {
        // A refused silent sign-in (no session at the identity provider) brings no user but still the state: the passcode
        // is opened then too, so the sign-in that follows carries it again instead of asking for it.
        const urlState = u ? u.url_state : takeRefusedUrlState();
        if (urlState && !LINK_PASSCODE) {
          const carried = await takeCarriedPasscode(urlState);
          if (carried) setPendingPwd(carried);
        }
        // The Keycloak redirect always lands on /app: go back to the page the person was headed to (admin or a section).
        const headed = u ? consumeReturnPath() : null;
        if (headed) navigate(headed, { replace: true });
        // Back from an identity-provider page the profile opened (password, 2FA, passkey, account linking).
        const back = u ? takeReturnTo() : null;
        if (back) navigate(back, { replace: true });
        setUser(u);
      })
      .catch(() => {
        // A failed return from the identity provider (expired or reused sign-in link, provider unreachable) is said, not swallowed.
        setUser(null);
        setAuthNotice('authSignInFailed');
      })
      .finally(() => setLoading(false));
    const onRenew = (u: User) => setUser(u);
    manager.events.addUserLoaded(onRenew);
    return () => manager.events.removeUserLoaded(onRenew);
  }, []);

  // A first sign-in through Google or Microsoft has no organisation yet (decision 4): it gets the set-up screen and none of
  // the organisation's API calls (they would answer 401 and end the session).
  // An account without an organisation of its own is still fine once it has joined one by invitation (decision 94): the chosen
  // organisation (X-Org) then stands in for the token's.
  // Browser-kept choices (organisation, personal boards) belong to the account signed in now, not to the previous one.
  bindOrgToUser(user?.profile.sub);
  bindBoardsToUser(user?.profile.sub);
  const orgless = needsOrganization(user?.access_token) && !activeOrg();
  const token = user && !orgless ? user.access_token : '';
  const homeApi = useMemo(() => homeApiFor(freshToken), []);
  const profileApi = useMemo(() => profileApiFor(freshToken), []);
  const settingsApi = useMemo(() => ({ load: async () => api.mySettings(await freshToken()), save: async (p: Record<string, unknown>) => api.saveMySettings(await freshToken(), p) }), []);
  // The profile's picture and display choices (time zone, formats) apply on every screen.
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!token) return;
    api.profile(token).then(
      (p) => {
        setAvatarUrl(p.avatarUrl);
        setDisplay({ timeZone: p.timeZone, dateFormat: p.dateFormat, timeFormat: p.timeFormat });
      },
      () => undefined,
    );
  }, [token, loc.path]);
  const qc = useQueryClient();
  const scope = user?.profile.sub ?? '';
  // The card is optional: no card on failure. It reloads whenever the tab returns (staleTime 0): the verification link is
  // usually clicked in another tab.
  const onboardingQ = useQuery({ queryKey: keys.onboarding(scope), queryFn: () => api.onboarding(token), enabled: Boolean(token), staleTime: 0, refetchInterval: false, retry: false });
  const onboarding: OnboardingView | null = onboardingQ.data ?? null;
  const loadOnboarding = useCallback(() => void qc.invalidateQueries({ queryKey: keys.onboarding(scope) }), [qc, scope]);
  const onboardingMutation = useMutation({
    mutationFn: (patch: { devicesTested?: true; meetingJoined?: true; dismissed?: true }) => api.setOnboarding(token, patch),
    onSuccess: (v) => qc.setQueryData(keys.onboarding(scope), v),
  });
  const markOnboarding = useCallback(
    (patch: { devicesTested?: true; meetingJoined?: true; dismissed?: true }) => {
      if (token) onboardingMutation.mutate(patch);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [token, onboardingMutation.mutate],
  );
  // The identity provider lost the session (API answers 401 to our own token): back to the sign-in screen.
  useEffect(() => {
    onSessionLost((sent) => {
      if (!sent || sent !== token) return;
      // The token may only have expired a moment ago: renew once, and end the session only when the identity provider refuses.
      void renewAfterRefusal(manager, sent).then((renewed) => {
        if (renewed) return setUser(renewed);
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
      });
    });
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
  // Free-trial end date of the organization (null for a paid one); drives the "ends soon" notice on the home screen.
  const trialQ = useQuery({ queryKey: keys.trial(scope), queryFn: () => api.trial(token), enabled: Boolean(token), ...FRESH.quiet, retry: false });
  const trialStatus: TrialStatus | null = trialQ.data ?? null;
  const trialEnds = trialStatus?.trial ? trialStatus.endsAt : null;
  const settingsQ = useQuery({ queryKey: keys.settings(scope), queryFn: () => api.settings(token), enabled: Boolean(token), ...FRESH.quiet, retry: false });
  const guestMax: GuestMode = settingsQ.data?.guestPolicy ?? 'off';
  // The home list: reloads on its own (every 30 s while visible, when the tab returns, when the network returns) and
  // at once after an action through `refresh` (decisions 67-69).
  const meetingsQ = useQuery({ queryKey: keys.meetings(scope), queryFn: () => api.list(token), enabled: Boolean(token), ...FRESH.active });
  const meetings: Meeting[] | null = meetingsQ.data ?? (meetingsQ.isError ? [] : null);
  // A list that could not be loaded is shown as such, with Retry, never as "no meetings yet".
  const meetingsFailed = meetingsQ.isError && !meetingsQ.data;
  const refresh = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: keys.meetings(scope) });
  }, [qc, scope]);
  // Being in a call (one's own or a colleague's) completes "first meeting" (decision 5).
  const inCall = Boolean(joined?.media);
  useEffect(() => {
    if (inCall && onboarding && onboarding.steps.some((s) => s.id === 'meeting' && !s.done)) markOnboarding({ meetingJoined: true });
  }, [inCall, onboarding, markOnboarding]);

  const changeRelay = (v: boolean) => {
    setRelayMode(v);
    try {
      localStorage.setItem('relayMode', v ? '1' : '0');
    } catch {
      /* ignore */
    }
  };

  const lastPass = useRef<string | undefined>(undefined);
  /** `direct`: "New meeting" by its host, straight into the call with the last microphone and camera choice (no camera check). */
  const doJoin = async (c: string, p?: string, accepted = false, direct = false) => {
    lastPass.current = p || undefined;
    setErr(null);
    setEnded(null);
    const clean = c.replace(/\s+/g, '');
    try {
      const res = await api.join(token, clean, p || undefined, accepted);
      setHostWait(null);
      try {
        sessionStorage.removeItem('pendingJoin');
      } catch {
        /* ignore */
      }
      setPendingCode('');
      if (res.status === 'joined') setJoined(direct ? admittedMedia({ result: res, code: clean }) : withMedia({ result: res, code: clean }));
      else setWaiting({ code: clean, requestId: res.requestId, ...(res.title ? { title: res.title } : {}) });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'disclaimer') {
        setNotice({ text: String(e.extra?.['disclaimer'] ?? ''), retry: () => void doJoin(clean, p, true, direct) });
        return;
      }
      if (e instanceof ApiError && e.code === 'host_absent') {
        setHostWait({ retry: () => void doJoin(clean, p, accepted, direct), title: titleOf(e) });
        return;
      }
      setHostWait(null);
      // A code of ANOTHER organisation of the same account (decision 91): find it there, switch to it and join.
      if (e instanceof ApiError && e.status === 404) {
        const mine = activeOrg();
        const others = (qc.getQueryData<OrgMembership[]>(['orgs']) ?? []).filter((o) => !o.disabled && !o.active);
        for (const o of others) {
          setActiveOrg(o.slug);
          try {
            await api.join(token, clean, p || undefined, accepted);
            try {
              sessionStorage.setItem('pendingJoin', clean);
              sessionStorage.setItem('autoJoin', '1');
            } catch {
              /* the code is asked for again */
            }
            location.assign('/app'); // a clean start in that organisation; the join then runs by itself
            return;
          } catch (x) {
            if (!(x instanceof ApiError && x.status === 404)) break;
          }
        }
        setActiveOrg(mine);
      }
      setErr(errorKey(e));
    }
  };

  const doGuestJoin = async (rawCode: string, name: string, passcode?: string, accepted = false): Promise<void> => {
    const clean = rawCode.replace(/\s+/g, '');
    lastPass.current = passcode || undefined;
    let res;
    try {
      res = await api.guestJoin(clean, name, passcode || undefined, accepted);
      setHostWait(null);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'disclaimer') {
        setNotice({ text: String(e.extra?.['disclaimer'] ?? ''), retry: () => void doGuestJoin(clean, name, passcode, true).catch(() => undefined) });
        return;
      }
      if (e instanceof ApiError && e.code === 'host_absent') {
        setHostWait({ retry: () => void doGuestJoin(clean, name, passcode, accepted).catch(() => undefined), title: titleOf(e) });
        return;
      }
      setHostWait(null);
      throw e;
    }
    try {
      sessionStorage.removeItem('pendingJoin');
    } catch {
      /* ignore */
    }
    setPendingCode('');
    if (res.status === 'joined') setGuestJoined(withMedia({ result: res, code: clean }));
    else setGuestWaiting({ code: clean, requestId: res.requestId, guestToken: res.guestToken, ...(res.title ? { title: res.title } : {}) });
  };

  // Reload (F5) or a restored Chrome tab: go back to the call, the waiting room or the pre-join screen this tab was in
  // (decisions 70-78). The marker only says where to return; the server checks everything again.
  const restore = useRef<ActiveCall | null>(null);
  const [restoring, setRestoring] = useState(() => {
    restore.current = loadActiveCall();
    return restore.current !== null;
  });
  const synced = useRef(false);
  const restoreStarted = useRef(false);
  useEffect(() => {
    if (loading || restoreStarted.current) return; // once: the token renewing must not start a second restore
    restoreStarted.current = true;
    const m = restore.current;
    restore.current = null;
    const done = () => {
      synced.current = true;
      setRestoring(false);
    };
    if (!m) return done();
    const media = m.stage === 'call' ? { mic: m.mic ?? true, cam: m.cam ?? true } : undefined;
    lastPass.current = m.pass;
    if (m.role === 'guest') {
      if (!m.requestId || !m.guestToken) {
        clearActiveCall();
        return done();
      }
      const guestToken = m.guestToken;
      const requestId = m.requestId;
      if (m.stage === 'waiting') {
        setGuestWaiting({ code: m.code, requestId, guestToken });
        return done();
      }
      api
        .guestStatus(guestToken, requestId)
        .then((r) => (r.status === 'joined' ? setGuestJoined({ result: r, code: m.code, ...(media ? { media } : {}) }) : setGuestWaiting({ code: m.code, requestId, guestToken })))
        .catch((e) => {
          if (e instanceof ApiError && e.code === 'ended') setEnded('meetingEndedByHost');
          clearActiveCall();
        })
        .finally(done);
      return;
    }
    if (!token) {
      // Signed out meanwhile: after signing in the person comes back to the join form with the code filled in.
      try {
        sessionStorage.setItem('pendingJoin', m.code);
      } catch {
        /* the code is asked for again */
      }
      clearActiveCall();
      return done();
    }
    if (m.stage === 'waiting' && m.requestId) {
      setWaiting({ code: m.code, requestId: m.requestId });
      return done();
    }
    api
      .join(token, m.code, m.pass, true)
      .then((r) => (r.status === 'joined' ? setJoined({ result: r, code: m.code, ...(media ? { media } : {}) }) : setWaiting({ code: m.code, requestId: r.requestId })))
      .catch((e) => {
        setErr(errorKey(e));
        clearActiveCall();
      })
      .finally(done);
  }, [loading, token]);
  // An invitation opened while signed out: after the sign-in the person returns to it to accept or decline.
  useEffect(() => {
    if (loading || !user) return; // also an account without an organisation: it answers the invitation instead of setting one up
    try {
      const t = sessionStorage.getItem('pendingInvite');
      if (t) {
        sessionStorage.removeItem('pendingInvite');
        location.replace(`/app/join-org#${t}`);
      }
    } catch {
      /* ignore */
    }
  }, [loading, user]);
  // "Sign in and join": back from the sign-in the person goes straight on to the meeting they asked for (pre-join or waiting
  // room) instead of the home page with the code filled in. Only when that button was pressed (a plain visit is unchanged).
  const autoJoined = useRef(false);
  useEffect(() => {
    if (loading || restoring || !token || autoJoined.current || !pendingCode) return;
    let want = false;
    try {
      want = sessionStorage.getItem('autoJoin') === '1';
      sessionStorage.removeItem('autoJoin');
    } catch {
      /* ignore */
    }
    if (!want) return;
    autoJoined.current = true;
    void doJoin(pendingCode, pendingPwd);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, restoring, token, pendingCode]);
  // Keep the marker in step with the screen: written at every entry, removed when the person leaves or is removed.
  useEffect(() => {
    if (!synced.current) return;
    const pass = lastPass.current ? { pass: lastPass.current } : {};
    if (joined) saveActiveCall({ role: 'member', stage: joined.media ? 'call' : 'prejoin', code: joined.code, ...pass, ...(joined.media ?? {}) });
    else if (waiting) saveActiveCall({ role: 'member', stage: 'waiting', code: waiting.code, requestId: waiting.requestId, ...pass });
    else if (guestJoined && guestJoined.result.guestToken && guestJoined.result.requestId)
      saveActiveCall({ role: 'guest', stage: guestJoined.media ? 'call' : 'prejoin', code: guestJoined.code, guestToken: guestJoined.result.guestToken, requestId: guestJoined.result.requestId, ...pass, ...(guestJoined.media ?? {}) });
    else if (guestWaiting) saveActiveCall({ role: 'guest', stage: 'waiting', code: guestWaiting.code, requestId: guestWaiting.requestId, guestToken: guestWaiting.guestToken, ...pass });
    else clearActiveCall();
  }, [joined, waiting, guestJoined, guestWaiting, restoring]);

  const joining = !!(joined || waiting || guestJoined || guestWaiting || restoring);
  useEffect(() => {
    if (joining) void loadCall().catch(() => undefined); // a failed prefetch only means the call screen loads on entry
  }, [joining]);

  const doCreate = async (d: NewMeetingData): Promise<Meeting> => {
    setErr(null);
    const m = await createMeetingWithKey((body) => api.create(token, body), d); // E2EE: the key is made here and never sent
    await refresh();
    loadOnboarding();
    return m;
  };

  // The admin console header shows the same appearance controls as every other screen.
  const langPicker = <AppearanceControls lang={lang} onLang={changeLang} theme={theme} onTheme={changeTheme} />;

  if (loading) return <LoadingScreen lang={lang} />;
  if (restoring) return <ReconnectingScreen lang={lang} />;

  if (hostWait && !joined && !guestJoined) return <HostWait lang={lang} title={hostWait.title} onRetry={hostWait.retry} onCancel={() => setHostWait(null)} />;
  const noticeDialog = (
    <JoinNotice
      lang={lang}
      text={notice?.text ?? null}
      onCancel={() => setNotice(null)}
      onAccept={() => {
        const n = notice;
        setNotice(null);
        n?.retry();
      }}
    />
  );

  if (guestJoined && !guestJoined.media) {
    return <PreJoin lang={lang} title={guestJoined.result.title} onJoin={(media) => setGuestJoined({ ...guestJoined, media })} onCancel={() => setGuestJoined(null)} />;
  }
  if (guestJoined) {
    return (
      <Suspense fallback={<CallLoadingScreen lang={lang} />}>
        <Call join={guestJoined.result} code={guestJoined.code} guest initialMedia={guestJoined.media} getToken={guestGetToken} lang={lang} onLeave={(info) => { setGuestJoined(null); setEnded(info?.notice ?? null); }} />
      </Suspense>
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
          // Say why (declined, removed, the meeting ended) on the screen the guest lands on, not a silent return.
          setAuthNotice(errorKey(e));
          setGuestWaiting(null);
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
          rememberReturnPath(location.pathname);
          setAuthNotice(null);
          void carryPasscode(pendingPwd).then((urlState) => signIn({ lang, urlState }).catch(() => setAuthNotice('authSignInFailed')));
        }}
        initialCode={pendingCode}
        onGuestJoin={doGuestJoin}
        onSignInToJoin={(code) => {
          try {
            sessionStorage.setItem('pendingJoin', code);
            sessionStorage.setItem('autoJoin', '1'); // "Sign in and join" was pressed: join as soon as the sign-in is back (decision pending)
          } catch {
            /* storage unavailable: the code is simply asked for again after sign-in */
          }
          rememberReturnPath(location.pathname);
          setAuthNotice(null);
          void carryPasscode(pendingPwd).then((urlState) => signIn({ lang, urlState }).catch(() => setAuthNotice('authSignInFailed')));
        }}
      />
      </>
    );
  }

  if (orgless) {
    const profile = user.profile as { name?: string; email?: string };
    return (
      <OrgSetupScreen
        lang={lang}
        onLang={changeLang}
        theme={theme}
        onTheme={changeTheme}
        name={profile.name ?? ''}
        email={profile.email ?? ''}
        onSignOut={() => void manager.signoutRedirect()}
        onCreate={async (orgName) => {
          await api.setupOrganization(user.access_token, orgName, lang);
          // The new organisation and roles are in the account now: a refreshed token carries them.
          try {
            setUser(await manager.signinSilent());
          } catch {
            await signIn({ lang });
          }
        }}
      />
    );
  }

  if (adminView && !joined && !waiting) {
    return (
      <ToastProvider dismissLabel={t(lang, 'uiDismiss')} regionLabel={t(lang, 'hToasts')}>
        <AppShell
          lang={lang}
          onLang={changeLang}
          theme={theme}
          onTheme={changeTheme}
          relay={{ value: relayMode, onChange: changeRelay }}
          current="admin"
          isAdmin={isOrgAdmin(token)}
          who={displayName(user.profile)}
          whoId={user.profile.sub}
          onSignOut={() => void manager.signoutRedirect()}
          onNew={() => navigate('/app#new')}
        >
          <Suspense fallback={<main className="center">{t(lang, 'admLoading')}</main>}>
            <AdminApp lang={lang} langPicker={langPicker} user={user} onSignOut={() => void manager.signoutRedirect()} />
          </Suspense>
        </AppShell>
      </ToastProvider>
    );
  }

  if (joined && !joined.media) {
    return <PreJoin lang={lang} title={joined.result.title} onJoin={(media) => setJoined({ ...joined, media })} onCancel={() => setJoined(null)} />;
  }

  if (joined) {
    return (
      <Suspense fallback={<CallLoadingScreen lang={lang} />}>
        <Call
          join={joined.result}
          initialMedia={joined.media}
          code={joined.code}
          getToken={freshToken}
          lang={lang}
          guestMax={guestMax}
          onLeave={(info) => {
            setJoined(null);
            setEnded(info?.notice ?? null);
            void refresh();
          }}
        />
      </Suspense>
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
    <HomeScreen
      lang={lang}
      onLang={changeLang}
      theme={theme}
      onTheme={changeTheme}
      relayMode={relayMode}
      onRelayMode={changeRelay}
      profile={user.profile}
      isAdmin={isOrgAdmin(token)}
      meetings={meetings}
      meetingsFailed={meetingsFailed}
      onRetryMeetings={() => void meetingsQ.refetch()}
      banner={trialBanner(trialEnds, Date.now())}
      notice={ended ? t(lang, ended) : null}
      onDismissNotice={() => setEnded(null)}
      trial={trialStatus}
      error={err}
      onDismissError={() => setErr(null)}
      initialCode={pendingCode}
      onJoin={doJoin}
      onStart={(c, p) => doJoin(c, p, false, true)}
      onCreate={doCreate}
      onSetGuests={async (code, mode) => {
        await api.setGuests(token, code, mode);
        await refresh();
      }}
      onSignOut={() => void manager.signoutRedirect()}
      calendarToken={token}
      guestMax={guestMax}
      onboarding={onboarding}
      email={typeof user.profile.email === 'string' ? user.profile.email : ''}
      onTestDevices={() => markOnboarding({ devicesTested: true })}
      section={section}
      homeApi={homeApi}
      profileApi={profileApi}
      settingsApi={settingsApi}
      initialPasscode={pendingPwd}
      onCancelMeeting={async (code) => {
        await api.cancelMeeting(token, code);
        await refresh();
      }}
      onEditMeeting={async (code, patch) => {
        await api.editMeeting(token, code, patch);
        await refresh();
      }}
      sid={typeof user.profile.sid === 'string' ? user.profile.sid : undefined}
      avatarUrl={avatarUrl}
      onAvatarChange={setAvatarUrl}
      onSignedOutEverywhere={() => {
        void manager.removeUser().finally(() => location.assign('/app'));
      }}
      onSendVerification={async () => {
        await api.sendVerification(token);
      }}
      onDismissOnboarding={() => markOnboarding({ dismissed: true })}
    />
    </>
  );
}
