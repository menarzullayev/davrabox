import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { t } from '../i18n';
import { Avatar, Badge, Button, Checkbox, IconButton, IconChevronDown, IconDownload, IconKey, IconLock, IconMail, IconMore, IconPlus, IconTrash, IconUnlock, Menu, TextField, Select } from '../ui';
import type { AdminUser, Department, Role, UserListFilters } from './client';
import { OPEN_INVITE, createFlowReducer, formatTimestamp, isForbidden, mergePage, type CreateFlow, type PagedState } from './helpers';
import { saveBlob } from './download';
import { isErased, privacyErrorKey, ERASED_EMAIL } from './privacy-helpers';
import { EraseDialog } from './Privacy';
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
        <Button type="button" variant="primary" onClick={onDone}>{t(lang, 'admTempPwDone')}</Button>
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
    <Modal title={t(lang, 'admCreateUser')} onClose={onClose} escape={!busy}>
      <form onSubmit={(e) => void submit(e)} className="form">
        <p className="muted">{t(lang, 'admInviteHint')}</p>
        <TextField label={t(lang, 'admEmail')} type="email" required maxLength={254} autoComplete="off" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <TextField label={t(lang, 'admFirstName')} required maxLength={80} autoComplete="off" value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} />
        <TextField label={t(lang, 'admLastName')} required maxLength={80} autoComplete="off" value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} />
        <Select label={t(lang, 'admRole')} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
            <option value="member">{roleLabel(lang, 'member')}</option>
            <option value="org_admin">{roleLabel(lang, 'org_admin')}</option>
          </Select>
        {depts.length > 0 && <DeptSelect id="cu-dept" label={t(lang, 'admDepartment')} value={f.departmentId} onChange={(v) => setF({ ...f, departmentId: v })} depts={depts} />}
        <ErrorBox text={err} />
        <div className="modal-actions">
          <Button type="button" onClick={onClose} disabled={busy}>{t(lang, 'cancel')}</Button>
          <Button type="submit" variant="primary" loading={busy}>{t(lang, 'create')}</Button>
        </div>
      </form>
    </Modal>
  );
}

/** What the API says when a role or status change is refused (yourself, or the last administrator). */
const USER_CHANGE_ERRORS = { badRequest: 'admErrSelf', conflict: 'admErrLastAdmin' } as const; // the seat-limit 409 has its own code (adminErrorKey)

function EditDialog({ user, depts, self, owner = false, onClose, onSaved }: { user: AdminUser; depts: Department[]; self: boolean; owner?: boolean; onClose: () => void; onSaved: (u: AdminUser) => void }) {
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
  // Nothing to save until the role or the group changes: the button says so instead of closing silently (owner report 2026-12-17).
  const changed = role !== user.role || dept !== (user.department?.id ?? '');
  return (
    <Modal title={`${t(lang, 'admEdit')}: ${who}`} onClose={onClose} escape={!busy}>
      <form onSubmit={(e) => void submit(e)} className="form">
        {user.displayName ? <p className="muted edit-mail">{user.email}</p> : null}
        <Select
          label={t(lang, 'admRole')}
          value={role}
          disabled={self || owner}
          hint={owner ? t(lang, 'admOwnerRow') : self ? t(lang, 'admSelfRow') : t(lang, role === 'org_admin' ? 'admRoleAdminHint' : 'admRoleMemberHint')}
          onChange={(e) => {
            setRole(e.target.value as Role);
            setConfirming(false);
          }}
        >
            <option value="member">{roleLabel(lang, 'member')}</option>
            <option value="org_admin">{roleLabel(lang, 'org_admin')}</option>
          </Select>
        {depts.length > 0 && <DeptSelect id="eu-dept" label={t(lang, 'admDepartment')} value={dept} onChange={setDept} depts={depts} />}
        {!changed && !self && !owner && <p className="muted edit-nothing" data-testid="edit-nothing">{t(lang, 'admEditNothing')}</p>}
        {confirming && <div className="warn" role="alert">{tf(lang, role === 'org_admin' ? 'admConfirmMakeAdmin' : 'admConfirmMakeMember', { name: who })}</div>}
        <ErrorBox text={err} />
        <div className="modal-actions">
          <Button type="button" onClick={onClose} disabled={busy}>{t(lang, 'cancel')}</Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!changed} data-testid="edit-save">
            {confirming ? t(lang, role === 'org_admin' ? 'admMakeAdminGo' : 'admMakeMemberGo') : t(lang, 'admSave')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function Users({ save = saveBlob }: { save?: (blob: Blob, filename: string) => void } = {}) {
  const { client, lang, report, me } = useAdmin();
  const isMe = (u: AdminUser) => Boolean(me) && u.email.toLowerCase() === me;
  const [state, setState] = useState<PagedState<AdminUser>>({ items: [], next: null });
  const [searchInput, setSearchInput] = useState('');
  const [filters, setFilters] = useState<UserListFilters>({});
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [depts, setDepts] = useState<Department[]>([]);
  const [flow, dispatch] = useReducer(createFlowReducer, undefined, (): CreateFlow => ({ phase: 'closed' }));
  // "Get started > Invite team" links to /admin?invite=1#users: open the invite dialog at once and drop the flag so a reload does not reopen it.
  const [inviting, setInviting] = useState(() => {
    // ?invite in the address, or the overview's "Invite a colleague" button (read once, then forgotten).
    const fromOverview = sessionStorage.getItem(OPEN_INVITE) === '1';
    sessionStorage.removeItem(OPEN_INVITE);
    return fromOverview || new URLSearchParams(location.search).has('invite');
  });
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
  const [erasing, setErasing] = useState<AdminUser | null>(null);
  // The organization owner (migration 037): protected from demotion, blocking and erasure; only they hand it over.
  const [ownerId, setOwnerId] = useState<string | null | undefined>(undefined);
  // Said by the server, so it holds even when the owner's row is not on the loaded page (undefined = an older server).
  const [youAreOwner, setYouAreOwner] = useState<boolean | undefined>(undefined);
  const [handing, setHanding] = useState<AdminUser | null>(null);
  const [handBusy, setHandBusy] = useState(false);
  const [handErr, setHandErr] = useState<string | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  // Bulk actions work on the ticked rows of the loaded pages.
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<null | { kind: 'disable' | 'enable' } | { kind: 'move'; dept: string }>(null);
  const [bulkDept, setBulkDept] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkErr, setBulkErr] = useState<string | null>(null);
  const reqId = useRef(0);

  const load = useCallback(
    async (f: UserListFilters, cursor: string | null) => {
      const id = ++reqId.current;
      setLoading(true);
      setErr(null);
      try {
        const page = await client.listUsers({ ...f, limit: PAGE, cursor });
        if (id !== reqId.current) return; // a newer search superseded this one
        setState((prev) => mergePage(prev, page, cursor !== null));
        if (page.ownerId !== undefined) setOwnerId(page.ownerId);
        if (page.youAreOwner !== undefined) setYouAreOwner(page.youAreOwner);
        if (cursor === null) setPicked(new Set());
      } catch (e) {
        if (id === reqId.current) setErr(t(lang, report(e)));
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    },
    [client, lang, report],
  );

  useEffect(() => {
    void load(filters, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, client]);

  useEffect(() => {
    client.listDepartments().then(setDepts).catch(() => setDepts([]));
  }, [client]);

  const setFilter = <K extends keyof UserListFilters>(k: K, v: UserListFilters[K] | '') =>
    setFilters((f) => {
      const next = { ...f };
      if (v === '' || v === undefined) delete next[k];
      else next[k] = v as UserListFilters[K];
      return next;
    });
  const filtered = Object.keys(filters).length > 0;

  const name = (u: AdminUser) => (isErased(u) ? t(lang, 'admPrivErased') : u.displayName || u.email);
  const replaceUser = (u: AdminUser) => setState((s) => ({ ...s, items: s.items.map((x) => (x.id === u.id ? u : x)) }));

  // Blocking someone asks first (it signs them out); unblocking only gives access back, so it happens at once.
  const confirmToggle = async (target: AdminUser | null = toggling) => {
    if (!target) return;
    const asked = target === toggling;
    setToggleBusy(true);
    setToggleErr(null);
    if (!asked) setErr(null);
    try {
      const u = await client.updateUser(target.id, { disabled: !target.disabled });
      replaceUser(u);
      setNotice(tf(lang, 'admUserUpdated', { name: name(u) }));
      setToggling(null);
    } catch (e) {
      const msg = t(lang, report(e, USER_CHANGE_ERRORS));
      if (asked) setToggleErr(msg);
      else setErr(msg);
    } finally {
      setToggleBusy(false);
    }
  };

  const exportData = async (u: AdminUser) => {
    setExportingId(u.id);
    setErr(null);
    setNotice('');
    try {
      const { blob, filename } = await client.exportUserData(u.id);
      save(blob, filename);
      setNotice(tf(lang, 'admPrivExportDone', { name: name(u) }));
    } catch (e) {
      setErr(t(lang, isForbidden(e) ? report(e) : privacyErrorKey(e)));
    } finally {
      setExportingId(null);
    }
  };

  // Rows a bulk action may touch: never yourself, never an erased account.
  const isOwner = (u: AdminUser) => ownerId !== undefined && ownerId !== null && u.id === ownerId;
  // Who may hand the organization over: its owner, or any admin while it has none (ownerId null; undefined = an older server).
  const mayHandOver = ownerId === null || (youAreOwner ?? state.items.some((u) => isOwner(u) && isMe(u)));
  const selectable = (u: AdminUser) => !isMe(u) && !isErased(u) && !isOwner(u);
  const handOver = async () => {
    if (!handing) return;
    setHandBusy(true);
    setHandErr(null);
    try {
      const r = await client.transferOwnership(handing.id);
      setOwnerId(r.ownerId);
      setYouAreOwner(r.youAreOwner);
      setNotice(tf(lang, 'admOwnerDone', { name: name(handing) }));
      setHanding(null);
    } catch (x) {
      setHandErr(t(lang, report(x)));
    } finally {
      setHandBusy(false);
    }
  };
  const pickedUsers = state.items.filter((u) => picked.has(u.id));
  const allPicked = state.items.some(selectable) && state.items.filter(selectable).every((u) => picked.has(u.id));
  const togglePick = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  // Unblocking only gives access back, so it runs at once; blocking and moving ask first.
  const runBulk = async (job: typeof bulk = bulk) => {
    if (!job) return;
    const asked = job === bulk;
    setBulkBusy(true);
    setBulkErr(null);
    let done = 0;
    let forbidden = false;
    const failed: string[] = [];
    for (const u of pickedUsers) {
      try {
        const patch = job.kind === 'move' ? { departmentId: job.dept || null } : { disabled: job.kind === 'disable' };
        replaceUser(await client.updateUser(u.id, patch));
        done++;
      } catch (e) {
        if (isForbidden(e)) {
          report(e);
          forbidden = true;
          break;
        }
        failed.push(u.email);
      }
    }
    setBulkBusy(false);
    // A 403 is reported by report() (it ends the admin session view): no "done" notice after it.
    if (forbidden) return;
    if (failed.length > 0) {
      const msg = tf(lang, 'admBulkPartial', { done, failed: failed.join(', ') });
      if (asked) setBulkErr(msg);
      else setErr(msg);
      return;
    }
    setNotice(tf(lang, 'admBulkDone', { n: done }));
    setPicked(new Set());
    setBulk(null);
  };

  return (
    <section aria-labelledby="sec-users">
      <div className="sec-head">
        <h2 id="sec-users" className="sec-title">{t(lang, 'admUsers')}</h2>
        {/* One way in, two kinds (owner request 2026-12-17): an e-mail invitation, or an account with a one-time password. */}
        <Menu
          align="end"
          items={[
            { id: 'invite', label: t(lang, 'admAddInvite'), icon: <IconMail size={16} />, testId: 'invite-open', onSelect: () => setInviting(true) },
            { id: 'password', label: t(lang, 'admAddPassword'), icon: <IconKey size={16} />, testId: 'create-user-open', onSelect: () => dispatch({ type: 'open' }) },
          ]}
          trigger={(p) => (
            <Button {...p} variant="primary" icon={<IconPlus size={16} />} iconEnd={<IconChevronDown size={16} />} data-testid="add-user">
              {t(lang, 'admAddUser')}
            </Button>
          )}
        />
      </div>
      <div className="users-bar" data-testid="user-filters">
        <form
          role="search"
          className="row grow"
          onSubmit={(e) => {
            e.preventDefault();
            const q = searchInput.trim();
            if (q === (filters.search ?? '')) void load(filters, null);
            else setFilter('search', q);
          }}
        >
          <input
            type="search"
            aria-label={t(lang, 'admSearch')}
            placeholder={t(lang, 'admSearchPh')}
            maxLength={100}
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
              // Clearing the box (or its × button) shows everyone again without another press of Search.
              if (e.target.value.trim() === '' && filters.search) setFilter('search', '');
            }}
          />
          <Button type="submit">{t(lang, 'admSearch')}</Button>
        </form>
        <Select label={t(lang, 'admRole')} value={filters.role ?? ''} onChange={(e) => setFilter('role', e.target.value as Role | '')} data-testid="filter-role">
          <option value="">{t(lang, 'admAll')}</option>
          <option value="org_admin">{roleLabel(lang, 'org_admin')}</option>
          <option value="member">{roleLabel(lang, 'member')}</option>
        </Select>
        <Select label={t(lang, 'admStatus')} value={filters.status ?? ''} onChange={(e) => setFilter('status', e.target.value as 'active' | 'disabled' | '')} data-testid="filter-status">
          <option value="">{t(lang, 'admAll')}</option>
          <option value="active">{t(lang, 'admActive')}</option>
          <option value="disabled">{t(lang, 'admDisabled')}</option>
        </Select>
        {depts.length > 0 && (
          <Select label={t(lang, 'admDepartment')} value={filters.department ?? ''} onChange={(e) => setFilter('department', e.target.value)} data-testid="filter-dept">
            <option value="">{t(lang, 'admAll')}</option>
            <option value="none">{t(lang, 'admNoDepartment')}</option>
            {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
        )}
        {filtered && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setSearchInput('');
              setFilters({});
            }}
            data-testid="filter-clear"
          >
            {t(lang, 'admReset')}
          </Button>
        )}
      </div>
      <Status text={notice} />
      <ErrorBox text={err} />
      <PendingInvitations refreshKey={invitesVersion} />

      {pickedUsers.length > 0 && (
        <div className="bulk-bar" role="region" aria-label={t(lang, 'admBulkLabel')} data-testid="bulk-bar">
          <span>{tf(lang, 'admBulkPicked', { n: pickedUsers.length })}</span>
          <Button size="sm" onClick={() => { setBulkErr(null); setBulk({ kind: 'disable' }); }} variant="danger-ghost" data-testid="bulk-disable">{t(lang, 'admDisable')}</Button>
          <Button size="sm" onClick={() => { setErr(null); void runBulk({ kind: 'enable' }); }} loading={bulkBusy && !bulk} data-testid="bulk-enable">{t(lang, 'admEnable')}</Button>
          {depts.length > 0 && <Button size="sm" onClick={() => { setBulkErr(null); setBulkDept(''); setBulk({ kind: 'move', dept: '' }); }} data-testid="bulk-move">{t(lang, 'admBulkMove')}</Button>}
          <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>{t(lang, 'admBulkClear')}</Button>
        </div>
      )}

      <TableWrap label={t(lang, 'admTableScroll')}>
        <table className="data data--cards">
          <thead>
            <tr>
              <th scope="col" className="pick">
                <Checkbox
                  label={<span className="as-sr">{t(lang, 'admPickAll')}</span>}
                  checked={allPicked}
                  indeterminate={!allPicked && pickedUsers.length > 0}
                  onChange={() => setPicked(allPicked ? new Set() : new Set(state.items.filter(selectable).map((u) => u.id)))}
                  data-testid="pick-all"
                />
              </th>
              <th scope="col">{t(lang, 'admPerson')}</th>
              <th scope="col">{t(lang, 'admRole')}</th>
              {depts.length > 0 && <th scope="col">{t(lang, 'admDepartment')}</th>}
              <th scope="col">{t(lang, 'admStatus')}</th>
              <th scope="col">{t(lang, 'admLastActive')}</th>
              <th scope="col">{t(lang, 'admActions')}</th>
            </tr>
          </thead>
          <tbody>
            {state.items.map((u) => (
              <tr key={u.id} className={u.disabled ? 'is-disabled' : undefined}>
                <td className="pick">
                  {selectable(u) && (
                    <Checkbox label={<span className="as-sr">{tf(lang, 'admPickOne', { name: u.email })}</span>} checked={picked.has(u.id)} onChange={() => togglePick(u.id)} />
                  )}
                </td>
                <td data-label={t(lang, 'admPerson')}>
                  {/* Name and e-mail in one cell: the table fits a laptop screen without sideways scrolling. */}
                  <span className="who-cell">
                    <Avatar name={name(u)} id={u.id} size={32} decorative />
                    <span className="who-cell__text">
                      <span className="who-cell__name">{name(u)}</span>
                      {u.displayName && !isErased(u) ? <span className="who-cell__mail">{u.email}</span> : null}
                    </span>
                  </span>
                </td>
                <td data-label={t(lang, 'admRole')}>
                  <Badge tone={u.role === 'org_admin' ? 'gold' : 'neutral'}>{isOwner(u) ? t(lang, 'admRoleOwner') : roleLabel(lang, u.role)}</Badge>
                </td>
                {depts.length > 0 && <td data-label={t(lang, 'admDepartment')}>{u.department?.name ?? <span className="muted">{t(lang, 'admNoDepartment')}</span>}</td>}
                <td data-label={t(lang, 'admStatus')}>
                  {isErased(u) ? (
                    <Badge tone="neutral">{t(lang, 'admPrivErased')}</Badge>
                  ) : (
                    <Badge tone={u.disabled ? 'neutral' : 'success'} dot>{u.disabled ? t(lang, 'admDisabled') : t(lang, 'admActive')}</Badge>
                  )}
                </td>
                <td data-label={t(lang, 'admLastActive')}>
                  {u.lastActiveAt ? <time dateTime={u.lastActiveAt}>{formatTimestamp(u.lastActiveAt, lang)}</time> : <span className="muted">{t(lang, 'admNever')}</span>}
                </td>
                <td className="actions">
                  {/* One visible button for the everyday job; the rare and risky ones wait in the "more" menu. */}
                  {!isErased(u) && (
                    <>
                      <Button size="sm" onClick={() => setEditing(u)} aria-label={`${t(lang, 'admEdit')}: ${u.email}`}>{t(lang, 'admEdit')}</Button>
                      <Menu
                        align="end"
                        items={[
                          ...(isMe(u) || isOwner(u) ? [] : [{ id: 'toggle', label: t(lang, u.disabled ? 'admEnable' : 'admDisable'), icon: u.disabled ? <IconUnlock size={16} /> : <IconLock size={16} />, tone: u.disabled ? undefined : ('danger' as const), testId: 'user-toggle', onSelect: () => { setToggleErr(null); if (u.disabled) void confirmToggle(u); else setToggling(u); } }]),
                          { id: 'export', label: t(lang, 'admPrivExport'), icon: <IconDownload size={16} />, disabled: exportingId === u.id, testId: 'user-export', onSelect: () => void exportData(u) },
                          ...(mayHandOver && !isOwner(u) && u.role === 'org_admin' && !u.disabled
                            ? [{ id: 'owner', label: t(lang, 'admOwnerGive'), icon: <IconKey size={16} />, separatorBefore: true, testId: 'user-owner', onSelect: () => { setHandErr(null); setHanding(u); } }]
                            : []),
                          ...(isMe(u) || isOwner(u) ? [] : [{ id: 'erase', label: t(lang, 'admPrivErase'), icon: <IconTrash size={16} />, tone: 'danger' as const, separatorBefore: true, testId: 'user-erase', onSelect: () => setErasing(u) }]),
                        ]}
                        trigger={(p) => <IconButton {...p} label={tf(lang, 'admMoreFor', { name: u.displayName || u.email })} icon={<IconMore />} data-testid="user-more" />}
                      />
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      {loading && <p className="muted" role="status">{t(lang, 'admLoading')}</p>}
      {!loading && !err && state.items.length === 0 && <p className="muted">{t(lang, filtered ? 'admNoMatches' : 'admNoItems')}</p>}
      {state.next && !loading && <Button onClick={() => void load(filters, state.next)}>{t(lang, 'admLoadMore')}</Button>}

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
          owner={isOwner(editing)}
          onClose={() => setEditing(null)}
          onSaved={(u) => {
            replaceUser(u);
            setNotice(tf(lang, 'admUserUpdated', { name: name(u) }));
            setEditing(null);
          }}
        />
      )}
      {handing && (
        <ConfirmDialog
          title={t(lang, 'admOwnerGive')}
          message={tf(lang, ownerId ? 'admOwnerConfirm' : 'admOwnerConfirmFirst', { name: name(handing) })}
          confirmLabel={t(lang, 'admOwnerGo')}
          busy={handBusy}
          error={handErr}
          onConfirm={() => void handOver()}
          onCancel={() => setHanding(null)}
        />
      )}
      {toggling && (
        <ConfirmDialog
          title={t(lang, 'admDisable')}
          message={tf(lang, 'admConfirmDisable', { name: toggling.email })}
          confirmLabel={t(lang, 'admDisable')}
          danger
          busy={toggleBusy}
          error={toggleErr}
          onConfirm={() => void confirmToggle()}
          onCancel={() => setToggling(null)}
        />
      )}
      {erasing && (
        <EraseDialog
          user={erasing}
          onClose={() => setErasing(null)}
          onDone={() => {
            const done = erasing;
            replaceUser({ ...done, email: ERASED_EMAIL, displayName: '', disabled: true, role: 'member', department: null });
            setNotice(tf(lang, 'admPrivEraseDone', { name: name(done) }));
            setErasing(null);
          }}
        />
      )}
      {bulk && bulk.kind === 'disable' && (
        <ConfirmDialog
          title={t(lang, 'admDisable')}
          message={tf(lang, 'admBulkConfirmDisable', { n: pickedUsers.length })}
          confirmLabel={tf(lang, 'admBulkDisableGo', { n: pickedUsers.length })}
          danger
          busy={bulkBusy}
          error={bulkErr}
          onConfirm={() => void runBulk()}
          onCancel={() => setBulk(null)}
        />
      )}
      {bulk && bulk.kind === 'move' && (
        <Modal title={t(lang, 'admBulkMove')} onClose={() => setBulk(null)} escape={!bulkBusy}>
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              void runBulk();
            }}
          >
            <p>{tf(lang, 'admBulkPicked', { n: pickedUsers.length })}</p>
            <DeptSelect
              id="bulk-dept"
              label={t(lang, 'admDepartment')}
              value={bulkDept}
              onChange={(v) => {
                setBulkDept(v);
                setBulk({ kind: 'move', dept: v });
              }}
              depts={depts}
            />
            <ErrorBox text={bulkErr} />
            <div className="modal-actions">
              <Button type="button" onClick={() => setBulk(null)} disabled={bulkBusy}>{t(lang, 'cancel')}</Button>
              <Button type="submit" variant="primary" loading={bulkBusy} data-testid="bulk-move-go">{t(lang, 'admBulkMoveGo')}</Button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}
