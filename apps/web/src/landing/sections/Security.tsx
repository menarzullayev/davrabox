import { tx } from '../../home/text';
import type { Key, Lang } from '../../i18n';
import { IconDownload, IconKey, IconLock, IconShieldCheck, type IconComponent } from '../../ui';
import { REPO_URL } from '../menu';

const ITEMS: ReadonlyArray<{ icon: IconComponent; title: Key; text: Key }> = [
  { icon: IconLock, title: 'lnSec1T', text: 'lnSec1D' },
  { icon: IconDownload, title: 'lnSec2T', text: 'lnSec2D' },
  { icon: IconKey, title: 'lnSec3T', text: 'lnSec3D' },
  { icon: IconShieldCheck, title: 'lnSec4T', text: 'lnSec4D' },
];

/** The band under the hero: what stays under the organisation's control. Every line is a feature the product has today. */
export function Security({ lang }: { lang: Lang }) {
  return (
    <section className="ln-sec" id="ln-security" aria-labelledby="ln-sec-h">
      <div className="ln-sec__head">
        <div className="ln-head">
          <h2 className="ln-h2" id="ln-sec-h">{tx(lang, 'lnSecTitle')}</h2>
          <p className="ln-lead">{tx(lang, 'lnSecLead')}</p>
        </div>
        <a className="ln-sec__chip" href={REPO_URL} target="_blank" rel="noopener noreferrer">
          {tx(lang, 'lnSecOpen')}
          <span className="ln-sr"> ({tx(lang, 'lnTrustExternal')})</span>
        </a>
      </div>
      <ul className="ln-sec__grid">
        {ITEMS.map(({ icon: Icon, title, text }) => (
          <li key={title} className="ln-sec__item">
            <span className="ln-tile__icon"><Icon size={20} /></span>
            <h3 className="ln-sec__title">{tx(lang, title)}</h3>
            <p className="ln-tile__text">{tx(lang, text)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
