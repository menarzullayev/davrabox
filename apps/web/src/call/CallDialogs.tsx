import { t, type Lang } from '../i18n';
import { Button, ConfirmDialog, Dialog } from '../ui';

/** "Mute everyone?" (the host side asks first). */
export function MuteAllDialog({ lang, open, onClose, onConfirm }: { lang: Lang; open: boolean; onClose(): void; onConfirm(): void }) {
  return (
    <ConfirmDialog
      open={open}
      onCancel={onClose}
      onConfirm={onConfirm}
      title={t(lang, 'muteAllTitle')}
      message={t(lang, 'muteAllBody')}
      confirmLabel={t(lang, 'muteAll')}
      cancelLabel={t(lang, 'cancel')}
      closeLabel={t(lang, 'uiClose')}
      danger
      confirmTestId="mute-all-confirm"
      cancelTestId="mute-all-cancel"
    />
  );
}

/** "Remove this person from the meeting?" */
export function RemoveDialog({ lang, target, onClose, onConfirm }: { lang: Lang; target: { id: string; name: string } | null; onClose(): void; onConfirm(id: string): void }) {
  return (
    <ConfirmDialog
      open={target !== null}
      onCancel={onClose}
      onConfirm={() => target && onConfirm(target.id)}
      title={t(lang, 'removeConfirmTitle')}
      message={<>{t(lang, 'removeConfirmBody')} <strong>{target?.name}</strong></>}
      confirmLabel={t(lang, 'removeFromMeeting')}
      cancelLabel={t(lang, 'cancel')}
      closeLabel={t(lang, 'uiClose')}
      danger
      confirmTestId="remove-confirm"
      cancelTestId="remove-cancel"
    />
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
