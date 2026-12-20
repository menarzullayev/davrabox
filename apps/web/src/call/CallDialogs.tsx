import { t, type Lang } from '../i18n';
import { Button, Dialog } from '../ui';

/** "Mute everyone?" (the host side asks first). */
export function MuteAllDialog({ lang, open, onClose, onConfirm }: { lang: Lang; open: boolean; onClose(): void; onConfirm(): void }) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t(lang, 'muteAllTitle')}
      closeLabel={t(lang, 'cancel')}
      footer={
        <>
          <Button variant="secondary" data-testid="mute-all-cancel" onClick={onClose}>{t(lang, 'cancel')}</Button>
          <Button variant="danger" data-testid="mute-all-confirm" onClick={onConfirm}>{t(lang, 'muteAll')}</Button>
        </>
      }
    >
      <p>{t(lang, 'muteAllBody')}</p>
    </Dialog>
  );
}

/** "Remove this person from the meeting?" */
export function RemoveDialog({ lang, target, onClose, onConfirm }: { lang: Lang; target: { id: string; name: string } | null; onClose(): void; onConfirm(id: string): void }) {
  return (
    <Dialog
      open={target !== null}
      onClose={onClose}
      title={t(lang, 'removeConfirmTitle')}
      closeLabel={t(lang, 'cancel')}
      footer={
        <>
          <Button variant="secondary" data-testid="remove-cancel" onClick={onClose}>{t(lang, 'cancel')}</Button>
          <Button variant="danger" data-testid="remove-confirm" onClick={() => target && onConfirm(target.id)}>{t(lang, 'removeFromMeeting')}</Button>
        </>
      }
    >
      <p>{t(lang, 'removeConfirmBody')} <strong>{target?.name}</strong></p>
    </Dialog>
  );
}

/** Leave, or (host side) leave and let the others carry on versus end the meeting for everyone. */
export function LeaveDialog({ lang, open, hostChoice, onClose, onLeave, onEndForAll }: { lang: Lang; open: boolean; hostChoice: boolean; onClose(): void; onLeave(): void; onEndForAll(): void }) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t(lang, 'leaveConfirmTitle')}
      closeLabel={t(lang, 'leaveStay')}
      footer={
        <>
          <Button variant="secondary" data-testid="leave-stay" onClick={onClose}>{t(lang, 'leaveStay')}</Button>
          <Button variant={hostChoice ? 'secondary' : 'danger'} data-testid="leave-confirm" onClick={onLeave}>{t(lang, 'leave')}</Button>
          {hostChoice ? <Button variant="danger" data-testid="end-for-all" onClick={onEndForAll}>{t(lang, 'endForAll')}</Button> : null}
        </>
      }
    >
      <p>{t(lang, hostChoice ? 'leaveHostBody' : 'leaveConfirmBody')}</p>
    </Dialog>
  );
}
