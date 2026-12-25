import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Lang } from '../i18n';
import { isCapacitorShell } from '../platform/capacitor';
import { UZ_MONTHS } from '../ui/dates';
import { Alert, Button, IconFile, Select } from '../ui';
import { Panel } from './Board';
import { fullDetails, type DetailKey, type Details, type Doc, type FilesClient, type PersonFileData } from './filesApi';
import { dmy } from './files-state';
import { fieldName, ft, SHEET, type SheetLang } from './i18n-files';

/** Printed as "yo‘q" when empty, as the form is filled in by custom; the other facts stay blank and are named above the sheet. */
const NO_IF_EMPTY: DetailKey[] = ['partyMembership', 'degree', 'academicTitle', 'languages', 'awards', 'elected'];
const FACTS: DetailKey[] = ['birthDate', 'birthPlace', 'nationality', 'partyMembership', 'education', 'graduated', 'speciality', 'degree', 'academicTitle', 'languages', 'awards', 'elected'];
const NAMES: DetailKey[] = ['lastName', 'firstName', 'middleName'];
const PICTURE = ['image/jpeg', 'image/png', 'image/webp'];

const RU_MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
function sinceText(sheet: SheetLang, ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  return sheet === 'uz' ? `${y}-yil ${d}-${UZ_MONTHS[m - 1]}dan` : `С ${d} ${RU_MONTHS[m - 1]} ${y} года`;
}
const isYear = (s: string) => /^\d{4}$/u.test(s);
/** "2015–2019 yy.", "2019 y. – h.v."; anything but bare years is printed as it was written. */
export function yearsText(sheet: SheetLang, from: string, to: string): string {
  const s = SHEET[sheet];
  if (isYear(from) && isYear(to)) return `${from}–${to} ${s.years}`;
  const start = isYear(from) ? `${from} ${s.year}` : from;
  return start ? `${start} – ${to || s.now}` : to;
}

/** The current place of work: the last line of the work history that has no end, else this organisation since the start date. */
function currentWork(file: PersonFileData, d: Details, organisation: string, sheet: SheetLang): { since: string; place: string } {
  const open = [...d.work].reverse().find((w) => !w.to && w.place);
  if (open) return { since: isYear(open.from) ? SHEET[sheet].sinceYear.replace('{y}', open.from) : open.from, place: open.place };
  return { since: file.employee.hiredOn ? sinceText(sheet, file.employee.hiredOn) : '', place: d.position ? [organisation, file.employee.department, d.position].filter(Boolean).join(', ') : '' };
}

/** The "MA’LUMOTNOMA" sheet, made of the personal details: read here and printed on A4. */
export function Obyektivka({ client, lang, file, onFill }: { client: FilesClient; lang: Lang; file: PersonFileData; onFill: () => void }) {
  const [sheet, setSheet] = useState<SheetLang>(lang === 'ru' ? 'ru' : 'uz');
  const [organisation, setOrganisation] = useState('');
  const pictures = file.documents.filter((x) => x.kind === 'photo' && PICTURE.includes(x.mime)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const photo = usePhoto(client, file.employee.id, pictures[0]);
  useEffect(() => {
    let live = true;
    client.settings().then((s) => live && setOrganisation(s.fullName), () => undefined); // without it the line has the department only
    return () => {
      live = false;
    };
  }, [client]);
  const d = fullDetails(file.details);
  const now = currentWork(file, d, organisation, sheet);
  const blank = [
    ...[...NAMES, ...FACTS].filter((k) => !d[k] && !NO_IF_EMPTY.includes(k)).map((k) => fieldName(lang, k)),
    ...(now.place ? [] : [fieldName(lang, 'position')]),
    ...(pictures.length ? [] : [ft(lang, 'photo34')]),
    ...(d.work.length ? [] : [ft(lang, 'gWork')]),
    ...(d.relatives.length ? [] : [ft(lang, 'gRelatives')]),
  ];
  const no = NO_IF_EMPTY.filter((k) => !d[k]).map((k) => fieldName(lang, k));
  const paper = <Sheet file={file} d={d} sheet={sheet} now={now} photo={photo.src} />;
  return (
    <div className="adm-stack">
      {blank.length ? (
        <Alert tone="warning" title={ft(lang, 'blankTitle')}>
          <span data-testid="sheet-blank">{blank.join(', ')}.</span>
        </Alert>
      ) : null}
      {no.length ? <p className="muted ef-note" data-testid="sheet-no">{ft(lang, 'noNote')} {no.join(', ')}.</p> : null}
      {photo.failed ? <Alert tone="danger">{ft(lang, 'errPhoto')}</Alert> : null}
      <div className="ef-bar">
        <Select label={ft(lang, 'sheetLang')} value={sheet} onChange={(e) => setSheet(e.target.value as SheetLang)} data-testid="sheet-lang">
          <option value="uz">O‘zbekcha</option>
          <option value="ru">Русский</option>
        </Select>
        {blank.length || no.length ? <Button variant="secondary" onClick={onFill} data-testid="sheet-fill">{ft(lang, 'fill')}</Button> : null}
        {/* The Android app's web view cannot print. */}
        {isCapacitorShell() ? <p className="muted ef-note">{ft(lang, 'printApp')}</p> : <Button variant="primary" loading={photo.loading} onClick={() => window.print()} data-testid="sheet-print">{ft(lang, 'print')}</Button>}
      </div>
      <Panel title={ft(lang, 'sheet')} icon={<IconFile size={20} />}>
        <div className="oby-view" data-testid="sheet">{paper}</div>
      </Panel>
      {createPortal(<div className="oby-print" data-testid="sheet-paper">{paper}</div>, document.body)}
    </div>
  );
}

function usePhoto(client: FilesClient, employeeId: string, doc: Doc | undefined) {
  const [s, setS] = useState<{ id?: string; src?: string; failed?: boolean }>({});
  const id = doc?.id;
  const mime = doc?.mime;
  useEffect(() => {
    if (!id) return;
    let url: string | undefined;
    let live = true;
    client.download(employeeId, id).then(
      (b) => {
        if (!live) return;
        url = URL.createObjectURL(new Blob([b], { type: mime }));
        setS({ id, src: url });
      },
      () => live && setS({ id, failed: true }),
    );
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [client, employeeId, id, mime]);
  const mine = s.id === id ? s : {};
  return { src: mine.src, failed: mine.failed === true, loading: Boolean(id) && !mine.src && !mine.failed };
}

function Sheet({ file, d, sheet, now, photo }: { file: PersonFileData; d: Details; sheet: SheetLang; now: { since: string; place: string }; photo?: string }) {
  const s = SHEET[sheet];
  const name = NAMES.map((k) => d[k]).filter(Boolean).join(' ') || file.employee.name;
  const value = (k: DetailKey) => (k === 'birthDate' ? dmy(d.birthDate) : d[k]) || (NO_IF_EMPTY.includes(k) ? s.no : '');
  return (
    <article className="oby" lang={sheet}>
      <p className="oby__title">{s.title}</p>
      <p className="oby__name">{name}</p>
      <div className="oby__top">
        <div className="oby__now">
          {now.since ? <p>{now.since}:</p> : null}
          <p><strong>{now.place}</strong></p>
        </div>
        <div className="oby__photo">{photo ? <img src={photo} alt={name} /> : <span>{s.photo}</span>}</div>
      </div>
      <dl className="oby__facts">
        {FACTS.map((k) => (
          <div key={k} data-wide={k === 'awards' || k === 'elected' || k === 'languages' ? '' : undefined}>
            <dt>{s.facts[k as keyof typeof s.facts]}:</dt>
            <dd>{value(k)}</dd>
          </div>
        ))}
      </dl>
      <p className="oby__head">{s.work}</p>
      <ul className="oby__work">
        {d.work.map((w, i) => (
          <li key={i}><span>{yearsText(sheet, w.from, w.to)}</span><span>{w.place}</span></li>
        ))}
      </ul>
      <section className="oby__kin">
        <p className="oby__head">{s.kin.replace('{name}', name)}<br />{s.kinInfo}</p>
        <div className="hr-scroll">
          <table>
            <thead>
              <tr>{s.kinCols.map((c) => <th key={c} scope="col">{c}</th>)}</tr>
            </thead>
            <tbody>
              {d.relatives.map((r, i) => (
                <tr key={i}>
                  <th scope="row">{r.relation}</th>
                  <td>{r.fullName}</td>
                  <td>{r.birth}</td>
                  <td>{r.job}</td>
                  <td>{r.address}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </article>
  );
}
