import { useEffect, useState, type FormEvent } from 'react';
import { t, type Lang } from '../i18n';
import { Button, Dialog, TextField } from '../ui';

/** The name as it will be saved: trimmed, inner runs of spaces folded to one. Empty means "not a name". */
export function cleanName(s: string): string {
  return s.trim().replace(/\s+/g, ' ');
}

/**
 * Renaming yourself in the call. Enter saves, Escape cancels; an empty (or spaces-only) name cannot be saved: the button
 * stays off and trying with Enter says why next to the field.
 */
export function RenameDialog({ lang, open, initial, onClose, onSave }: { lang: Lang; open: boolean; initial: string; onClose(): void; onSave(name: string): void }) {
  const [text, setText] = useState(initial);
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (open) {
      setText(initial);
      setTried(false);
    }
  }, [open, initial]);
  const name = cleanName(text);
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!name) {
      setTried(true);
      return;
    }
    onClose();
    onSave(name);
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t(lang, 'clRename')}
      closeLabel={t(lang, 'cancel')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t(lang, 'cancel')}</Button>
          <Button variant="primary" type="submit" form="dv-rename-form" disabled={!name} data-testid="rename-save">
            {t(lang, 'admSave')}
          </Button>
        </>
      }
    >
      <form id="dv-rename-form" onSubmit={submit} noValidate>
        <TextField
          label={t(lang, 'clRenameLabel')}
          maxLength={60}
          value={text}
          autoFocus
          error={tried && !name ? t(lang, 'clRenameEmpty') : undefined}
          onChange={(e) => {
            setText(e.target.value);
            setTried(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              onClose();
            }
          }}
          data-testid="rename-input"
        />
      </form>
    </Dialog>
  );
}
