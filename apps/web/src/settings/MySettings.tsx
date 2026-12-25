import { useEffect, useMemo, useRef, useState } from 'react';
import type { SettingItem, SettingsView } from '../api';
import { dictionaries, t, type Key, type Lang } from '../i18n';
import { Card, Alert, Badge, Button, IconLock, IconRefresh, Select, Skeleton, Switch, TextField, useToast, type ThemeChoice } from '../ui';
import { AppearanceFields } from '../home/AppearanceFields';

export interface SettingsApi {
  load(): Promise<SettingsView>;
  save(patch: Record<string, unknown>): Promise<SettingsView>;
}

export const GROUPS = ['security', 'scheduling', 'meeting', 'notifications', 'appearance', 'recording'] as const;
export type SettingsGroup = (typeof GROUPS)[number];

/** Label, hint and option names of a setting in the person's language (the keys are `ms_<key>`, `msh_<key>`, `msc_<option>`). */
export function labelOf(lang: Lang, key: string): string {
  return t(lang, `ms_${key}` as Key);
}
export function hintOf(lang: Lang, key: string): string {
  return t(lang, `msh_${key}` as Key);
}
/** An option's words; a setting may name its own (msc_<key>_<option>) where the shared ones would read wrong. */
export function optionLabel(lang: Lang, opt: string, key?: string): string {
  const own = key ? (dictionaries[lang] as Record<string, string>)[`msc_${key}_${opt}`] : undefined;
  return own ?? t(lang, `msc_${opt}` as Key);
}

/** Lower case without apostrophes: people type o' or o` where the texts have o‘. */
const plain = (x: string) => x.toLowerCase().replace(/[‘’ʻʼ`´']/g, '');

/** Case-insensitive search over the label, the hint and the key. */
export function matches(lang: Lang, it: Pick<SettingItem, 'key'>, q: string): boolean {
  const s = plain(q.trim());
  if (!s) return true;
  return [labelOf(lang, it.key), hintOf(lang, it.key), it.key].some((x) => plain(x).includes(s));
}

export function SettingControl({ lang, item, onChange, disabled }: { lang: Lang; item: SettingItem; onChange: (v: unknown) => void; disabled?: boolean }) {
  const label = labelOf(lang, item.key);
  const hint = hintOf(lang, item.key);
  const off = disabled || item.locked;
  if (item.type === 'bool') {
    return <Switch label={label} hint={hint} checked={item.value === true} disabled={off} data-testid={`set-${item.key}`} onChange={(e) => onChange(e.target.checked)} />;
  }
  if (item.type === 'choice') {
    return (
      <Select label={label} hint={hint} value={String(item.value)} disabled={off} data-testid={`set-${item.key}`} onChange={(e) => onChange(e.target.value)}>
        {(item.options ?? []).map((o) => (
          <option key={o} value={o}>
            {optionLabel(lang, o, item.key)}
          </option>
        ))}
      </Select>
    );
  }
  if (item.type === 'int') return <IntSetting label={label} hint={hint} item={item} disabled={off} onChange={onChange} lang={lang} />;
  return null;
}

/**
 * A number setting is typed freely (it may be emptied on the way from 90 to 30) and saved once: when the field is left or
 * Enter is pressed, and only when the value is a whole number inside the range; otherwise the field says what is allowed.
 */
function IntSetting({ lang, label, hint, item, disabled, onChange }: { lang: Lang; label: string; hint: string; item: SettingItem; disabled?: boolean; onChange: (v: unknown) => void }) {
  const [text, setText] = useState(String(item.value));
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setText(String(item.value));
    setBad(false);
  }, [item.value]);
  const min = item.min ?? 0;
  const max = item.max ?? Number.MAX_SAFE_INTEGER;
  const commit = () => {
    if (text === String(item.value)) return;
    const n = Number(text);
    if (text.trim() === '' || !Number.isInteger(n) || n < min || n > max) {
      setBad(true);
      return;
    }
    setBad(false);
    onChange(n);
  };
  return (
    <TextField
      label={label}
      hint={hint}
      type="number"
      inputMode="numeric"
      min={item.min}
      max={item.max}
      value={text}
      disabled={disabled}
      error={bad ? fill(t(lang, 'msRange'), { min, max }) : undefined}
      data-testid={`set-${item.key}`}
      onChange={(e) => {
        setText(e.target.value);
        setBad(false);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        }
      }}
    />
  );
}

function fill(s: string, vars: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/**
 * "My settings" (owner decisions 1-3): the curated list in groups with a search box. A locked setting shows the organization's
 * value with a lock and cannot be changed (the server refuses it too). Appearance uses the same controls as everywhere else.
 * `only` limits it to some groups (the Settings tabs: Meeting shows every group but Appearance, Appearance shows its own);
 * the groups are stacked sections under their own titles, not tabs inside the page's tabs.
 */
export function MySettings({ lang, api, theme, onTheme, onLang, only = GROUPS, title }: { lang: Lang; api: SettingsApi; theme: ThemeChoice; onTheme: (v: ThemeChoice) => void; onLang: (l: Lang) => void; only?: readonly SettingsGroup[]; title?: string }) {
  const toast = useToast();
  const [view, setView] = useState<SettingsView | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setFailed(false);
    api.load().then(setView, () => setFailed(true));
  }, [api, attempt]);

  // Each save is numbered: only the newest answer replaces the view, so a slow older reply cannot undo a newer change.
  const saveSeq = useRef(0);
  const change = async (key: string, value: unknown) => {
    if (!view) return;
    const prev = view.items.find((i) => i.key === key)?.value;
    const next = value as SettingItem['value'];
    const id = ++saveSeq.current;
    const put = (v: SettingsView | null, from: SettingItem['value'] | undefined, to: SettingItem['value'] | undefined) =>
      v && { ...v, items: v.items.map((i) => (i.key === key && (from === undefined || i.value === from) ? { ...i, value: to as SettingItem['value'] } : i)) };
    setView((v) => put(v, undefined, next));
    try {
      const saved = await api.save({ [key]: value });
      if (id === saveSeq.current) setView(saved);
      toast({ tone: 'success', title: t(lang, 'msSaved') });
    } catch {
      // Only the failed key goes back, and only while it still shows the refused value (a later change stays).
      if (prev !== undefined) setView((v) => put(v, next, prev));
      toast({ tone: 'danger', title: t(lang, 'msSaveFailed') });
    }
  };

  const groups = useMemo(() => {
    if (!view) return [];
    return only.map((g) => ({ g, items: view.items.filter((i) => i.group === g && matches(lang, i, q)) })).filter((x) => x.items.length > 0 || (x.g === 'appearance' && !q.trim()));
  }, [view, lang, q, only]);

  if (failed)
    return (
      <Alert tone="danger" title={t(lang, 'msLoadFailed')}>
        <Button size="sm" variant="secondary" icon={<IconRefresh size={16} />} onClick={() => setAttempt((n) => n + 1)} data-testid="ms-retry">
          {t(lang, 'hRetry')}
        </Button>
      </Alert>
    );
  if (!view) return <Skeleton height="12rem" />;
  const groupBody = (g: (typeof GROUPS)[number], items: SettingItem[]) => (
    <fieldset key={g} className="ms-group" data-testid={`ms-group-${g}`}>
      {only.length > 1 ? <legend className="pf-sub">{t(lang, `msg_${g}` as Key)}</legend> : null}
      {g === 'notifications' && !view.mailEnabled ? <Alert tone="info">{t(lang, 'msMailOff')}</Alert> : null}
      {g === 'appearance' ? (
        <div className="st-fields">
          <AppearanceFields lang={lang} onLang={onLang} theme={theme} onTheme={onTheme} />
          {items.filter((i) => i.locked).map((i) => (
            <p key={i.key} className="ms-lock" data-testid={`ms-locked-${i.key}`}>
              <IconLock size={14} /> {labelOf(lang, i.key)}: {t(lang, 'msLocked')}
            </p>
          ))}
        </div>
      ) : (
        items.map((i) => (
          <div key={i.key} className="ms-item" data-locked={i.locked ? '' : undefined}>
            <SettingControl lang={lang} item={i} onChange={(v) => void change(i.key, v)} />
            {i.locked ? (
              <Badge className="ms-badge" data-testid={`ms-locked-${i.key}`}>
                <IconLock size={12} /> {t(lang, 'msLocked')}
              </Badge>
            ) : null}
          </div>
        ))
      )}
    </fieldset>
  );
  return (
    <Card as="section" className="st-card ms" aria-labelledby="ms-h" data-testid="my-settings">
      <div className="ms-head">
        <h2 className="hm-card__title" id="ms-h">
          {title ?? t(lang, 'msTitle')}
        </h2>
        {only.length > 1 ? <TextField label={t(lang, 'msSearch')} placeholder={t(lang, 'msSearch')} type="search" value={q} onChange={(e) => setQ(e.target.value)} data-testid="ms-search" /> : null}
      </div>
      {groups.length === 0 ? <p className="pg-empty" data-testid="ms-empty">{t(lang, 'msNoMatch')}</p> : null}
      {groups.map(({ g, items }) => groupBody(g, items))}
    </Card>
  );
}
