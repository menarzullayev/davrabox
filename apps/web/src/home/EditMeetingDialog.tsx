import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, DateTimePicker, Dialog, Switch, TextField } from '../ui';
import { t, type Lang } from '../i18n';
import type { MeetingEdit } from '../api';
import type { TimelineMeeting } from './logic';
import { tx } from './text';
import { otherZone, toWall } from '../profile/display';
import { nextSlot, randomPasscode, scheduledIso } from './NewMeetingDialog';

const FORM_ID = 'hm-edit-form';

/** Only what the person changed goes to the server (an empty patch closes the dialog without a request). */
export function editPatch(
  m: Pick<TimelineMeeting, 'title' | 'start' | 'waiting_room' | 'passcode' | 'has_passcode'>,
  f: { title: string; scheduled: boolean; whenIso: string | null; waitingRoom: boolean; passcode: string; removePasscode?: boolean },
): MeetingEdit {
  const out: MeetingEdit = {};
  const title = f.title.trim();
  if (title && title !== m.title) out.title = title;
  const before = m.start ? m.start.toISOString() : null;
  const after = f.scheduled ? f.whenIso : null;
  if (after !== before && (after !== null || before !== null)) out.scheduledAt = after;
  if (f.waitingRoom !== m.waiting_room) out.waitingRoom = f.waitingRoom;
  if (f.removePasscode) {
    if (m.has_passcode) out.passcode = null; // "Remove passcode": anyone with the link joins without one
  } else if (f.passcode && f.passcode !== (m.passcode ?? '')) out.passcode = f.passcode;
  return out;
}

export interface EditMeetingDialogProps {
  lang: Lang;
  /** The meeting being edited; null keeps the dialog closed. */
  meeting: TimelineMeeting | null;
  onSave: (code: string, patch: MeetingEdit) => Promise<void>;
  onClose: () => void;
  /** "Require a passcode" is on in the person's settings: the passcode cannot be removed. */
  passRequired?: boolean;
  /** Calendars can be connected: a changed time says that an event made earlier does not follow. */
  calendar?: boolean;
}

/** "Edit meeting" (like Zoom): title, start time, passcode and waiting room of a meeting the person hosts. */
export function EditMeetingDialog({ lang, meeting, onSave, onClose, passRequired = false, calendar = false }: EditMeetingDialogProps) {
  const [title, setTitle] = useState('');
  const [scheduled, setScheduled] = useState(false);
  const [when, setWhen] = useState('');
  const [whenBad, setWhenBad] = useState(false);
  const [waitingRoom, setWaitingRoom] = useState(true);
  const [passcode, setPasscode] = useState('');
  const [removePass, setRemovePass] = useState(false);
  const [titleBad, setTitleBad] = useState(false);
  const [passBad, setPassBad] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<null | 'generic' | 'passcode'>(null);
  const zone = otherZone();

  useEffect(() => {
    if (!meeting) return;
    setTitle(meeting.title);
    setScheduled(meeting.start !== null);
    setWhen(meeting.start ? toWall(meeting.start) : nextSlot(new Date()));
    setWhenBad(false);
    setWaitingRoom(meeting.waiting_room);
    setPasscode(meeting.passcode ?? '');
    setRemovePass(false);
    setTitleBad(false);
    setPassBad(false);
    setFailed(null);
  }, [meeting]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!meeting || busy) return;
    // An unchanged start time is kept even when it has passed (renaming a meeting that already started is fine).
    const unchanged = meeting.start !== null && when === toWall(meeting.start);
    const whenIso = !scheduled ? null : unchanged ? meeting.start!.toISOString() : scheduledIso(when, new Date());
    // The form does its own checks (noValidate): the browser's bubbles were in the browser's language and hid the hints.
    const tBad = !title.trim();
    const pBad = !removePass && passcode.length > 0 && passcode.length < 6;
    setTitleBad(tBad);
    setPassBad(pBad);
    if (scheduled && !whenIso) setWhenBad(true);
    if (tBad || pBad || (scheduled && !whenIso)) {
      document.getElementById(tBad ? 'hm-edit-title' : pBad ? 'hm-edit-pass' : 'hm-edit-title')?.focus();
      return;
    }
    const patch = editPatch(meeting, { title, scheduled, whenIso, waitingRoom, passcode, removePasscode: removePass });
    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }
    setBusy(true);
    setFailed(null);
    try {
      await onSave(meeting.code, patch);
      onClose();
    } catch (err) {
      // The organization (or the person's own settings) may require a passcode: say that instead of "Something went wrong".
      setFailed(patch.passcode === null && /passcode/i.test(String((err as Error)?.message ?? '')) ? 'passcode' : 'generic');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={meeting !== null}
      onClose={onClose}
      closeLabel={t(lang, 'uiClose')}
      title={tx(lang, 'edTitle')}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {t(lang, 'cancel')}
          </Button>
          <Button variant="primary" type="submit" form={FORM_ID} loading={busy} data-testid="edit-save">
            {tx(lang, 'edSave')}
          </Button>
        </>
      }
    >
      <form id={FORM_ID} className="hm-new__form" noValidate onSubmit={(e) => void submit(e)}>
        {failed ? <Alert tone="danger">{failed === 'passcode' ? tx(lang, 'hPassRequired') : t(lang, 'errGeneric')}</Alert> : null}
        <TextField
          id="hm-edit-title"
          label={t(lang, 'title')}
          maxLength={200}
          data-testid="edit-title"
          value={title}
          error={titleBad ? tx(lang, 'edTitleRequired') : undefined}
          onChange={(e) => {
            setTitle(e.target.value);
            setTitleBad(false);
          }}
        />
        <Switch label={tx(lang, 'edScheduled')} checked={scheduled} data-testid="edit-scheduled" onChange={(e) => setScheduled(e.target.checked)} />
        {scheduled ? (
          <DateTimePicker
            lang={lang}
            label={tx(lang, 'schedWhen')}
            hint={zone ? tx(lang, 'hTimeZone', { zone }) : undefined}
            error={whenBad ? tx(lang, 'schedPast') : undefined}
            required
            min={toWall(new Date())}
            value={when}
            data-testid="edit-when"
            onChange={(e) => {
              setWhen(e.target.value);
              setWhenBad(false);
            }}
          />
        ) : null}
        {calendar && meeting?.start && (!scheduled || when !== toWall(meeting.start)) ? <p className="hm-card__lead" data-testid="edit-cal-note">{tx(lang, 'calStale')}</p> : null}
        {removePass ? (
          <Alert tone="warning" title={tx(lang, 'edPassRemoved')}>
            <Button variant="ghost" size="sm" data-testid="edit-passcode-keep" onClick={() => setRemovePass(false)}>
              {tx(lang, 'edPassKeep')}
            </Button>
          </Alert>
        ) : (
          <div className="hm-edit__pass">
            <TextField
              id="hm-edit-pass"
              label={t(lang, 'passcode')}
              secret
              maxLength={64}
              autoComplete="new-password"
              hint={tx(lang, meeting?.passcode ? 'edPassHint' : 'edPassHintUnknown')}
              error={passBad ? tx(lang, 'hPassShort') : undefined}
              value={passcode}
              data-testid="edit-passcode"
              onChange={(e) => {
                setPasscode(e.target.value);
                setPassBad(false);
              }}
            />
            <Button variant="ghost" size="sm" data-testid="edit-passcode-new" onClick={() => setPasscode(randomPasscode())}>
              {tx(lang, 'edPassNew')}
            </Button>
            {meeting?.has_passcode && !passRequired ? (
              <Button variant="ghost" size="sm" data-testid="edit-passcode-remove" onClick={() => setRemovePass(true)}>
                {tx(lang, 'edPassRemove')}
              </Button>
            ) : null}
          </div>
        )}
        <Switch label={t(lang, 'waitingRoom')} hint={tx(lang, 'hNewWaitingHint')} checked={waitingRoom} data-testid="edit-waiting" onChange={(e) => setWaitingRoom(e.target.checked)} />
      </form>
    </Dialog>
  );
}
