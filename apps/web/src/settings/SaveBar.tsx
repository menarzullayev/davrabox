import { useEffect, useRef } from 'react';
import { Button } from '../ui';
import './save-bar.css';

export interface SaveBarProps {
  /** Something differs from what is stored. Without a change there is nothing to save, so there is no bar. */
  dirty: boolean;
  busy?: boolean;
  /** Changed, but not valid yet. */
  invalid?: boolean;
  text: string;
  saveLabel: string;
  cancelLabel: string;
  onCancel: () => void;
  /** For a bar outside a form; in a form the button submits it. */
  onSave?: () => void;
  /** Test ids: `<id>-save`, `<id>-revert`, `<id>-unsaved`. */
  id: string;
}

/** "You have unsaved changes: Cancel / Save" under a form (owner decision 2026-12-24). It stays on screen while the form is long. */
export function SaveBar({ dirty, busy = false, invalid = false, text, saveLabel, cancelLabel, onCancel, onSave, id }: SaveBarProps) {
  const box = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  // The pressed button leaves with the bar: keep the keyboard focus here instead of dropping it to the top of the page.
  useEffect(() => {
    if (!dirty && pressed.current) box.current?.focus({ preventScroll: true });
    pressed.current = false;
    // On a phone the bar may appear right over the field being edited: move the page so the field stays in view.
    const field = document.activeElement;
    const bar = box.current?.getBoundingClientRect();
    if (!dirty || !bar || !field || field === document.body || box.current?.contains(field)) return;
    const f = field.getBoundingClientRect();
    if (f.bottom > bar.top) window.scrollBy({ top: f.bottom - bar.top + 12 });
  }, [dirty]);
  return (
    <div ref={box} className="save-bar" data-dirty={dirty || undefined} tabIndex={-1} onClick={() => (pressed.current = true)}>
      <span className="save-bar__text" role="status" data-testid={`${id}-unsaved`}>{dirty ? text : ''}</span>
      {dirty && (
        <>
          <Button variant="secondary" disabled={busy} onClick={onCancel} data-testid={`${id}-revert`}>{cancelLabel}</Button>
          <Button type={onSave ? 'button' : 'submit'} variant="primary" loading={busy} disabled={invalid} onClick={onSave} data-testid={`${id}-save`}>{saveLabel}</Button>
        </>
      )}
    </div>
  );
}
