import { Alert, ConfirmDialog as KitConfirmDialog, Dialog } from '../ui';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { t, type Key, type Lang } from '../i18n';
import { usePrefs } from '../prefs';
import type { AdminClient } from './client';
import { adminErrorKey, fmt, isForbidden, type ErrorContext } from './helpers';

export interface AdminCtxValue {
  client: AdminClient;
  lang: Lang;
  /** Converts a failure to a message key; a 403 of an ended admin role switches the whole console to the "no access" page. */
  report: (e: unknown, ctx?: ErrorContext) => Key;
  /** The signed-in administrator's email: their own row cannot be demoted or disabled (the API refuses it too). */
  me?: string;
}

export const AdminCtx = createContext<AdminCtxValue | null>(null);

/** The console language, also outside an AdminCtx (unit tests render a lone Modal): falls back to the page language. */
function useAdminLang(): { lang: Lang } {
  const v = useContext(AdminCtx);
  const { lang } = usePrefs();
  return { lang: v?.lang ?? lang };
}

export function useAdmin(): AdminCtxValue {
  const v = useContext(AdminCtx);
  if (!v) throw new Error('AdminCtx missing');
  return v;
}

/**
 * A 403 is either one refused action (only the owner may erase an administrator) or the end of the admin role. `probe` asks
 * for something every administrator may read: the "no access" page shows only when that is refused as well.
 */
export function makeReport(onForbidden: () => void, probe: () => Promise<unknown>): AdminCtxValue['report'] {
  return (e, ctx) => {
    if (isForbidden(e)) void probe().catch((x: unknown) => isForbidden(x) && onForbidden());
    return adminErrorKey(e, ctx);
  };
}

/** Text with `{name}` placeholders filled; the result is rendered as a React text node (escaped). */
export function tf(lang: Lang, key: Key, values: Record<string, string | number>): string {
  return fmt(t(lang, key), values);
}

/**
 * The admin console's dialogs are the kit Dialog. `escape={false}` keeps it open (a secret shown once must not vanish on a
 * stray key; a request in flight must not be abandoned): Escape, the back button and the close button then do nothing.
 */
export function Modal({ title, onClose, children, wide, escape = true }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; escape?: boolean }) {
  const { lang } = useAdminLang();
  return (
    <Dialog open onClose={onClose} title={title} closeLabel={t(lang, 'uiClose')} dismissible={escape} dismissOnBackdrop={false} wide={wide}>
      {children}
    </Dialog>
  );
}

/** The kit ConfirmDialog with the console's language. */
export function ConfirmDialog({ title, message, confirmLabel, danger, busy, error, onConfirm, onCancel }: {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { lang } = useAdmin();
  return (
    <KitConfirmDialog
      open
      title={title}
      message={message}
      confirmLabel={confirmLabel}
      cancelLabel={t(lang, 'cancel')}
      closeLabel={t(lang, 'uiClose')}
      danger={danger}
      busy={busy}
      error={error}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

/**
 * A deletion is always asked about first: `ask(name, run)` opens the question and `run` starts only on "Delete".
 * `run` reports its own errors, so the question closes either way. `message` replaces the usual question.
 */
export function useAskDelete(): [ask: (name: string, run: () => Promise<unknown>, message?: string) => void, dialog: ReactNode] {
  const { lang } = useAdmin();
  const [what, setWhat] = useState<{ name: string; run: () => Promise<unknown>; message?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!what) return;
    setBusy(true);
    try {
      await what.run();
    } finally {
      setBusy(false);
      setWhat(null);
    }
  };
  const dialog = what && (
    <ConfirmDialog title={t(lang, 'attDeleteTitle')} message={what.message ?? tf(lang, 'attDeleteAsk', { name: what.name })} confirmLabel={t(lang, 'attDelete')} danger busy={busy} error={null} onConfirm={() => void go()} onCancel={() => setWhat(null)} />
  );
  return [(name, run, message) => setWhat({ name, run, message }), dialog];
}

/**
 * The result of an action ("Saqlandi", "Nusxalandi"): a kit Alert inside a polite live region that stays mounted, so screen
 * readers announce each change. Success by default; progress and neutral notes pass tone="info".
 */
export function Status({ text, tone = 'success' }: { text: string; tone?: 'success' | 'info' }) {
  return (
    <div className="adm-status" role="status" aria-live="polite">
      {text ? <Alert tone={tone} inLiveRegion>{text}</Alert> : null}
    </div>
  );
}

export function ErrorBox({ text }: { text: string | null }) {
  return text ? <Alert tone="danger">{text}</Alert> : null;
}

export function TableWrap({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="table-wrap" role="region" aria-label={label} tabIndex={0}>
      {children}
    </div>
  );
}
