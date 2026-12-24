import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { User } from 'oidc-client-ts';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, type GuestMode, type Meeting, type TrialStatus } from '../api';
import { freshToken, manager } from '../auth';
import { FRESH, keys } from '../data/freshness';
import { createMeetingWithKey } from '../e2ee/create';
import type { Key, Lang } from '../i18n';
import { trialBanner } from '../landing/trial';
import { setDisplay } from '../profile/display';
import { profileApiFor } from '../profile/profileApi';
import type { AppSection } from '../shell/nav';
import type { ThemeChoice } from '../ui';
import { createCheckinClient } from '../attendance/api';
import { createHrClient } from '../attendance/hrApi';
import { usePendingRequests } from '../attendance/usePendingRequests';
import { homeApiFor } from './homeApi';
import { HomeScreen } from './HomeScreen';
import type { NewMeetingData } from './NewMeetingDialog';
import { useOnboarding } from './useOnboarding';

/**
 * The home screen with the data it shows (meetings, trial, checklist, picture) and the host's actions on it. App only decides
 * WHICH screen is up; everything that belongs to this one lives here.
 */
export function HomeContainer(p: {
  lang: Lang;
  onLang: (l: Lang) => void;
  theme: ThemeChoice;
  onTheme: (v: ThemeChoice) => void;
  relayMode: boolean;
  onRelayMode: (v: boolean) => void;
  user: User;
  token: string;
  isAdmin: boolean;
  guestMax: GuestMode;
  /** The active workspace is the account's personal one. */
  personal?: boolean;
  /** The organisation the platform administrator has opened (its HR), else undefined. */
  managed?: string;
  section: AppSection;
  /** The address (a section's path): the picture and display choices are re-read when it changes. */
  path: string;
  error: Key | null;
  onDismissError: () => void;
  notice: string | null;
  onDismissNotice: () => void;
  pendingCode: string;
  pendingPwd: string;
  onJoin: (code: string, passcode?: string, accepted?: boolean, direct?: boolean) => Promise<void>;
}) {
  const { token, user, lang } = p;
  const qc = useQueryClient();
  const scope = user.profile.sub;
  const homeApi = useMemo(() => homeApiFor(freshToken), []);
  const profileApi = useMemo(() => profileApiFor(freshToken), []);
  const hr = useMemo(() => {
    const client = createHrClient(freshToken);
    // A decided request leaves the number beside "Approvals" at once.
    const decide: typeof client.decide = (...a) => client.decide(...a).finally(() => void qc.invalidateQueries({ queryKey: ['hr-pending'] }));
    return { client: { ...client, decide }, checkin: createCheckinClient(freshToken) };
  }, [qc]);
  // Which HR tab parts the person gets comes from the API (the role in the database), never from the token. When the call fails an administrator still gets the employees and settings.
  const hrQ = useQuery({ queryKey: ['hr-access', scope, p.managed ?? ''], queryFn: () => hr.client.access(), enabled: Boolean(token), ...FRESH.quiet, retry: 2, refetchInterval: (q) => (q.state.status === 'error' ? 30_000 : false) });
  const pending = usePendingRequests(hr.client, hrQ.data, scope, p.managed);
  const settingsApi = useMemo(() => ({ load: async () => api.mySettings(await freshToken()), save: async (v: Record<string, unknown>) => api.saveMySettings(await freshToken(), v) }), []);
  // The profile's picture and display choices (time zone, formats) apply on every screen.
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!token) return;
    api.profile(token).then(
      (v) => {
        setAvatarUrl(v.avatarUrl);
        setDisplay({ timeZone: v.timeZone, dateFormat: v.dateFormat, timeFormat: v.timeFormat });
      },
      () => undefined,
    );
  }, [token, p.path]);
  const { onboarding, mark, reload: loadOnboarding } = useOnboarding(token, scope);
  // Free-trial end date of the organization (null for a paid one); drives the "ends soon" notice on the home screen.
  const trialQ = useQuery({ queryKey: keys.trial(scope), queryFn: () => api.trial(token), enabled: Boolean(token), ...FRESH.quiet, retry: false });
  const trialStatus: TrialStatus | null = trialQ.data ?? null;
  const trialEnds = trialStatus?.trial ? trialStatus.endsAt : null;
  // The home list: reloads on its own (every 30 s while visible, when the tab returns, when the network returns) and
  // at once after an action through `refresh` (decisions 67-69).
  const meetingsQ = useQuery({ queryKey: keys.meetings(scope), queryFn: () => api.list(token), enabled: Boolean(token), ...FRESH.active });
  const meetings: Meeting[] | null = meetingsQ.data ?? (meetingsQ.isError ? [] : null);
  const refresh = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: keys.meetings(scope) });
  }, [qc, scope]);
  const signOut = () => void manager.signoutRedirect();

  return (
    <HomeScreen
      lang={lang}
      onLang={p.onLang}
      theme={p.theme}
      onTheme={p.onTheme}
      relayMode={p.relayMode}
      onRelayMode={p.onRelayMode}
      profile={user.profile}
      isAdmin={p.isAdmin}
      hr={{ access: hrQ.data ?? (hrQ.isError ? { isEmployee: false, isManager: false, isAdmin: p.isAdmin, managedDepartments: [] } : null), ...hr }}
      pending={pending}
      meetings={meetings}
      // A list that could not be loaded is shown as such, with Retry, never as "no meetings yet".
      meetingsFailed={meetingsQ.isError && !meetingsQ.data}
      onRetryMeetings={() => void meetingsQ.refetch()}
      banner={trialBanner(trialEnds, Date.now())}
      notice={p.notice}
      onDismissNotice={p.onDismissNotice}
      trial={trialStatus}
      error={p.error}
      onDismissError={p.onDismissError}
      initialCode={p.pendingCode}
      onJoin={(c, pw) => p.onJoin(c, pw)}
      onStart={(c, pw) => p.onJoin(c, pw, false, true)}
      onCreate={async (d: NewMeetingData): Promise<Meeting> => {
        p.onDismissError();
        // E2EE: the key is made here and never sent; a plain answer to an E2EE request is cancelled and fails.
        const m = await createMeetingWithKey((body) => api.create(token, body), d, (code) => api.cancelMeeting(token, code));
        await refresh();
        loadOnboarding();
        return m;
      }}
      onSetGuests={async (code, mode) => {
        await api.setGuests(token, code, mode);
        await refresh();
      }}
      onSignOut={signOut}
      calendarToken={token}
      guestMax={p.guestMax}
      personal={p.personal}
      onboarding={onboarding}
      email={typeof user.profile.email === 'string' ? user.profile.email : ''}
      onTestDevices={() => mark({ devicesTested: true })}
      section={p.section}
      homeApi={homeApi}
      profileApi={profileApi}
      settingsApi={settingsApi}
      initialPasscode={p.pendingPwd}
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
      onDismissOnboarding={() => mark({ dismissed: true })}
    />
  );
}
