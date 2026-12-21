import { tx } from '../../home/text';
import type { Lang } from '../../i18n';
import { IconCamera, IconCheckCircle, IconHand, IconLock, IconMic, IconPhoneOff, IconScreenShare } from '../../ui';

/*
 * Product vignettes of the landing page, drawn in HTML and CSS (initials instead of photos). The people and numbers are
 * made-up demo data, not translated; the labels around them come from the dictionaries. Decorative: the figure carries the
 * accessible name, everything inside is hidden from assistive technology.
 */

const RING: ReadonlyArray<{ id: string; initials: string; name: string; speaker?: boolean }> = [
  { id: 'az', initials: 'AZ', name: 'A. Zokirov' },
  { id: 'dn', initials: 'DN', name: 'D. Nazarova', speaker: true },
  { id: 'nf', initials: 'NF', name: 'N. Fayzullaeva' },
  { id: 'mk', initials: 'MK', name: 'M. Karimov' },
  { id: 'tb', initials: 'TB', name: 'T. Bekchanov' },
  { id: 'sr', initials: 'SR', name: 'S. Rahimov' },
];

/** The meeting window of the hero: participants on a ring (the Davra layout), a shared screen in the middle, the call controls below. */
export function MeetingVignette({ lang }: { lang: Lang }) {
  return (
    <figure className="ln-vg ln-meet" role="img" aria-label={tx(lang, 'lnHeroShotAlt')}>
      <div className="ln-meet__bar" aria-hidden="true">
        <span className="ln-meet__code">
          <IconLock size={14} />
          482 9103 6512
        </span>
        <span className="ln-meet__enc">{tx(lang, 'lnVgE2ee')}</span>
        <span className="ln-vg__chip ln-meet__mode">{tx(lang, 'lnVgDavra')}</span>
      </div>
      <div className="ln-meet__stage" aria-hidden="true">
        <span className="ln-meet__orbit" />
        {RING.map((p) => (
          <span key={p.id} className="ln-meet__p" data-pos={p.id} data-speaker={p.speaker ? '' : undefined}>
            <span className="ln-vg__avatar">{p.initials}</span>
            <span className="ln-meet__name">{p.name}</span>
          </span>
        ))}
        <div className="ln-meet__screen">
          <p className="ln-meet__screen-title">
            <span>{tx(lang, 'lnVgShare', { name: 'D. Nazarova' })}</span>
            <i className="ln-vg__dot" />
          </p>
          <p className="ln-meet__agenda-title">{tx(lang, 'lnVgAgenda')}</p>
          <p className="ln-meet__row">
            <span>{tx(lang, 'lnVgAg1')}</span>
            <code>OIDC</code>
          </p>
          <p className="ln-meet__row">
            <span>{tx(lang, 'lnVgAg2')}</span>
            <code>09:00</code>
          </p>
          <p className="ln-meet__row">
            <span>{tx(lang, 'lnVgAg3')}</span>
            <code>PDF</code>
          </p>
        </div>
      </div>
      <div className="ln-meet__controls" aria-hidden="true">
        <span className="ln-meet__ctl"><IconMic size={18} /></span>
        <span className="ln-meet__ctl"><IconCamera size={18} /></span>
        <span className="ln-meet__ctl" data-tone="share"><IconScreenShare size={18} /></span>
        <span className="ln-meet__ctl" data-tone="hand"><IconHand size={18} /></span>
        <span className="ln-meet__ctl" data-tone="end"><IconPhoneOff size={18} /></span>
      </div>
    </figure>
  );
}

/** Waiting room and security code of a locked meeting. */
export function SecurityVignette({ lang }: { lang: Lang }) {
  return (
    <div className="ln-vg ln-vgcard" aria-hidden="true">
      <p className="ln-vgcard__head">
        <strong>{tx(lang, 'lnVgSecT')}</strong>
        <span className="ln-vg__chip">{tx(lang, 'lnVgLocked')}</span>
      </p>
      <div className="ln-vgcard__box">
        <p className="ln-vgcard__label">{tx(lang, 'lnVgCodeLabel')}</p>
        <p className="ln-vgcard__code">4892 1704 3361</p>
      </div>
      <div className="ln-vgcard__box ln-vgcard__who">
        <span className="ln-vg__avatar ln-vg__avatar--sm">DN</span>
        <span className="ln-vgcard__person">
          <strong>D. Nazarova</strong>
          <small>{tx(lang, 'lnVgWaiting')}</small>
        </span>
        <span className="ln-vg__pill">{tx(lang, 'lnVgAdmit')}</span>
      </div>
    </div>
  );
}

/** A check-in at the office kiosk and the monthly timesheet it feeds. */
export function KioskVignette({ lang }: { lang: Lang }) {
  return (
    <div className="ln-vg ln-vgcard" aria-hidden="true">
      <p className="ln-vgcard__head ln-vgcard__who">
        <span className="ln-vg__avatar ln-vg__avatar--sm">AK</span>
        <span className="ln-vgcard__person">
          <strong>A. Karimov</strong>
          <small>{tx(lang, 'lnVgKiosk')}</small>
        </span>
        <code className="ln-vgcard__time">08:58</code>
      </p>
      <p className="ln-vgcard__ok">
        <IconCheckCircle size={18} />
        <span>{tx(lang, 'lnVgVerified')}</span>
      </p>
      <div className="ln-vgcard__box ln-vgcard__sheet">
        <span className="ln-vgcard__person">
          <strong>{tx(lang, 'lnVgSheet')}</strong>
          <small>{tx(lang, 'lnVgSheetNote')}</small>
        </span>
        <span className="ln-vgcard__chips">
          <code>Excel</code>
          <code>CSV</code>
          <code>PDF</code>
        </span>
      </div>
    </div>
  );
}
