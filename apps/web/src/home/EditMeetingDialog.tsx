import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, DateTimePicker, Dialog, Switch, TextField } from '../ui';
import { t, type Lang } from '../i18n';
import type { MeetingEdit } from '../api';
import type { TimelineMeeting } from './logic';
import { tx } from './text';
import { nextSlot, randomPasscode, scheduledIso } from './NewMeetingDialog';

const FORM_ID = 'hm-edit-form';

/** The picker's local `YYYY-MM-DDTHH:mm` text of a date. */
function pickerValue(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Only what the person changed goes to the server (an empty patch closes the dialog without a request). */
export function editPatch(
  m: Pick<TimelineMeeting, 'title' | 'start' | 'waiting_room' | 'passcode'>,
  f: { title: string; scheduled: boolean; whenIso: string | null; waitingRoom: boolean; passcode: string },
): MeetingEdit {
  const out: MeetingEdit = {};
  const title = f.title.trim();
  if (title && title !== m.title) out.title = title;
  const before = m.start ? m.start.toISOString() : null;
  const after = f.scheduled ? f.whenIso : null;
  if (after !== before && (after !== null || before !== null)) out.scheduledAt = after;
  if (f.waitingRoom !== m.waiting_room) out.waitingRoom = f.waitingRoom;
  if (f.passcode && f.passcode !== (m.passcode ?? '')) out.passcode = f.passcode;
  return out;
}

export interface EditMeetingDialogProps {
  lang: Lang;
  /** The meeting being edited; null keeps the dialog closed. */
  meeting: TimelineMeeting | null;
  onSave: (code: string, patch: MeetingEdit) => Promise<void>;
  onClose: () => void;
}

/** "Edit meeting" (like Zoom): title, start time, passcode and waiting room of a meeting the person hosts. */
export function EditMeetingDialog({ lang, meeting, onSave, onClose }: EditMeetingDialogProps) {
  const [title, setTitle] = useState('');
  const [scheduled, setScheduled] = useState(false);
  const [when, setWhen] = useState('');
  const [whenBad, setWhenBad] = useState(false);
  const [waitingRoom, setWaitingRoom] = useState(true);
  const [passcode, setPasscode] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!meeting) return;
    setTitle(meeting.title);
    setScheduled(meeting.start !== null);
    setWhen(meeting.start ? pickerValue(meeting.start) : nextSlot(new Date()));
    setWhenBad(false);
    setWaitingRoom(meeting.waiting_room);
    setPasscode(meeting.passcode ?? '');
    setFailed(false);
  }, [meeting]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!meeting || busy) return;
    // An unchanged start time is kept even when it has passed (renaming a meeting that already started is fine).
    const unchanged = meeting.start !== null && when === pickerValue(meeting.start);
    const whenIso = !scheduled ? null : unchanged ? meeting.start!.toISOString() : scheduledIso(when, new Date());
    if (scheduled && !whenIso) {
      setWhenBad(true);
      return;
    }
    const patch = editPatch(meeting, { title, scheduled, whenIso, waitingRoom, passcode });
    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      await onSave(meeting.code, patch);
      onClose();
    } catch {
      setFailed(true);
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
          <Button variant="ghost" onClick={onClose}>
            {t(lang, 'cancel')}
          </Button>
          <Button variant="primary" type="submit" form={FORM_ID} loading={busy} data-testid="edit-save">
            {tx(lang, 'edSave')}
          </Button>
        </>
      }
    >
      <form id={FORM_ID} className="hm-new__form" onSubmit={(e) => void submit(e)}>
        {failed ? <Alert tone="danger">{t(lang, 'errGeneric')}</Alert> : null}
        <TextField label={t(lang, 'title')} required maxLength={200} data-testid="edit-title" value={title} onChange={(e) => setTitle(e.target.value)} />
        <Switch label={tx(lang, 'edScheduled')} checked={scheduled} data-testid="edit-scheduled" onChange={(e) => setScheduled(e.target.checked)} />
        {scheduled ? (
          <DateTimePicker
            lang={lang}
            label={tx(lang, 'schedWhen')}
            error={whenBad ? tx(lang, 'schedPast') : undefined}
            required
            value={when}
            data-testid="edit-when"
            onChange={(e) => {
              setWhen(e.target.value);
              setWhenBad(false);
            }}
          />
        ) : null}
        <div className="hm-edit__pass">
          <TextField
            label={t(lang, 'passcode')}
            secret
            minLength={6}
            maxLength={64}
            autoComplete="new-password"
            hint={tx(lang, meeting?.passcode ? 'edPassHint' : 'edPassHintUnknown')}
            value={passcode}
            data-testid="edit-passcode"
            onChange={(e) => setPasscode(e.target.value)}
          />
          <Button variant="ghost" size="sm" data-testid="edit-passcode-new" onClick={() => setPasscode(randomPasscode())}>
            {tx(lang, 'edPassNew')}
          </Button>
        </div>
        <Switch label={t(lang, 'waitingRoom')} hint={tx(lang, 'hNewWaitingHint')} checked={waitingRoom} data-testid="edit-waiting" onChange={(e) => setWaitingRoom(e.target.checked)} />
      </form>
    </Dialog>
  );
}
