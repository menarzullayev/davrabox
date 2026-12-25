import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ApiError } from '../http';
import type { Lang } from '../i18n';
import { ActionBar, Alert, Button, IconChevronUp, IconBook, IconButton, IconCheckCircle, IconChevronDown, IconFile, IconLock, IconPlus, IconTrash, IconUser, IconUsers, IconGlobe, Select, TextArea, TextField } from '../ui';
import { Panel } from './Board';
import { DateField } from './DateField';
import { fullDetails, type DetailKey, type Details, type FilesClient, type PersonFileData, type Relative, type Work } from './filesApi';
import { badDate, mergeDetails, sameDetails, tidy } from './files-state';
import { fill } from './HrViews';
import { fieldName, ft, type FilesKey } from './i18n-files';

const DATES: DetailKey[] = ['birthDate', 'passportIssuedOn', 'passportExpiresOn'];
const GROUPS: Array<{ title: FilesKey; icon: ReactNode; keys: DetailKey[] }> = [
  { title: 'gPerson', icon: <IconUser size={20} />, keys: ['lastName', 'firstName', 'middleName', 'birthDate', 'birthPlace', 'gender', 'nationality', 'citizenship', 'maritalStatus', 'position', 'partyMembership', 'militaryService'] },
  { title: 'gPassport', icon: <IconLock size={20} />, keys: ['passportNumber', 'passportIssuedBy', 'passportIssuedOn', 'passportExpiresOn', 'pinfl', 'tin'] },
  { title: 'gContacts', icon: <IconGlobe size={20} />, keys: ['phone', 'phone2', 'personalEmail', 'address', 'livingAddress', 'bankAccount'] },
  { title: 'gEducation', icon: <IconBook size={20} />, keys: ['education', 'graduated', 'speciality', 'degree', 'academicTitle', 'languages', 'awards', 'elected'] },
];
/** Only a word beside the field: an unusual number is saved as it is written. */
const DIGITS: Partial<Record<DetailKey, [RegExp, FilesKey]>> = { pinfl: [/^\d{14}$/u, 'hintPinfl'], tin: [/^\d{9}$/u, 'hintTin'] };
const MODES: Partial<Record<DetailKey, 'tel' | 'email' | 'numeric'>> = { phone: 'tel', phone2: 'tel', personalEmail: 'email', pinfl: 'numeric', tin: 'numeric' };
const WORK: Work = { from: '', to: '', place: '' };
const RELATIVE: Relative = { relation: '', fullName: '', birth: '', job: '', address: '' };

/** The personal details of one employee, saved with one button. */
export function PersonDetails({ client, lang, file, onDirty, onSaved }: { client: FilesClient; lang: Lang; file: PersonFileData; onDirty: (d: boolean) => void; onSaved: (s: { details: Details; version: number }) => void }) {
  const [base, setBase] = useState(() => fullDetails(file.details)); // what is stored, as far as this page knows
  const [version, setVersion] = useState(file.version);
  const [f, setF] = useState(base);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [clash, setClash] = useState<string[] | null>(null);
  const [tries, setTries] = useState(0); // saving was refused for a wrong date
  const form = useRef<HTMLFormElement>(null);
  const dirty = !sameDetails(f, base);
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);
  useEffect(() => {
    if (tries) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [tries]);
  const change = (p: Partial<Details>) => {
    setDone(false);
    setF((x) => ({ ...x, ...p }));
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (DATES.some((k) => badDate(f[k]))) {
      setErr(ft(lang, 'errDates'));
      setTries((n) => n + 1);
      return;
    }
    setBusy(true);
    setErr(null);
    setClash(null);
    const mine = tidy(f);
    try {
      const r = await client.saveDetails(file.employee.id, version, mine);
      setBase(mine);
      setF(mine);
      setVersion(r.version);
      setDone(true);
      onSaved({ details: mine, version: r.version });
    } catch (x) {
      if (x instanceof ApiError && x.code === 'changed') await merge(mine);
      else setErr(ft(lang, 'errSave'));
    } finally {
      setBusy(false);
    }
  };
  /** Somebody else saved meanwhile: their changes come in, nothing typed here is lost, and the person looks before saving again. */
  const merge = async (mine: Details) => {
    try {
      const now = await client.person(file.employee.id);
      const theirs = fullDetails(now.details);
      const { merged, clashes } = mergeDetails(tidy(base), mine, theirs);
      setBase(theirs);
      setVersion(now.version);
      setF(merged);
      onSaved({ details: theirs, version: now.version });
      setClash(
        clashes.map((k) => {
          if (k === 'work' || k === 'relatives') return ft(lang, k === 'work' ? 'gWork' : 'gRelatives');
          return fill(ft(lang, 'theirs'), { field: fieldName(lang, k), value: theirs[k] || '–' });
        }),
      );
    } catch {
      setErr(ft(lang, 'errChanged'));
    }
  };

  const field = (k: DetailKey) => {
    const label = fieldName(lang, k);
    if (DATES.includes(k)) return <DateField key={k} label={label} lang={lang} check={tries > 0} value={f[k]} onChange={(v) => change({ [k]: v })} testId={`d-${k}`} />;
    if (k === 'gender')
      return (
        <Select key={k} label={label} value={f.gender} onChange={(e) => change({ gender: e.target.value })} data-testid="d-gender">
          <option value="">–</option>
          <option value="m">{ft(lang, 'male')}</option>
          <option value="f">{ft(lang, 'female')}</option>
        </Select>
      );
    const digits = DIGITS[k];
    return <TextField key={k} label={label} maxLength={300} inputMode={MODES[k]} hint={digits && f[k].trim() && !digits[0].test(f[k].trim()) ? ft(lang, digits[1]) : undefined} value={f[k]} onChange={(e) => change({ [k]: e.target.value })} autoComplete="off" data-testid={`d-${k}`} />;
  };

  return (
    <form ref={form} className="adm-stack" noValidate onSubmit={(e) => void save(e)} data-testid="details-form">
      <fieldset className="ef-set adm-stack" disabled={busy}>
        {file.details ? null : <Alert tone="info">{ft(lang, 'detailsEmpty')}</Alert>}
        {GROUPS.map((g) => (
          <Panel key={g.title} title={ft(lang, g.title)} icon={g.icon}>
            <div className="ef-fields">{g.keys.map(field)}</div>
          </Panel>
        ))}
        <Rows title={ft(lang, 'gWork')} icon={<IconFile size={20} />} hint={ft(lang, 'workHint')} rows={f.work} max={60} empty={WORK} lang={lang} testId="work" add={ft(lang, 'addWork')} onRows={(work) => change({ work })}>
          {(w, set) => (
            <>
              <div className="ef-two">
                <TextField label={ft(lang, 'from')} maxLength={300} value={w.from} onChange={(e) => set({ from: e.target.value })} autoComplete="off" />
                <TextField label={ft(lang, 'to')} maxLength={300} placeholder={ft(lang, 'toNow')} value={w.to} onChange={(e) => set({ to: e.target.value })} autoComplete="off" />
              </div>
              <TextField label={ft(lang, 'place')} maxLength={300} value={w.place} onChange={(e) => set({ place: e.target.value })} autoComplete="off" />
            </>
          )}
        </Rows>
        <Rows title={ft(lang, 'gRelatives')} icon={<IconUsers size={20} />} hint={ft(lang, 'relativesHint')} rows={f.relatives} max={40} empty={RELATIVE} lang={lang} testId="relative" add={ft(lang, 'addRelative')} onRows={(relatives) => change({ relatives })}>
          {(r, set) => (
            <div className="ef-fields ef-fields--bare">
              {(['relation', 'fullName', 'birth', 'job', 'address'] as const).map((k) => <TextField key={k} label={ft(lang, `r_${k}`)} maxLength={300} value={r[k]} onChange={(e) => set({ [k]: e.target.value })} autoComplete="off" />)}
            </div>
          )}
        </Rows>
        <Panel title={ft(lang, 'note')} icon={<IconFile size={20} />}>
          <div className="board__body"><TextArea label={ft(lang, 'note')} hint={ft(lang, 'noteHint')} rows={3} maxLength={4000} value={f.note} onChange={(e) => change({ note: e.target.value })} data-testid="d-note" /></div>
        </Panel>
      </fieldset>
      {clash ? (
        <Alert tone="warning" title={ft(lang, 'changed')}>
          {ft(lang, clash.length ? 'changedBoth' : 'changedNone')}
          {clash.map((c) => <span key={c} className="ef-clash">{c}</span>)}
        </Alert>
      ) : null}
      {err ? <Alert tone="danger">{err}</Alert> : null}
      <div role="status">{done && !dirty ? <p className="ef-file"><IconCheckCircle size={18} /> <span>{ft(lang, 'saved')}</span></p> : null}</div>
      <ActionBar>
        <Button type="submit" variant="primary" loading={busy} disabled={!dirty} data-testid="details-save">{ft(lang, 'save')}</Button>
      </ActionBar>
    </form>
  );
}

/** Rows that can be added, removed and put in order. */
function Rows<T extends object>({ title, icon, hint, rows, max, empty, lang, testId, add, onRows, children }: { title: string; icon: ReactNode; hint: string; rows: T[]; max: number; empty: T; lang: Lang; testId: string; add: string; onRows: (r: T[]) => void; children: (row: T, set: (p: Partial<T>) => void) => ReactNode }) {
  const box = useRef<HTMLOListElement>(null);
  const added = useRef(false);
  useEffect(() => {
    if (!added.current) return;
    added.current = false;
    box.current?.lastElementChild?.querySelector('input')?.focus();
  }, [rows.length]);
  const move = (i: number, by: number) => {
    const next = [...rows];
    [next[i], next[i + by]] = [next[i + by]!, next[i]!];
    onRows(next);
  };
  return (
    <Panel title={title} icon={icon} count={rows.length} testId={`${testId}-rows`}>
      <div className="board__body">
        <p className="muted">{hint}</p>
        {rows.length ? (
          <ol className="ef-rows" ref={box}>
            {rows.map((r, i) => {
              const n = `${title}, ${i + 1}`;
              return (
                // The rows have no identity of their own; every field is controlled, so the place in the list is enough.
                <li key={i} aria-label={n} data-testid={`${testId}-row`}>
                  <div className="ef-rows__fields">{children(r, (p) => onRows(rows.map((x, j) => (j === i ? { ...x, ...p } : x))))}</div>
                  <div className="ef-rows__acts">
                    <IconButton size="sm" label={`${ft(lang, 'up')}: ${n}`} icon={<IconChevronUp size={18} />} disabled={i === 0} onClick={() => move(i, -1)} data-testid={`${testId}-up`} />
                    <IconButton size="sm" label={`${ft(lang, 'down')}: ${n}`} icon={<IconChevronDown size={18} />} disabled={i === rows.length - 1} onClick={() => move(i, 1)} data-testid={`${testId}-down`} />
                    <IconButton size="sm" variant="danger-ghost" label={`${ft(lang, 'removeRow')}: ${n}`} icon={<IconTrash size={18} />} onClick={() => onRows(rows.filter((_, j) => j !== i))} data-testid={`${testId}-remove`} />
                  </div>
                </li>
              );
            })}
          </ol>
        ) : null}
        <ActionBar align="start" context="inline">
          <Button size="sm" variant="secondary" icon={<IconPlus size={16} />} disabled={rows.length >= max} onClick={() => { added.current = true; onRows([...rows, { ...empty }]); }} data-testid={`${testId}-add`}>{add}</Button>
        </ActionBar>
      </div>
    </Panel>
  );
}
