import { t, type Lang } from '../i18n';
import { Card, Switch, type ThemeChoice } from '../ui';
import { AppearanceFields } from '../home/AppearanceFields';
import { tx } from '../home/text';
import { GROUPS, MySettings, type SettingsApi } from '../settings/MySettings';
import { SettingsHead } from './SettingsHead';

export interface SettingsPageProps {
  lang: Lang;
  onLang: (l: Lang) => void;
  theme: ThemeChoice;
  onTheme: (v: ThemeChoice) => void;
  relay: { value: boolean; onChange: (v: boolean) => void };
  /** "My settings" (server-side settings with organization locks). */
  settingsApi?: SettingsApi;
}

const MEETING_GROUPS = GROUPS.filter((g) => g !== 'appearance');

/** Settings → Meeting: the person's meeting settings (grouped, searchable) and the connection (relay-only) mode. */
export function SettingsPage({ lang, onLang, theme, onTheme, relay, settingsApi }: SettingsPageProps) {
  return (
    <main id="hm-main" className="home hm-main" tabIndex={-1} data-testid="settings-page">
      <SettingsHead lang={lang} tab="settings" />
      <div className="pg-stack">
        {settingsApi ? <MySettings lang={lang} api={settingsApi} theme={theme} onTheme={onTheme} onLang={onLang} only={MEETING_GROUPS} /> : null}
        <Card as="section" className="st-card" aria-labelledby="st-conn-h">
          <h2 className="hm-card__title" id="st-conn-h">
            {tx(lang, 'stConnection')}
          </h2>
          <Switch label={t(lang, 'relayMode')} hint={t(lang, 'relayHint')} checked={relay.value} data-testid="st-relay" onChange={(e) => relay.onChange(e.target.checked)} />
        </Card>
      </div>
    </main>
  );
}

/** Settings → Appearance: language, theme and style (with the organization's locks when the server reports them). */
export function AppearancePage({ lang, onLang, theme, onTheme, settingsApi }: Omit<SettingsPageProps, 'relay'>) {
  return (
    <main id="hm-main" className="home hm-main" tabIndex={-1} data-testid="appearance-page">
      <SettingsHead lang={lang} tab="appearance" />
      <div className="pg-stack">
        {settingsApi ? (
          <MySettings lang={lang} api={settingsApi} theme={theme} onTheme={onTheme} onLang={onLang} only={['appearance']} title={tx(lang, 'stAppearance')} />
        ) : (
          <Card as="section" className="st-card" aria-labelledby="st-look-h">
            <h2 className="hm-card__title" id="st-look-h">
              {tx(lang, 'stAppearance')}
            </h2>
            <div className="st-fields">
              <AppearanceFields lang={lang} onLang={onLang} theme={theme} onTheme={onTheme} />
            </div>
          </Card>
        )}
      </div>
    </main>
  );
}
