import { tx } from '../../home/text';
import type { Lang } from '../../i18n';
import { ActionBar } from '../../ui';
import { ButtonLink } from '../../ui/ButtonLink';
import { CONTACT_EMAIL } from './Footer';

/**
 * The last call to action before the footer: "Start free" opens a personal account; organisations are opened only by the
 * platform administrator, so the second, quieter button writes to the operator instead of promising a self-serve sign-up.
 */
export function Closing({ lang }: { lang: Lang }) {
  return (
    <section className="ln-closing" aria-labelledby="ln-closing-h">
      <div className="ln-closing__text">
        <h2 className="ln-h2" id="ln-closing-h">{tx(lang, 'lnCtaTitle')}</h2>
        <p className="ln-lead">{tx(lang, 'lnHeroNote')}</p>
      </div>
      <ActionBar context="inline" align="end">
        <ButtonLink href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(tx(lang, 'lnPriceMailSubject'))}`} data-org-request="" variant="secondary" size="lg" data-testid="closing-contact">
          {tx(lang, 'lnCtaOrg')}
        </ButtonLink>
        <ButtonLink href="/signup" variant="primary" size="lg">{tx(lang, 'lnStartFree')}</ButtonLink>
      </ActionBar>
    </section>
  );
}
