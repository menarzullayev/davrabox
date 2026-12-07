import type { ReactNode } from 'react';
import type { Lang } from '../i18n';
import { IconRecord, IconWhiteboard } from '../ui';
import { tx } from '../home/text';
import { pathFor } from '../shell/nav';
import { PageHead } from './PageHead';

/**
 * The shared head of the Library (owner request: recordings and whiteboards are one place, two tabs). The tabs are links,
 * so /app/recordings and /app/whiteboards stay real addresses; the page's main action sits on the right.
 */
export function LibraryHead({ lang, tab, action }: { lang: Lang; tab: 'recordings' | 'whiteboards'; action?: ReactNode }) {
  return (
    <PageHead
      title={tx(lang, 'shLibrary')}
      lead={tx(lang, 'lbLead')}
      actions={action}
      tabs={{
        label: tx(lang, 'lbTabs'),
        current: tab,
        items: [
          { id: 'recordings', label: tx(lang, 'shRecordings'), href: pathFor('recordings'), icon: IconRecord, testId: 'lb-tab-recordings' },
          { id: 'whiteboards', label: tx(lang, 'shWhiteboards'), href: pathFor('whiteboards'), icon: IconWhiteboard, testId: 'lb-tab-whiteboards' },
        ],
      }}
    />
  );
}
