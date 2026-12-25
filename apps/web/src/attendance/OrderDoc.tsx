import type { Lang } from '../i18n';
import type { HrOrder, Letterhead } from './hrApi';
import { day } from './HrViews';
import { kindName, ot, type OrdKey } from './i18n-orders';
import { lines, type Part } from './order-places';

export const NO_LETTERHEAD: Letterhead = { fullName: '', city: '', address: '', tin: '', headName: '', headPosition: '' };
export const period = (o: Pick<HrOrder, 'from' | 'to'>, lang: Lang) => (o.from ? (o.to && o.to !== o.from ? `${day(o.from, lang)} – ${day(o.to, lang)}` : day(o.from, lang)) : '–');
type Sheet = Pick<HrOrder, 'number' | 'date' | 'kind' | 'title' | 'employee' | 'department' | 'from' | 'to' | 'cancelledAt' | 'body'>;

/** «BUYURAMAN:», «ПРИКАЗЫВАЮ:» on a line of its own stands in the middle, as orders are written. */
const isVerb = (s: string) => /^[^\p{Ll}\d]{4,40}:$/u.test(s.trim());

/**
 * The order as a sheet of paper: read in the dialog, as the preview of a new order (`parts`, with the empty places marked), and once
 * more at the end of the page for the printer (orders.css).
 */
export function OrderDoc({ o, organization, letterhead, lang, parts }: { o: Sheet; organization: string; letterhead?: Letterhead; lang: Lang; parts?: Part[] }) {
  const h = letterhead ?? NO_LETTERHEAD;
  // An order without a title was written without a template: its text need not say who and when, so the sheet does.
  const facts: Array<[OrdKey, string | null]> = o.title ? [] : [['employee', o.employee], ['department', o.department], ['period', o.from ? period(o, lang) : null]];
  const body = lines(parts ?? [{ text: o.body }]);
  return (
    <article className="ord-doc">
      <header className="ord-doc__head">
        <p className="ord-doc__org">{h.fullName || organization}</p>
        {h.address ? <p>{h.address}</p> : null}
        {h.tin ? <p>{ot(lang, 'docTin')}: {h.tin}</p> : null}
      </header>
      <p className="ord-doc__title">{ot(lang, 'docTitle', { n: o.number })}</p>
      <p className="ord-doc__row">
        <span>{o.date ? day(o.date, lang) : ''}</span>
        <span>{h.city}</span>
      </p>
      {o.cancelledAt ? <p className="ord-doc__void">{ot(lang, 'cancelled')}: {day(o.cancelledAt, lang)}</p> : null}
      <p className="ord-doc__kind">{o.title || kindName(lang, o.kind)}</p>
      {facts.some(([, v]) => v) ? (
        <dl>
          {facts.map(([k, v]) => (v ? <div key={k}><dt>{ot(lang, k)}</dt><dd>{v}</dd></div> : null))}
        </dl>
      ) : null}
      {body.some((l) => l.length) ? (
        <div className="ord-doc__body">
          {body.map((l, i) => (
            <p key={i} data-verb={isVerb(l.map((x) => x.text).join('')) ? '' : undefined}>
              {l.map((x, j) => (x.missing ? <mark key={j}>{x.text}</mark> : x.text))}
            </p>
          ))}
        </div>
      ) : null}
      <div className="ord-doc__sign">
        <span className="ord-doc__line">
          <span>{h.headPosition || ot(lang, 'docHead')}</span>
          <i />
          <span>{h.headName}</span>
        </span>
        {o.employee ? (
          <div className="ord-doc__seen">
            <p>{ot(lang, 'docSeen')}:</p>
            <span className="ord-doc__line">
              <span>{o.employee}</span>
              <i />
              <span>{ot(lang, 'seenDate')}</span>
              <i />
            </span>
          </div>
        ) : null}
      </div>
    </article>
  );
}
