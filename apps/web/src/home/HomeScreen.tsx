import { CheckinFirst } from '../attendance/CheckinGate';
import type { CheckinClient } from '../attendance/api';
import type { HrAccess, HrClient } from '../attendance/hrApi';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { GuestMode, Meeting, OnboardingView, TrialStatus } from '../api';
import { GetStarted, VerifyReminder } from './GetStarted';
import { MeetingGuestsDialog } from './MeetingGuestsDialog';
import { EditMeetingDialog } from './EditMeetingDialog';
import type { MeetingEdit } from '../api';
import { t, type Key, type Lang } from '../i18n';
import { isCapacitorShell } from '../platform/capacitor';
import { Card, Alert, Button, ButtonLink, ConfirmDialog, Dialog, IconCalendar, IconPlus, IconSettings, LoadingState, ToastProvider, useToast, type ThemeChoice } from '../ui';
import { HomeTiles, type HomePanel } from './HomeTiles';
import { JoinCard, type JoinCardHandle } from './JoinCard';
import { NewMeetingDialog, randomPasscode, type NewMeetingData } from './NewMeetingDialog';
import { defaultGuestMode } from './GuestModeSelect';
import { rememberPasscode } from './link-passcode';
import { TimelineView, copyJoinLink } from './Timeline';
import { keyMissing } from './copyLink';
import { PlanPanel } from './PlanPanel';
import { GROUP_ORDER, displayName, firstName, formatCode, formatDay, greetingSlot, groupMeetings, listedOnly, planSummary, previewTimeline, type ProfileLike, type TimelineMeeting } from './logic';
import { dayNames, tx } from './text';
import { appErrorKey } from '../errors';
import { AssistantLauncher } from '../help/AssistantLauncher';
import { freshToken } from '../auth';
import { AddToCalendarDialog } from '../calendar/AddToCalendarDialog';
import { useCalendarReturn } from '../calendar/useCalendarReturn';
import { AppShell } from '../shell/AppShell';
import { navigate, onLinkClick, pathFor, type AppSection } from '../shell/nav';
import type { HomeApi } from './homeApi';
import { RecentActivity } from './RecentActivity';
import { PRICING_HREF } from './PlanPanel';
import { PageHead } from '../pages/PageHead';
import { preloadSections, sectionPages } from './sectionPages';
import type { ProfileApi } from '../profile/profileApi';
import type { SettingsApi } from '../settings/MySettings';

export interface HomeScreenProps {
  lang: Lang;
  onLang: (l: Lang) => void;
  theme: ThemeChoice;
  onTheme: (v: ThemeChoice) => void;
  relayMode: boolean;
  onRelayMode: (v: boolean) => void;
  profile: ProfileLike | undefined;
  isAdmin: boolean;
  /** The HR tab: what the API says the person may use, and the clients for it (absent = no tab). */
  hr?: { access: HrAccess | null; client: HrClient; checkin: CheckinClient };
  /** null while the first load is running. */
  meetings: Meeting[] | null;
  /** The list could not be loaded: the timeline says so and offers Retry. */
  meetingsFailed?: boolean;
  onRetryMeetings?: () => void;
  error: Key | null;
  onDismissError: () => void;
  /** Code carried by ?join= or kept across the sign-in redirect. */
  initialCode: string;
  onJoin: (code: string, passcode?: string) => Promise<void>;
  /** "New meeting": into the meeting at once, skipping the camera check (absent: the same as onJoin). */
  onStart?: (code: string, passcode?: string) => Promise<void>;
  onCreate: (data: NewMeetingData) => Promise<Meeting>;
  onSignOut: () => void;
  /** Free-trial notice ("ends in less than N days"); omitted or null for paid organizations. */
  banner?: { key: Key; n?: number } | null;
  /** A one-off notice, e.g. "the host ended the meeting" after a call closed for everyone. */
  notice?: string | null;
  onDismissNotice?: () => void;
  /** The organization's trial status; the "Plan & Limits" card shows for trial organizations only. */
  trial?: TrialStatus | null;
  /** Bearer token for the calendar integration; when set, hosts can add a meeting to Google Calendar or Outlook. */
  calendarToken?: string;
  /** The most the organization allows for guests (shown in the new-meeting dialog). */
  guestMax?: 'off' | 'waiting_room' | 'open';
  /** The account's personal workspace (migration 049): meetings are always for everyone; no organisation-only choice. */
  personal?: boolean;
  /** Attendance requests waiting for this person's decision. */
  pending?: number;
  /** Host side: change an existing meeting's guest setting (the list reloads afterwards). */
  onSetGuests?: (code: string, mode: GuestMode) => Promise<void>;
  /** Injected clock (tests, lab); the real clock ticks every 30 s when omitted. */
  now?: Date;
  /** The "Get started" checklist (decision 5); null/undefined hides the card and the reminder. */
  onboarding?: OnboardingView | null;
  /** The signed-in address (shown in the unverified-email reminder). */
  email?: string;
  onTestDevices?: () => void;
  onSendVerification?: () => Promise<void>;
  onDismissOnboarding?: () => void;
  /** The section of the signed-in app shown (left panel / tab bar); the home screen when omitted. */
  section?: AppSection;
  /** Server calls of the home package (personal room, activity, recordings, device check); the blocks need it. */
  homeApi?: HomeApi;
  /** Server calls of /profile. */
  profileApi?: ProfileApi;
  /** The person's picture, shown in the header. */
  avatarUrl?: string | null;
  /** After "sign out of all sessions". */
  onSignedOutEverywhere?: () => void;
  onAvatarChange?: (url: string | null) => void;
  /** "My settings". */
  settingsApi?: SettingsApi;
  /** Host: cancel a meeting (the list reloads afterwards). */
  onCancelMeeting?: (code: string) => Promise<void>;
  /** Host: "Edit meeting" (title, time, passcode, waiting room); the list reloads afterwards. */
  onEditMeeting?: (code: string, patch: MeetingEdit) => Promise<void>;
  /** A passcode carried by the join link. */
  initialPasscode?: string;
}

// Opened from its tile only, so it is not part of the first load.
const PersonalRoomCard = lazy(() => import('./PersonalRoomCard').then((m) => ({ default: m.PersonalRoomCard })));
// Only the Android app loads it: it is given out on the site, so nothing else tells about a new version.
const AppUpdate = lazy(() => import('../platform/AppUpdate'));
const RecordingLeftovers = lazy(() => import('./RecordingLeftovers').then((m) => ({ default: m.RecordingLeftovers })));
const GREETING: Record<ReturnType<typeof greetingSlot>, Key> = {
  morning: 'hGreetMorning',
  day: 'hGreetDay',
  evening: 'hGreetEvening',
  night: 'hGreetNight',
};

function useClock(fixed?: Date): Date {
  const [clock, setClock] = useState(() => fixed ?? new Date());
  useEffect(() => {
    if (fixed) {
      setClock(fixed);
      return;
    }
    const id = setInterval(() => setClock(new Date()), 30_000);
    return () => clearInterval(id);
  }, [fixed]);
  return clock;
}

function HomeBody(props: HomeScreenProps) {
  const { lang, meetings, onJoin, onCreate } = props;
  const toast = useToast();
  const clock = useClock(props.now);
  const joinCard = useRef<JoinCardHandle>(null);
  const [dialog, setDialog] = useState<'new' | 'schedule' | null>(null);
  // Which form is open under the tiles. A join link being opened, or a meeting that wants its passcode, opens the join form itself.
  const [panel, setPanel] = useState<HomePanel | null>(props.initialCode ? 'join' : null);
  useEffect(() => {
    if (props.initialCode || props.error === 'errWrongPasscode') setPanel('join');
  }, [props.initialCode, props.error]);
  // On a phone the opened form is under the four tiles: bring it into view.
  const opened = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (panel && window.matchMedia?.('(max-width: 639px)').matches) opened.current?.scrollIntoView?.({ block: 'start' });
  }, [panel]);
  const homeApi = props.homeApi;
  const onHome = (props.section ?? 'home') === 'home';
  const [roomCode, setRoomCode] = useState<string | null>(null);
  useEffect(() => {
    if (onHome) homeApi?.personalRoom().then((v) => setRoomCode(v.room?.code ?? null), () => undefined);
  }, [homeApi, onHome]);
  const [joiningCode, setJoiningCode] = useState<string | null>(null);
  const [calendarFor, setCalendarFor] = useState<Meeting | null>(null);
  const [guestsFor, setGuestsFor] = useState<Meeting | null>(null);
  const [reminderClosed, setReminderClosed] = useState(false);
  useCalendarReturn(lang, toast);
  // "New" from the tab bar of another screen (the admin console) lands here as /app#new.
  useEffect(() => {
    if (location.hash === '#new') {
      setStartPending(true);
      history.replaceState({}, document.title, location.pathname);
    }
  }, []);
  // The other tabs' pages are separate chunks: fetch them in the background once this screen is idle (fast connections only).
  useEffect(() => preloadSections(), []);
  const section = props.section ?? 'home';
  // "My settings" that shape this screen: new-meeting defaults, the passcode requirement, instant meetings in the personal room.
  const [my, setMy] = useState<Record<string, unknown>>({});
  // A new meeting waits for them: made a moment too early it would miss the person's own passcode or waiting room choice.
  const [myReady, setMyReady] = useState(!props.settingsApi);
  useEffect(() => {
    if (!props.settingsApi) return;
    props.settingsApi
      .load()
      .then((v) => setMy(Object.fromEntries(v.items.map((i) => [i.key, i.value]))), () => undefined)
      .finally(() => setMyReady(true));
    // Read again when the person comes back from Settings: a rule saved there counts for the next meeting.
  }, [props.settingsApi, dialog, onHome]);
  const [cancelFor, setCancelFor] = useState<TimelineMeeting | null>(null);
  // Decided when the dialog opens: the list is rebuilt every half minute, and the question must not change its words meanwhile.
  const [cancelEnded, setCancelEnded] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [editFor, setEditFor] = useState<TimelineMeeting | null>(null);
  // "New meeting" straight into the personal room takes a request and a join: the button shows it is working meanwhile.
  const [newBusy, setNewBusy] = useState(false);
  // "New" from another screen (/app#new) starts a meeting once this screen is up.
  const [startPending, setStartPending] = useState(false);
  // "New meeting" (owner request 2026-12-09, as in Zoom): no form and no questions. The meeting is made with the person's saved
  // defaults (a passcode only when their settings or the organization require one, and then inside the link) and they land
  // in it; the call screen offers the link to copy or send. "Schedule" keeps the full form.
  const startNow = useCallback(async () => {
    if (newBusy) return;
    setNewBusy(true);
    try {
      const guestMax = props.guestMax ?? 'off';
      const saved = typeof my['guestMode'] === 'string' ? (my['guestMode'] as GuestMode) : undefined;
      const guests = saved && guestMax !== 'off' ? (saved === 'open' && guestMax !== 'open' ? guestMax : saved) : defaultGuestMode(guestMax);
      const passcode = my['requirePasscode'] === true ? randomPasscode() : undefined;
      const who = firstName(props.profile);
      const m = await onCreate({
        title: who ? tx(lang, 'hQuickTitleOf', { name: who }) : tx(lang, 'hQuickTitle'),
        ...(passcode ? { passcode } : {}),
        waitingRoom: typeof my['waitingRoom'] === 'boolean' ? (my['waitingRoom'] as boolean) : true,
        ...(guestMax !== 'off' ? { guests } : {}),
      });
      if (passcode && my['embedPasscode'] !== false) rememberPasscode(m.code, passcode);
      setJoiningCode(m.code);
      await (props.onStart ?? onJoin)(m.code, passcode);
    } catch (e) {
      const why = appErrorKey(e);
      toast({ tone: 'danger', title: t(lang, 'errNewMeeting'), description: t(lang, why === 'errGeneric' ? 'errTryAgain' : why) });
    } finally {
      setJoiningCode(null);
      setNewBusy(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [my, newBusy, onCreate, onJoin, props.onStart, props.guestMax, props.profile, lang]);
  const newMeeting = useCallback(async () => {
    if (!myReady) {
      setStartPending(true);
      return;
    }
    if (my['personalRoomInstant'] === true && props.homeApi) {
      if (newBusy) return;
      setNewBusy(true);
      try {
        const v = await props.homeApi.personalRoom();
        if (v.room) {
          await onJoin(v.room.code);
          return;
        }
      } catch {
        /* fall back to the form */
      } finally {
        setNewBusy(false);
      }
    }
    await startNow();
  }, [my, myReady, props.homeApi, onJoin, newBusy, startNow]);
  useEffect(() => {
    if (!startPending || !myReady) return;
    setStartPending(false);
    void newMeeting();
  }, [startPending, myReady, newMeeting]);
  const ob = props.onboarding;
  // The card shows until it is closed or every step is done; the email reminder takes over when the card is gone.
  const showCard = Boolean(ob && !ob.dismissed && ob.steps.some((s) => !s.done));
  const showReminder = Boolean(ob && !ob.emailVerified && !showCard && !reminderClosed && props.email);

  const timeline = useMemo(() => (meetings ? groupMeetings(meetings, clock) : null), [meetings, clock]);
  const askCancel = (m: TimelineMeeting) => {
    const group = timeline && GROUP_ORDER.find((g) => timeline[g].some((x) => x.code === m.code));
    setCancelEnded(listedOnly(m, group ?? 'upcoming'));
    setCancelFor(m);
  };
  const plan = planSummary(props.trial, clock, { personal: props.personal });
  const name = firstName(props.profile);
  const greeting = tx(lang, GREETING[greetingSlot(clock)]);

  const pendingAsk = useRef<string | null>(null);
  const askPasscode = (code: string) => {
    joinCard.current?.askPasscode(code);
    document.getElementById('hm-join-h')?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  };
  useEffect(() => {
    if (section === 'home' && pendingAsk.current && joinCard.current) {
      askPasscode(pendingAsk.current);
      pendingAsk.current = null;
    }
  });
  const joinRow = useCallback(
    async (m: TimelineMeeting) => {
      // A protected meeting needs the passcode first: hand over to the join form instead of failing on the server. Its host and
      // the organisation's administrators are let in without it.
      if (m.has_passcode && !m.is_host && !props.isAdmin) {
        if (joinCard.current) askPasscode(m.code);
        else {
          // The join form lives on the home screen: open it there and ask once it is shown.
          pendingAsk.current = m.code;
          setPanel('join');
          navigate(pathFor('home'));
        }
        return;
      }
      setJoiningCode(m.code);
      try {
        await onJoin(m.code);
      } finally {
        setJoiningCode(null);
      }
    },
    [onJoin, props.isAdmin],
  );

  const copyRow = useCallback(
    async (m: TimelineMeeting) => {
      if (keyMissing(m.code, m.e2ee && !m.e2ee_auto)) {
        toast({ tone: 'warning', title: tx(lang, 'hLinkNoKey'), description: tx(lang, 'hLinkNoKeyHint') });
        return false;
      }
      // The host's passcode from the server goes into the link (`#pwd=`) when "Put the passcode in the link" is on.
      const ok = await copyJoinLink(location.origin, m.code, my['embedPasscode'] !== false ? m.passcode : null);
      toast(ok ? { tone: 'success', title: tx(lang, 'hLinkCopied') } : { tone: 'danger', title: tx(lang, 'hCopyFailed') });
      return ok;
    },
    [lang, toast, my],
  );

  const timelineOf = (tl: typeof timeline, compact = false) => (
    <TimelineView
      lang={lang}
      compact={compact}
      activity={!compact && props.homeApi ? <RecentActivity lang={lang} api={props.homeApi} /> : undefined}
      timeline={tl}
      failed={props.meetingsFailed}
      onRetry={props.onRetryMeetings}
      now={clock}
      joiningCode={joiningCode}
      onJoin={(m) => void joinRow(m)}
      onCopy={copyRow}
      onNew={() => void newMeeting()}
      onCalendar={props.calendarToken ? setCalendarFor : undefined}
      onGuests={props.onSetGuests && props.guestMax && props.guestMax !== 'off' ? setGuestsFor : undefined}
      onCancel={props.onCancelMeeting ? askCancel : undefined}
      onEdit={props.onEditMeeting ? setEditFor : undefined}
    />
  );
  const timelineView = timelineOf(timeline);
  // Home shows only what is next (the Meetings page has the whole list) and a link there when something is left out.
  const preview = useMemo(() => (timeline ? previewTimeline(timeline, 3) : null), [timeline]);
  const relay = { value: props.relayMode, onChange: props.onRelayMode };

  let page: ReactNode;
  if (section === 'meetings') {
    page = (
      <main id="hm-main" className="home hm-main" tabIndex={-1} data-testid="meetings-page">
        <PageHead
          title={t(lang, 'meetings')}
          titleId="hm-meetings-h"
          actions={
            <div className="pg-actions">
              <Button variant="secondary" icon={<IconCalendar size={18} />} data-testid="meetings-schedule" onClick={() => setDialog('schedule')}>
                {tx(lang, 'qkSchedule')}
              </Button>
              <Button variant="primary" icon={<IconPlus size={18} />} data-testid="meetings-new" loading={newBusy} onClick={() => void newMeeting()}>
                {t(lang, 'newMeeting')}
              </Button>
            </div>
          }
        />
        {props.error ? (
          <Alert tone="danger" onDismiss={props.onDismissError} dismissLabel={t(lang, 'uiDismiss')} className="hm-error">
            {t(lang, props.error)}
          </Alert>
        ) : null}
        <section className="hm-timeline hm-timeline--page" aria-labelledby="hm-meetings-h">
          {timelineView}
        </section>
      </main>
    );
  } else if (section === 'recordings' && props.homeApi) {
    page = <sectionPages.RecordingsPage lang={lang} api={props.homeApi} />;
  } else if (section === 'whiteboards') {
    page = <sectionPages.WhiteboardsPage lang={lang} />;
  } else if (section === 'attendance' && props.hr) {
    page = <sectionPages.HrPage lang={lang} access={props.hr.access} hr={props.hr.client} checkin={props.hr.checkin} me={props.email} />;
  } else if (section === 'settings') {
    page = <sectionPages.SettingsPage lang={lang} onLang={props.onLang} theme={props.theme} onTheme={props.onTheme} relay={relay} settingsApi={props.settingsApi} />;
  } else if (section === 'appearance') {
    page = <sectionPages.AppearancePage lang={lang} onLang={props.onLang} theme={props.theme} onTheme={props.onTheme} settingsApi={props.settingsApi} />;
  } else if (section === 'profile' && props.profileApi) {
    page = <sectionPages.ProfilePage lang={lang} api={props.profileApi} userId={typeof props.profile?.sub === 'string' ? props.profile.sub : undefined} onSignedOutEverywhere={props.onSignedOutEverywhere ?? props.onSignOut} onAvatarChange={props.onAvatarChange} />;
  } else if (section === 'devices' && props.homeApi) {
    page = (
      <sectionPages.DevicesPage
        lang={lang}
        api={props.homeApi}
        onDone={() => {
          props.onTestDevices?.();
          navigate(pathFor('home'));
        }}
      />
    );
  } else {
    page = (
      <main id="hm-main" className="home hm-main hm-main--home" tabIndex={-1}>
        <div className="hm-home">
        <section className="hm-hero">
          <p className="hm-date">{formatDay(clock, dayNames(lang))}</p>
          <h1 className="hm-greeting">{name ? `${greeting}, ${name}` : greeting}</h1>
        </section>

        {/* Check-in first: attendance employees only (the API's HR access), never over a join link being opened. */}
        {props.hr?.access?.isEmployee && !props.initialCode ? <CheckinFirst client={props.hr.checkin} lang={lang} /> : null}

        {props.notice ? (
          <div data-testid="home-notice">
            <Alert tone="info" className="hm-error" onDismiss={props.onDismissNotice} dismissLabel={t(lang, 'uiDismiss')}>
              {props.notice}
            </Alert>
          </div>
        ) : null}

        {/* Plans and limits are the administrator's business: members see nothing about tariffs (owner request 2026-12-07). */}
        {props.banner && props.isAdmin ? (
          <div data-testid="trial-reminder">
            <Alert tone="info" className="ln-trial hm-error">
              <span className="hm-verify">
                <span>{tx(lang, props.banner.key, props.banner.n === undefined ? undefined : { n: props.banner.n })}</span>
                <ButtonLink variant="highlight" size="sm" href={PRICING_HREF} data-testid="trial-upgrade">
                  {tx(lang, 'plUpgrade')}
                </ButtonLink>
              </span>
            </Alert>
          </div>
        ) : null}

        {props.error ? (
          <Alert tone="danger" onDismiss={props.onDismissError} dismissLabel={t(lang, 'uiDismiss')} className="hm-error">
            {t(lang, props.error)}
          </Alert>
        ) : null}

        {isCapacitorShell() ? (
          <Suspense fallback={null}>
            <AppUpdate lang={lang} />
          </Suspense>
        ) : null}
        {typeof props.profile?.sub === 'string' ? (
          <Suspense fallback={null}>
            <RecordingLeftovers lang={lang} account={props.profile.sub} />
          </Suspense>
        ) : null}

        {showReminder && ob ? (
          <VerifyReminder lang={lang} email={props.email ?? ''} canSend={ob.canSendVerification && Boolean(props.onSendVerification)} onSend={props.onSendVerification ?? (async () => undefined)} onDismiss={() => setReminderClosed(true)} />
        ) : null}

        <HomeTiles
          lang={lang}
          busy={newBusy}
          open={panel}
          onOpen={setPanel}
          onNew={() => void newMeeting()}
          onOptions={() => setDialog('new')}
          onSchedule={() => setDialog('schedule')}
          room={props.homeApi ? roomCode : undefined}
        />
        <div ref={opened} className="hm-opened">
          {panel === 'join' ? (
            <JoinCard ref={joinCard} autoFocus={!props.initialCode} lang={lang} initialCode={props.initialCode} initialPasscode={props.initialPasscode} onJoin={onJoin} passcodeNeeded={props.error === 'errWrongPasscode'} />
          ) : panel === 'room' && props.homeApi ? (
            <Suspense fallback={<LoadingState label={t(lang, 'hrLoading')} />}>
              <PersonalRoomCard lang={lang} api={props.homeApi} name={displayName(props.profile)} onJoin={(c) => onJoin(c)} onCode={setRoomCode} />
            </Suspense>
          ) : null}
        </div>
        {showCard && ob ? (
          <GetStarted
            lang={lang}
            view={ob}
            onTestDevices={() => navigate(pathFor('devices'))}
            onNewMeeting={() => void newMeeting()}
            onSendVerification={props.onSendVerification ?? (async () => undefined)}
            onDismiss={props.onDismissOnboarding ?? (() => undefined)}
          />
        ) : null}

        <section className="hm-timeline" aria-labelledby="hm-meetings-h">
          <div className="hm-near">
            <h2 className="hm-section" id="hm-meetings-h">
              {tx(lang, 'hNear')}
            </h2>
            {preview && preview.total > preview.shown ? (
              <a className="hm-all" href={pathFor('meetings')} data-testid="home-all-meetings" onClick={(e) => onLinkClick(e, pathFor('meetings'))}>
                {tx(lang, 'hAllMeetings', { n: preview.total })}
              </a>
            ) : null}
          </div>
          {timelineOf(preview ? preview.timeline : null, true)}
        </section>
        {plan && props.isAdmin ? <PlanPanel lang={lang} plan={plan} /> : null}
        </div>
      </main>
    );
  }

  return (
    <AppShell
      assistant
      lang={lang}
      onLang={props.onLang}
      theme={props.theme}
      onTheme={props.onTheme}
      relay={relay}
      current={section}
      isAdmin={props.isAdmin}
      // A personal account has nobody to keep attendance for.
      access={props.personal ? null : (props.hr?.access ?? null)}
      pending={props.pending}
      who={displayName(props.profile)}
      whoId={typeof props.profile?.sub === 'string' ? props.profile.sub : undefined}
      whoAvatar={props.avatarUrl ?? undefined}
      whoEmail={typeof props.profile?.email === 'string' ? props.profile.email : undefined}
      onSignOut={props.onSignOut}
      onNew={() => void newMeeting()}
    >
      <Suspense
        fallback={
          <main id="hm-main" className="home hm-main" tabIndex={-1} aria-busy="true">
            <LoadingState label={t(lang, 'uiLoading')} />
          </main>
        }
      >
        {page}
      </Suspense>
      <NewMeetingDialog
        lang={lang}
        open={dialog !== null}
        schedule={dialog === 'schedule'}
        defaults={{
          waitingRoom: typeof my['waitingRoom'] === 'boolean' ? (my['waitingRoom'] as boolean) : undefined,
          guests: typeof my['guestMode'] === 'string' ? (my['guestMode'] as GuestMode) : undefined,
          requirePasscode: my['requirePasscode'] === true,
          embedPasscode: my['embedPasscode'] !== false,
        }}
        onClose={() => setDialog(null)}
        onCreate={onCreate}
        calendar={Boolean(props.calendarToken)}
        guestMax={props.guestMax}
        isAdmin={props.isAdmin}
        personal={props.personal}
        defaultTitle={name ? tx(lang, 'hQuickTitleOf', { name }) : undefined}
        onCreated={(m, opts) => {
          const scheduled = dialog === 'schedule';
          setDialog(null);
          // "Start now": straight into the meeting (the call screen has the invite link).
          if (opts?.start) {
            setJoiningCode(m.code);
            void onJoin(m.code, opts.passcode).finally(() => setJoiningCode(null));
            return;
          }
          if (opts?.calendar) setCalendarFor(m);
          toast({ tone: 'success', title: tx(lang, scheduled ? 'schedDone' : 'hCreated'), description: opts?.passcode ? tx(lang, 'hCreatedDescPass', { title: m.title, code: formatCode(m.code), pass: opts.passcode }) : tx(lang, 'hCreatedDesc', { title: m.title, code: formatCode(m.code) }) });
        }}
      />
      <ConfirmDialog
        open={cancelFor !== null}
        onCancel={() => setCancelFor(null)}
        onConfirm={() => {
                const m = cancelFor;
                if (!m || !props.onCancelMeeting) return;
                setCancelBusy(true);
                props
                  .onCancelMeeting(m.code)
                  .then(
                    () => toast({ tone: 'success', title: tx(lang, cancelEnded ? 'tlDeleteDone' : 'tlCancelDone') }),
                    () => toast({ tone: 'danger', title: t(lang, 'errGeneric') }),
                  )
                  .finally(() => {
                    setCancelBusy(false);
                    setCancelFor(null);
                  });
              }}
        title={tx(lang, cancelEnded ? 'tlDeleteTitle' : 'tlCancelTitle')}
        message={tx(lang, cancelEnded ? 'tlDeleteBody' : 'tlCancelBody', { title: cancelFor?.title ?? '' }) + (props.calendarToken && !cancelEnded ? ` ${tx(lang, 'calStale')}` : '')}
        confirmLabel={tx(lang, cancelEnded ? 'tlDelete' : 'tlCancel')}
        // Not "Cancel": next to "Cancel meeting" two cancels read as the same action.
        cancelLabel={tx(lang, 'tlKeep')}
        closeLabel={t(lang, 'uiClose')}
        danger
        busy={cancelBusy}
        confirmTestId="cancel-confirm"
        cancelTestId="cancel-keep"
      />
      {props.onEditMeeting ? (
        <EditMeetingDialog
          lang={lang}
          meeting={editFor}
          passRequired={my['requirePasscode'] === true}
          calendar={Boolean(props.calendarToken)}
          onClose={() => setEditFor(null)}
          onSave={async (code, patch) => {
            await props.onEditMeeting!(code, patch);
            toast({ tone: 'success', title: tx(lang, 'edDone') });
          }}
        />
      ) : null}
      {props.onSetGuests ? <MeetingGuestsDialog lang={lang} meeting={guestsFor} max={props.guestMax ?? 'off'} personal={props.personal} onSave={props.onSetGuests} onClose={() => setGuestsFor(null)} /> : null}
      {props.calendarToken ? <AddToCalendarDialog lang={lang} token={props.calendarToken} meeting={calendarFor} onClose={() => setCalendarFor(null)} /> : null}
    </AppShell>
  );
}

/** The signed-in home screen: greeting, join by code or link, new meeting, and today's meetings as a timeline. */
/** The help assistant gets the session token when there is one (only a platform owner's token changes its answers). */
const assistantToken = () => freshToken().catch(() => null);

export function HomeScreen(props: HomeScreenProps) {
  const { lang } = props;
  return (
    <ToastProvider dismissLabel={t(lang, 'uiDismiss')} regionLabel={tx(lang, 'hToasts')}>
      <HomeBody {...props} />
      <AssistantLauncher lang={lang} page="home" token={assistantToken} />
    </ToastProvider>
  );
}
