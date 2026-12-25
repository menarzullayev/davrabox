import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Lang } from '../i18n';
import { Alert, Button, ConfirmDialog, Dialog, EmptyState, IconEdit, IconFile, IconPlus, IconTrash, LoadingState, Select, TextArea, TextField } from '../ui';
import { Panel } from './Board';
import type { HrClient, HrSettings, Letterhead, NewTemplate, OrderKind, OrderTemplate } from './hrApi';
import { day } from './HrViews';
import { kindName, ot, type OrdKey } from './i18n-orders';
import { errorText } from './order-errors';
import { GROUPS, isAutomatic, KNOWN, ORDER_KINDS, parseTemplate, placesOf, type BraceError } from './order-places';
import { missingSamples } from './order-samples';
import { NO_LETTERHEAD } from './OrderDoc';
import { RowMenu } from './RowMenu';

const GROUP: Record<(typeof GROUPS)[number]['id'], OrdKey> = { employee: 'gEmployee', order: 'gOrder', organisation: 'gOrganisation' };
const BRACE: Record<BraceError['kind'], OrdKey> = { open: 'braceOpen', close: 'braceClose', empty: 'braceEmpty' };
const HEAD: Array<[keyof Letterhead, OrdKey, number]> = [['fullName', 'headFull', 300], ['city', 'headCity', 100], ['address', 'headAddress', 300], ['tin', 'headTin', 20], ['headName', 'headName', 200], ['headPosition', 'headPosition', 200]];

export interface OrderTemplatesProps {
  client: HrClient;
  lang: Lang;
  /** null while they load. */
  items: OrderTemplate[] | null;
  failed: boolean;
  reload: () => Promise<void>;
  letterhead: Letterhead | undefined;
  onLetterhead: () => void;
  /** The page's own button was pressed: an empty editor opens. */
  adding: boolean;
  onAdded: () => void;
}

/** The texts that orders are composed from, and what stands at the head and the foot of every order. */
export function OrderTemplates({ client, lang, items, failed, reload, letterhead, onLetterhead, adding, onAdded }: OrderTemplatesProps) {
  const [editing, setEditing] = useState<OrderTemplate | null>(null);
  const [doomed, setDoomed] = useState<OrderTemplate | null>(null);
  const [heading, setHeading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [samplesErr, setSamplesErr] = useState(false);
  const samples = items ? missingSamples(lang, items) : [];
  const shown = items?.slice().sort((a, b) => ORDER_KINDS.indexOf(a.kind) - ORDER_KINDS.indexOf(b.kind) || a.name.localeCompare(b.name)) ?? [];

  const addSamples = async () => {
    setBusy(true);
    setSamplesErr(false);
    try {
      for (const s of samples) await client.createTemplate(s); // one after another: what is added stays when one fails
    } catch {
      setSamplesErr(true);
    }
    await reload();
    setBusy(false);
  };
  const remove = async () => {
    if (!doomed) return;
    setBusy(true);
    setErr(null);
    try {
      await client.deleteTemplate(doomed.id);
      setDoomed(null);
      await reload();
    } catch (e) {
      setErr(errorText(lang, e));
    } finally {
      setBusy(false);
    }
  };
  const saved = () => {
    setEditing(null);
    onAdded();
    void reload();
  };
  const samplesButton = samples.length ? (
    <Button variant="secondary" icon={<IconPlus size={18} />} loading={busy && !doomed} onClick={() => void addSamples()} data-testid="order-samples">
      {ot(lang, items?.length ? 'samplesMore' : 'samplesAdd', { n: String(samples.length) })}
    </Button>
  ) : null;
  const h = letterhead ?? NO_LETTERHEAD;

  return (
    <div className="adm-stack">
      {failed ? (
        <Alert tone="danger" title={ot(lang, 'tplFailed')}>
          <Button onClick={() => void reload()}>{ot(lang, 'retry')}</Button>
        </Alert>
      ) : !items ? (
        <LoadingState label={ot(lang, 'loading')} />
      ) : (
        <Panel title={ot(lang, 'tabTemplates')} icon={<IconFile size={20} />} count={items.length} tools={items.length ? samplesButton : null}>
          {samplesErr ? <div className="board__body"><Alert tone="danger">{ot(lang, 'samplesFailed')}</Alert></div> : null}
          {items.length === 0 ? (
            <EmptyState compact title={ot(lang, 'tplEmpty')} description={ot(lang, 'tplEmptyHint')} action={samplesButton} />
          ) : (
            <div className="hr-scroll">
              <table className="data board-table">
                <thead>
                  <tr>
                    <th scope="col">{ot(lang, 'tplName')}</th>
                    <th scope="col">{ot(lang, 'kind')}</th>
                    <th scope="col">{ot(lang, 'changed')}</th>
                    <th scope="col"><span className="dx-sr-only">{ot(lang, 'edit')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((x) => (
                    <tr key={x.id} data-testid="order-tpl-row">
                      <th scope="row">{x.name}</th>
                      <td data-label={ot(lang, 'kind')}>{kindName(lang, x.kind)}</td>
                      <td data-label={ot(lang, 'changed')}>{day(x.updatedAt, lang)}</td>
                      <td className="board-acts">
                        <Button size="sm" variant="secondary" onClick={() => setEditing(x)} aria-label={`${ot(lang, 'edit')}: ${x.name}`} data-testid="order-tpl-edit">{ot(lang, 'edit')}</Button>
                        <RowMenu lang={lang} name={x.name} testId="order-tpl-more" items={[{ id: 'delete', label: ot(lang, 'del'), icon: <IconTrash size={16} />, tone: 'danger', testId: 'order-tpl-delete', onSelect: () => { setErr(null); setDoomed(x); } }]} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted board__note">{ot(lang, 'samplesNote')}</p>
        </Panel>
      )}
      <Panel title={ot(lang, 'head')} icon={<IconEdit size={20} />} tools={<Button variant="secondary" disabled={!letterhead} onClick={() => setHeading(true)} aria-label={`${ot(lang, 'edit')}: ${ot(lang, 'head')}`} data-testid="order-head-edit">{ot(lang, 'edit')}</Button>} testId="order-head">
        <div className="board__body">
          <p className="muted">{ot(lang, 'headLead')}</p>
          <dl className="ord-head">
            {HEAD.map(([k, label]) => (
              <div key={k}>
                <dt>{ot(lang, label)}</dt>
                <dd>{h[k] || <span className="muted">{ot(lang, 'notSet')}</span>}</dd>
              </div>
            ))}
          </dl>
        </div>
      </Panel>
      {editing || adding ? <TemplateEditor key={editing?.id ?? 'new'} client={client} lang={lang} from={editing} onClose={() => { setEditing(null); onAdded(); }} onSaved={saved} /> : null}
      {heading ? <LetterheadForm client={client} lang={lang} from={h} onClose={() => setHeading(false)} onSaved={() => { setHeading(false); onLetterhead(); }} /> : null}
      <ConfirmDialog
        open={doomed !== null}
        title={ot(lang, 'tplDelTitle')}
        message={doomed ? ot(lang, 'tplDelAsk', { n: doomed.name }) : ''}
        confirmLabel={ot(lang, 'del')}
        cancelLabel={ot(lang, 'keep')}
        closeLabel={ot(lang, 'close')}
        danger
        busy={busy}
        error={err}
        onConfirm={() => void remove()}
        onCancel={() => setDoomed(null)}
        confirmTestId="order-tpl-delete-yes"
      />
    </div>
  );
}

function TemplateEditor({ client, lang, from, onClose, onSaved }: { client: HrClient; lang: Lang; from: OrderTemplate | null; onClose: () => void; onSaved: () => void }) {
  const [first] = useState<NewTemplate>(from ? { kind: from.kind, name: from.name, body: from.body } : { kind: 'hire', name: '', body: '' });
  const [f, setF] = useState(first);
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | null>(null); // where the cursor goes once the inserted text is in the field
  useEffect(() => {
    if (caret.current === null || !area.current) return;
    area.current.focus();
    area.current.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [f.body]);
  const placed = useRef(false); // until the text was entered, the browser reports its start: the place goes to the end then
  const insert = (name: string) => {
    const at = (placed.current && area.current?.selectionStart) || (placed.current ? 0 : f.body.length);
    const end = placed.current ? (area.current?.selectionEnd ?? at) : at;
    const place = `{${name}}`;
    caret.current = at + place.length;
    setF({ ...f, body: f.body.slice(0, at) + place + f.body.slice(end) });
  };
  const { tokens, errors } = parseTemplate(f.body);
  const places = placesOf(tokens);
  const auto = places.filter((p) => isAutomatic(p, f.kind));
  const ask = places.filter((p) => !isAutomatic(p, f.kind));
  const changed = (Object.keys(first) as Array<keyof NewTemplate>).some((k) => f[k] !== first[k]);
  const ready = Boolean(f.name.trim() && f.body.trim() && !errors.length && (changed || !from));
  const close = () => (changed ? setLeaving(true) : onClose());
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const body = { ...f, name: f.name.trim() };
      await (from ? client.updateTemplate(from.id, body) : client.createTemplate(body));
      onSaved();
    } catch (x) {
      setErr(errorText(lang, x));
      setBusy(false);
    }
  };
  return (
    <>
      <Dialog
        open
        onClose={close}
        dismissible={!busy}
        dismissOnBackdrop={false}
        wide
        title={ot(lang, from ? 'tplEdit' : 'tplAdd')}
        closeLabel={ot(lang, 'close')}
        footer={
          <>
            <Button variant="secondary" onClick={close} disabled={busy}>{ot(lang, 'cancel')}</Button>
            <Button type="submit" form="order-tpl-f" variant="primary" loading={busy} disabled={!ready} data-testid="order-tpl-save">{ot(lang, 'tplSave')}</Button>
          </>
        }
      >
        <form id="order-tpl-f" className="form ord-form" onSubmit={(e) => void submit(e)} data-testid="order-tpl-form">
          <div className="ord-form__two">
            <Select label={ot(lang, 'kind')} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as OrderKind })} data-testid="order-tpl-kind">
              {ORDER_KINDS.map((k) => <option key={k} value={k}>{kindName(lang, k)}</option>)}
            </Select>
            <TextField label={ot(lang, 'tplName')} hint={ot(lang, 'tplNameHint')} required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="off" data-testid="order-tpl-name" />
          </div>
          <TextArea ref={area} onFocus={() => { placed.current = true; }} label={ot(lang, 'tplText')} hint={ot(lang, 'tplTextHint', { ex: `{${ot(lang, 'exPlace')}}` })} required rows={12} maxLength={20_000} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} data-testid="order-tpl-text" />
          {errors.length ? (
            <Alert tone="warning">
              {errors.slice(0, 5).map((x, i) => <span key={i} className="ord-brace">{ot(lang, BRACE[x.kind], { l: String(x.line), t: x.near })}</span>)}
            </Alert>
          ) : null}
          <fieldset className="ord-form__set">
            <legend>{ot(lang, 'insert')}</legend>
            {GROUPS.map((g) => (
              <div key={g.id} className="ord-chips" role="group" aria-label={ot(lang, GROUP[g.id])}>
                <span className="muted">{ot(lang, GROUP[g.id])}</span>
                {g.ids.map((id) => <Button key={id} size="sm" variant="secondary" onClick={() => insert(KNOWN[id][lang])} data-testid="order-tpl-insert">{KNOWN[id][lang]}</Button>)}
              </div>
            ))}
          </fieldset>
          {places.length ? (
            <dl className="ord-head" data-testid="order-tpl-places">
              {auto.length ? <div><dt>{ot(lang, 'willFill')}</dt><dd>{auto.map((p) => p.name).join(', ')}<span className="ord-sub">{ot(lang, 'willFillHint')}</span></dd></div> : null}
              {ask.length ? <div><dt>{ot(lang, 'willAsk')}</dt><dd>{ask.map((p) => p.name).join(', ')}</dd></div> : null}
            </dl>
          ) : (
            <p className="muted ord-left">{ot(lang, 'noPlaces')}</p>
          )}
          {err ? <Alert tone="danger">{err}</Alert> : null}
        </form>
      </Dialog>
      <ConfirmDialog open={leaving} title={ot(lang, from ? 'tplEdit' : 'tplAdd')} message={ot(lang, 'leaveAsk')} confirmLabel={ot(lang, 'close')} cancelLabel={ot(lang, 'leaveStay')} closeLabel={ot(lang, 'close')} danger onConfirm={onClose} onCancel={() => setLeaving(false)} confirmTestId="order-tpl-leave" />
    </>
  );
}

function LetterheadForm({ client, lang, from, onClose, onSaved }: { client: HrClient; lang: Lang; from: Letterhead; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState(from);
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const changed = HEAD.some(([k]) => f[k] !== from[k]);
  const close = () => (changed ? setLeaving(true) : onClose());
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!changed || busy) return;
    setBusy(true);
    setErr(null);
    try {
      // The same settings hold the list of required documents, which is changed on another page: it is read again and sent back as it is.
      const { requiredDocs } = await client.hrSettings();
      const body = { requiredDocs } as HrSettings;
      for (const [k] of HEAD) body[k] = f[k].trim();
      await client.putHrSettings(body);
      onSaved();
    } catch (x) {
      setErr(errorText(lang, x));
      setBusy(false);
    }
  };
  return (
    <>
      <Dialog
        open
        onClose={close}
        dismissible={!busy}
        dismissOnBackdrop={false}
        title={ot(lang, 'head')}
        closeLabel={ot(lang, 'close')}
        footer={
          <>
            <Button variant="secondary" onClick={close} disabled={busy}>{ot(lang, 'cancel')}</Button>
            <Button type="submit" form="order-head-f" variant="primary" loading={busy} disabled={!changed} data-testid="order-head-save">{ot(lang, 'headSave')}</Button>
          </>
        }
      >
        <form id="order-head-f" className="form ord-form" onSubmit={(e) => void submit(e)} data-testid="order-head-form">
          {HEAD.map(([k, label, max]) => <TextField key={k} label={ot(lang, label)} maxLength={max} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} autoComplete="off" data-testid={`order-head-${k}`} />)}
          {err ? <Alert tone="danger">{err}</Alert> : null}
        </form>
      </Dialog>
      <ConfirmDialog open={leaving} title={ot(lang, 'head')} message={ot(lang, 'leaveAsk')} confirmLabel={ot(lang, 'close')} cancelLabel={ot(lang, 'leaveStay')} closeLabel={ot(lang, 'close')} danger onConfirm={onClose} onCancel={() => setLeaving(false)} confirmTestId="order-head-leave" />
    </>
  );
}
