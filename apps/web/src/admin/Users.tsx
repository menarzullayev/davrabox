import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { t } from '../i18n';
import { Avatar, Badge, Button, TextField, Select } from '../ui';
import type { AdminUser, Department, Role } from './client';
import { createFlowReducer, mergePage, type CreateFlow, type PagedState } from './helpers';
import { InviteDialog, PendingInvitations } from './Invitations';
import { ConfirmDialog, ErrorBox, Modal, Status, TableWrap, tf, useAdmin } from './ui';

const PAGE = 25;

function roleLabel(lang: Parameters<typeof t>[0], r: Role): string {
  return t(lang, r === 'org_admin' ? 'admRoleAdmin' : 'admRoleMember');
}

function DeptSelect({ id, label, value, onChange, depts }: { id: string; label: string; value: string; onChange: (v: string) => void; depts: Department[] }) {
  const { lang } = useAdmin();
  return (
    <Select id={id} label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t(lang, 'admNoDepartment')}</option>
      {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
    </Select>
  );
}

/** Shows the temporary password once. The secret lives only in the parent's reducer state while this is mounted. */
function TempPasswordDialog({ email, password, onDone }: { email: string; password: string; onDone: () => void }) {
  const { lang } = useAdmin();
  const [copied, setCopied] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
    } catch {
      // Clipboard API unavailable (insecure context / denied): select the text so Ctrl+C works.
      field.current?.focus();
      field.current?.select();
    }
  };
  return (
    <Modal title={t(lang, 'admTempPwTitle')} onClose={onDone} escape={copied}>
      <p className="muted">{email}</p>
      <div className="warn" role="alert">{t(lang, 'admTempPwWarn')}</div>
      <div className="row">
        <input ref={field} readOnly aria-label={t(lang, 'admTempPwTitle')} value={password} className="code pw" autoComplete="off" spellCheck={false} onFocus={(e) => e.currentTarget.select()} />
        <Button type="button" onClick={() => void copy()}>{t(lang, 'admTempPwCopy')}</Button>
      </div>
      <Status text={copied ? t(lang, 'admCopied') : ''} />
      <div className="modal-actions">
        <Button type="button" className="primary" variant="primary" onClick={onDone}>{t(lang, 'admTempPwDone')}</Button>
      </div>
    </Modal>
  );
}

function CreateDialog({ depts, onClose, onCreated }: { depts: Department[]; onClose: () => void; onCreated: (u: AdminUser, pw: string) => void }) {
  const { client, lang, report } = useAdmin();
  const [f, setF] = useState({ email: '', firstName: '', lastName: '', role: 'member' as Role, departmentId: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const r = await client.createUser({
        email: f.email.trim(),
        firstName: f.firstName.trim(),
        lastName: f.lastName.trim(),
        role: f.role,
        ...(f.departmentId ? { departmentId: f.departmentId } : {}),
      });
      onCreated(r.user, r.temporaryPassword);
    } catch (x) {
      setErr(t(lang, report(x, { conflict: 'admErrConflictUser' })));
      setBusy(false);
    }
  };
  return (
    <Modal title={t(lang, 'admCreateUser')} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="form">
        <p className="muted">{t(lang, 'admInviteHint')}</p>
        <TextField label={t(lang, 'admEmail')} type="email" required maxLength={254} autoComplete="off" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <TextField label={t(lang, 'admFirstName')} required maxLength={100} autoComplete="off" value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} />
        <TextField label={t(lang, 'admLastName')} required maxLength={100} autoComplete="off" value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} />
        <Select label={t(lang, 'admRole')} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
            <option value="member">{roleLabel(lang, 'member')}</option>
            <option value="org_admin">{roleLabel(lang, 'org_admin')}</option>
          </Select>
        <DeptSelect id="cu-dept" label={t(lang, 'admDepartment')} value={f.departmentId} onChange={(v) => setF({ ...f, departmentId: v })} depts={depts} />
        <ErrorBox text={err} />
        <div className="modal-actions">
          <Button type="button" onClick={onClose}>{t(lang, 'cancel')}</Button>
          <Button type="submit" className="primary" variant="primary" disabled={busy}>{t(lang, 'create')}</Button>
        </div>
      </form>
    </Modal>
  );
}

/** What the API says when a role or status change is refused (yourself, or the last administrator). */
const USER_CHANGE_ERRORS = { badRequest: 'admErrSelf', conflict: 'admErrLastAdmin' } as const;

function EditDialog({ user, depts, self, onClose, onSaved }: { user: AdminUser; depts: Department[]; self: boolean; onClose: () => void; onSaved: (u: AdminUser) => void }) {
  const { client, lang, report } = useAdmin();
  const [role, setRole] = useState<Role>(user.role);
  const [dept, setDept] = useState(user.department?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // A role change grants or removes control of the whole organisation: it is confirmed once more before saving.
  const [confirming, setConfirming] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const patch: { role?: Role; departmentId?: string | null } = {};
    if (role !== user.role) patch.role = role;
    if (dept !== (user.department?.id ?? '')) patch.departmentId = dept || null;
    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }
    if (patch.role && !confirming) {
      setConfirming(true);
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      onSaved(await client.updateUser(user.id, patch));
    } catch (x) {
      setErr(t(lang, report(x, USER_CHANGE_ERRORS)));
      setBusy(false);
    }
  };
  const who = user.displayName || user.email;
  return (
    <Modal title={`${t(lang, 'admEdit')}: ${user.email}`} onClose={onClose} escape={!busy}>
      <form onSubmit={(e) => void submit(e)} className="form">
        <Select
          label={t(lang, 'admRole')}
          value={role}
          disabled={self}
          hint={self ? t(lang, 'admSelfRow') : undefined}
          onChange={(e) => {
            setRole(e.target.value as Role);
            setConfirming(false);
          }}
        >
            <option value="member">{roleLabel(lang, 'member')}</option>
            <option value="org_admin">{roleLabel(lang, 'org_admin')}</option>
          </Select>
        <DeptSelect id="eu-dept" label={t(lang, 'admDepartment')} value={dept} onChange={setDept} depts={depts} />
        {confirming && <div className="warn" role="alert">{tf(lang, role === 'org_admin' ? 'admConfirmMakeAdmin' : 'admConfirmMakeMember', { name: who })}</div>}
        <ErrorBox text={err} />
        <div className="modal-actions">
          <Button type="button" onClick={onClose}>{t(lang, 'cancel')}</Button>
          <Button type="submit" className="primary" variant="primary" disabled={busy}>{t(lang, confirming ? 'admConfirm' : 'admSave')}</Button>
        </div>
      </form>
    </Modal>
  );
}

export function Users() {
  const { client, lang, report, me } = useAdmin();
  const isMe = (u: AdminUser) => Boolean(me) && u.email.toLowerCase() === me;
  const [state, setState] = useState<PagedState<AdminUser>>({ items: [], next: null });
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [depts, setDepts] = useState<Department[]>([]);
  const [flow, dispatch] = useReducer(createFlowReducer, undefined, (): CreateFlow => ({ phase: 'closed' }));
  // "Get started > Invite team" links to /admin?invite=1#users: open the invite dialog at once and drop the flag so a reload does not reopen it.
  const [inviting, setInviting] = useState(() => new URLSearchParams(location.search).has('invite'));
  const [invitesVersion, setInvitesVersion] = useState(0);
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    if (!p.has('invite')) return;
    p.delete('invite');
    const q = p.toString();
    history.replaceState(null, '', location.pathname + (q ? `?${q}` : '') + location.hash);
  }, []);
  const [editing, setEditing] = useState<AdminUser | null>(null);
  const [toggling, setToggling] = useState<AdminUser | null>(null);
  const [toggleBusy, setToggleBusy] = useState(false);
  const [toggleErr, setToggleErr] = useState<string | null>(null);
  const reqId = useRef(0);

  const load = useCallback(
    async (q: string, cursor: string | null) => {
      const id = ++reqId.current;
      setLoading(true);
      setErr(null);
      try {
        const page = await client.listUsers({ search: q, limit: PAGE, cursor });
        if (id !== reqId.current) return; // a newer search superseded this one
        setState((prev) => mergePage(prev, page, cursor !== null));
      } catch (e) {
        if (id === reqId.current) setErr(t(lang, report(e)));
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    },
    [client, lang, report],
  );

  useEffect(() => {
    void load(search, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, client]);

  useEffect(() => {
    client.listDepartments().then(setDepts).catch(() => setDepts([]));
  }, [client]);

  const name = (u: AdminUser) => u.displayName || u.email;
  const replaceUser = (u: AdminUser) => setState((s) => ({ ...s, items: s.items.map((x) => (x.id === u.id ? u : x)) }));

  const confirmToggle = async () => {
    if (!toggling) return;
    setToggleBusy(true);
    setToggleErr(null);
    try {
      const u = await client.updateUser(toggling.id, { disabled: !toggling.disabled });
      replaceUser(u);
      setNotice(tf(lang, 'admUserUpdated', { name: name(u) }));
      setToggling(null);
    } catch (e) {
      setToggleErr(t(lang, report(e, USER_CHANGE_ERRORS)));
    } finally {
      setToggleBusy(false);
    }
  };

  return (
    <section aria-labelledby="sec-users">
      <h2 id="sec-users" className="sec-title">{t(lang, 'admUsers')}</h2>
      <div className="toolbar">
        <form
          role="search"
          className="row grow"
          onSubmit={(e) => {
            e.preventDefault();
            const q = searchInput.trim();
            if (q === search) void load(q, null);
            else setSearch(q);
          }}
        >
          <input type="search" aria-label={t(lang, 'admSearch')} placeholder={t(lang, 'admSearchPh')} maxLength={100} value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
          <Button type="submit">{t(lang, 'admSearch')}</Button>
        </form>
        <Button className="primary" variant="primary" onClick={() => setInviting(true)} data-testid="invite-open">{t(lang, 'admInvite')}</Button>
      </div>
      <details className="adm-more">
        <summary>{t(lang, 'admInviteMore')}</summary>
        <Button onClick={() => dispatch({ type: 'open' })} data-testid="create-user-open">{t(lang, 'admCreateWithPassword')}</Button>
      </details>
      <Status text={notice} />
      <ErrorBox text={err} />
      <PendingInvitations refreshKey={invitesVersion} />

      <TableWrap label={t(lang, 'admTableScroll')}>
        <table className="data data--cards">
          <thead>
            <tr>
              <th scope="col">{t(lang, 'admEmail')}</th>
              <th scope="col">{t(lang, 'admName')}</th>
              <th scope="col">{t(lang, 'admRole')}</th>
              <th scope="col">{t(lang, 'admDepartment')}</th>
              <th scope="col">{t(lang, 'admStatus')}</th>
              <th scope="col">{t(lang, 'admActions')}</th>
            </tr>
          </thead>
          <tbody>
            {state.items.map((u) => (
              <tr key={u.id} className={u.disabled ? 'is-disabled' : undefined}>
                <td data-label={t(lang, 'admEmail')}>
                  <span className="who-cell">
                    <Avatar name={u.displayName || u.email} id={u.id} size={28} decorative />
                    <span>{u.email}</span>
                  </span>
                </td>
                <td data-label={t(lang, 'admName')}>{u.displayName}</td>
                <td data-label={t(lang, 'admRole')}><Badge tone={u.role === 'org_admin' ? 'gold' : 'neutral'}>{roleLabel(lang, u.role)}</Badge></td>
                <td data-label={t(lang, 'admDepartment')}>{u.department?.name ?? <span className="muted">{t(lang, 'admNoDepartment')}</span>}</td>
                <td data-label={t(lang, 'admStatus')}><Badge tone={u.disabled ? 'neutral' : 'success'} dot>{u.disabled ? t(lang, 'admDisabled') : t(lang, 'admActive')}</Badge></td>
                <td className="actions">
                  <Button onClick={() => setEditing(u)} aria-label={`${t(lang, 'admEdit')}: ${u.email}`}>{t(lang, 'admEdit')}</Button>
                  {!isMe(u) && (
                    <Button variant={u.disabled ? undefined : 'danger'} onClick={() => { setToggleErr(null); setToggling(u); }} aria-label={`${t(lang, u.disabled ? 'admEnable' : 'admDisable')}: ${u.email}`}>
                      {t(lang, u.disabled ? 'admEnable' : 'admDisable')}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      {loading && <p className="muted" role="status">{t(lang, 'admLoading')}</p>}
      {!loading && !err && state.items.length === 0 && <p className="muted">{t(lang, 'admNoItems')}</p>}
      {state.next && !loading && <Button onClick={() => void load(search, state.next)}>{t(lang, 'admLoadMore')}</Button>}

      {inviting && <InviteDialog onClose={() => setInviting(false)} onIssued={() => setInvitesVersion((v) => v + 1)} />}
      {flow.phase === 'form' && (
        <CreateDialog
          depts={depts}
          onClose={() => dispatch({ type: 'dismiss' })}
          onCreated={(u, pw) => {
            dispatch({ type: 'created', email: u.email, temporaryPassword: pw });
            setState((s) => ({ ...s, items: [u, ...s.items.filter((x) => x.id !== u.id)] }));
            setNotice(tf(lang, 'admUserCreated', { name: name(u) }));
          }}
        />
      )}
      {flow.phase === 'shown' && <TempPasswordDialog email={flow.email} password={flow.temporaryPassword} onDone={() => dispatch({ type: 'dismiss' })} />}
      {editing && (
        <EditDialog
          user={editing}
          depts={depts}
          self={isMe(editing)}
          onClose={() => setEditing(null)}
          onSaved={(u) => {
            replaceUser(u);
            setNotice(tf(lang, 'admUserUpdated', { name: name(u) }));
            setEditing(null);
          }}
        />
      )}
      {toggling && (
        <ConfirmDialog
          title={t(lang, toggling.disabled ? 'admEnable' : 'admDisable')}
          message={tf(lang, toggling.disabled ? 'admConfirmEnable' : 'admConfirmDisable', { name: toggling.email })}
          confirmLabel={t(lang, 'admConfirm')}
          danger={!toggling.disabled}
          busy={toggleBusy}
          error={toggleErr}
          onConfirm={() => void confirmToggle()}
          onCancel={() => setToggling(null)}
        />
      )}
    </section>
  );
}
