import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CONTACT_EMAIL } from '../brand/contact';
import { tx } from '../home/text';
import type { Lang } from '../i18n';
import { IconBook, IconCamera, IconPlay, IconQuestion, IconSearch, IconShieldCheck, IconSmartphone, IconTag, IconUsers, TextField } from '../ui';
import '../landing/landing.css';
import '../landing/landing-more.css';
import { Footer } from '../landing/sections/Footer';
import { Header } from '../landing/sections/Header';
import { usePrefs } from '../landing/usePrefs';
import { AssistantLauncher } from './AssistantLauncher';
import { HELP, faqById, searchHelp } from './content';
import './help.css';

const GUIDES = 'guides';
const ICONS: Record<string, typeof IconBook> = { [GUIDES]: IconBook, start: IconPlay, meetings: IconCamera, security: IconShieldCheck, admin: IconUsers, apps: IconSmartphone, account: IconTag };

/** The topic an address fragment belongs to: #guides, #hp-cat-<id>, #guide-<id> or #faq-<id>; the guides otherwise. */
function topicOf(hash: string): string {
  if (hash.startsWith('faq-')) return faqById(hash.slice(4))?.cat ?? GUIDES;
  const cat = hash.startsWith('hp-cat-') ? hash.slice(7) : '';
  return HELP.categories.some((c) => c.id === cat) ? cat : GUIDES;
}

/** The address fragment. It chooses the topic; a link to one question or guide also opens and shows that entry. */
function useHash(): string {
  const [hash, setHash] = useState(() => location.hash.slice(1));
  useEffect(() => {
    const on = () => setHash(location.hash.slice(1));
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  useEffect(() => {
    const el = hash ? document.getElementById(hash) : null;
    if (!(el instanceof HTMLDetailsElement)) return;
    el.open = true;
    el.scrollIntoView?.({ block: 'nearest' });
  }, [hash]);
  return hash;
}

/** The /help page (decision 5): search, short guides and the FAQ in uz/ru/en, plus the help assistant. No sign-in. */
export default function HelpPage() {
  const { lang, setLang, theme, setTheme } = usePrefs('hpPageTitle', 'hpPageDesc');
  const [q, setQ] = useState('');
  const hash = useHash();
  const topic = topicOf(hash);
  // Phones: the chosen topic may be past the end of the line of chips; only that line moves, not the page.
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const on = nav.current?.querySelector<HTMLElement>('[aria-current]');
    if (nav.current && on) nav.current.scrollLeft = on.offsetLeft - (nav.current.clientWidth - on.offsetWidth) / 2;
  }, [topic, lang]);
  const topics = [{ id: GUIDES, href: '#guides', title: tx(lang, 'hpGuidesTitle') }, ...HELP.categories.map((c) => ({ id: c.id, href: `#hp-cat-${c.id}`, title: c[lang] }))];
  const results = useMemo(() => (q.trim().length >= 2 ? searchHelp(lang, q, 6) : null), [q, lang]);

  return (
    <div className="ln-page hp-page">
      <a className="hm-skip" href="#hp-main">
        {tx(lang, 'lnSkip')}
      </a>
      <Header lang={lang} onLang={setLang} theme={theme} onTheme={setTheme} />
      <main id="hp-main" className="ln-main hp-main" tabIndex={-1}>
        <section className="hp-hero" aria-labelledby="hp-title">
          <div className="hp-hero__text">
            <h1 className="hp-title" id="hp-title">
              {tx(lang, 'hpTitle')}
            </h1>
            <p className="ln-lead">{tx(lang, 'hpLead')}</p>
          </div>
          <form className="hp-search" role="search" onSubmit={(e) => e.preventDefault()} onKeyDown={(e) => e.key === 'Escape' && setQ('')}>
            <TextField
              label={tx(lang, 'hpSearchLabel')}
              type="search"
              value={q}
              placeholder={tx(lang, 'hpSearchPlaceholder')}
              onChange={(e) => setQ(e.target.value)}
              autoComplete="off"
              data-testid="help-search"
            />
            <IconSearch size={20} className="hp-search__icon" />
            {results ? <SearchResults lang={lang} hits={results.map((h) => h.id)} onPick={() => setQ('')} /> : null}
          </form>
        </section>

        <div className="hp-body">
          {/* Topics on the left (a line of chips on phones), the chosen one's answers beside them: nothing to scroll for. */}
          <nav ref={nav} className="hp-topics" aria-label={tx(lang, 'hpJump')} data-testid="help-topics">
            {topics.map((x) => {
              const Icon = ICONS[x.id] ?? IconQuestion;
              return (
                <a key={x.id} href={x.href} aria-current={topic === x.id ? 'true' : undefined}>
                  <Icon size={18} />
                  {x.title}
                </a>
              );
            })}
          </nav>
          <div className="hp-card">
            {topics.map((x) => (
              <section key={x.id} hidden={topic !== x.id} aria-labelledby={`hp-h-${x.id}`} data-testid="help-topic">
                <h2 className="hp-card__title" id={`hp-h-${x.id}`}>
                  {x.title}
                </h2>
                {x.id === GUIDES
                  ? HELP.guides.map((g, n) => (
                      <Entry key={g.id} id={`guide-${g.id}`} title={g[lang].title} hash={hash} first={n === 0}>
                        <Steps steps={g[lang].steps} />
                      </Entry>
                    ))
                  : HELP.faq
                      .filter((e) => e.cat === x.id)
                      .map((e) => (
                        <Entry key={e.id} id={`faq-${e.id}`} title={e[lang].q} hash={hash} testId="faq">
                          <Answer text={e[lang].a} />
                        </Entry>
                      ))}
              </section>
            ))}
          </div>
          <aside className="hp-contact" aria-labelledby="hp-contact-h">
            <h2 className="hp-contact__title" id="hp-contact-h">
              {tx(lang, 'hpContactTitle')}
            </h2>
            <p className="hp-contact__text">{tx(lang, 'hpContactText')}</p>
            <a className="hp-contact__mail" href={`mailto:${CONTACT_EMAIL}`}>
              {tx(lang, 'hpContactMail', { email: CONTACT_EMAIL })}
            </a>
          </aside>
        </div>
      </main>
      <Footer lang={lang} />
      <AssistantLauncher lang={lang} page="help" />
    </div>
  );
}

/** One question or guide: its title is the button that opens it, and opening one closes the last (native `name` group). */
function Entry({ id, title, hash, first = false, testId, children }: { id: string; title: string; hash: string; /** Open when no entry is named in the address. */ first?: boolean; testId?: string; children: ReactNode }) {
  const [initial] = useState(() => hash === id || (first && !/^(faq|guide)-/.test(hash)));
  return (
    <details className="hp-qa" name="help" id={id} open={initial} data-testid={testId}>
      <summary className="hp-qa__q">{title}</summary>
      {children}
    </details>
  );
}

function Steps({ steps }: { steps: string[] }) {
  return (
    <ol className="hp-steps">
      {steps.map((s, i) => (
        <li key={i}>{s}</li>
      ))}
    </ol>
  );
}

/** An answer written as "1) … 2) …" reads as numbered steps, like the guides; any other is a paragraph. */
function Answer({ text }: { text: string }) {
  return text.startsWith('1) ') ? <Steps steps={text.slice(3).split(/\s\d\)\s/)} /> : <p className="hp-qa__a">{text}</p>;
}

function SearchResults({ lang, hits, onPick }: { lang: Lang; hits: string[]; onPick: () => void }) {
  const entries = hits.map(faqById).filter((e): e is NonNullable<typeof e> => !!e);
  return (
    <div className="hp-results" aria-live="polite" data-testid="help-results">
      <h2 className="hp-results__title">{tx(lang, 'hpSearchResults')}</h2>
      {entries.length ? (
        <ul className="hp-results__list">
          {entries.map((e) => (
            <li key={e.id}>
              <a href={`#faq-${e.id}`} onClick={onPick}>{e[lang].q}</a>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hp-results__none">{tx(lang, 'hpSearchNone')}</p>
      )}
    </div>
  );
}
