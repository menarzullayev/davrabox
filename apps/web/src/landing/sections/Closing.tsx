import { tx } from '../../home/text';
import type { Lang } from '../../i18n';
import { ActionBar } from '../../ui';
import { ButtonLink } from '../../ui/ButtonLink';

/** The last call to action before the footer. */
export function Closing({ lang }: { lang: Lang }) {
  return (
    <section className="ln-closing" aria-labelledby="ln-closing-h">
      <div className="ln-closing__text">
        <h2 className="ln-h2" id="ln-closing-h">{tx(lang, 'lnCtaTitle')}</h2>
        <p className="ln-lead">{tx(lang, 'lnHeroNote')}</p>
      </div>
      <ActionBar context="inline" align="end">
        <ButtonLink href="/app/signup" variant="primary" size="lg">{tx(lang, 'lnStartFree')}</ButtonLink>
      </ActionBar>
    </section>
  );
}
