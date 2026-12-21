import { Alert, Button, TextField, Checkbox, Select } from '../ui';
import { DENSITIES, STYLES, densityLabelKey, styleLabelKey } from '../prefs';
import { useCallback, useEffect, useState } from 'react';
import { t } from '../i18n';
import type { Policies as PolicyData } from './client';
import { MAX_PARTICIPANTS, MIN_PARTICIPANTS, parseMaxParticipants } from './helpers';
import { ErrorBox, Status, useAdmin } from './ui';

type PolicyForm = { requirePasscode: boolean; waitingRoomDefault: boolean; requireTotp: boolean; guestPolicy: PolicyData['guestPolicy']; defaultStyle: string; defaultDensity: string; allowed: string[] | null; max: string };

/** Same values, in any order of the allowed styles: used to know whether there is anything to save. */
export function samePolicyForm(a: PolicyForm, b: PolicyForm): boolean {
  const norm = (f: PolicyForm) => JSON.stringify({ ...f, max: f.max.trim(), allowed: f.allowed === null ? null : [...f.allowed].sort() });
  return norm(a) === norm(b);
}

/**
 * The organisation's policies. Inside the Settings tabs only one part shows: `security` (the mandatory rules card on the
 * Security tab) or `appearance` (allowed styles and density). The waiting-room default is the Settings list's "Waiting room"
 * row there (the same stored value), so the rules card does not repeat it.
 */
export function Policies({ part, onDirty }: { part?: 'security' | 'appearance'; onDirty?: (dirty: boolean) => void } = {}) {
  const { client, lang, report } = useAdmin();
  const [form, setForm] = useState<PolicyForm | null>(null);
  // The values last loaded or saved: the form is "changed" while it differs from them.
  const [base, setBase] = useState<PolicyForm | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<string | null>(null);
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);

  const apply = (p: PolicyData) => {
    const f: PolicyForm = { requirePasscode: p.requirePasscode, waitingRoomDefault: p.waitingRoomDefault, requireTotp: p.requireTotp, guestPolicy: p.guestPolicy, defaultStyle: p.defaultStyle, defaultDensity: p.defaultDensity, allowed: p.allowedStyles, max: String(p.maxParticipants) };
    setForm(f);
    setBase(f);
  };
  const dirty = form !== null && base !== null && !samePolicyForm(form, base);
  // The admin Settings tabs ask before a tab switch would drop these changes.
  useEffect(() => {
    onDirty?.(dirty);
  }, [dirty, onDirty]);
  useEffect(() => () => onDirty?.(false), [onDirty]);
  // Leaving the page with unsaved rules asks first (another admin section unmounts this one without asking: the
  // unsaved bar below is the visible reminder there).
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const edit = (patch: Partial<PolicyForm>) => {
    setSaved('');
    setForm((f) => (f ? { ...f, ...patch } : f));
  };

  const load = useCallback(async () => {
    setLoadErr(null);
    try {
      apply(await client.getPolicies());
    } catch (e) {
      setLoadErr(t(lang, report(e)));
    }
  }, [client, lang, report]);
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setSaved('');
    setSaveErr(null);
    const max = parseMaxParticipants(form.max);
    if (max === null) {
      setFieldErr(t(lang, 'admErrMax'));
      return;
    }
    setFieldErr(null);
    setBusy(true);
    try {
      apply(await client.putPolicies({ requirePasscode: form.requirePasscode, waitingRoomDefault: form.waitingRoomDefault, maxParticipants: max, requireTotp: form.requireTotp, guestPolicy: form.guestPolicy, defaultStyle: form.defaultStyle, defaultDensity: form.defaultDensity, allowedStyles: form.allowed }));
      setSaved(t(lang, 'admPolSaved'));
    } catch (x) {
      setSaveErr(`${t(lang, 'admPolFailed')}: ${t(lang, report(x))}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="sec-policies" className={part ? `pol-card pol-card--${part}` : undefined}>
      {part === 'security' ? (
        <>
          <h3 id="sec-policies" className="sub-title">{t(lang, 'admRulesTitle')}</h3>
          <p className="muted sec-lead">{t(lang, 'admRulesLead')}</p>
        </>
      ) : part === 'appearance' ? (
        <>
          <h3 id="sec-policies" className="as-sr">{t(lang, 'admTabLook')}</h3>
          <p className="muted sec-lead">{t(lang, 'admLookLead')}</p>
        </>
      ) : (
        <>
          <h2 id="sec-policies" className="sec-title">{t(lang, 'admPolicies')}</h2>
          <p className="muted sec-lead">{t(lang, 'admPolLead')}</p>
        </>
      )}
      <ErrorBox text={loadErr} />
      {loadErr && <Button onClick={() => void load()}>{t(lang, 'admRetry')}</Button>}
      {!form && !loadErr && <p className="muted" role="status">{t(lang, 'admLoading')}</p>}
      {form && (
        <form onSubmit={(e) => void save(e)} className={part ? 'form pol-form pol-form--one' : 'form pol-form'} noValidate>
          {/* Two short columns on a wide screen (who gets in / how meetings look) instead of one long narrow strip. */}
          {part !== 'appearance' && <div className="pol-col">
            <Checkbox label={t(lang, 'admPolPasscode')} checked={form.requirePasscode} onChange={(e) => edit({ requirePasscode: e.target.checked })} />
            {part ? null : <Checkbox label={t(lang, 'admPolWaiting')} checked={form.waitingRoomDefault} onChange={(e) => edit({ waitingRoomDefault: e.target.checked })} />}
            <Checkbox label={t(lang, 'admPolTotp')} hint={t(lang, 'admPolTotpHint')} checked={form.requireTotp} onChange={(e) => edit({ requireTotp: e.target.checked })} />
            <Select label={t(lang, 'admPolGuests')} data-testid="guest-policy" value={form.guestPolicy} onChange={(e) => edit({ guestPolicy: e.target.value as PolicyData['guestPolicy'] })}>
              <option value="off">{t(lang, 'admPolGuestsOff')}</option>
              <option value="waiting_room">{t(lang, 'admPolGuestsWait')}</option>
              <option value="open">{t(lang, 'admPolGuestsOpen')}</option>
            </Select>
            {form.guestPolicy === 'open' && (
              <div data-testid="guests-open-warn">
                <Alert tone="warning">{t(lang, 'admPolGuestsOpenWarn')}</Alert>
              </div>
            )}
            <TextField label={t(lang, 'admPolMax')}
              inputMode="numeric"
              min={MIN_PARTICIPANTS}
              max={MAX_PARTICIPANTS}
              value={form.max}
              aria-invalid={fieldErr ? true : undefined}
              aria-describedby={fieldErr ? 'max-err' : undefined}
              onChange={(e) => edit({ max: e.target.value })} />
            {fieldErr && <div id="max-err" className="field-error" role="alert">{fieldErr}</div>}
          </div>}
          {part !== 'security' && <div className="pol-col">
            <fieldset className="checks adm-styles">
              <legend>{t(lang, 'admPolAllowedStyles')}</legend>
              <Checkbox label={t(lang, 'admPolAllStyles')} checked={form.allowed === null} data-testid="styles-all" onChange={(e) => edit({ allowed: e.target.checked ? null : [form.defaultStyle] })} />
              {form.allowed !== null &&
                STYLES.map((id) => (
                  <Checkbox
                    key={id}
                    label={t(lang, styleLabelKey(id))}
                    checked={form.allowed!.includes(id)}
                    data-testid={`style-allow-${id}`}
                    onChange={(e) => {
                      const next = e.target.checked ? [...form.allowed!, id] : form.allowed!.filter((x) => x !== id);
                      if (next.length === 0) return; // at least one style stays allowed
                      edit({ allowed: next, defaultStyle: next.includes(form.defaultStyle) ? form.defaultStyle : next[0]! });
                    }}
                  />
                ))}
            </fieldset>
            <Select label={t(lang, 'admPolDefaultStyle')} data-testid="default-style" value={form.defaultStyle} onChange={(e) => edit({ defaultStyle: e.target.value })}>
              {STYLES.filter((id) => form.allowed === null || form.allowed.includes(id)).map((id) => (
                <option key={id} value={id}>
                  {t(lang, styleLabelKey(id))}
                </option>
              ))}
            </Select>
            {/* In the Settings tabs the density is the settings list's own row (same stored default, with a lock). */}
            {part ? null : (
              <Select label={t(lang, 'admPolDefaultDensity')} data-testid="default-density" value={form.defaultDensity} onChange={(e) => edit({ defaultDensity: e.target.value })}>
                {DENSITIES.map((id) => (
                  <option key={id} value={id}>
                    {t(lang, densityLabelKey(id))}
                  </option>
                ))}
              </Select>
            )}
          </div>}
          <ErrorBox text={saveErr} />
          <div className="row pol-actions" data-dirty={dirty ? '' : undefined}>
            {dirty && <span className="muted" role="status" data-testid="pol-unsaved">{t(lang, 'admPolUnsaved')}</span>}
            <Button type="button" variant="ghost" disabled={!dirty || busy} onClick={() => { setForm(base); setFieldErr(null); setSaveErr(null); }} data-testid="pol-revert">{t(lang, 'admPolRevert')}</Button>
            <Button type="submit" variant="primary" loading={busy} disabled={!dirty} data-testid="pol-save">{t(lang, 'admPolSave')}</Button>
          </div>
        </form>
      )}
      <Status text={saved} />
    </section>
  );
}
