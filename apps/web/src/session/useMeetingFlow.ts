import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, type JoinedResult, type OrgMembership } from '../api';
import { appErrorKey as errorKey } from '../errors';
import { readMediaChoice, readSkipPreJoin, type MediaChoice } from '../home/PreJoin';
import { withPasscode } from '../home/link-passcode';
import type { Key } from '../i18n';
import { activeOrg, holdOrg, releaseOrg, setActiveOrg } from '../platform/org';
import { meetingPath, parseAppRoute } from '../routes';
import { navigate, useLocationPath } from '../shell/nav';
import { ACTIVE_CALL_BEAT_MS, clearActiveCall, loadActiveCall, patchActiveCall, saveActiveCall, type ActiveCall } from './activeCall';

export interface Joined {
  result: JoinedResult;
  code: string;
  media?: MediaChoice;
}

/** Skips the pre-join screen for someone who ticked "do not show this next time"; they join with what they last left switched on or off (decision 42). */
function withMedia(v: Joined): Joined {
  return readSkipPreJoin() ? { ...v, media: readMediaChoice() } : v;
}

/**
 * Let in from the waiting room: straight into the call with the switches the person last used. The pre-join check after
 * minutes of waiting made them wait a second time (and the host saw an admitted person who never arrived).
 */
export function admittedMedia(v: { result: JoinedResult; code: string }): Joined & { media: MediaChoice } {
  return { ...v, media: readMediaChoice() };
}

/** The meeting title the API sent with a "host has not started" refusal (absent when a passcode guards it). */
function titleOf(e: ApiError): string | undefined {
  const v = e.extra?.['title'];
  return typeof v === 'string' && v ? v : undefined;
}

/** Pauses between the tries of a lost call to come back, about two minutes in all (the media client itself tried for five). */
const REJOIN_PAUSES_MS = [0, 1500, 3000, 6000, 10_000, 15_000, 20_000, 30_000, 30_000];
/** A call that drops again this soon after coming back did not really come back; three in a row end the tries. */
const REJOIN_SETTLED_MS = 30_000;

/** The media server closes an empty room after five minutes and the token lives ten: an older answer is asked for again. */
const FRESH_JOIN_MS = 60_000;

/** This account cannot work in that organisation: look further. */
const ORG_CLOSED = ['not a member of this organization', 'account is disabled'];

const forgetPendingJoin = () => {
  try {
    sessionStorage.removeItem('pendingJoin');
  } catch {
    /* ignore */
  }
};

/**
 * Where the person is in a meeting (pre-join, waiting room, in the call; member or guest) and the address that shows it:
 * /m/<code>, /m/<code>/wait, /m/<code>/call. The state holds the session data (tokens); the address says which
 * screen. Back leaves pre-join and the waiting room, never a running call; a link to a meeting address enters that meeting.
 * The passcode and the E2EE key never go into the address.
 */
export function useMeetingFlow(env: { token: string; loading: boolean; pendingCode: string; setPendingCode: (c: string) => void; pendingPwd: string; displayName?: string }) {
  const { token, loading, pendingCode, setPendingCode, pendingPwd, displayName } = env;
  const qc = useQueryClient();
  const loc = useLocationPath();
  const [err, setErr] = useState<Key | null>(null);
  // Organization join rules (settings package): the notice to accept, and waiting while the host has not started.
  const [notice, setNotice] = useState<{ text: string; retry: () => void } | null>(null);
  const [hostWait, setHostWait] = useState<{ retry: () => void; title?: string } | null>(null);
  const [joined, setJoined] = useState<Joined | null>(null);
  const [waiting, setWaiting] = useState<{ code: string; requestId: string; title?: string } | null>(null);
  // Guest (no account) state: a joined call or a waiting request with its own session token.
  const [guestJoined, setGuestJoined] = useState<Joined | null>(null);
  const [guestWaiting, setGuestWaiting] = useState<{ code: string; requestId: string; guestToken: string; title?: string } | null>(null);
  // Set when the host ended the call for everyone; shown once on the screen the person lands on.
  const [ended, setEnded] = useState<Key | null>(null);
  const hostWaitNow = useRef(hostWait);
  hostWaitNow.current = hostWait;
  const hostAsked = useRef(false);
  const lastPass = useRef<string | undefined>(undefined);
  const joining = useRef<string | null>(null);

  /** `direct`: "New meeting" by its host, straight into the call with the last microphone and camera choice (no camera check); or the choice just made. */
  const doJoin = async (c: string, p?: string, accepted = false, direct: boolean | MediaChoice = false) => {
    const clean = c.replace(/\s+/g, '');
    if (joining.current === clean) return; // the address and the sign-in return may both ask for the same meeting
    joining.current = clean;
    lastPass.current = p || undefined;
    setErr(null);
    setEnded(null);
    try {
      const res = await api.join(token, clean, p || undefined, accepted);
      setHostWait(null);
      forgetPendingJoin();
      setPendingCode('');
      if (res.status === 'joined') setJoined(typeof direct === 'object' ? { result: res, code: clean, media: direct } : direct ? admittedMedia({ result: res, code: clean }) : withMedia({ result: res, code: clean }));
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
        // The list may still be loading when a link is opened: wait for it, or the person would join their own meeting as a guest.
        const orgs = await qc.fetchQuery({ queryKey: ['orgs'], queryFn: async () => (await api.orgs(token)).items, staleTime: Infinity }).catch(() => [] as OrgMembership[]);
        for (const o of orgs.filter((x) => !x.disabled && !x.active)) {
          try {
            await api.join(token, clean, p || undefined, accepted, o.slug);
          } catch (x) {
            const no = x instanceof ApiError ? x.status : 0;
            if (no === 404 || (x instanceof ApiError && ORG_CLOSED.includes(x.detail))) continue;
            // No answer about the meeting (network, server, too many tries): say that, and stay where we are.
            if (no < 400 || no >= 500 || no === 401 || no === 429) {
              setErr(errorKey(x));
              if (parseAppRoute(location.pathname).kind === 'meeting') navigate('/', { replace: true });
              return;
            }
            // The meeting is there, but asks for something first (passcode, notice, its host): that is answered in that organisation.
          }
          setActiveOrg(o.slug);
          // A clean start in that organisation, through the meeting's own join link: the join then runs by itself. The passcode
          // is in the fragment, which reaches no server and is dropped from the address as the page loads.
          location.assign(withPasscode(`/app?join=${clean}`, p || null));
          return;
        }
        // A meeting of another organisation or of someone's personal account (owner decision 2026-12-22, "like Zoom"): a
        // signed-in person joins "for everyone" meetings the way a guest does, under their account name. The API applies the
        // meeting's rules there (waiting room, passcode) and refuses "only for my organisation" meetings with org_only.
        const name = displayName?.trim().slice(0, 60);
        if (name) {
          try {
            await doGuestJoin(clean, name, p, accepted);
            return;
          } catch (g) {
            setErr(errorKey(g));
            if (parseAppRoute(location.pathname).kind === 'meeting') navigate('/', { replace: true });
            return;
          }
        }
      }
      setErr(errorKey(e));
      if (parseAppRoute(location.pathname).kind === 'meeting') navigate('/', { replace: true }); // the address of a meeting we could not enter
    } finally {
      joining.current = null;
    }
  };

  /** A guest's join refused after the form was gone (the notice, the wait for the host): said on the screen they land on, the code kept. */
  const guestRefused = (code: string, e: unknown) => {
    if (token) setErr(errorKey(e));
    else {
      setPendingCode(code);
      setEnded(errorKey(e));
    }
    if (parseAppRoute(location.pathname).kind === 'meeting') navigate('/', { replace: true });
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
        setNotice({ text: String(e.extra?.['disclaimer'] ?? ''), retry: () => void doGuestJoin(clean, name, passcode, true).catch((x) => guestRefused(clean, x)) });
        return;
      }
      if (e instanceof ApiError && e.code === 'host_absent') {
        const retry = async () => {
          if (hostAsked.current) return; // the last question is still on its way
          hostAsked.current = true;
          try {
            // No network or a busy server says nothing about the host: keep waiting. Any other refusal is explained by the join.
            const r = await api.guestHostWait(clean).catch((x) => ({ waiting: !(x instanceof ApiError) || x.status === 0 || x.status === 429 || x.status >= 500 }));
            if (r.waiting || hostWaitNow.current === null) return; // null: the guest pressed Cancel meanwhile
            await doGuestJoin(clean, name, passcode, accepted).catch((x) => guestRefused(clean, x));
          } finally {
            hostAsked.current = false;
          }
        };
        setHostWait({ retry: () => void retry(), title: titleOf(e) });
        return;
      }
      setHostWait(null);
      throw e;
    }
    forgetPendingJoin();
    setPendingCode('');
    if (res.status === 'joined') setGuestJoined(withMedia({ result: res, code: clean }));
    else setGuestWaiting({ code: clean, requestId: res.requestId, guestToken: res.guestToken, ...(res.title ? { title: res.title } : {}) });
  };

  // Reload (F5) or a restored Chrome tab: go back to the call, the waiting room or the pre-join screen this tab was in
  // (decisions 70-78). The marker only says where to return; the server checks everything again. An address that names
  // ANOTHER meeting than the marker wins (a link was opened in this tab).
  const restore = useRef<ActiveCall | null>(null);
  const [restoring, setRestoring] = useState(() => {
    const m = loadActiveCall();
    const r = parseAppRoute(location.pathname);
    if (m && r.kind === 'meeting' && r.code !== m.code) clearActiveCall();
    else restore.current = m;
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
    if (m.role === 'member' && m.org !== undefined) holdOrg(m.org);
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

  // This tab stays in the meeting's organisation until it is out of the meeting (and of the tries to come back to it).
  const memberIn = Boolean(joined ?? waiting);
  useEffect(() => {
    if (memberIn) holdOrg();
    else if (!restoring) releaseOrg();
  }, [memberIn, restoring]);
  useEffect(() => releaseOrg, []);

  // Keep the marker in step with the screen: written at every entry, removed when the person leaves or is removed.
  useEffect(() => {
    if (!synced.current || restoring) return; // while coming back the marker stays: a reload then comes back too
    const pass = lastPass.current ? { pass: lastPass.current } : {};
    if (joined) saveActiveCall({ role: 'member', stage: joined.media ? 'call' : 'prejoin', code: joined.code, org: activeOrg(), ...pass, ...(joined.media ?? {}) });
    else if (waiting) saveActiveCall({ role: 'member', stage: 'waiting', code: waiting.code, org: activeOrg(), requestId: waiting.requestId, ...pass });
    else if (guestJoined && guestJoined.result.guestToken && guestJoined.result.requestId)
      saveActiveCall({ role: 'guest', stage: guestJoined.media ? 'call' : 'prejoin', code: guestJoined.code, guestToken: guestJoined.result.guestToken, requestId: guestJoined.result.requestId, ...pass, ...(guestJoined.media ?? {}) });
    else if (guestWaiting) saveActiveCall({ role: 'guest', stage: 'waiting', code: guestWaiting.code, requestId: guestWaiting.requestId, guestToken: guestWaiting.guestToken, ...pass });
    else clearActiveCall();
  }, [joined, waiting, guestJoined, guestWaiting, restoring]);

  // ---- The address follows the state, and the state follows the address --------------------------------------------------
  const here = joined ?? waiting ?? guestJoined ?? guestWaiting;
  const inCall = Boolean(joined?.media ?? guestJoined?.media);
  useEffect(() => {
    if (!inCall) return;
    const id = setInterval(() => patchActiveCall({}), ACTIVE_CALL_BEAT_MS);
    return () => clearInterval(id);
  }, [inCall]);
  const wanted = here
    ? meetingPath(here.code, joined?.media || guestJoined?.media ? 'call' : joined || guestJoined ? 'prejoin' : 'wait')
    : null;
  const own = useRef<string | null>(null);
  const hadFlow = useRef(false);
  /** Our own address change: the effect below must not take it for the person pressing Back. */
  const go = (path: string, replace: boolean) => {
    if (location.pathname === path) return;
    own.current = path;
    navigate(path, { replace });
  };
  useEffect(() => {
    if (loading || restoring) return;
    if (wanted) go(wanted, parseAppRoute(location.pathname).kind === 'meeting');
    else if (hadFlow.current && parseAppRoute(location.pathname).kind === 'meeting') go('/', true);
    hadFlow.current = wanted !== null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, loading, restoring]);

  const leaveFlow = () => {
    if (waiting && token) void api.withdrawRequest(token, waiting.code, waiting.requestId).catch(() => undefined);
    if (guestWaiting) void api.guestWithdraw(guestWaiting.guestToken, guestWaiting.requestId).catch(() => undefined);
    setJoined(null);
    setWaiting(null);
    setGuestJoined(null);
    setGuestWaiting(null);
  };
  useEffect(() => {
    if (loading || restoring) return;
    if (own.current === loc.path) {
      own.current = null;
      return;
    }
    const r = parseAppRoute(loc.path);
    if (r.kind === 'meeting') {
      if (here && here.code === r.code) {
        if (wanted && wanted !== loc.path) go(wanted, true); // Back/Forward inside the meeting (a running call stays on its screen)
        return;
      }
      if (inCall && wanted) return go(wanted, true); // another meeting's address never replaces a running call
      if (here) leaveFlow();
      if (token && !joining.current) void doJoin(r.code, pendingPwd);
    } else if (here) {
      if (inCall && wanted) go(wanted, true); // Back never leaves a running call: "Leave" does
      else leaveFlow();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc.path, token, loading, restoring]);

  const live = useRef(token);
  live.current = token;
  const rejoinRun = useRef(0);
  const lastBack = useRef({ at: 0, quick: 0 });
  useEffect(() => () => void rejoinRun.current++, []);
  /** Home first: the meeting's address would otherwise start joining it once more. */
  const giveUp = () => {
    clearActiveCall();
    if (parseAppRoute(location.pathname).kind === 'meeting') navigate('/', { replace: true });
    setRestoring(false);
  };
  /**
   * The call was lost without anybody ending it (a long network gap, a media server restart): enter the meeting again with the
   * same switches instead of sending the person home. The server checks everything again, as after a reload. Returns false when
   * there is nothing to come back to, and the caller shows the ordinary "connection lost".
   */
  const rejoin = (why: Key | null | undefined): boolean => {
    const m = loadActiveCall();
    if (why !== 'callLost' || !m || m.stage !== 'call') return false;
    const quick = Date.now() - lastBack.current.at < REJOIN_SETTLED_MS ? lastBack.current.quick + 1 : 0;
    lastBack.current.quick = quick;
    if (quick >= 3) return false;
    const run = ++rejoinRun.current;
    const media = { mic: m.mic ?? true, cam: m.cam ?? true };
    setRestoring(true);
    setJoined(null);
    setGuestJoined(null);
    void (async () => {
      let said: Key = 'callLost';
      for (const ms of REJOIN_PAUSES_MS) {
        await new Promise((r) => setTimeout(r, ms));
        if (run !== rejoinRun.current) return;
        try {
          if (m.role === 'guest') {
            const r = await api.guestStatus(m.guestToken!, m.requestId!);
            if (run !== rejoinRun.current) return;
            if (r.status === 'joined') setGuestJoined({ result: r, code: m.code, media });
            else setGuestWaiting({ code: m.code, requestId: m.requestId!, guestToken: m.guestToken! });
          } else {
            const r = await api.join(live.current, m.code, m.pass, true);
            if (run !== rejoinRun.current) return;
            if (r.status === 'joined') setJoined({ result: r, code: m.code, media });
            else setWaiting({ code: m.code, requestId: r.requestId, ...(r.title ? { title: r.title } : {}) });
          }
          lastBack.current.at = Date.now();
          setRestoring(false);
          return;
        } catch (e) {
          if (run !== rejoinRun.current) return;
          // A clear refusal (ended, removed, locked) is final. No network, a busy server or a host who is coming back too: try on.
          // A member's 401 too: http.ts signs the person out itself when the session is really over.
          const refused = e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429 && e.code !== 'host_absent' && !(e.status === 401 && m.role === 'member');
          if (refused) {
            said = e.code === 'ended' ? 'meetingEndedByHost' : errorKey(e);
            break;
          }
        }
      }
      giveUp();
      setEnded(said);
    })();
    return true;
  };
  const cancelRejoin = () => {
    rejoinRun.current++;
    giveUp();
  };

  const got = useRef<{ result: JoinedResult; at: number } | null>(null);
  const ready = joined?.result ?? guestJoined?.result;
  if (ready && got.current?.result !== ready) got.current = { result: ready, at: Date.now() };
  /** "Join" on the camera check. After a while there the server is asked again: the token and the empty room do not wait that long. */
  const enter = async (media: MediaChoice): Promise<void> => {
    if (Date.now() - (got.current?.at ?? 0) < FRESH_JOIN_MS) {
      if (joined) setJoined({ ...joined, media });
      else if (guestJoined) setGuestJoined({ ...guestJoined, media });
      return;
    }
    const run = ++rejoinRun.current;
    setRestoring(true);
    try {
      if (joined) {
        setJoined(null);
        await doJoin(joined.code, lastPass.current, true, media);
        if (run !== rejoinRun.current) setJoined(null); // cancelled meanwhile
      } else if (guestJoined?.result.guestToken && guestJoined.result.requestId) {
        const { guestToken, requestId } = guestJoined.result;
        const code = guestJoined.code;
        setGuestJoined(null);
        const r = await api.guestStatus(guestToken, requestId);
        if (run !== rejoinRun.current) return;
        if (r.status === 'joined') setGuestJoined({ result: r, code, media });
        else setGuestWaiting({ code, requestId, guestToken });
      }
    } catch (e) {
      if (run === rejoinRun.current && guestJoined) guestRefused(guestJoined.code, e);
    } finally {
      if (run === rejoinRun.current) setRestoring(false);
    }
  };

  /** Closes the waiting-for-the-host and notice dialogs; an address of a meeting we are not in goes home. */
  const cancelPending = useCallback(() => {
    setHostWait(null);
    setNotice(null);
    if (parseAppRoute(location.pathname).kind === 'meeting') navigate('/', { replace: true });
  }, []);

  return {
    err, setErr, notice, setNotice, hostWait, joined, setJoined, waiting, setWaiting, guestJoined, setGuestJoined, guestWaiting, setGuestWaiting,
    ended, setEnded, doJoin, doGuestJoin, restoring, rejoin, cancelRejoin, enter, inCall, leaveFlow, cancelPending,
  };
}
