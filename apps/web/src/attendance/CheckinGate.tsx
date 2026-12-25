// Check-in first (owner request 2026-12-22): after sign-in an attendance employee who has not checked in today
// gets the check-in before the meetings home. In the Android app and on a narrow screen it is a full screen; on a
// wide screen a card at the top of home. Members who are not attendance employees never mount it (HomeScreen checks the HR
// access), and the server's `prompt` decides whether there is anything to ask (null on a day off, after the arrival, outside the
// check-in window).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t, type Lang } from '../i18n';
import { activeOrg } from '../platform/org';
import { OrgSwitcherSlot } from '../shell/OrgSwitcher';
import { useBackLayer } from '../platform/back';
import { isCapacitorShell } from '../platform/capacitor';
import { ActionBar, Alert, Button, IconCamera, IconPin } from '../ui';
import type { CheckinClient, CheckinMe } from './api';
import { attendanceTime, CheckinLive, hoursText, realDeps, STATUS, useCheckinFlow, useCheckinMe, type CheckinDeps } from './CheckInPanel';
import { canOpenSettings, checkPermissions, markExplained, openSettings, requestPermissions, wasExplained, type PermStatus } from './device-permissions';
import { AppOnlyNotice } from './AppOnlyNotice';
import './attendance.css';

/** Permission calls of the screen; replaced in tests. */
export interface GatePerms {
  check(): Promise<PermStatus>;
  request(): Promise<PermStatus>;
  explained(): boolean;
  markExplained(): void;
  native: boolean;
}
const realPerms: GatePerms = { check: () => checkPermissions(), request: () => requestPermissions(), explained: wasExplained, markExplained, native: isCapacitorShell() };

const SKIP_KEY = 'davra.checkin.later';
/** "Later" lasts for this app session and this date, in the organisation it was said in: another one asks for itself. */
const skipMark = (date: string) => `${date}|${activeOrg() ?? ''}`;
function skipped(date: string): boolean {
  try {
    return sessionStorage.getItem(SKIP_KEY) === skipMark(date);
  } catch {
    return false;
  }
}
function rememberSkip(date: string): void {
  try {
    sessionStorage.setItem(SKIP_KEY, skipMark(date));
  } catch {
    /* storage unavailable: the screen comes back on the next visit to home */
  }
}

type Employee = Extract<CheckinMe, { isEmployee: true }>;
type Step = 'status' | 'explain' | 'denied';

/** The full-screen layout for the Android app and phones (below the md breakpoint); a card on a wide screen. */
export function useGateLayout(): 'screen' | 'card' {
  const query = '(max-width: 639px)';
  const narrow = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  const [screen, setScreen] = useState(() => isCapacitorShell() || narrow());
  useEffect(() => {
    if (isCapacitorShell() || typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(query);
    const on = () => setScreen(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return screen ? 'screen' : 'card';
}

/** Mounted on the meetings home for attendance employees. Renders nothing once there is nothing to ask, or after Later / Continue. */
export function CheckinFirst({ client, lang, deps = realDeps, perms, layout: forced }: { client: CheckinClient; lang: Lang; deps?: CheckinDeps; perms?: GatePerms; layout?: 'screen' | 'card' }) {
  const auto = useGateLayout();
  // A device that cannot check in is only told so: a card on home, never a screen that blocks the meetings.
  const layout = deps.device() === 'ready' ? (forced ?? auto) : 'card';
  const { me, day, reload } = useCheckinMe(client);
  const [closed, setClosed] = useState(false);
  // Once open the screen stays until Continue or Later: after the arrival the server asks for nothing more (prompt null), but
  // the confirmation must stay.
  const [held, setHeld] = useState(false);
  const live = Boolean(me?.isEmployee && me.prompt === 'in' && !skipped(me.today.date));
  const [shown, setShown] = useState(day);
  if (shown !== day) {
    // The app was left open overnight: the new date asks for itself.
    setShown(day);
    setClosed(false);
    setHeld(live);
  } else if (live && !held) setHeld(true);
  if (closed || !me || !me.isEmployee || !(held || live)) return null;
  const gate = <CheckinGate key={day} me={me} client={client} lang={lang} layout={layout} deps={deps} perms={perms ?? realPerms} onReload={reload} onClose={() => setClosed(true)} />;
  return layout === 'screen' && typeof document !== 'undefined' ? createPortal(gate, document.body) : gate;
}

function CheckinGate({ me, client, lang, layout, deps, perms, onReload, onClose }: { me: Employee; client: CheckinClient; lang: Lang; layout: 'screen' | 'card'; deps: CheckinDeps; perms: GatePerms; onReload: () => Promise<void>; onClose: () => void }) {
  const flow = useCheckinFlow(client, lang, deps, () => void onReload());
  const [step, setStep] = useState<Step>('status');
  const [asking, setAsking] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const screen = layout === 'screen';

  // The full screen takes the focus and stops the page behind it from scrolling. A layout effect: both happen in the commit
  // that shows the screen, so the page never scrolls (or keeps the focus) for a frame under it.
  useLayoutEffect(() => {
    if (!screen) return;
    heading.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [screen]);

  async function go() {
    const p = await perms.check();
    if (p.camera === 'denied' || p.location === 'denied') return setStep('denied');
    const missing = p.camera !== 'granted' || p.location !== 'granted';
    if (!perms.explained() || (perms.native && missing)) return setStep('explain');
    setStep('status');
    void flow.start();
  }

  async function allowAndStart() {
    perms.markExplained();
    setAsking(true);
    try {
      const p = await perms.request();
      if (p.camera === 'denied' || p.location === 'denied') return setStep('denied');
    } finally {
      setAsking(false);
    }
    setStep('status');
    void flow.start();
  }

  const later = () => {
    rememberSkip(me.today.date);
    onClose();
  };
  // Android's Back answers this screen, not the app under it: stop the attempt, else the same as Continue or Later.
  useBackLayer(screen, () => {
    if (flow.busy) flow.cancel();
    else if (flow.done || flow.already) onClose();
    else if (!asking && me.canSkip !== false) later();
  });
  const shift = hoursText(me, lang);
  const done = flow.done;
  const came = done?.at ?? flow.already;
  const busy = flow.busy || asking;
  const device = deps.device();

  const body = came ? (
    <>
      <h2 id="chk-gate-h" ref={heading} tabIndex={-1} className="chk-gate__title">
        {t(lang, done ? 'chkGateDoneIn' : 'chkAlready').replace('{time}', attendanceTime(came, lang))}
      </h2>
      {done && <Alert tone={done.scheduleStatus === 'late' ? 'warning' : 'success'}>{t(lang, STATUS[done.scheduleStatus] ?? 'chkUnscheduled')}</Alert>}
      <ActionBar align="start">
        <Button variant="primary" size="lg" fullWidth={screen} data-testid="chk-gate-continue" onClick={onClose}>
          {t(lang, 'chkGateContinue')}
        </Button>
      </ActionBar>
    </>
  ) : device !== 'ready' ? (
    <>
      <h2 id="chk-gate-h" ref={heading} tabIndex={-1} className="chk-gate__title">
        {t(lang, 'chkGateTitleIn')}
      </h2>
      {shift && <p className="chk-gate__shift">{shift}</p>}
      <AppOnlyNotice device={device} lang={lang} />
      <ActionBar align="start">
        <Button variant="secondary" data-testid="chk-gate-later" onClick={later}>
          {t(lang, 'chkGateLater')}
        </Button>
      </ActionBar>
    </>
  ) : (
    <>
      <h2 id="chk-gate-h" ref={heading} tabIndex={-1} className="chk-gate__title">
        {t(lang, 'chkGateTitleIn')}
      </h2>
      <p className="muted">{t(lang, 'chkGateLeadIn')}</p>
      {shift && <p className="chk-gate__shift">{shift}</p>}
      {step === 'explain' && (
        <div className="chk-gate__explain" data-testid="chk-gate-explain">
          <h3>{t(lang, 'chkPermTitle')}</h3>
          <ul className="chk-gate__perms">
            <li>
              <IconCamera size={20} aria-hidden="true" />
              <span>{t(lang, 'chkPermCamera')}</span>
            </li>
            <li>
              <IconPin size={20} aria-hidden="true" />
              <span>{t(lang, 'chkPermLocation')}</span>
            </li>
          </ul>
          {perms.native && <p className="muted">{t(lang, 'chkPermNext')}</p>}
        </div>
      )}
      {step === 'denied' && (
        <Alert tone="danger">
          <span className="chk-problem">
            <span>{t(lang, perms.native ? 'chkPermDenied' : 'chkPermDeniedWeb')}</span>
            {canOpenSettings() && (
              <Button variant="secondary" size="sm" data-testid="chk-gate-settings" onClick={() => void openSettings('app')}>
                {t(lang, 'chkFixAppSettings')}
              </Button>
            )}
          </span>
        </Alert>
      )}
      <CheckinLive flow={flow} lang={lang} />
      <ActionBar align="start">
        {step === 'explain' ? (
          <Button variant="primary" size="lg" fullWidth={screen} loading={busy} disabled={busy} data-testid="chk-gate-allow" onClick={() => void allowAndStart()}>
            {t(lang, 'chkPermGo')}
          </Button>
        ) : (
          <Button variant="primary" size="lg" fullWidth={screen} loading={busy} disabled={busy} data-testid="chk-gate-go" onClick={() => void go()}>
            {flow.problem || step === 'denied' ? t(lang, 'chkRetry') : t(lang, 'chkGateGo')}
          </Button>
        )}
        {me.canSkip !== false && (
          <Button variant="ghost" size="lg" fullWidth={screen} disabled={flow.busy} data-testid="chk-gate-later" onClick={later}>
            {t(lang, 'chkGateLater')}
          </Button>
        )}
      </ActionBar>
    </>
  );

  return screen ? (
    <section className="chk-gate chk-gate--screen" aria-labelledby="chk-gate-h" data-testid="checkin-gate">
      <div className="chk-gate__body">
        {/* Somebody with several organisations checks in where they are today; the header's choice is under this screen. */}
        <OrgSwitcherSlot lang={lang} />
        {body}
      </div>
    </section>
  ) : (
    <section className="chk-gate chk-gate--card" aria-labelledby="chk-gate-h" data-testid="checkin-gate">
      {body}
    </section>
  );
}
