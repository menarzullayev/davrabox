import { useEffect, useId, useLayoutEffect, useRef, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { useBackLayer } from '../platform/back';
import { ActionBar } from './ActionBar';
import { Alert } from './Alert';
import { Button, IconButton } from './Button';
import { IconX } from './icons';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children?: ReactNode;
  /** The buttons only (secondary first, primary last); the dialog lays them out in an `ActionBar`. */
  footer?: ReactNode;
  /** Accessible name of the close button (translated by the caller). */
  closeLabel: string;
  /** Close when the backdrop is clicked. Default true. */
  dismissOnBackdrop?: boolean;
  /**
   * False while the dialog must stay: a secret shown once, a request in flight. Escape, the back button, the backdrop and
   * the close button then do nothing (the close button is hidden); the footer decides. Default true.
   */
  dismissible?: boolean;
  /** A wider box for tables and two-column forms. */
  wide?: boolean;
}

/**
 * Modal dialog on the native <dialog> element: the browser provides the focus trap, inert background, Escape to
 * close and the top layer. We only sync `open`, give it a name and handle the backdrop click.
 */
export function Dialog({ open, onClose, title, children, footer, closeLabel, dismissOnBackdrop = true, dismissible = true, wide }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useBackLayer(open, dismissible ? onClose : () => undefined);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      if (typeof d.showModal === 'function') d.showModal();
      else d.setAttribute('open', '');
    } else if (!open && d.open) {
      if (typeof d.close === 'function') d.close();
      else d.removeAttribute('open');
    }
  }, [open]);

  // Many callers unmount an open dialog instead of turning `open` off. Closed before it leaves the page, the browser gives the
  // focus back to the button that opened it; removed while open, the focus would be lost to the page's start.
  const gone = useRef(false);
  useLayoutEffect(() => {
    gone.current = false;
    const d = ref.current;
    return () => {
      gone.current = true;
      if (d?.open && typeof d.close === 'function') d.close();
    };
  }, []);

  // Where the press started: a drag that begins inside (selecting text in a field) and ends on the backdrop is not a backdrop click.
  const downOnSelf = useRef(false);
  const onDown = (e: PointerEvent<HTMLDialogElement>) => {
    downOnSelf.current = e.target === e.currentTarget;
  };
  const onBackdrop = (e: MouseEvent<HTMLDialogElement>) => {
    // The dialog has no padding, so a click whose target is the element itself landed on ::backdrop.
    const fromSelf = downOnSelf.current;
    downOnSelf.current = false;
    if (dismissible && dismissOnBackdrop && fromSelf && e.target === e.currentTarget) onClose();
  };

  return (
    <dialog
      ref={ref}
      className="dx-dialog"
      data-size={wide ? 'wide' : undefined}
      aria-labelledby={titleId}
      onCancel={(e) => {
        // Escape: the parent owns `open`, so the dialog never closes itself; it asks, unless it must stay.
        e.preventDefault();
        if (dismissible) onClose();
      }}
      // Not for the close above: its event comes later, when the dialog is gone or (StrictMode) open again.
      onClose={(e) => open && !gone.current && !e.currentTarget.open && onClose()}
      onPointerDown={onDown}
      onClick={onBackdrop}
    >
      {open ? (
        <>
          <div className="dx-dialog__head">
            <h2 className="dx-dialog__title" id={titleId}>
              {title}
            </h2>
            {dismissible ? <IconButton label={closeLabel} icon={<IconX />} size="sm" onClick={onClose} tooltip={false} /> : null}
          </div>
          <div className="dx-dialog__body">{children}</div>
          {footer ? <ActionBar context="dialog">{footer}</ActionBar> : null}
        </>
      ) : null}
    </dialog>
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  title: ReactNode;
  /** One or two sentences: what happens, and whether it can be undone. */
  message: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  closeLabel: string;
  /** A destructive action (delete, remove, end for everyone): the confirm button is `danger`. */
  danger?: boolean;
  /** The request is in flight: the confirm button spins and the dialog cannot be dismissed. */
  busy?: boolean;
  /** Why the last try failed; the dialog stays open for another try. */
  error?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
  /** Extra content under the message (a checkbox, a field to type). */
  children?: ReactNode;
  /** Disables the confirm button (e.g. until a typed name matches). */
  confirmDisabled?: boolean;
  /** Test id of the confirm button. */
  confirmTestId?: string;
  /** Test id of the cancel button. */
  cancelTestId?: string;
}

/** The one confirmation dialog: message, optional error, Cancel (secondary, focused first) and the action. */
export function ConfirmDialog({ open, title, message, confirmLabel, cancelLabel, closeLabel, danger, busy, error, onConfirm, onCancel, children, confirmDisabled, confirmTestId, cancelTestId }: ConfirmDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={title}
      closeLabel={closeLabel}
      dismissible={!busy}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onCancel} disabled={busy} autoFocus data-testid={cancelTestId}>
            {cancelLabel}
          </Button>
          <Button type="button" variant={danger ? 'danger' : 'primary'} onClick={onConfirm} loading={busy} disabled={confirmDisabled} data-testid={confirmTestId}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p>{message}</p>
      {children}
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </Dialog>
  );
}
