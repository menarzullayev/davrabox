import { tx } from '../../home/text';
import type { Key, Lang } from '../../i18n';
import { IconCamera, IconCheck, IconClock, type IconComponent } from '../../ui';
import { KioskVignette, SecurityVignette } from './Vignettes';

interface Props {
  lang: Lang;
}

/**
 * What the system does, in one place: the two modules of SamMeet (video meetings and employee attendance), each with a
 * short list of what it covers. Everything listed works today; no statistics, customers or logos (owner decision
 * 2026-12-20: the page says plainly what the system is, everything else was removed).
 */
export const MODULES: ReadonlyArray<{ id: 'meet' | 'attendance'; icon: IconComponent; title: Key; lead: Key; items: Key[] }> = [
  {
    id: 'meet',
    icon: IconCamera,
    title: 'lnModMeetT',
    lead: 'lnModMeetD',
    items: ['lnModMeet1', 'lnModMeet2', 'lnModMeet3', 'lnModMeet4', 'lnModMeet5'],
  },
  {
    id: 'attendance',
    icon: IconClock,
    title: 'lnModAttT',
    lead: 'lnModAttD',
    items: ['lnModAtt1', 'lnModAtt2', 'lnModAtt3', 'lnModAtt4', 'lnModAtt5'],
  },
];

export function Modules({ lang }: Props) {
  return (
    <section className="ln-section" id="capabilities" aria-labelledby="ln-mod-h">
      <div className="ln-head">
        <h2 className="ln-h2" id="ln-mod-h">
          {tx(lang, 'lnModTitle')}
        </h2>
        <p className="ln-lead">{tx(lang, 'lnModLead')}</p>
      </div>
      <ul className="ln-modules">
        {MODULES.map(({ id, icon: Icon, title, lead, items }) => (
          <li key={id} className="ln-tile ln-module" data-module={id} data-testid={`module-${id}`}>
            <div className="ln-module__body">
              <span className="ln-tile__icon">
                <Icon size={24} />
              </span>
              <h3 className="ln-module__title">{tx(lang, title)}</h3>
              <p className="ln-tile__text">{tx(lang, lead)}</p>
              <ul className="ln-plan__list">
                {items.map((k) => (
                  <li key={k}>
                    <IconCheck size={18} className="ln-plan__tick" />
                    <span>{tx(lang, k)}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="ln-module__art">{id === 'meet' ? <SecurityVignette lang={lang} /> : <KioskVignette lang={lang} />}</div>
          </li>
        ))}
      </ul>
    </section>
  );
}
