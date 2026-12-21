import { LANGS, usePrefs } from '../prefs';
import { t, type Lang } from '../i18n';
import { Button } from './Button';
import { IconGlobe } from './icons';
import { Menu } from './Menu';

export interface LanguageMenuProps {
  /** A screen that already owns the language can pass it; otherwise the preferences store is used (and saves the choice). */
  lang?: Lang;
  onLang?: (l: Lang) => void;
}

/** Globe + current code ("UZ"); opens a menu with each language in its own language. One component for every header. */
export function LanguageMenu(o: LanguageMenuProps) {
  const prefs = usePrefs();
  const lang = o.lang ?? prefs.lang;
  const onLang = o.onLang ?? prefs.setLang;
  const current = LANGS.find((l) => l.id === lang) ?? LANGS[0]!;
  return (
    <Menu
      align="end"
      items={LANGS.map((l) => ({ id: l.id, label: l.name, lang: l.id, checked: l.id === lang, testId: `lang-${l.id}`, onSelect: () => onLang(l.id) }))}
      trigger={(p) => (
        <Button {...p} variant="ghost" className="dx-langmenu" icon={<IconGlobe size={18} />} aria-label={`${t(lang, 'lang')}: ${current.name}`} data-testid="lang-menu">
          {current.short}
        </Button>
      )}
    />
  );
}
