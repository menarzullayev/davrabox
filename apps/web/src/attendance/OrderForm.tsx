import { useMemo, useRef, useState, type FormEvent } from 'react';
import type { Lang } from '../i18n';
import { Alert, Button, ConfirmDialog, DateTimePicker, Dialog, IconEdit, IconRefresh, LoadingState, Select, TextArea, TextField } from '../ui';
import type { HrClient, NewOrder, OrderKind, OrderPerson, OrderTemplate, OrdersPage } from './hrApi';
import { errorText } from './order-errors';
import { kindName, ot, type OrdKey } from './i18n-orders';
import { dayCount, fillParts, formField, hasStart, isAway, isPersonal, missingPlaces, ORDER_KINDS, parseTemplate, partsText, placesOf, written, type Part, type Place } from './order-places';
import { NO_LETTERHEAD, OrderDoc } from './OrderDoc';

const START: Partial<Record<OrderKind, OrdKey>> = { hire: 'startHire', dismiss: 'startDismiss', transfer: 'startTransfer' };
const todayYmd = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Tashkent' });
/** A template prepared with a broken brace elsewhere still opens: the brace is plain text here. */
const NOTHING = parseTemplate('');

type Person = { state: 'none' | 'loading' | 'failed'; data: null } | { state: 'ready'; data: OrderPerson };
/** `text` is what the administrator wrote; `base` the filled text it was written over: when the two part, the details have changed. */
type Manual = { text: string; base: string };

export interface OrderFormProps {
  client: HrClient;
  lang: Lang;
  page: OrdersPage;
  year: number;
  /** null while they load (or could not be loaded): an order without a template can still be written. */
  templates: OrderTemplate[] | null;
  onClose: () => void;
  onSaved: (year: number) => void;
}

/**
 * A new order. With a template the text is ready: the form asks only for the places nobody knows (order-places.ts) and shows the whole
 * sheet as it will be printed. The final text can still be changed by hand, for this order only.
 */
export function OrderForm({ client, lang, page, year, templates, onClose, onSaved }: OrderFormProps) {
  const today = todayYmd();
  const [first] = useState<NewOrder>({ number: page.nextNumber, date: today.startsWith(String(year)) ? today : '', kind: 'leave', employeeId: null, from: null, to: null, title: '', templateId: null, body: '', absenceTypeId: null });
  const [f, setF] = useState(first); // f.body is the text of an order without a template
  const [numbered, setNumbered] = useState({ year, own: false }); // the year the suggested number is of; own: typed by the person
  const [person, setPerson] = useState<Person>({ state: 'none', data: null });
  const [answers, setAnswers] = useState<Record<string, string>>({}); // by place key; for a known place: written over
  const [manual, setManual] = useState<Manual | null>(null);
  const [refilling, setRefilling] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const asked = useRef(0);
  const personSeq = useRef(0); // the answer about an employee chosen before is dropped
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const change = (p: Partial<NewOrder>) => setF((x) => ({ ...x, ...p }));
  const away = isAway(f.kind);
  const start = START[f.kind];
  const backwards = Boolean(away && f.from && f.to && f.to < f.from);
  const letterhead = page.letterhead ?? NO_LETTERHEAD;
  // Kept from the choice, not looked up again: the list may be reloaded while the order is being written.
  const [template, setTemplate] = useState<OrderTemplate | null>(null);
  const { tokens } = useMemo(() => (template ? parseTemplate(template.body) : NOTHING), [template]);
  const places = useMemo(() => placesOf(tokens), [tokens]);

  // Numbers start again every year: a date in another year gets that year's next number, unless the person typed one.
  const pickDate = async (date: string) => {
    const y = Number(date.slice(0, 4));
    change({ date });
    if (!y || numbered.own || y === numbered.year) return;
    const n = ++asked.current;
    setNumbered({ year: y, own: false });
    change({ number: '' });
    const next = await client.orders(y).then((r) => r.nextNumber, () => ''); // unknown: the person writes it
    if (n === asked.current) change({ number: next });
  };
  const pickEmployee = async (id: string | null) => {
    change({ employeeId: id });
    const n = ++personSeq.current;
    // What was typed about the person before belongs to that person.
    setAnswers((a) => Object.fromEntries(Object.entries(a).filter(([k]) => !isPersonal(k as Place['id']))));
    if (!id) return setPerson({ state: 'none', data: null });
    setPerson({ state: 'loading', data: null });
    const data = await client.orderPerson(id).catch(() => null);
    if (n === personSeq.current) setPerson(data?.employee ? { state: 'ready', data } : { state: 'failed', data: null });
  };
  const pickTemplate = (id: string) => {
    const next = templates?.find((x) => x.id === id) ?? null;
    if (!next && edited && !f.body) change({ body: text }); // the edited text is not thrown away with the template
    setTemplate(next);
    change(next ? { templateId: next.id, kind: next.kind, title: next.name } : { templateId: null, title: '' });
  };

  const employee = page.employees.find((p) => p.id === f.employeeId) ?? null;
  /** What the system knows about a place itself, '' when nothing. */
  const known = (p: Place): string => {
    const d = person.data?.details;
    const e = person.data?.employee;
    switch (p.id) {
      case 'fullName': return d?.lastName && d.firstName ? [d.lastName, d.firstName, d.middleName].filter(Boolean).join(' ') : (employee?.name ?? '');
      case 'position': return d?.position ?? '';
      case 'department': return e?.department ?? '';
      case 'birthDate': return d?.birthDate ?? '';
      case 'passport': return d?.passportNumber ?? '';
      case 'pinfl': return d?.pinfl ?? '';
      case 'address': return d?.address ?? '';
      case 'hiredOn': return (f.kind === 'hire' && f.from) || (e?.hiredOn ?? '');
      case 'orderNumber': return f.number;
      case 'orderDate': return f.date;
      case 'from': return away || start ? (f.from ?? '') : '';
      case 'to': return away ? (f.to ?? '') : '';
      case 'days': return away ? dayCount(f.from, f.to) : '';
      case 'organisation': return letterhead.fullName || page.organization;
      case 'head': return letterhead.headName;
      case 'headPosition': return letterhead.headPosition;
      case 'city': return letterhead.city;
      default: return '';
    }
  };
  const valueOf = (p: Place) => written(p, (formField(p.id, f.kind) ? undefined : answers[p.key]) ?? known(p), lang);
  const loadingPerson = person.state === 'loading';
  const own = places.filter((p) => !formField(p.id, f.kind)); // the rest has its field in the form already
  const ownDays = (p: Place) => p.id === 'days' && away; // counted from the two dates as soon as they are there
  const filled = own.filter((p) => known(p).trim());
  const noPerson = !f.employeeId && f.kind !== 'other'; // the details come with the employee, who has to be chosen first
  const questions = own.filter((p) => !known(p).trim() && !ownDays(p) && !((loadingPerson || noPerson) && isPersonal(p.id)));

  const autoParts = fillParts(tokens, valueOf);
  const auto = partsText(autoParts);
  const edited = manual !== null && manual.text !== manual.base;
  const stale = edited && manual.base !== auto && !loadingPerson;
  const text = !template ? f.body : edited ? manual.text : auto;
  const parts: Part[] = !template || edited ? [{ text }] : autoParts;
  // In a text changed by hand the empty places are the braces still in it, except those that came in with a value.
  const values = places.map(valueOf);
  const missing = !template ? [] : edited ? placesOf(parseTemplate(text).tokens.filter((x) => 'text' in x || !values.some((v) => v.includes(x.raw)))) : missingPlaces(places, valueOf);
  const left = [
    ...(template && noPerson ? [ot(lang, 'employee')] : []),
    ...missing.filter((p) => edited || !((noPerson || loadingPerson) && isPersonal(p.id)) && !(ownDays(p) && answers[p.key] === undefined)).map((p) => label(p)),
  ];
  function label(p: Place): string {
    switch (formField(p.id, f.kind)) {
      case 'number': return ot(lang, 'number');
      case 'date': return ot(lang, 'date');
      case 'from': return ot(lang, start ?? 'from');
      case 'to': return ot(lang, 'to');
      default: return p.name;
    }
  }

  const typed = numbered.own || manual !== null || Object.values(answers).some(Boolean) || (Object.keys(first) as Array<keyof NewOrder>).some((k) => k !== 'number' && f[k] !== first[k]);
  const close = () => (typed ? setLeaving(true) : onClose());
  const basics = Boolean(f.number.trim() && f.date && (f.employeeId || f.kind === 'other') && (!away || (f.from && f.to && f.to >= f.from)));
  const ready = basics && missing.length === 0 && !stale && !(template && loadingPerson);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const title = (f.title.trim() || template?.name) ?? '';
      await client.createOrder({ ...f, number: f.number.trim(), from: away || start ? f.from : null, to: away ? f.to : null, title: template || f.kind === 'other' ? title : '', body: text, absenceTypeId: away ? f.absenceTypeId : null });
      onSaved(Number(f.date.slice(0, 4)));
    } catch (x) {
      setErr(errorText(lang, x));
      setBusy(false);
    }
  };
  const answer = (key: string, v: string) => setAnswers((a) => ({ ...a, [key]: v }));
  const field = (p: Place, value: string) =>
    p.date && (value === '' || /^\d{4}-\d{2}-\d{2}$/.test(value)) ? (
      <DateTimePicker key={p.key} label={label(p)} mode="date" lang={lang} value={value} onChange={(e) => answer(p.key, e.target.value)} data-testid="order-place" />
    ) : (
      <TextField key={p.key} label={label(p)} value={value} onChange={(e) => answer(p.key, e.target.value)} autoComplete="off" data-testid="order-place" />
    );

  return (
    <>
      <Dialog
        open
        onClose={close}
        dismissible={!busy}
        dismissOnBackdrop={false}
        wide
        title={ot(lang, 'add')}
        closeLabel={ot(lang, 'close')}
        footer={
          <>
            <Button variant="secondary" onClick={close} disabled={busy}>{ot(lang, 'cancel')}</Button>
            <Button type="submit" form="order-f" variant="primary" loading={busy} disabled={!ready} data-testid="order-save">{ot(lang, 'save')}</Button>
          </>
        }
      >
        <div className="ord-compose">
          <form id="order-f" className="form ord-form" onSubmit={(e) => void submit(e)} data-testid="order-form">
            <Select label={ot(lang, 'template')} hint={ot(lang, templates && !templates.length ? 'templateNone' : 'templateHint')} value={f.templateId ?? ''} onChange={(e) => pickTemplate(e.target.value)} data-testid="order-template">
              <option value="">{ot(lang, 'noTemplate')}</option>
              {ORDER_KINDS.map((k) => {
                const of = templates?.filter((x) => x.kind === k) ?? [];
                return of.length ? <optgroup key={k} label={kindName(lang, k)}>{of.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup> : null;
              })}
            </Select>
            {template ? null : (
              <Select label={ot(lang, 'kind')} value={f.kind} onChange={(e) => change({ kind: e.target.value as OrderKind })} data-testid="order-kind">
                {ORDER_KINDS.map((k) => <option key={k} value={k}>{kindName(lang, k)}</option>)}
              </Select>
            )}
            {/* Without a template the kind is the title; "other" says nothing, so it may have its own. */}
            {template || f.kind === 'other' ? <TextField label={ot(lang, 'title')} maxLength={200} value={f.title} onChange={(e) => change({ title: e.target.value })} autoComplete="off" data-testid="order-title" /> : null}
            <Select label={ot(lang, 'employee')} value={f.employeeId ?? ''} onChange={(e) => void pickEmployee(e.target.value || null)} data-testid="order-employee">
              <option value="">{ot(lang, f.kind === 'other' ? 'noEmployee' : 'pick')}</option>
              {page.employees.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
            <div className="ord-form__two">
              <TextField label={ot(lang, 'number')} required maxLength={30} value={f.number} onChange={(e) => { asked.current++; setNumbered({ ...numbered, own: true }); change({ number: e.target.value }); }} autoComplete="off" data-testid="order-number" />
              <DateTimePicker label={ot(lang, 'date')} mode="date" lang={lang} required value={f.date} onChange={(e) => void pickDate(e.target.value)} data-testid="order-date" />
            </div>
            {away ? (
              <>
                <div className="ord-form__two">
                  <DateTimePicker label={ot(lang, 'from')} mode="date" lang={lang} required value={f.from ?? ''} onChange={(e) => change({ from: e.target.value || null })} data-testid="order-from" />
                  <DateTimePicker label={ot(lang, 'to')} mode="date" lang={lang} required min={f.from ?? undefined} error={backwards ? ot(lang, 'errEnd') : undefined} value={f.to ?? ''} onChange={(e) => change({ to: e.target.value || null })} data-testid="order-to" />
                </div>
                {page.absenceTypes.length ? (
                  <Select label={ot(lang, 'timesheet')} hint={ot(lang, f.absenceTypeId ? 'timesheetHint' : 'timesheetPaper')} value={f.absenceTypeId ?? ''} onChange={(e) => change({ absenceTypeId: e.target.value || null })} data-testid="order-absence">
                    <option value="">{ot(lang, 'timesheetNone')}</option>
                    {page.absenceTypes.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </Select>
                ) : null}
              </>
            ) : hasStart(f.kind) && start ? (
              <DateTimePicker label={ot(lang, start)} mode="date" lang={lang} value={f.from ?? ''} onChange={(e) => change({ from: e.target.value || null })} data-testid="order-from" />
            ) : null}
            {template ? (
              <>
                {loadingPerson ? <LoadingState label={ot(lang, 'person')} /> : null}
                {person.state === 'failed' ? <Alert tone="info">{ot(lang, 'personFailed')}</Alert> : null}
                {questions.length ? (
                  <fieldset className="ord-form__set" data-testid="order-questions">
                    <legend>{ot(lang, 'toFill')}</legend>
                    {questions.map((p) => field(p, answers[p.key] ?? ''))}
                  </fieldset>
                ) : null}
                {filled.length ? (
                  <fieldset className="ord-form__set" data-testid="order-known">
                    <legend>{ot(lang, 'filled')}</legend>
                    {filled.map((p) =>
                      answers[p.key] !== undefined ? (
                        field(p, answers[p.key]!)
                      ) : (
                        <div key={p.key} className="ord-known">
                          <span><span className="muted">{p.name}:</span> {valueOf(p)}</span>
                          <Button size="sm" variant="ghost" icon={<IconEdit size={16} />} aria-label={`${ot(lang, 'edit')}: ${p.name}`} onClick={() => answer(p.key, known(p))}>{ot(lang, 'edit')}</Button>
                        </div>
                      ),
                    )}
                  </fieldset>
                ) : null}
                {manual ? <TextArea label={ot(lang, 'text')} hint={ot(lang, 'editHint')} rows={12} maxLength={20_000} value={text} onChange={(e) => setManual({ text: e.target.value, base: edited ? manual.base : auto })} data-testid="order-text" /> : null}
                {stale ? (
                  <Alert tone="warning">
                    {ot(lang, 'stale')}
                    <span className="ord-stale">
                      <Button size="sm" variant="secondary" onClick={() => setRefilling(true)} data-testid="order-refill">{ot(lang, 'refill')}</Button>
                      <Button size="sm" variant="secondary" onClick={() => setManual({ text: manual.text, base: auto })} data-testid="order-keep-text">{ot(lang, 'keepText')}</Button>
                    </span>
                  </Alert>
                ) : manual ? (
                  <Button className="ord-form__act" variant="secondary" icon={<IconRefresh size={18} />} onClick={() => (edited ? setRefilling(true) : setManual(null))} data-testid="order-refill">{ot(lang, 'refill')}</Button>
                ) : (
                  <Button className="ord-form__act" variant="secondary" icon={<IconEdit size={18} />} disabled={loadingPerson} onClick={() => setManual({ text: auto, base: auto })} data-testid="order-edit-text">{ot(lang, 'editText')}</Button>
                )}
                {left.length ? <p className="muted ord-left" role="status" data-testid="order-left">{ot(lang, 'left', { n: [...new Set(left)].join(', ') })}</p> : null}
              </>
            ) : (
              <TextArea label={ot(lang, 'text')} hint={ot(lang, 'textHint')} rows={5} maxLength={20_000} value={f.body} onChange={(e) => change({ body: e.target.value })} data-testid="order-text" />
            )}
            {err ? <Alert tone="danger">{err}</Alert> : null}
          </form>
          <section className="ord-preview" aria-label={ot(lang, 'preview')} data-testid="order-preview">
            <p className="ord-preview__name">{ot(lang, 'preview')}</p>
            <div className="ord-preview__sheet">
              <OrderDoc
                o={{ number: f.number, date: f.date, kind: f.kind, title: template ? f.title.trim() || template.name : f.kind === 'other' ? f.title.trim() : '', employee: employee?.name ?? null, department: null, from: away || start ? f.from : null, to: away ? f.to : null, cancelledAt: null, body: text }}
                parts={parts}
                organization={page.organization}
                letterhead={letterhead}
                lang={lang}
              />
            </div>
          </section>
        </div>
      </Dialog>
      <ConfirmDialog open={leaving} title={ot(lang, 'add')} message={ot(lang, 'leaveAsk')} confirmLabel={ot(lang, 'close')} cancelLabel={ot(lang, 'leaveStay')} closeLabel={ot(lang, 'close')} danger onConfirm={onClose} onCancel={() => setLeaving(false)} confirmTestId="order-leave" />
      <ConfirmDialog open={refilling} title={ot(lang, 'refill')} message={ot(lang, 'refillAsk')} confirmLabel={ot(lang, 'refill')} cancelLabel={ot(lang, 'keep')} closeLabel={ot(lang, 'close')} danger onConfirm={() => { setManual(null); setRefilling(false); }} onCancel={() => setRefilling(false)} confirmTestId="order-refill-yes" />
    </>
  );
}
