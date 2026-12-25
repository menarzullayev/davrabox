import { useEffect, useRef } from 'react';
import { tx } from '../home/text';
import { t } from '../i18n';
import './landing.css';
import './landing-more.css';
import './landing-stitch.css';
import { Modules } from './sections/Blocks';
import { Footer } from './sections/Footer';
import { Downloads, Pricing } from './sections/More';
import { AssistantLauncher } from '../help/AssistantLauncher';
import { Closing } from './sections/Closing';
import { Header } from './sections/Header';
import { Hero } from './sections/Hero';
import { Security } from './sections/Security';
import { applyLandingSeo } from './seo';
import { usePrefs } from './usePrefs';

export interface LandingProps {
  /** Navigation with a join code; replaceable so tests do not leave the page. */
  navigate?: (url: string) => void;
}

const go = (url: string) => location.assign(url);

/**
 * The public page at "/". One page, no trackers and no third-party scripts, in uz / ru / en.
 * It says what the system is and does (owner decision 2026-12-20: video meetings and employee attendance for organisations,
 * nothing else): hero with the join form, the two modules, pricing with the real trial limits, beta downloads and the help
 * assistant. It invents no statistics, customers or logos.
 */
export default function Landing({ navigate = go }: LandingProps) {
  const { lang, setLang, theme, setTheme } = usePrefs('lnPageTitle', 'lnPageDesc');
  useEffect(() => applyLandingSeo(document, location.origin, lang, t(lang, 'appName'), t(lang, 'lnPageDesc')), [lang]);
  // Opened as /?lang=ru: the URL names the language and wins over the saved choice (detectLang), so a language picked here
  // would come back on reload. The URL follows the choice instead, matching the canonical link (seo.ts languageUrl).
  useEffect(() => {
    const url = new URL(location.href);
    const inUrl = url.searchParams.get('lang');
    if (inUrl === null) return;
    // The language of the link is a choice like the language button: the next page keeps it.
    if (inUrl === lang) return setLang(lang);
    url.searchParams.set('lang', lang);
    history.replaceState(history.state, '', url);
  }, [lang]);
  const page = useRef<HTMLDivElement>(null);
  // Opened as "/#pricing": the browser looked for the section before React drew it. Again once the fonts are in, because the
  // text above changes its height; not when the person has already scrolled.
  useEffect(() => {
    const id = location.hash.slice(1);
    const target = id ? document.getElementById(id) : null;
    if (!target || !page.current?.contains(target)) return;
    let live = true;
    const jump = () => target.scrollIntoView?.({ behavior: 'instant' });
    const stop = () => (live = false);
    jump();
    void document.fonts?.ready.then(() => live && jump());
    for (const e of ['wheel', 'touchstart', 'keydown'] as const) window.addEventListener(e, stop, { once: true, passive: true });
    return () => {
      live = false;
      for (const e of ['wheel', 'touchstart', 'keydown'] as const) window.removeEventListener(e, stop);
    };
  }, []);
  // Phones: the floating "Start free" steps aside while the join form or the footer is on
  // screen: a guest who came with a link must always reach Join (audit 2, U22).
  useEffect(() => {
    const root = page.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;
    const seen = new Set<Element>();
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) (e.isIntersecting ? seen.add(e.target) : seen.delete(e.target));
      root.toggleAttribute('data-cta-hidden', seen.size > 0);
    });
    root.querySelectorAll('.ln-join, .ln-footer').forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
  return (
    <div className="ln-page" ref={page}>
      <a className="hm-skip" href="#ln-main">
        {tx(lang, 'lnSkip')}
      </a>
      <Header lang={lang} onLang={setLang} theme={theme} onTheme={setTheme} />
      <main id="ln-main" className="ln-main" tabIndex={-1}>
        <Hero lang={lang} navigate={navigate} />
        <Security lang={lang} />
        <Modules lang={lang} />
        <Pricing lang={lang} />
        <Downloads lang={lang} />
        <Closing lang={lang} />
      </main>
      <Footer lang={lang} />
      <AssistantLauncher lang={lang} page="landing" />
    </div>
  );
}
