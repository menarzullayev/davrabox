import { useEffect, useState } from 'react';
import { t, type Lang } from '../i18n';
import { setPref, usePrefs } from '../prefs';
import { ThemeToggle } from '../home/AppearanceControls';
import { Button, LanguageMenu, Logo } from '../ui';
import { LegalLinks } from './LegalLinks';
import { PRIVACY_TEXT } from './legal-privacy';
import { TERMS_TEXT } from './legal-terms';
import type { LegalDoc } from './legal-types';
import './privacy.css';

export type LegalKind = 'privacy' | 'terms';

function cameFromHere(): boolean {
  if (!document.referrer) return false;
  try {
    return new URL(document.referrer).origin === location.origin;
  } catch {
    return false;
  }
}

/**
 * A static, accessible page for the privacy notice or the terms. No sign-in, no backend call. The text lives in legal-privacy.ts / legal-terms.ts.
 */
export function PrivacyPage({ kind, initialLang }: { kind: LegalKind; initialLang?: Lang }) {
  // `initialLang` (tests, previews) is a starting value for this visit only: nothing is saved by it.
  // A lazy initializer runs once, before usePrefs below reads the value (useMemo is only a cache and may re-run or be dropped).
  useState(() => {
    if (initialLang) setPref('lang', initialLang, { persist: false });
    return null;
  });
  const prefs = usePrefs();
  const lang: Lang = prefs.lang;
  const doc: LegalDoc = (kind === 'privacy' ? PRIVACY_TEXT : TERMS_TEXT)[lang];

  useEffect(() => {
    document.title = `${doc.title} - SamMeet`;
  }, [lang, doc.title]);
  // The page is drawn after it is opened, so the browser has not found the part an address names (/privacy#legal-profile).
  useEffect(() => {
    const id = location.hash.slice(1);
    if (/^legal-[a-z-]+$/.test(id)) document.getElementById(id)?.scrollIntoView?.();
  }, []);


  /**
   * Back to where the person came from, but only when that was a page of this site: history.length also counts other
   * sites and the new-tab page, so a link from elsewhere (or a page opened directly) goes to the application instead.
   */
  const goBack = () => {
    if (cameFromHere() && history.length > 1) history.back();
    else location.assign('/app');
  };

  return (
    <div className="legal">
      <header className="legal__bar">
        <a href="/" className="legal__home" aria-label={t(lang, 'privBackHome')}>
          <Logo height={28} />
        </a>
        <span className="legal__langs">
          <LanguageMenu />
          <ThemeToggle />
        </span>
        {/* One row on a phone (device test 2026-12-02: the icons wrapped under the logo): the text of Back hides below 30rem, the arrow and aria-label stay. */}
        <Button variant="secondary" size="sm" className="legal__back" data-testid="legal-back" aria-label={t(lang, 'hJoinBack')} onClick={goBack}>
          <span aria-hidden="true">←</span>
          <span className="legal__back-t"> {t(lang, 'hJoinBack')}</span>
        </Button>
      </header>
      <main className="legal__main" id="main">
        <h1 className="legal__title">{doc.title}</h1>
        <p className="legal__updated">{doc.updated}</p>
        <nav className="legal__toc" aria-labelledby="legal-toc-h">
          <p id="legal-toc-h">{t(lang, 'privToc')}</p>
          <ol>
            {doc.sections.map((s) => (
              <li key={s.id}>
                <a href={`#legal-${s.id}`}>{s.heading}</a>
              </li>
            ))}
          </ol>
        </nav>
        {doc.sections.map((s) => (
          <section key={s.id} aria-labelledby={`legal-${s.id}`} className="legal__section">
            <h2 id={`legal-${s.id}`}>{s.heading}</h2>
            {s.paragraphs?.map((p, i) => <p key={i}>{p}</p>)}
            {s.items && (
              <ul>
                {s.items.map((it, i) => <li key={i}>{it}</li>)}
              </ul>
            )}
          </section>
        ))}
      </main>
      <footer className="legal__foot">
        <LegalLinks lang={lang} />
        <a href="/">{t(lang, 'privBackHome')}</a>
      </footer>
    </div>
  );
}
