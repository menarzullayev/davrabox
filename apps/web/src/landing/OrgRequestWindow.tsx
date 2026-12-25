import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CONTACT_EMAIL } from '../brand/contact';
import { send } from '../http';
import type { Lang } from '../i18n';
import { Alert, Button, Dialog, Stack, TextField } from '../ui';
import { solveInWorker, solveWithTimeout, type AltchaChallenge, type Solver } from './altcha';
import { ORG_REQUEST_TEXT, type OrgRequestText } from './org-request-text';

export type OrgPlan = 'business' | 'enterprise';
type Field = 'org' | 'name' | 'contact' | 'employees';

/** The same rule as isContact in apps/api/src/signup/org-request.ts: 9 to 15 digits, or a Telegram name. */
const isContact = (s: string) => /^@[A-Za-z0-9_]{4,32}$/.test(s) || (/^\+?[\d\s()-]+$/.test(s) && /^\d{9,15}$/.test(s.replace(/\D/g, '')));

export interface OrgRequestDeps {
  post: (path: string, body?: unknown) => Promise<{ status: number; body: unknown }>;
  solve: Solver;
}
const defaultDeps: OrgRequestDeps = {
  post: async (path, body) => {
    const res = await send(path, { method: 'POST', body });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  },
  solve: solveInWorker,
};

/** "Contact us" for an organisation: a short form, so nobody needs a mail program. The request appears in the platform console. */
export default function OrgRequestWindow({ lang, plan, subject, onClose, deps = defaultDeps }: { lang: Lang; plan?: OrgPlan; subject: string; onClose: () => void; deps?: OrgRequestDeps }) {
  const tr = ORG_REQUEST_TEXT[lang];
  const [v, setV] = useState<Record<Field, string>>({ org: '', name: '', contact: '', employees: '' });
  const [errors, setErrors] = useState<Partial<Record<Field, keyof OrgRequestText>>>({});
  const [phase, setPhase] = useState<'idle' | 'sending' | 'done'>('idle');
  const [failed, setFailed] = useState<'errRate' | 'errSend' | null>(null);
  const [refused, setRefused] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (refused) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [refused]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (phase !== 'idle') return;
    const employees = /^\d{1,7}$/.test(v.employees.trim()) ? Number(v.employees) : 0;
    const found: typeof errors = {};
    if (v.org.trim().length < 2) found.org = 'errOrg';
    if (!v.name.trim()) found.name = 'errName';
    if (!isContact(v.contact.trim())) found.contact = 'errContact';
    if (employees < 1 || employees > 1_000_000) found.employees = 'errEmployees';
    setErrors(found);
    setFailed(null);
    if (Object.keys(found).length) return setRefused((n) => n + 1);
    setPhase('sending');
    try {
      const ch = await deps.post('/v1/public/challenge');
      if (ch.status !== 200) throw ch.status;
      const altcha = await solveWithTimeout(ch.body as AltchaChallenge, deps.solve);
      const res = await deps.post('/v1/public/org-request', { orgName: v.org.trim(), name: v.name.trim(), contact: v.contact.trim(), employees, ...(plan ? { plan } : {}), altcha });
      if (res.status !== 201) throw res.status;
      setPhase('done');
    } catch (err) {
      setPhase('idle');
      setFailed(err === 429 ? 'errRate' : 'errSend');
    }
  };

  const field = (k: Field, extra: Partial<Parameters<typeof TextField>[0]> = {}) => (
    <TextField
      label={tr[k]}
      value={v[k]}
      required
      disabled={phase === 'sending'}
      error={errors[k] ? tr[errors[k]!] : undefined}
      onChange={(e) => {
        setV({ ...v, [k]: e.target.value });
        setErrors({ ...errors, [k]: undefined });
      }}
      data-testid={`or-${k}`}
      {...extra}
    />
  );
  if (phase === 'done')
    return (
      <Dialog open onClose={onClose} title={tr.doneTitle} closeLabel={tr.close} footer={<Button variant="primary" onClick={onClose}>{tr.close}</Button>}>
        <p role="status" data-testid="or-done">{tr.done}</p>
      </Dialog>
    );
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr.title}
      closeLabel={tr.close}
      dismissOnBackdrop={false}
      footer={<Button variant="primary" type="submit" form="org-request" loading={phase === 'sending'} data-testid="or-send">{tr.send}</Button>}
    >
      <form id="org-request" ref={form} onSubmit={(e) => void submit(e)} noValidate data-testid="org-request">
        <Stack>
          <p>{tr.lead}</p>
          {failed ? <Alert tone="danger">{tr[failed]}</Alert> : null}
          {field('org', { autoComplete: 'organization', maxLength: 120 })}
          {field('name', { autoComplete: 'name', maxLength: 80 })}
          {field('contact', { maxLength: 40, hint: errors.contact ? undefined : tr.contactHint })}
          {field('employees', { inputMode: 'numeric', maxLength: 7, autoComplete: 'off' })}
          <p className="muted">
            {tr.privacy} <a href="/privacy" target="_blank" rel="noopener">{tr.privacyLink}</a> · <a href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}`}>{tr.mail}</a>
          </p>
        </Stack>
      </form>
    </Dialog>
  );
}
