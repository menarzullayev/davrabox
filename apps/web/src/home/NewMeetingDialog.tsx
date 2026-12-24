import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Alert, Button, Checkbox, DateTimePicker, Dialog, toLocalValue, Switch, TextField, parseDateTime } from '../ui';
import { t, type Lang } from '../i18n';
import type { GuestMode, Meeting } from '../api';
import { tx } from './text';
import { GuestModeSelect, defaultGuestMode } from './GuestModeSelect';
import { rememberPasscode } from './link-passcode';

export interface NewMeetingData {
  title: string;
  passcode?: string;
  waitingRoom: boolean;
  /** End-to-end encrypted meeting; chosen here and never changed afterwards. */
  e2ee: boolean;
  /** Guests (people without an account); absent = off. */
  guests?: GuestMode;
  /** ISO start time of a scheduled meeting (the Schedule quick action); absent = start now. */
  scheduledAt?: string;
}

export interface NewMeetingDialogProps {
  lang: Lang;
  open: boolean;
  onClose: () => void;
  /** Resolves with the created meeting; a rejection shows the generic error inside the dialog. */
  onCreate: (data: NewMeetingData) => Promise<Meeting>;
  onCreated: (m: Meeting, opts?: { calendar?: boolean; passcode?: string; start?: boolean }) => void;
  /** The title used when the field is left empty ("Quick meeting"): starting now needs no typing. */
  defaultTitle?: string;
  /** Offer "add to calendar after creating" (calendar integration). */
  calendar?: boolean;
  /** The most the organization allows for guests; the choice is shown only when it is above 'off'. */
  guestMax?: GuestMode;
  /** The account's personal workspace: meetings are always for everyone, so "only my organisation" is not offered. */
  personal?: boolean;
  /** An organisation admin: the guests-off hint names the policy page; others are told an admin decides. */
  isAdmin?: boolean;
  /** The Schedule quick action (owner decision 2): the same form with the date and time first and required. */
  schedule?: boolean;
  /** The creator's "My settings": starting values of the form, and whether a passcode is required / goes into the link. */
  defaults?: { waitingRoom?: boolean; e2ee?: boolean; guests?: GuestMode; requirePasscode?: boolean; embedPasscode?: boolean };
}

const FORM_ID = 'hm-new-form';

/** The next round half hour from now, as the picker's local `YYYY-MM-DDTHH:mm` text. */
export function nextSlot(now: Date): string {
  const d = new Date(now.getTime());
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** The picker's local text as an ISO instant; null when it is not a valid date or not in the future. */
export function scheduledIso(value: string, now: Date): string | null {
  const p = parseDateTime(value);
  if (!p) return null;
  const at = new Date(p.y, p.m - 1, p.d, p.h, p.min);
  return at.getTime() > now.getTime() ? at.toISOString() : null;
}

/** A readable random passcode (the "require a passcode" setting fills one in; the person may change it). */
export function randomPasscode(): string {
  const a = new Uint8Array(6);
  crypto.getRandomValues(a);
  return Array.from(a, (x) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[x % 32]).join('');
}

/** The time zone the picked time is read in (the browser's), shown next to the time so nobody guesses. */
export function localZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function NewMeetingDialog({ lang, open, onClose, onCreate, onCreated, calendar, guestMax = 'off', isAdmin = false, personal = false, schedule = false, defaults, defaultTitle }: NewMeetingDialogProps) {
  const [title, setTitle] = useState('');
  const [passcode, setPasscode] = useState('');
  const [waitingRoom, setWaitingRoom] = useState(true);
  const [e2ee, setE2ee] = useState(false);
  const [guests, setGuests] = useState<GuestMode>('off');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [addCalendar, setAddCalendar] = useState(false);
  const [when, setWhen] = useState('');
  const [whenBad, setWhenBad] = useState(false);

  // The form starts from the defaults when the dialog opens, never again while it is open: the parent builds a new `defaults`
  // object on every render (a refetch, the clock), and resetting then would silently switch off what the person just chose,
  // end-to-end encryption included. The latest values are read through refs.
  const defaultsRef = useRef(defaults);
  defaultsRef.current = defaults;
  const guestMaxRef = useRef(guestMax);
  guestMaxRef.current = guestMax;
  useEffect(() => {
    if (!open) return;
    const defaults = defaultsRef.current;
    const guestMax = guestMaxRef.current;
    setFailed(false);
    // The waiting room when the organization allows guests. "Only my organisation" saved in a personal account counts as no
    // choice: it is not offered there, and the field showed up empty.
    const saved = personal && defaults?.guests === 'off' ? undefined : defaults?.guests;
    setGuests(saved && guestMax !== 'off' ? (saved === 'open' && guestMax !== 'open' ? guestMax : saved) : defaultGuestMode(guestMax));
    setWaitingRoom(defaults?.waitingRoom ?? true);
    setE2ee(defaults?.e2ee ?? false);
    // A passcode follows "Require a passcode" (My settings, or the organization's policy that locks it): filled in when it is
    // required (the person may change it), empty and optional otherwise. People with the shared link never type it.
    setPasscode(defaults?.requirePasscode ? randomPasscode() : '');
    setWhen(schedule ? nextSlot(new Date()) : '');
    setWhenBad(false);
    // showModal() focuses the close button first: put the caret in the title field once the dialog is shown.
    const raf = requestAnimationFrame(() => document.getElementById('hm-new-title')?.focus());
    return () => cancelAnimationFrame(raf);
  }, [open, schedule, personal]);

  const passRequired = defaults?.requirePasscode === true;
  const passBad = passcode.length > 0 && passcode.length < 6;
  const [passTouched, setPassTouched] = useState(false);
  /** `start`: create and go straight into the meeting (the default); otherwise only create it (it waits in the list). */
  const submit = async (e: FormEvent | null, start = !schedule) => {
    e?.preventDefault();
    if (busy) return;
    if ((passRequired && !passcode) || passBad) {
      setPassTouched(true);
      document.getElementById('hm-new-pass')?.focus();
      return;
    }
    const at = schedule ? scheduledIso(when, new Date()) : null;
    if (schedule && !at) {
      setWhenBad(true);
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      const m = await onCreate({
        title: title.trim() || defaultTitle || tx(lang, 'hQuickTitle'),
        passcode: passcode || undefined,
        waitingRoom,
        e2ee,
        ...(guestMax !== 'off' ? { guests: guests === 'open' && guestMax !== 'open' ? guestMax : guests } : {}),
        ...(at ? { scheduledAt: at } : {}),
      });
      if (passcode && defaults?.embedPasscode !== false) rememberPasscode(m.code, passcode);
      setTitle('');
      setPasscode('');
      setWaitingRoom(true);
      setE2ee(false);
      setGuests(defaultGuestMode(guestMax));
      onCreated(m, { ...(calendar && addCalendar ? { calendar: true } : {}), ...(passcode ? { passcode } : {}), ...(start ? { start: true } : {}) });
      setAddCalendar(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      wide
      onClose={onClose}
      closeLabel={t(lang, 'uiClose')}
      title={tx(lang, schedule ? 'schedTitle' : 'hNewTitle')}
      footer={
        <>
          {/* Three buttons do not fit a phone's line: there the × closes this dialog. */}
          <Button className={schedule ? undefined : 'hm-new__cancel'} variant="secondary" onClick={onClose} disabled={busy}>
            {t(lang, 'cancel')}
          </Button>
          {schedule ? (
            <Button variant="primary" type="submit" form={FORM_ID} loading={busy} data-testid="new-meeting-submit">
              {tx(lang, 'schedCreate')}
            </Button>
          ) : (
            <>
              {/* Create only: the meeting waits in the list (to send the link first). */}
              <Button variant="secondary" disabled={busy} data-testid="new-meeting-submit" onClick={() => void submit(null, false)}>
                {tx(lang, 'hCreateOnly')}
              </Button>
              <Button variant="primary" type="submit" form={FORM_ID} loading={busy} data-testid="new-meeting-start">
                {tx(lang, 'hStartNow')}
              </Button>
            </>
          )}
        </>
      }
    >
      {/* noValidate: our own messages in the person's language instead of the browser's bubbles. */}
      <form id={FORM_ID} className="hm-new__form" noValidate onSubmit={(e) => void submit(e)}>
        {failed ? <Alert tone="danger">{t(lang, 'errGeneric')}</Alert> : null}
        {schedule ? (
          <DateTimePicker
            lang={lang}
            label={tx(lang, 'schedWhen')}
            hint={`${tx(lang, 'schedWhenHint')} · ${tx(lang, 'hTimeZone', { zone: localZone() })}`}
            error={whenBad ? tx(lang, 'schedPast') : undefined}
            required
            min={toLocalValue(new Date())}
            value={when}
            data-testid="schedule-when"
            onChange={(e) => {
              setWhen(e.target.value);
              setWhenBad(false);
            }}
          />
        ) : null}
        <TextField
          label={t(lang, 'title')}
          id="hm-new-title"
          maxLength={200}
          data-testid="meeting-title"
          hint={schedule ? undefined : tx(lang, 'hTitleOptional')}
          placeholder={defaultTitle || tx(lang, 'hQuickTitle')}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <div className="hm-new__pair">
          <TextField
            label={passRequired ? tx(lang, 'hPassLabel') : t(lang, 'passcode')}
            id="hm-new-pass"
            secret
            minLength={6} /* a marker for the e2e scripts; the form checks the length itself (noValidate) */
            maxLength={64}
            autoComplete="new-password"
            data-testid="new-passcode"
            hint={tx(lang, passRequired ? 'hNewPasscodeHint' : 'hNewPasscodeOptHint')}
            error={passTouched && passRequired && !passcode ? tx(lang, 'hPassRequired') : passTouched && passBad ? tx(lang, 'hPassShort') : undefined}
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            onBlur={() => setPassTouched(true)}
          />
          {guestMax !== 'off' ? <GuestModeSelect lang={lang} value={guests} max={guestMax} onChange={setGuests} personal={personal} hint={false} /> : null}
        </div>
        <Switch
          label={t(lang, 'waitingRoom')}
          hint={tx(lang, 'hNewWaitingHint')}
          checked={waitingRoom}
          data-testid="waiting-room"
          onChange={(e) => setWaitingRoom(e.target.checked)}
        />
        <Switch label={t(lang, 'e2eeToggle')} hint={t(lang, 'e2eeToggleHint')} checked={e2ee} data-testid="e2ee-toggle" onChange={(e) => setE2ee(e.target.checked)} />
        {guestMax === 'off' ? (
          <p className="hm-card__lead" data-testid="guests-off-hint">
            {tx(lang, isAdmin ? 'hGuestsOffAdmin' : 'hGuestsOffMember')}
            {isAdmin ? (
              <>
                {' '}
                <a href="/admin/settings/security">{tx(lang, 'hGuestsAllow')}</a>
              </>
            ) : null}
          </p>
        ) : null}
        {calendar && schedule ? <Checkbox label={tx(lang, 'calAfterCreate')} checked={addCalendar} data-testid="cal-after-create" onChange={(e) => setAddCalendar(e.target.checked)} /> : null}
      </form>
    </Dialog>
  );
}
