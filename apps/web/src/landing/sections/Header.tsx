import { tx } from '../../home/text';
import { AppearanceControls } from '../../home/AppearanceControls';
import type { Lang } from '../../i18n';
import { LanguageMenu, Logo, type ThemeChoice } from '../../ui';
import { ButtonLink } from '../../ui/ButtonLink';
import { hasLiveSession } from '../session';
import { MegaMenu, MenuSheet } from './MegaMenu';

export interface HeaderProps {
  lang: Lang;
  onLang: (l: Lang) => void;
  theme: ThemeChoice;
  onTheme: (v: ThemeChoice) => void;
}

/** Shared header of the landing page and /help: mega-menu on wide screens, a menu sheet on narrow ones (decision 6). */
export function Header({ lang, onLang, theme, onTheme }: HeaderProps) {
  // Signed in (this tab): "Open app" instead of "Sign in / Start free" (decision 41), so /help or /privacy does not look like a sign-out.
  const signedIn = hasLiveSession();
  return (
    <header className="ln-header">
      <div className="ln-header__in">
        <a className="ln-brand" href="/" aria-label="SamMeet">
          <Logo height={30} />
        </a>
        <MegaMenu lang={lang} />
        <span className="ln-spacer" />
        <LanguageMenu lang={lang} onLang={onLang} />
        <AppearanceControls lang={lang} onLang={onLang} theme={theme} onTheme={onTheme} />
        {signedIn ? (
          <ButtonLink href="/app" variant="primary" data-testid="open-app">
            {tx(lang, 'lnOpenApp')}
          </ButtonLink>
        ) : (
          <>
            <ButtonLink className="ln-signin" href="/app" variant="secondary">
              {tx(lang, 'lnSignIn')}
            </ButtonLink>
            <ButtonLink href="/app/signup" variant="primary">
              {tx(lang, 'lnStartFree')}
            </ButtonLink>
          </>
        )}
        <MenuSheet lang={lang} />
      </div>
    </header>
  );
}
