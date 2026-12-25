import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { t, type Key, type Lang } from '../i18n';
import { Alert, Badge, Button, ConfirmDialog, DateTimePicker, Dialog, EmptyState, IconButton, IconCalendar, IconChevronLeft, IconChevronRight, IconClock, IconPlus, IconRefresh, IconSettings, IconTrash, Select, TextField } from '../ui';
import { Panel } from './Board';
import type { HolidayKind, HrClient, ShiftSettings, ShiftType } from './hrApi';
import { day, fill, Loading, useLoad } from './HrViews';
import { RowMenu } from './RowMenu';
import { SaveBar } from '../settings/SaveBar';
import './roster.css';

// Shift settings (administrators). Every list is a table in a panel: "Add" stands in the panel's head, a row's own buttons at
// its end, and both open the same dialog.

export const HOLIDAY: Record<HolidayKind, Key> = { holiday: 'roKindHoliday', transferred_day_off: 'roKindTransferred', working_day: 'roKindWorking' };
/** The fixed public holidays the server adds are stored in Uzbek; everybody reads them in their own language. */
const PUBLIC: Record<string, Key> = { [t('uz', 'roHol0101')]: 'roHol0101', [t('uz', 'roHol0308')]: 'roHol0308', [t('uz', 'roHol0321')]: 'roHol0321', [t('uz', 'roHol0509')]: 'roHol0509', [t('uz', 'roHol0901')]: 'roHol0901', [t('uz', 'roHol1001')]: 'roHol1001', [t('uz', 'roHol1208')]: 'roHol1208' };
const holidayName = (name: string, lang: Lang) => (PUBLIC[name] ? t(lang, PUBLIC[name]!) : name);
const num = (v: string) => (v === '' ? NaN : Number(v));

/** Says what it adds; `main` is the page's one green button. */
function AddButton({ lang, label, main, onClick, testId }: { lang: Lang; label: Key; main?: boolean; onClick: () => void; testId: string }) {
  return <Button size="sm" variant={main ? 'primary' : 'secondary'} icon={<IconPlus size={16} />} onClick={onClick} data-testid={testId}>{t(lang, label)}</Button>;
}

interface Row {
  id: string;
  name: string;
}

/** A list of things with the same life: loaded, added and edited in a dialog, deleted after a question. */
function useEditor<T extends Row>(load: () => Promise<{ items: T[] }>, deps: unknown[], api: { save: (f: T, isNew: boolean) => Promise<unknown>; remove: (id: string) => Promise<unknown> }) {
  const list = useLoad(load, deps);
  const [form, setForm] = useState<T | null>(null);
  const [doomed, setDoomed] = useState<Row | null>(null);
  const [failed, setFailed] = useState<'form' | 'list' | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (where: 'form' | 'list', fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      setFailed(null);
      setForm(null);
    } catch {
      setFailed(where);
    } finally {
      setBusy(false);
    }
    await list.load();
  };
  return {
    list,
    form,
    failed,
    busy,
    doomed,
    setDoomed,
    edit: (f: T | null) => {
      setFailed(null);
      setForm(f);
    },
    change: (p: Partial<T>) => setForm((f) => (f ? { ...f, ...p } : f)),
    submit: (e: FormEvent) => {
      e.preventDefault();
      if (form && !busy) void run('form', () => api.save(form, form.id === ''));
    },
    remove: () => {
      const id = doomed?.id;
      setDoomed(null);
      if (id) void run('list', () => api.remove(id));
    },
  };
}
type Editor<T extends Row> = ReturnType<typeof useEditor<T>>;

function EditorDialogs<T extends Row>({ ed, lang, title, testId, ready, children }: { ed: Editor<T>; lang: Lang; title: string; testId: string; ready: boolean; children: ReactNode }) {
  const isNew = ed.form?.id === '';
  return (
    <>
      <Dialog
        open={ed.form !== null}
        onClose={() => ed.edit(null)}
        title={isNew ? title : `${t(lang, 'roEdit')}: ${title}`}
        closeLabel={t(lang, 'roClose')}
        footer={
          <>
            <Button variant="secondary" onClick={() => ed.edit(null)} data-testid={`${testId}-cancel`}>{t(lang, 'roCancel')}</Button>
            <Button type="submit" form={`${testId}-f`} variant="primary" loading={ed.busy} disabled={!ready} data-testid={`${testId}-save`}>{t(lang, isNew ? 'attAdd' : 'roSave')}</Button>
          </>
        }
      >
        {ed.form && (
          <form id={`${testId}-f`} onSubmit={ed.submit} className="form ro-dialog" data-testid={`${testId}-form`}>
            {children}
            {ed.failed === 'form' && <Alert tone="danger">{t(lang, 'roSetupFailed')}</Alert>}
          </form>
        )}
      </Dialog>
      <ConfirmDialog
        open={ed.doomed !== null}
        onCancel={() => ed.setDoomed(null)}
        onConfirm={ed.remove}
        title={t(lang, 'roDeleteTitle')}
        message={ed.doomed ? fill(t(lang, 'roDeleteConfirm'), { name: ed.doomed.name }) : ''}
        confirmLabel={t(lang, 'roDelete')}
        cancelLabel={t(lang, 'roCancel')}
        closeLabel={t(lang, 'roClose')}
        danger
        confirmTestId="confirm-delete"
      />
    </>
  );
}

function RowActions<T extends Row>({ ed, lang, row, name = row.name }: { ed: Editor<T>; lang: Lang; row: T; name?: string }) {
  return (
    <td className="board-acts board-acts--row">
      <Button variant="secondary" size="sm" onClick={() => ed.edit(row)}>{t(lang, 'roEdit')}<span className="dx-sr-only">{`: ${name}`}</span></Button>
      <RowMenu lang={lang} name={name} items={[{ id: 'delete', label: t(lang, 'roDelete'), icon: <IconTrash size={16} />, tone: 'danger', testId: 'row-delete', onSelect: () => ed.setDoomed({ id: row.id, name }) }]} />
    </td>
  );
}

function EditorTable<T extends Row>({ ed, lang, cols, empty, row }: { ed: Editor<T>; lang: Lang; cols: Key[]; empty: string; row: (x: T) => ReactNode }) {
  const items = ed.list.data?.items;
  return (
    <>
      {(!items || ed.list.failed) && <div className="board__body"><Loading lang={lang} failed={ed.list.failed} ready={items !== undefined} retry={ed.list.load} /></div>}
      {ed.failed === 'list' && <div className="board__body"><Alert tone="danger">{t(lang, 'roSetupFailed')}</Alert></div>}
      {items?.length === 0 && <EmptyState compact as="h3" title={empty} />}
      {items && items.length > 0 && (
        <div className="hr-scroll">
          <table className="data board-table">
            <thead>
              <tr>
                {cols.map((c) => <th key={c} scope="col">{t(lang, c)}</th>)}
                <th scope="col" className="board-acts">{t(lang, 'admActions')}</th>
              </tr>
            </thead>
            <tbody>{items.map(row)}</tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Windows({ client, lang }: { client: HrClient; lang: Lang }) {
  const s = useLoad(() => client.shiftSettings(), [client]);
  const [v, setV] = useState<ShiftSettings | null>(null);
  const [base, setBase] = useState<ShiftSettings | null>(null); // as stored
  const [res, setRes] = useState<'ok' | 'failed' | null>(null);
  useEffect(() => {
    if (s.data) {
      setV(s.data);
      setBase(s.data);
    }
  }, [s.data]);
  const dirty = v !== null && base !== null && (Object.keys(v) as Array<keyof ShiftSettings>).some((k) => !Object.is(v[k], base[k]));
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!v) return;
    try {
      await client.putShiftSettings(v);
      setBase(v);
      setRes('ok');
    } catch {
      setRes('failed');
    }
  }
  return (
    <Panel title={t(lang, 'roSettings')} icon={<IconSettings size={20} />}>
      <div className="board__body">
        <Loading lang={lang} failed={s.failed} ready={v !== null} retry={s.load} />
        {v && (
          <form onSubmit={(e) => void submit(e)} className="board-form" data-testid="shift-settings">
            <DateTimePicker label={t(lang, 'roNightStart')} mode="time" lang={lang} required value={v.nightStart} onChange={(e) => setV({ ...v, nightStart: e.target.value })} />
            <DateTimePicker label={t(lang, 'roNightEnd')} mode="time" lang={lang} required value={v.nightEnd} onChange={(e) => setV({ ...v, nightEnd: e.target.value })} />
            <TextField label={t(lang, 'roBefore')} type="number" min={0} max={720} required value={String(v.checkinBeforeMin)} onChange={(e) => setV({ ...v, checkinBeforeMin: num(e.target.value) })} />
            <TextField label={t(lang, 'roAfter')} type="number" min={0} max={720} required value={String(v.checkinAfterMin)} onChange={(e) => setV({ ...v, checkinAfterMin: num(e.target.value) })} />
            <SaveBar id="shift-settings" dirty={dirty} text={t(lang, 'admPolUnsaved')} saveLabel={t(lang, 'roSave')} cancelLabel={t(lang, 'cancel')} onCancel={() => { setV(base); setRes(null); }} />
          </form>
        )}
        <div role="status">
          {res === 'ok' && !dirty && <Alert tone="success">{t(lang, 'roSaved')}</Alert>}
          {res === 'failed' && <Alert tone="danger">{t(lang, 'roSetupFailed')}</Alert>}
        </div>
      </div>
    </Panel>
  );
}

const NEW_TYPE: ShiftType = { id: '', name: '', start: '08:00', end: '17:00', breakMinutes: 60, graceMinutes: 10 };

function Types({ client, lang, onChange }: { client: HrClient; lang: Lang; onChange: () => void }) {
  const ed = useEditor<ShiftType>(() => client.shiftTypes(), [client], {
    save: async ({ id, ...body }, isNew) => {
      await (isNew ? client.createShiftType(body) : client.updateShiftType(id, body));
      onChange();
    },
    remove: async (id) => {
      await client.deleteShiftType(id);
      onChange();
    },
  });
  const f = ed.form;
  return (
    <Panel title={t(lang, 'roTypes')} icon={<IconClock size={20} />} tools={<AddButton lang={lang} label="roAddType" main onClick={() => ed.edit(NEW_TYPE)} testId="shift-type-add" />}>
      <EditorTable
        ed={ed}
        lang={lang}
        cols={['roName', 'roHours', 'roBreak', 'roGrace']}
        empty={t(lang, 'roNoTypes')}
        row={(x) => (
          <tr key={x.id} data-testid="shift-type">
            <th scope="row">{x.name}</th>
            <td data-label={t(lang, 'roHours')}>{x.start}–{x.end}</td>
            <td data-label={t(lang, 'roBreak')}>{x.breakMinutes}</td>
            <td data-label={t(lang, 'roGrace')}>{x.graceMinutes}</td>
            <RowActions ed={ed} lang={lang} row={x} />
          </tr>
        )}
      />
      <EditorDialogs ed={ed} lang={lang} title={t(lang, 'roShiftType')} testId="shift-type" ready={Boolean(f?.name.trim())}>
        {f && (
          <>
            <TextField label={t(lang, 'roName')} required maxLength={80} value={f.name} onChange={(e) => ed.change({ name: e.target.value })} data-testid="shift-type-name" />
            <DateTimePicker label={t(lang, 'roStart')} mode="time" lang={lang} required value={f.start} onChange={(e) => ed.change({ start: e.target.value })} />
            <DateTimePicker label={t(lang, 'roEnd')} mode="time" lang={lang} required value={f.end} onChange={(e) => ed.change({ end: e.target.value })} />
            <TextField label={t(lang, 'roBreak')} type="number" min={0} max={600} value={String(f.breakMinutes)} onChange={(e) => ed.change({ breakMinutes: num(e.target.value) })} />
            <TextField label={t(lang, 'roGrace')} type="number" min={0} max={240} value={String(f.graceMinutes)} onChange={(e) => ed.change({ graceMinutes: num(e.target.value) })} />
          </>
        )}
      </EditorDialogs>
    </Panel>
  );
}

function Patterns({ client, lang, version }: { client: HrClient; lang: Lang; version: number }) {
  const types = useLoad(() => client.shiftTypes(), [client, version]);
  const ed = useEditor<{ id: string; name: string; days: Array<string | null> }>(() => client.patterns(), [client, version], {
    save: ({ id, name, days }, isNew) => (isNew ? client.createPattern({ name, days }) : client.updatePattern(id, { name, days })),
    remove: (id) => client.deletePattern(id),
  });
  const typeName = (id: string | null) => (id ? (types.data?.items.find((x) => x.id === id)?.name ?? '?') : t(lang, 'roOff'));
  const f = ed.form;
  return (
    <Panel title={t(lang, 'roPatterns')} icon={<IconRefresh size={20} />} tools={<AddButton lang={lang} label="roAddPattern" onClick={() => ed.edit({ id: '', name: '', days: [null, null] })} testId="shift-pattern-add" />}>
      <EditorTable
        ed={ed}
        lang={lang}
        cols={['roName', 'roCycle']}
        empty={t(lang, 'roNoPatterns')}
        row={(p) => (
          <tr key={p.id} data-testid="shift-pattern">
            <th scope="row">{p.name}</th>
            <td data-label={t(lang, 'roCycle')}><span className="ro-days">{p.days.map((d, i) => <Badge key={i} tone={d ? 'accent' : 'neutral'}>{typeName(d)}</Badge>)}</span></td>
            <RowActions ed={ed} lang={lang} row={p} />
          </tr>
        )}
      />
      <EditorDialogs ed={ed} lang={lang} title={t(lang, 'roPattern')} testId="shift-pattern" ready={Boolean(f?.name.trim())}>
        {f && (
          <>
            <TextField label={t(lang, 'roName')} required maxLength={80} value={f.name} onChange={(e) => ed.change({ name: e.target.value })} data-testid="shift-pattern-name" />
            {f.days.map((d, i) => (
              <Select key={i} label={fill(t(lang, 'roCycleDay'), { n: i + 1 })} value={d ?? 'off'} onChange={(e) => ed.change({ days: f.days.map((x, j) => (j === i ? (e.target.value === 'off' ? null : e.target.value) : x)) })}>
                <option value="off">{t(lang, 'roOff')}</option>
                {types.data?.items.map((x) => (
                  <option key={x.id} value={x.id}>{x.name}</option>
                ))}
              </Select>
            ))}
            <div className="ro-dialog__row">
              <Button size="sm" variant="secondary" icon={<IconPlus size={16} />} disabled={f.days.length >= 62} onClick={() => ed.change({ days: [...f.days, null] })}>{t(lang, 'roAddDay')}</Button>
              <Button size="sm" variant="ghost" disabled={f.days.length <= 1} onClick={() => ed.change({ days: f.days.slice(0, -1) })}>{t(lang, 'roRemoveDay')}</Button>
            </div>
          </>
        )}
      </EditorDialogs>
    </Panel>
  );
}

function Holidays({ client, lang }: { client: HrClient; lang: Lang }) {
  const [year, setYear] = useState(new Date().getFullYear());
  const ed = useEditor<{ id: string; day: string; name: string; kind: HolidayKind }>(() => client.holidays(year), [client, year], {
    save: ({ id, day: d, name, kind }, isNew) => (isNew ? client.createHoliday({ day: d, name, kind }) : client.updateHoliday(id, { day: d, name, kind })),
    remove: (id) => client.deleteHoliday(id),
  });
  const f = ed.form;
  return (
    <Panel
      title={t(lang, 'roHolidays')}
      icon={<IconCalendar size={20} />}
      tools={
        <>
          <span className="board-year" role="group" aria-label={t(lang, 'roYear')}>
            <IconButton size="sm" variant="ghost" label={String(year - 1)} icon={<IconChevronLeft size={16} />} disabled={year <= 2000} onClick={() => setYear(year - 1)} data-testid="holiday-prev" />
            <output data-testid="holiday-year">{year}</output>
            <IconButton size="sm" variant="ghost" label={String(year + 1)} icon={<IconChevronRight size={16} />} disabled={year >= 2100} onClick={() => setYear(year + 1)} data-testid="holiday-next" />
          </span>
          <AddButton lang={lang} label="roAddHoliday" onClick={() => ed.edit({ id: '', day: '', name: '', kind: 'holiday' })} testId="holiday-add" />
        </>
      }
    >
      <EditorTable
        ed={ed}
        lang={lang}
        cols={['roHolidayDate', 'roName', 'roKind']}
        empty={fill(t(lang, 'roNoHolidays'), { year })}
        row={(h) => (
          <tr key={h.id} data-testid="holiday">
            <td data-label={t(lang, 'roHolidayDate')}>{day(h.day, lang)}</td>
            <th scope="row">{holidayName(h.name, lang)}</th>
            <td data-label={t(lang, 'roKind')}><Badge tone={h.kind === 'working_day' ? 'neutral' : 'accent'}>{t(lang, HOLIDAY[h.kind])}</Badge></td>
            <RowActions ed={ed} lang={lang} row={h} name={`${day(h.day, lang)}: ${holidayName(h.name, lang)}`} />
          </tr>
        )}
      />
      <EditorDialogs ed={ed} lang={lang} title={t(lang, 'roHoliday')} testId="holiday" ready={Boolean(f?.day && f.name.trim())}>
        {f && (
          <>
            <TextField label={t(lang, 'roName')} required maxLength={120} value={f.name} onChange={(e) => ed.change({ name: e.target.value })} data-testid="holiday-name" />
            <DateTimePicker label={t(lang, 'roHolidayDate')} mode="date" lang={lang} required value={f.day} onChange={(e) => ed.change({ day: e.target.value })} data-testid="holiday-date" />
            <Select label={t(lang, 'roKind')} value={f.kind} onChange={(e) => ed.change({ kind: e.target.value as HolidayKind })}>
              {(Object.keys(HOLIDAY) as HolidayKind[]).map((k) => (
                <option key={k} value={k}>{t(lang, HOLIDAY[k])}</option>
              ))}
            </Select>
          </>
        )}
      </EditorDialogs>
    </Panel>
  );
}

/** Shift types, patterns, holiday calendar and the night and check-in windows (administrators). */
export function RosterSetup({ client, lang }: { client: HrClient; lang: Lang }) {
  const [version, setVersion] = useState(0); // a changed shift type is renamed in the patterns too
  return (
    <div className="adm-stack" data-testid="roster-setup">
      <Types client={client} lang={lang} onChange={() => setVersion((n) => n + 1)} />
      <Patterns client={client} lang={lang} version={version} />
      <Holidays client={client} lang={lang} />
      <Windows client={client} lang={lang} />
    </div>
  );
}
