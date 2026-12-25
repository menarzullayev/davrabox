import { useState } from 'react';
import { ApiError } from '../http';
import { t } from '../i18n';
import { ActionBar, Alert, Avatar, Button, IconChevronDown, IconMail, IconPlus, IconSearch, IconUser, Menu, Select, TextField } from '../ui';
import type { AdminUser, Department } from './client';
import { EmployeeDialog } from './EmployeeDialog';
import { InviteDialog } from './Invitations';
import { ErrorBox, Modal, tf, useAdmin } from './ui';

/**
 * A person who already has a SamMeet account (owner request 2026-12-25). The administrator types the exact email or login; there is
 * no list to browse, since the people of other organisations are none of theirs. The person answers in the app.
 */
function AccountDialog({ depts, onClose, onAsked }: { depts: Department[]; onClose: () => void; onAsked: (name: string) => void }) {
  const { client, lang, report } = useAdmin();
  const [key, setKey] = useState('');
  const [dept, setDept] = useState('');
  const [found, setFound] = useState<{ key: string; name: string; member: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await job();
    } catch (x) {
      setErr(t(lang, x instanceof ApiError && x.code === 'no_such_account' ? 'admAccNone' : report(x, { conflict: 'admInviteErrConflict' })));
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const k = key.trim().toLowerCase();
    if (k.length < 3) return setErr(t(lang, 'admAccShort'));
    void run(async () => {
      if (!found) return setFound({ key: k, ...(await client.findAccount(k)) });
      await client.inviteAccount({ key: found.key, departmentId: dept || null });
      onAsked(found.name || found.key);
    });
  };
  return (
    <Modal title={t(lang, 'admAccTitle')} onClose={onClose} escape={!busy}>
      <form onSubmit={submit} className="form" noValidate>
        <p className="muted">{t(lang, 'admAccIntro')}</p>
        <TextField
          label={t(lang, 'admAccKey')}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={254}
          value={key}
          onChange={(e) => {
            setKey(e.target.value);
            setFound(null);
            setErr(null);
          }}
          data-testid="acc-key"
        />
        {found ? (
          <div className="who-cell" role="status" data-testid="acc-found">
            <Avatar name={found.name || found.key} size={40} decorative />
            <span className="who-cell__text">
              <span className="who-cell__name">{found.name || found.key}</span>
              <span className="muted">{found.key}</span>
            </span>
          </div>
        ) : null}
        {found?.member ? <Alert tone="info">{t(lang, 'admAccMember')}</Alert> : null}
        {found && !found.member ? (
          <>
            {depts.length > 0 ? (
              <Select label={t(lang, 'admDepartment')} value={dept} onChange={(e) => setDept(e.target.value)} data-testid="acc-dept">
                <option value="">{t(lang, 'admNoDepartment')}</option>
                {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            ) : null}
            <p className="muted">{t(lang, 'admAccNext')}</p>
          </>
        ) : null}
        <ErrorBox text={err} />
        <ActionBar context="dialog">
          <Button onClick={onClose} disabled={busy}>{t(lang, 'cancel')}</Button>
          {found ? (
            <Button type="submit" variant="primary" loading={busy} disabled={found.member} data-testid="acc-ask">{t(lang, 'admAccAsk')}</Button>
          ) : (
            <Button type="submit" variant="primary" icon={<IconSearch size={16} />} loading={busy} data-testid="acc-find">{t(lang, 'admAccFind')}</Button>
          )}
        </ActionBar>
      </form>
    </Modal>
  );
}

/** "Add employee" with its three ways in: a new account with photos, somebody already on SamMeet, or an e-mail link. */
export function AddPerson({ depts, startInvite = false, onCreated, onInvited }: { depts: Department[]; /** The e-mail invitation is open at once. */ startInvite?: boolean; onCreated: (u: AdminUser) => void; onInvited: (notice?: string) => void }) {
  const { lang } = useAdmin();
  const [open, setOpen] = useState<'employee' | 'account' | 'invite' | null>(startInvite ? 'invite' : null);
  const close = () => setOpen(null);
  return (
    <>
      <Menu
        align="end"
        items={[
          { id: 'employee', label: t(lang, 'admAddNew'), icon: <IconUser size={16} />, testId: 'employee-open', onSelect: () => setOpen('employee') },
          { id: 'account', label: t(lang, 'admAddAccount'), icon: <IconSearch size={16} />, testId: 'account-open', onSelect: () => setOpen('account') },
          { id: 'invite', label: t(lang, 'admAddInvite'), icon: <IconMail size={16} />, testId: 'invite-open', onSelect: () => setOpen('invite') },
        ]}
        trigger={(p) => (
          <Button {...p} variant="primary" icon={<IconPlus size={16} />} iconEnd={<IconChevronDown size={16} />} data-testid="add-user">
            {t(lang, 'admAddUser')}
          </Button>
        )}
      />
      {open === 'invite' && <InviteDialog onClose={close} onIssued={() => onInvited()} />}
      {open === 'account' && (
        <AccountDialog
          depts={depts}
          onClose={close}
          onAsked={(name) => {
            close();
            onInvited(tf(lang, 'admAccAsked', { name }));
          }}
        />
      )}
      {open === 'employee' && (
        <EmployeeDialog
          depts={depts}
          onClose={close}
          onCreated={(u) => {
            close();
            onCreated(u);
          }}
        />
      )}
    </>
  );
}
