import { useEffect, useRef, useState, type DragEvent, type FormEvent, type ReactNode } from 'react';
import { saveBlob } from '../admin/download';
import { ApiError } from '../http';
import { t, type Lang } from '../i18n';
import { isCapacitorShell } from '../platform/capacitor';
import { Alert, Badge, Button, ConfirmDialog, Dialog, EmptyState, IconCamera, IconCheckCircle, IconDownload, IconEdit, IconFile, IconRefresh, IconTrash, IconUpload, Select, Spinner, TextField } from '../ui';
import { Panel } from './Board';
import { DateField } from './DateField';
import { DOC_KINDS, type Doc, type DocKind, type DocPatch, type FilesClient, type PersonFileData } from './filesApi';
import { badDate, duesOf, expiryOf } from './files-state';
import { day, fill } from './HrViews';
import { docKind, ft, type FilesKey } from './i18n-files';
import { RowMenu } from './RowMenu';
import { zoneToday } from './useShowToday';

export const MAX_BYTES = 15 * 1024 * 1024;
const ACCEPT = 'image/*,.heic,.heif,.pdf,.doc,.docx,.xlsx';
const TYPES = /\.(pdf|jpe?g|png|webp|heic|heif|docx?|xlsx)$/iu;

const STATUS: Record<number, FilesKey> = { 413: 'errSize', 415: 'errType', 422: 'errInfected', 503: 'errScanner', 404: 'errGone' };
const CODES: Record<string, FilesKey> = { bad_type: 'errType', too_large: 'errSize', infected: 'errInfected', too_many: 'errMany' };
export function refusal(lang: Lang, e: unknown): string {
  const key = e instanceof ApiError ? (CODES[e.code ?? ''] ?? STATUS[e.status]) : undefined;
  return ft(lang, key ?? 'errUpload');
}
/** What is certain before sending: an empty, too large or unknown file is not sent at all. */
const unfit = (f: File): FilesKey | null => (f.size === 0 ? 'errEmpty' : f.size > MAX_BYTES ? 'errSize' : /\.[^.]+$/u.test(f.name) && !TYPES.test(f.name) ? 'errType' : null);
const sizeText = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

interface Job {
  kind: DocKind;
  files: File[];
  /** Edited, or (with a file) replaced. */
  doc?: Doc;
}

/** The documents of one employee: what the organisation requires first, then everything else. */
export function PersonDocs({ client, lang, file, reload, stale }: { client: FilesClient; lang: Lang; file: PersonFileData; reload: () => Promise<unknown>; /** The last reload failed: what is shown may be old. */ stale: boolean }) {
  const today = zoneToday();
  const docs = [...file.documents].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const required = file.requiredDocs.filter((k) => k !== 'signedOrder' || docs.some((d) => d.kind === k));
  const rest = docs.filter((d) => !required.includes(d.kind));
  const firstMissing = required.find((k) => !docs.some((d) => d.kind === k)) ?? 'other';
  const [job, setJob] = useState<Job | null>(null);
  const [over, setOver] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [getting, setGetting] = useState<string | null>(null);
  const [doomed, setDoomed] = useState<Doc | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const target = useRef<Omit<Job, 'files'>>({ kind: 'other' });
  const [touch] = useState(() => isCapacitorShell() || (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches));

  const pick = (to: Omit<Job, 'files'>, from = input) => {
    target.current = to;
    setErr(null);
    from.current?.click();
  };
  const take = (list: FileList | null | undefined, to: Omit<Job, 'files'>) => {
    const files = [...(list ?? [])];
    if (files.length) setJob({ ...to, files });
  };
  const chooser = (ref: typeof input, o: { accept: string; capture?: 'environment'; testId: string }) => (
    <TextField
      ref={ref}
      type="file"
      label={ft(lang, 'upload')}
      accept={o.accept}
      capture={o.capture}
      data-testid={o.testId}
      onChange={(e) => {
        take(e.target.files, target.current);
        e.target.value = ''; // the same file can be chosen again
      }}
    />
  );
  const drag = (e: DragEvent, on: boolean) => {
    if (![...e.dataTransfer.types].includes('Files')) return;
    e.preventDefault();
    setOver(on);
  };
  const download = async (d: Doc) => {
    setGetting(d.id);
    setErr(null);
    try {
      const blob = await client.download(file.employee.id, d.id);
      saveBlob(blob.type === d.mime ? blob : new Blob([blob], { type: d.mime }), d.name);
    } catch {
      setErr(ft(lang, 'errDownload'));
    } finally {
      setGetting(null);
    }
  };
  const [delErr, setDelErr] = useState<string | null>(null);
  const remove = async () => {
    if (!doomed) return;
    setBusy(true);
    setDelErr(null);
    try {
      await client.remove(file.employee.id, doomed.id).catch((e: unknown) => {
        if (!(e instanceof ApiError && e.status === 404)) throw e; // somebody deleted it already
      });
      setDoomed(null);
      await reload();
    } catch {
      setDelErr(ft(lang, 'errDelete'));
    } finally {
      setBusy(false);
    }
  };
  const row = (d: Doc) => (
    <DocRow
      key={d.id}
      d={d}
      lang={lang}
      today={today}
      busy={getting === d.id}
      onDownload={() => void download(d)}
      onEdit={() => setJob({ kind: d.kind, doc: d, files: [] })}
      onReplace={() => pick({ kind: d.kind, doc: d })}
      onDelete={() => {
        setDelErr(null);
        setDoomed(d);
      }}
    />
  );

  return (
    <div
      className="adm-stack ef-drop"
      data-over={over ? '' : undefined}
      data-testid="docs-drop"
      onDragEnter={(e) => drag(e, true)}
      onDragOver={(e) => drag(e, true)}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => {
        drag(e, false);
        if (!job) take(e.dataTransfer.files, { kind: firstMissing });
      }}
    >
      <div hidden>
        {chooser(input, { accept: ACCEPT, testId: 'doc-input' })}
        {chooser(camera, { accept: 'image/*', capture: 'environment', testId: 'doc-camera' })}
      </div>
      {stale ? <StaleNote lang={lang} reload={reload} /> : null}
      {err ? <Alert tone="danger" onDismiss={() => setErr(null)} dismissLabel={t(lang, 'uiClose')}>{err}</Alert> : null}
      <div className="ef-up">
        <Button variant="primary" icon={<IconUpload size={18} />} onClick={() => pick({ kind: firstMissing })} data-testid="doc-add">{ft(lang, 'upload')}</Button>
        {touch ? <Button variant="secondary" icon={<IconCamera size={18} />} onClick={() => pick({ kind: firstMissing }, camera)} data-testid="doc-photo">{ft(lang, 'takePhoto')}</Button> : null}
        <p className="muted">{touch ? null : `${ft(lang, 'dropHint')} `}{ft(lang, 'types')}</p>
      </div>
      <Panel title={ft(lang, 'required')} icon={<IconCheckCircle size={20} />} testId="docs-required">
        {required.length === 0 ? (
          <EmptyState compact title={ft(lang, 'noRequired')} />
        ) : (
          <ul className="ef-list">
            {required.map((k) => {
              const mine = docs.filter((d) => d.kind === k);
              const state = duesOf(mine, today)[0]?.state;
              return (
                <li key={k} data-testid={`need-${k}`}>
                  <div className="ef-need">
                    <strong>{docKind(lang, k)}</strong>
                    <Badge tone={!mine.length ? 'warning' : state === 'expired' ? 'danger' : state === 'soon' ? 'warning' : 'success'} dot>
                      {ft(lang, !mine.length ? 'stMissing' : state === 'expired' ? 'stExpired' : state === 'soon' ? 'stSoon' : 'stPresent')}
                    </Badge>
                    <Button size="sm" variant="secondary" aria-label={`${ft(lang, 'uploadShort')}: ${docKind(lang, k)}`} onClick={() => pick({ kind: k })} data-testid={`need-${k}-add`}>{ft(lang, 'uploadShort')}</Button>
                  </div>
                  {k === 'medical086' ? <p className="muted ef-note">{ft(lang, 'note086')}</p> : null}
                  {mine.length ? <ul className="ef-docs">{mine.map(row)}</ul> : null}
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      <Panel title={ft(lang, 'others')} icon={<IconFile size={20} />} count={rest.length} testId="docs-others">
        {rest.length === 0 ? <EmptyState compact title={ft(lang, 'noOthers')} /> : <ul className="ef-docs ef-docs--own">{rest.map(row)}</ul>}
      </Panel>
      {job ? (
        <DocDialog
          key={`${job.doc?.id ?? ''}${job.files.length}`}
          client={client}
          lang={lang}
          employeeId={file.employee.id}
          job={job}
          onClose={(changed) => {
            setJob(null);
            if (changed) void reload();
          }}
          onDone={() => {
            const files = job.files.slice(1);
            setJob(files.length ? { kind: 'other', files } : null);
            void reload();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={doomed !== null}
        title={ft(lang, 'deleteTitle')}
        message={doomed ? fill(ft(lang, 'deleteAsk'), { name: doomed.title || doomed.name }) : ''}
        confirmLabel={ft(lang, 'delete')}
        cancelLabel={ft(lang, 'cancel')}
        closeLabel={t(lang, 'uiClose')}
        danger
        busy={busy}
        error={delErr}
        onConfirm={() => void remove()}
        onCancel={() => setDoomed(null)}
        confirmTestId="doc-delete-yes"
      />
    </div>
  );
}

/** The documents changed but the new list did not arrive. */
function StaleNote({ lang, reload }: { lang: Lang; reload: () => Promise<unknown> }) {
  return (
    <Alert tone="warning" title={ft(lang, 'stale')}>
      <Button size="sm" variant="secondary" onClick={() => void reload()}>{ft(lang, 'refresh')}</Button>
    </Alert>
  );
}

function DocRow({ d, lang, today, busy, onDownload, onEdit, onReplace, onDelete }: { d: Doc; lang: Lang; today: string; busy: boolean; onDownload: () => void; onEdit: () => void; onReplace: () => void; onDelete: () => void }) {
  const state = d.expiresOn ? expiryOf(d.expiresOn, today) : 'ok';
  const facts: ReactNode[] = [];
  if (d.number) facts.push(`№ ${d.number}`);
  if (d.issuedOn) facts.push(`${ft(lang, 'issued')}: ${day(d.issuedOn, lang)}`);
  if (d.expiresOn) facts.push(<span data-tone={state === 'ok' ? undefined : state === 'soon' ? 'warning' : 'danger'}>{ft(lang, state === 'expired' ? 'expiredOn' : 'expires')}: {day(d.expiresOn, lang)}</span>);
  const name = d.title || d.name;
  return (
    <li className="ef-doc" data-testid="doc-row">
      <div className="ef-doc__text">
        <span className="ef-doc__name">{name}</span>
        <span className="ef-doc__facts">
          <span>{docKind(lang, d.kind)}</span>
          {facts.map((f, i) => <span key={i}>{f}</span>)}
        </span>
        <span className="ef-doc__facts">
          {d.title ? <span>{d.name}</span> : null}
          <span>{sizeText(d.size)}</span>
          <span>{ft(lang, 'added')}: {day(d.createdAt, lang)}{d.by ? `, ${d.by}` : ''}</span>
        </span>
      </div>
      <div className="ef-doc__acts">
        <Button size="sm" variant="secondary" icon={<IconDownload size={16} />} loading={busy} aria-label={`${ft(lang, 'download')}: ${name}`} onClick={onDownload} data-testid="doc-download">{ft(lang, 'download')}</Button>
        <RowMenu
          lang={lang}
          name={name}
          testId="doc-more"
          items={[
            { id: 'edit', label: ft(lang, 'edit'), icon: <IconEdit size={18} />, onSelect: onEdit, testId: 'doc-edit' },
            { id: 'replace', label: ft(lang, 'replace'), icon: <IconRefresh size={18} />, onSelect: onReplace, testId: 'doc-replace' },
            { id: 'delete', label: ft(lang, 'delete'), icon: <IconTrash size={18} />, tone: 'danger', separatorBefore: true, onSelect: onDelete, testId: 'doc-delete' },
          ]}
        />
      </div>
    </li>
  );
}

/**
 * What a document is: for a new file, for a file that takes the place of an older one, or for the words of a stored one.
 * Each step that succeeded is remembered, so trying again after a failure repeats only what is left.
 */
function DocDialog({ client, lang, employeeId, job, onClose, onDone }: { client: FilesClient; lang: Lang; employeeId: string; job: Job; onClose: (changed: boolean) => void; onDone: () => void }) {
  const { doc } = job;
  const file = job.files[0];
  const [f, setF] = useState({ kind: job.kind, title: doc?.title ?? '', number: doc?.number ?? '', issuedOn: file ? '' : (doc?.issuedOn ?? ''), expiresOn: file ? '' : (doc?.expiresOn ?? '') });
  const [step, setStep] = useState<FilesKey | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [check, setCheck] = useState(false);
  const stored = useRef<Doc | null>(null);
  const change = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const bad = file ? unfit(file) : null;
  const backwards = !badDate(f.issuedOn) && !badDate(f.expiresOn) && Boolean(f.issuedOn && f.expiresOn && f.expiresOn < f.issuedOn);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (step || bad) return;
    setCheck(true);
    if (badDate(f.issuedOn) || badDate(f.expiresOn) || backwards) return;
    setErr(null);
    let at: FilesKey = 'errSave';
    try {
      if (file && !stored.current) {
        at = 'errUpload';
        setStep('uploading');
        stored.current = await client.upload(employeeId, f.kind, file);
        at = 'errDetailsLeft';
      }
      setStep('saving');
      const now = stored.current ?? doc!;
      const want: DocPatch = { kind: f.kind, title: f.title.trim(), number: f.number.trim(), issuedOn: f.issuedOn || null, expiresOn: f.expiresOn || null, ...(file && doc?.orderId ? { orderId: doc.orderId } : {}) };
      const patch = Object.fromEntries(Object.entries(want).filter(([k, v]) => (v || null) !== (now[k as keyof Doc] || null))) as DocPatch;
      if (Object.keys(patch).length) {
        const next = await client.patch(employeeId, now.id, patch);
        if (stored.current) stored.current = next;
      }
      if (file && doc) {
        at = 'errOldLeft';
        await client.remove(employeeId, doc.id).catch((x: unknown) => {
          if (!(x instanceof ApiError && x.status === 404)) throw x;
        });
      }
      if (live.current) onDone();
    } catch (x) {
      if (!live.current) return;
      setErr(at === 'errUpload' ? refusal(lang, x) : ft(lang, at));
      setStep(null);
    }
  };
  const title = ft(lang, doc ? (file ? 'replace' : 'edit') : 'upload') + (job.files.length > 1 ? ` (${fill(ft(lang, 'more'), { n: job.files.length - 1 })})` : '');
  const close = () => onClose(stored.current !== null);
  return (
    <Dialog
      open
      onClose={close}
      dismissible={!step}
      dismissOnBackdrop={false}
      title={title}
      closeLabel={t(lang, 'uiClose')}
      footer={
        <>
          <Button variant="secondary" disabled={step !== null} onClick={close}>{ft(lang, 'cancel')}</Button>
          <Button type="submit" form="doc-f" variant="primary" loading={step !== null} disabled={bad !== null} data-testid="doc-save">{ft(lang, file ? 'uploadShort' : 'save')}</Button>
        </>
      }
    >
      <form id="doc-f" className="form" noValidate onSubmit={(e) => void submit(e)} data-testid="doc-form">
        {file ? <p className="ef-file"><IconFile size={18} /> <span>{file.name || ft(lang, 'aFile')}</span> <span className="muted">{sizeText(file.size)}</span></p> : null}
        {bad ? <Alert tone="danger">{ft(lang, bad)}</Alert> : null}
        {file && doc ? <p className="muted ef-note">{fill(ft(lang, 'replaceHint'), { name: doc.title || doc.name })}</p> : null}
        <Select label={ft(lang, 'kind')} hint={f.kind === 'medical086' ? ft(lang, 'note086') : f.kind === 'photo' ? ft(lang, 'notePhoto') : undefined} value={f.kind} onChange={(e) => change({ kind: e.target.value as DocKind })} data-testid="doc-kind">
          {DOC_KINDS.map((k) => <option key={k} value={k}>{docKind(lang, k)}</option>)}
        </Select>
        <TextField label={ft(lang, 'title')} hint={ft(lang, 'titleHint')} maxLength={200} value={f.title} onChange={(e) => change({ title: e.target.value })} autoComplete="off" data-testid="doc-title" />
        <TextField label={ft(lang, 'number')} maxLength={100} value={f.number} onChange={(e) => change({ number: e.target.value })} autoComplete="off" data-testid="doc-number" />
        <div className="ef-two">
          <DateField label={ft(lang, 'issued')} lang={lang} check={check} value={f.issuedOn} onChange={(issuedOn) => change({ issuedOn })} testId="doc-issued" />
          <DateField label={ft(lang, 'expires')} lang={lang} check={check} value={f.expiresOn} error={backwards ? ft(lang, 'errBackwards') : undefined} onChange={(expiresOn) => change({ expiresOn })} testId="doc-expires" />
        </div>
        <div role="status">{step ? <p className="ef-file"><Spinner size={18} /> <span>{ft(lang, step)}</span></p> : null}</div>
        {err ? <Alert tone="danger">{err}</Alert> : null}
      </form>
    </Dialog>
  );
}
