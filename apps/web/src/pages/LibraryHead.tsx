import type { ReactNode } from 'react';
import type { Lang } from '../i18n';
import { tx } from '../home/text';
import { pathFor } from '../shell/nav';
import { PageHead } from './PageHead';

/**
 * The shared head of the Library (owner request: recordings and whiteboards are one place, two tabs). The tabs are links,
 * so /recordings and /whiteboards stay real addresses; the page's main action sits on the right.
 */
export function LibraryHead({ lang, tab, lead, action }: { lang: Lang; tab: 'recordings' | 'whiteboards'; lead?: ReactNode; action?: ReactNode }) {
  return (
    <PageHead
      title={tx(lang, 'shLibrary')}
      lead={lead}
      actions={action}
      tabs={{
        label: tx(lang, 'lbTabs'),
        current: tab,
        items: [
          { id: 'recordings', label: tx(lang, 'shRecordings'), href: pathFor('recordings'), testId: 'lb-tab-recordings' },
          { id: 'whiteboards', label: tx(lang, 'shWhiteboards'), href: pathFor('whiteboards'), testId: 'lb-tab-whiteboards' },
        ],
      }}
    />
  );
}
