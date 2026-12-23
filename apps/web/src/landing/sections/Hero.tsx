import { tx } from '../../home/text';
import type { Lang } from '../../i18n';
import { IconChevronRight } from '../../ui';
import { ButtonLink } from '../../ui/ButtonLink';
import { signedInHere } from '../session';
import { JoinForm } from '../JoinForm';
import { MeetingVignette } from './Vignettes';

export interface HeroProps {
  lang: Lang;
  navigate: (url: string) => void;
}

export function Hero({ lang, navigate }: HeroProps) {
  const signedIn = signedInHere();
  return (
    <section className="ln-hero" aria-labelledby="ln-hero-title">
      <div className="ln-hero__copy">
        <p className="ln-kicker">{tx(lang, 'lnHeroKicker')}</p>
        <h1 className="ln-hero__title" id="ln-hero-title">
          {tx(lang, 'lnHeroTitle')}
        </h1>
        <p className="ln-hero__text">{tx(lang, 'lnHeroText')}</p>
        <div className="ln-hero__cta">
          <ButtonLink href={signedIn ? '/' : '/signup'} variant="primary" size="lg" iconEnd={<IconChevronRight size={18} />}>
            {tx(lang, signedIn ? 'lnOpenApp' : 'lnStartFree')}
          </ButtonLink>
        </div>
        {signedIn ? null : <p className="ln-hero__note">{tx(lang, 'lnHeroNote')}</p>}
        <JoinForm lang={lang} navigate={navigate} testId="landing-join" id="join" />
      </div>
      <div className="ln-hero__art">
        <MeetingVignette lang={lang} />
      </div>
    </section>
  );
}
