import type { ReactNode } from 'react';
import type { Lang } from '../i18n';
import { IconRecord, IconWhiteboard } from '../ui';
import { tx } from '../home/text';
import { onLinkClick, pathFor } from '../shell/nav';

/**
 * The shared head of the Library (owner request: recordings and whiteboards are one place, two tabs). The tabs are links,
 * so /app/recordings and /app/whiteboards stay real addresses; the page's main action sits on the right.
 */
export function LibraryHead({ lang, tab, action }: { lang: Lang; tab: 'recordings' | 'whiteboards'; action?: ReactNode }) {
  const tabs = [
    { id: 'recordings' as const, label: tx(lang, 'shRecordings'), Icon: IconRecord },
    { id: 'whiteboards' as const, label: tx(lang, 'shWhiteboards'), Icon: IconWhiteboard },
  ];
  return (
    <header className="pg-head lb-head">
      <div className="lb-head__top">
        <div className="lb-head__text">
          <h1 className="pg-title">{tx(lang, 'shLibrary')}</h1>
          <p className="pg-lead">{tx(lang, 'lbLead')}</p>
        </div>
        {action ? <div className="lb-head__action">{action}</div> : null}
      </div>
      <nav className="lb-tabs" aria-label={tx(lang, 'lbTabs')}>
        {tabs.map(({ id, label, Icon }) => (
          <a key={id} className="lb-tab" href={pathFor(id)} aria-current={tab === id ? 'page' : undefined} data-testid={`lb-tab-${id}`} onClick={(e) => onLinkClick(e, pathFor(id))}>
            <Icon size={18} />
            <span>{label}</span>
          </a>
        ))}
      </nav>
    </header>
  );
}
