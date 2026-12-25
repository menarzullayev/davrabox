import { PageHead } from '../pages/PageHead';
import { Panel } from '../attendance/Board';
import { EmptyState, IconPlus, LoadingState, Button, TextField, IconTrash } from '../ui';
import { RowMenu } from '../attendance/RowMenu';
import { useCallback, useEffect, useState } from 'react';
import { t } from '../i18n';
import { hrPath } from '../routes';
import { navigate } from '../shell/nav';
import type { Department } from './client';
import { ConfirmDialog, ErrorBox, Modal, Status, TableWrap, tf, useAdmin } from './ui';

/** The name of a new department (`dept` is null) or of one that exists. */
function NameDialog({ dept, onClose, onSaved }: { dept: Department | null; onClose: () => void; onSaved: (d: Department) => void }) {
  const { client, lang, report } = useAdmin();
  const [name, setName] = useState(dept?.name ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n || n === dept?.name) {
      onClose();
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      onSaved(await (dept ? client.renameDepartment(dept.id, n) : client.createDepartment(n)));
    } catch (x) {
      setErr(t(lang, report(x, { conflict: 'admErrConflict' })));
      setBusy(false);
    }
  };
  return (
    <Modal title={dept ? `${t(lang, 'admDeptRename')}: ${dept.name}` : t(lang, 'admDeptCreate')} onClose={onClose} escape={!busy}>
      <form onSubmit={(e) => void submit(e)} className="form">
        <TextField label={t(lang, 'admDeptName')} required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        <ErrorBox text={err} />
        <div className="modal-actions">
          <Button type="button" onClick={onClose} disabled={busy}>{t(lang, 'cancel')}</Button>
          <Button type="submit" variant="primary" loading={busy} data-testid="dept-save">{t(lang, dept ? 'admSave' : 'attAdd')}</Button>
        </div>
      </form>
    </Modal>
  );
}

export function Departments() {
  const { client, lang, report } = useAdmin();
  const [items, setItems] = useState<Department[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<Department | null>(null);
  const [deleting, setDeleting] = useState<Department | null>(null);
  const [delBusy, setDelBusy] = useState(false);
  const [delErr, setDelErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setErr(null);
    try {
      setItems(await client.listDepartments());
    } catch (e) {
      setErr(t(lang, report(e)));
    }
  }, [client, lang, report]);
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  const confirmDelete = async () => {
    if (!deleting) return;
    setDelBusy(true);
    setDelErr(null);
    try {
      await client.deleteDepartment(deleting.id);
      setItems((s) => (s ?? []).filter((d) => d.id !== deleting.id));
      setNotice(tf(lang, 'admDeptDeleted', { name: deleting.name }));
      setDeleting(null);
    } catch (x) {
      setDelErr(t(lang, report(x, { conflict: 'admErrDeptHasUsers' })));
    } finally {
      setDelBusy(false);
    }
  };

  return (
    <section aria-labelledby="sec-depts" className="adm-stack">
      <PageHead title={t(lang, 'admDepartments')} titleId="sec-depts" actions={<Button variant="primary" icon={<IconPlus size={18} />} onClick={() => setAdding(true)} data-testid="dept-add">{t(lang, 'admDeptCreate')}</Button>} />
      <Status text={notice} />
      <ErrorBox text={err} />
      <Panel title={t(lang, 'admDepartments')} count={items?.length}>
      {items === null && !err && <LoadingState label={t(lang, 'admLoading')} />}
      {items !== null && items.length === 0 && <EmptyState compact title={t(lang, 'admNoItems')} />}
      {items !== null && items.length > 0 && (
        <TableWrap label={t(lang, 'admTableScroll')}>
          <table className="data board-table">
            <thead>
              <tr>
                <th scope="col">{t(lang, 'admDeptName')}</th>
                <th scope="col">{t(lang, 'admDeptUsers')}</th>
                <th scope="col" className="board-acts">{t(lang, 'admActions')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((d) => (
                <tr key={d.id}>
                  <th scope="row">{d.name}</th>
                  <td data-label={t(lang, 'admDeptUsers')}>{d.userCount}</td>
                  <td className="board-acts board-acts--row">
                    <Button size="sm" onClick={() => setRenaming(d)} aria-label={`${t(lang, 'admDeptRename')}: ${d.name}`}>{t(lang, 'admDeptRename')}</Button>
                    <RowMenu lang={lang} name={d.name} items={[{ id: 'delete', label: t(lang, 'admDeptDelete'), icon: <IconTrash size={16} />, tone: 'danger', testId: 'dept-delete', onSelect: () => { setDelErr(null); setDeleting(d); } }]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      </Panel>
      {adding && (
        <NameDialog
          dept={null}
          onClose={() => setAdding(false)}
          onSaved={(d) => {
            setItems((s) => [...(s ?? []), d]);
            setNotice(tf(lang, 'admDeptCreated', { name: d.name }));
            setAdding(false);
          }}
        />
      )}
      {renaming && (
        <NameDialog
          dept={renaming}
          onClose={() => setRenaming(null)}
          onSaved={(d) => {
            setItems((s) => (s ?? []).map((x) => (x.id === d.id ? d : x)));
            setNotice(tf(lang, 'admDeptRenamed', { name: d.name }));
            setRenaming(null);
          }}
        />
      )}
      {deleting && deleting.userCount > 0 && (
        <Modal title={t(lang, 'admDeptDelete')} onClose={() => setDeleting(null)}>
          <p data-testid="dept-not-empty">{tf(lang, 'admDeptNotEmpty', { name: deleting.name, n: deleting.userCount })}</p>
          <div className="modal-actions">
            <Button type="button" onClick={() => setDeleting(null)}>{t(lang, 'admIntClose')}</Button>
            <Button
              type="button"
              variant="primary"
              onClick={() => {
                setDeleting(null);
                navigate(hrPath('people'));
              }}
            >
              {t(lang, 'admDeptOpenUsers')}
            </Button>
          </div>
        </Modal>
      )}
      {deleting && deleting.userCount === 0 && (
        <ConfirmDialog
          title={t(lang, 'admDeptDelete')}
          message={tf(lang, 'admDeptConfirmDelete', { name: deleting.name })}
          confirmLabel={t(lang, 'admDeptDelete')}
          danger
          busy={delBusy}
          error={delErr}
          onConfirm={() => void confirmDelete()}
          onCancel={() => setDeleting(null)}
        />
      )}
    </section>
  );
}
