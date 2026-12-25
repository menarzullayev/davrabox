import { useEffect, useMemo, useState } from 'react';
import { freshToken } from '../auth';
import { t, type Lang } from '../i18n';
import { PageHead } from '../pages/PageHead';
import { Alert, Badge, Button, Checkbox, Dialog, EmptyState, IconFile, IconSettings, LoadingState, Select, TextField } from '../ui';
import { Panel } from './Board';
import { createFilesClient, DOC_KINDS, type DocKind, type FilesClient, type HrSettings } from './filesApi';
import { FILE_FILTER, fileRows, type FileFilter, type FileRow } from './files-state';
import { day, fill, Loading, useLoad } from './HrViews';
import { docKind, ft, type FilesKey } from './i18n-files';
import { PersonFile, type PersonTab } from './PersonFile';
import { norm, PAGE } from './TodayPeople';
import { zoneToday } from './useShowToday';
import './people-files.css';

const FILTERS: Array<{ id: FileFilter; label: FilesKey; tone?: string }> = [
  { id: 'all', label: 'all', tone: 'accent' },
  { id: 'complete', label: 'complete', tone: 'success' },
  { id: 'missing', label: 'missing', tone: 'warning' },
  { id: 'expiring', label: 'expiring', tone: 'danger' },
];
const NONE = '-';

/** "Xodim hujjatlari": everybody's papers at a glance, and one employee's file when the address names them. */
export function PeopleFiles({ lang, person, tab, onOpen, client: injected }: { lang: Lang; person: string; tab: string; onOpen: (person: string, tab?: string, replace?: boolean) => void; client?: FilesClient }) {
  const client = useMemo(() => injected ?? createFilesClient(freshToken), [injected]);
  // Kept while a file is open: Back returns to the same list.
  const [view, setView] = useState<ListView>({ q: '', department: '', people: 'active', filter: FILTERS.find((f) => f.id === tab)?.id ?? 'all' });
  if (person) return <PersonFile key={person} client={client} lang={lang} id={person} tab={tab} onTab={(x: PersonTab) => onOpen(person, x === 'documents' ? '' : x, true)} onBack={() => onOpen('')} />;
  return <FilesList client={client} lang={lang} view={view} setView={setView} onOpen={onOpen} choose={tab === 'required'} />;
}

interface ListView {
  q: string;
  /** A department's name, NONE for people without one, '' for all. */
  department: string;
  people: 'active' | 'left' | 'all';
  filter: FileFilter;
}

function FilesList({ client, lang, view, setView, onOpen, choose }: { client: FilesClient; lang: Lang; view: ListView; setView: (v: ListView) => void; onOpen: (id: string) => void; /** The address asks for the list of required documents (from the settings page). */ choose: boolean }) {
  const list = useLoad(() => client.people(), [client]);
  const [max, setMax] = useState(PAGE);
  const [choosing, setChoosing] = useState(choose);
  const set = (p: Partial<ListView>) => setView({ ...view, ...p });
  useEffect(() => setMax(PAGE), [view]);
  const rows = useMemo(() => fileRows(list.data?.items ?? [], list.data?.requiredDocs ?? [], zoneToday()), [list.data]);
  const departments = [...new Set(rows.map((r) => r.department).filter((d): d is string => Boolean(d)))].sort((a, b) => a.localeCompare(b));
  const anyLeft = rows.some((r) => !r.active);
  const needle = norm(view.q.trim());
  // The numbers count what the search and the pickers leave: each one is exactly the rows it shows.
  const found = rows.filter(
    (r) =>
      (!view.department || (view.department === NONE ? !r.department : r.department === view.department)) &&
      (view.people === 'all' || r.active === (view.people === 'active')) &&
      (!needle || norm(`${r.name} ${r.department ?? ''} ${r.position ?? ''}`).includes(needle)),
  );
  const shown = found.filter(FILE_FILTER[view.filter]);
  return (
    <section aria-labelledby="hr-files" className="adm-stack hr-view">
      <PageHead
        title={t(lang, 'hrTabFiles')}
        titleId="hr-files"
        lead={ft(lang, 'lead')}
        actions={<Button variant="secondary" icon={<IconSettings size={18} />} onClick={() => setChoosing(true)} data-testid="files-required">{ft(lang, 'required')}</Button>}
      />
      <Loading lang={lang} failed={list.failed} ready={list.data !== null} retry={list.load} />
      {list.data ? (
        rows.length === 0 ? (
          <div className="board"><EmptyState compact title={ft(lang, 'nobody')} description={ft(lang, 'nobodyHint')} /></div>
        ) : (
          <>
            <div className="day-tiles ef-tiles" role="group" aria-label={ft(lang, 'filter')}>
              {FILTERS.map((f) => {
                const n = found.filter(FILE_FILTER[f.id]).length;
                return (
                  <Button key={f.id} variant="secondary" className="day-tile" aria-pressed={view.filter === f.id} data-tone={n > 0 ? f.tone : undefined} data-testid={`files-${f.id}`} onClick={() => set({ filter: f.id })}>
                    <span>{ft(lang, f.label)}</span> <strong>{n}</strong>
                  </Button>
                );
              })}
            </div>
            <Panel
              title={ft(lang, 'employees')}
              icon={<IconFile size={20} />}
              count={shown.length}
              tools={
                <>
                  {departments.length ? (
                    <Select label={t(lang, 'hrDepartment')} value={view.department} onChange={(e) => set({ department: e.target.value })} data-testid="files-department">
                      <option value="">{ft(lang, 'allDepartments')}</option>
                      {departments.map((d) => <option key={d} value={d}>{d}</option>)}
                      {rows.some((r) => !r.department) ? <option value={NONE}>{t(lang, 'hrNoDepartment')}</option> : null}
                    </Select>
                  ) : null}
                  {anyLeft ? (
                    <Select label={ft(lang, 'people')} value={view.people} onChange={(e) => set({ people: e.target.value as ListView['people'] })} data-testid="files-people">
                      <option value="active">{ft(lang, 'peopleActive')}</option>
                      <option value="left">{ft(lang, 'peopleLeft')}</option>
                      <option value="all">{ft(lang, 'peopleAll')}</option>
                    </Select>
                  ) : null}
                  <TextField type="search" label={ft(lang, 'search')} placeholder={ft(lang, 'search')} value={view.q} onChange={(e) => set({ q: e.target.value })} autoComplete="off" />
                </>
              }
            >
              {shown.length === 0 ? (
                <div role="status"><EmptyState compact title={ft(lang, 'noMatch')} /></div>
              ) : (
                <div className="hr-scroll">
                  <table className="data board-table">
                    <thead>
                      <tr>
                        <th scope="col" className="board-table__n">#</th>
                        <th scope="col">{t(lang, 'hrRecEmployee')}</th>
                        <th scope="col">{t(lang, 'hrDepartment')}</th>
                        <th scope="col">{ft(lang, 'position')}</th>
                        <th scope="col">{ft(lang, 'state')}</th>
                        <th scope="col">{ft(lang, 'nearest')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.slice(0, max).map((r, i) => <Row key={r.employeeId} r={r} n={i + 1} lang={lang} onOpen={() => onOpen(r.employeeId)} />)}
                    </tbody>
                  </table>
                </div>
              )}
              {shown.length > max ? (
                <div className="board__more">
                  <span className="muted">{fill(t(lang, 'hrShown'), { m: max, n: shown.length })}</span>
                  <Button size="sm" variant="secondary" onClick={() => setMax((n) => n + PAGE)}>{t(lang, 'hrRecMore')}</Button>
                </div>
              ) : null}
            </Panel>
          </>
        )
      ) : null}
      {choosing ? (
        <RequiredDocs
          client={client}
          lang={lang}
          onClose={() => setChoosing(false)}
          onSaved={() => {
            setChoosing(false);
            void list.load();
          }}
        />
      ) : null}
    </section>
  );
}

function Row({ r, n, lang, onOpen }: { r: FileRow; n: number; lang: Lang; onOpen: () => void }) {
  const due = r.dues[0];
  return (
    <tr data-testid="files-row">
      <td className="board-table__n">{n}</td>
      <th scope="row">
        <Button variant="ghost" className="board-link" onClick={onOpen} data-testid="files-open">{r.name}</Button>
        {r.active ? null : <> <Badge>{ft(lang, 'left')}</Badge></>}
      </th>
      <td data-label={t(lang, 'hrDepartment')}>{r.department ?? t(lang, 'hrNoDepartment')}</td>
      <td data-label={ft(lang, 'position')}>{r.position || '–'}</td>
      <td className="board-wide" data-label={ft(lang, 'state')}>
        <span className="ef-badges">
          {r.missing.map((k) => <Badge key={k} tone="warning">{fill(ft(lang, 'no'), { doc: docKind(lang, k) })}</Badge>)}
          {r.complete ? <Badge tone="success" dot>{ft(lang, 'completeOne')}</Badge> : null}
          {r.dues.filter((d) => d.state === 'expired').map((d, i) => <Badge key={`${d.kind}${i}`} tone="danger">{fill(ft(lang, 'expiredDoc'), { doc: docKind(lang, d.kind) })}</Badge>)}
          {r.hasDetails ? null : <span className="muted">{ft(lang, 'noDetails')}</span>}
        </span>
      </td>
      <td data-label={ft(lang, 'nearest')} data-tone={due?.state === 'expired' ? 'danger' : due?.state === 'soon' ? 'warning' : undefined}>
        {due ? <span>{day(due.date, lang)}<span className="ef-sub">{docKind(lang, due.kind)}</span></span> : '–'}
      </td>
    </tr>
  );
}

/** Which documents everybody has to hand in: a part of the organisation's settings, the rest of which goes back as it came. */
function RequiredDocs({ client, lang, onClose, onSaved }: { client: FilesClient; lang: Lang; onClose: () => void; onSaved: () => void }) {
  const s = useLoad<HrSettings>(() => client.settings(), [client]);
  const [picked, setPicked] = useState<DocKind[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const now = picked ?? s.data?.requiredDocs ?? [];
  const save = async () => {
    if (!s.data) return;
    setBusy(true);
    setFailed(false);
    try {
      // Read once more: the same settings hold the letterhead of orders, which somebody may have changed meanwhile.
      await client.saveSettings({ ...(await client.settings()), requiredDocs: now });
      onSaved();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      dismissible={!busy}
      title={ft(lang, 'required')}
      closeLabel={t(lang, 'uiClose')}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>{ft(lang, 'cancel')}</Button>
          <Button variant="primary" loading={busy} disabled={!s.data} onClick={() => void save()} data-testid="required-save">{ft(lang, 'save')}</Button>
        </>
      }
    >
      <div className="form">
        <p className="muted ef-note">{ft(lang, 'requiredHint')}</p>
        <Alert tone="info">{ft(lang, 'requiredLaw')}</Alert>
        {s.data ? (
          DOC_KINDS.filter((k) => k !== 'signedOrder' && k !== 'other').map((k) => (
            <Checkbox key={k} label={docKind(lang, k)} hint={k === 'medical086' ? ft(lang, 'note086') : undefined} checked={now.includes(k)} disabled={busy} onChange={(e) => setPicked(e.target.checked ? [...now, k] : now.filter((x) => x !== k))} data-testid={`required-${k}`} />
          ))
        ) : s.failed ? (
          <Loading lang={lang} failed ready={false} retry={s.load} />
        ) : (
          <LoadingState label={t(lang, 'hrLoading')} />
        )}
        {failed ? <Alert tone="danger">{ft(lang, 'errSave')}</Alert> : null}
      </div>
    </Dialog>
  );
}
