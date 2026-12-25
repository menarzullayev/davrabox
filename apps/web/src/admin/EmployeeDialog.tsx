import { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../i18n';
import { LoadingState, ActionBar, Button, Checkbox, DateTimePicker, FileField, IconButton, IconTrash, Select, TextField } from '../ui';
import { ApiError } from '../http';
import type { AdminUser, Department, EmployeeDetails, Role } from './client';
import { CONSENT_VERSION } from './Attendance';
import { acceptablePhoto, attendanceToday, employeeError, generatePassword, MAX_PHOTOS, validateEmployee, type EmployeeField, type EmployeeValues, type FieldErrors } from './employee-helpers';
import { ErrorBox, Modal, Status, tf, useAdmin } from './ui';

// "Xodim qo'shish" (owner decision 2026-12-22): one form for name, login, password (chosen by the admin), optional e-mail, group,
// role and face photos with the consent tick. Saving is one request (the API creates everything or nothing). The same form edits
// an existing person: names, login, e-mail, a new password, replacing all photos. The password lives only in this component's
// state while the dialog is open: it is never logged, stored or shown again after the dialog closes.

interface Picked {
  id: number;
  blob: Blob;
  url: string;
}

/** Webcam capture: a live preview and a "take photo" button that hands a JPEG to the form. */
function Camera({ onShot, disabled }: { onShot: (b: Blob) => void; disabled: boolean }) {
  const { lang } = useAdmin();
  const video = useRef<HTMLVideoElement>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => () => stream?.getTracks().forEach((tr) => tr.stop()), [stream]);
  useEffect(() => {
    if (video.current && stream) video.current.srcObject = stream;
  }, [stream]);
  const start = async () => {
    setFailed(false);
    try {
      setStream(await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false }));
    } catch {
      setFailed(true);
    }
  };
  const stop = () => {
    stream?.getTracks().forEach((tr) => tr.stop());
    setStream(null);
  };
  const shoot = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d')?.drawImage(v, 0, 0);
    c.toBlob((b) => b && onShot(b), 'image/jpeg', 0.92);
  };
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return null;
  return (
    <div className="emp-camera">
      {stream && <video ref={video} className="emp-camera__video" autoPlay playsInline muted aria-label={t(lang, 'empCamera')} />}
      <ActionBar align="start" context="inline">
        {stream ? (
          <>
            <Button size="sm" onClick={stop}>{t(lang, 'empCameraStop')}</Button>
            <Button size="sm" variant="primary" onClick={shoot} disabled={disabled} data-testid="emp-shot">{t(lang, 'empCameraShot')}</Button>
          </>
        ) : (
          <Button size="sm" onClick={() => void start()} disabled={disabled} data-testid="emp-camera">{t(lang, 'empCamera')}</Button>
        )}
      </ActionBar>
      {failed && <p className="muted" role="alert">{t(lang, 'empCameraFailed')}</p>}
    </div>
  );
}

export function EmployeeDialog({
  depts,
  user,
  onClose,
  onCreated,
  onSaved,
}: {
  depts: Department[];
  /** Absent: a new employee. Present: edit this person's account and photos. */
  user?: AdminUser;
  onClose: () => void;
  onCreated?: (u: AdminUser) => void;
  onSaved?: (d: EmployeeDetails) => void;
}) {
  const { client, lang, report } = useAdmin();
  const mode = user ? 'edit' : 'create';
  const [v, setV] = useState<EmployeeValues>({ firstName: '', lastName: '', login: '', email: '', password: '', consent: false });
  const [role, setRole] = useState<Role>('member');
  const [dept, setDept] = useState('');
  // The start date: today for a new employee; an existing one keeps what is stored ('' = not known).
  const [hiredOn, setHiredOn] = useState(mode === 'create' ? attendanceToday() : '');
  const [mustChange, setMustChange] = useState(false);
  const [photos, setPhotos] = useState<Picked[]>([]);
  const [current, setCurrent] = useState<EmployeeDetails | null>(null);
  const [loading, setLoading] = useState(mode === 'edit');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [serverField, setServerField] = useState<{ field: EmployeeField; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const nextId = useRef(0);

  useEffect(() => () => photos.forEach((p) => URL.revokeObjectURL(p.url)), [photos]);
  useEffect(() => {
    if (!user) return;
    let live = true;
    client
      .getEmployee(user.id)
      .then((d) => {
        if (!live) return;
        setCurrent(d);
        setV((x) => ({ ...x, firstName: d.firstName, lastName: d.lastName, login: d.login ?? '', email: d.email ?? '' }));
        setHiredOn(d.hiredOn ?? '');
      })
      .catch((e) => live && setErr(employeeMessage(e)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, user]);

  // Somebody who joined with an account from elsewhere: the sign-in is theirs, so only the name here, the start date and photos.
  const external = current?.external === true;
  const errors: FieldErrors = useMemo(() => validateEmployee(v, photos.length, external ? 'external' : mode), [v, photos.length, mode, external]);
  const shown = (f: EmployeeField): string | undefined => {
    if (serverField?.field === f) return serverField.text;
    const k = errors[f];
    return touched && k ? t(lang, k) : undefined;
  };
  const set = <K extends keyof EmployeeValues>(k: K, val: EmployeeValues[K]) => {
    setV((x) => ({ ...x, [k]: val }));
    if (serverField?.field === k) setServerField(null);
  };

  function employeeMessage(e: unknown): string {
    const m = employeeError(e);
    if (m) return m.n !== undefined ? tf(lang, m.key, { n: m.n, login: v.login }) : tf(lang, m.key, { n: '', login: v.login.trim() });
    // A 403 other than the owner rule means the admin session ended: report() handles that.
    return t(lang, report(e));
  }

  const addPhoto = (b: Blob | undefined) => {
    if (!b) return;
    if (!acceptablePhoto(b)) {
      setServerField({ field: 'photos', text: t(lang, 'empPhotoBadType') });
      return;
    }
    if (photos.length >= MAX_PHOTOS) {
      setServerField({ field: 'photos', text: t(lang, 'empPhotoTooMany') });
      return;
    }
    if (serverField?.field === 'photos') setServerField(null);
    setPhotos((p) => [...p, { id: nextId.current++, blob: b, url: URL.createObjectURL(b) }]);
  };
  const removePhoto = (id: number) => {
    setPhotos((p) => p.filter((x) => x.id !== id));
    if (serverField?.field === 'photos') setServerField(null);
  };

  const generate = () => {
    set('password', generatePassword());
    setCopied(false);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(v.password);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  // In edit mode only what changed is sent.
  const changes = (): FormData | null => {
    const f = new FormData();
    const trimmed = { firstName: v.firstName.trim(), lastName: v.lastName.trim(), login: v.login.trim(), email: v.email.trim().toLowerCase() };
    if (mode === 'create') {
      for (const [k, val] of Object.entries(trimmed)) if (val || k !== 'email') f.append(k, val);
      f.append('password', v.password);
      f.append('role', role);
      if (dept) f.append('departmentId', dept);
      if (hiredOn) f.append('hiredOn', hiredOn);
      f.append('mustChangePassword', String(mustChange));
    } else if (current) {
      if (trimmed.firstName !== current.firstName) f.append('firstName', trimmed.firstName);
      if (trimmed.lastName !== current.lastName) f.append('lastName', trimmed.lastName);
      if (!external && trimmed.login !== (current.login ?? '')) f.append('login', trimmed.login);
      if (!external && trimmed.email !== (current.email ?? '')) f.append('email', trimmed.email);
      if (hiredOn !== (current.hiredOn ?? '')) f.append('hiredOn', hiredOn);
      if (v.password) {
        f.append('password', v.password);
        f.append('mustChangePassword', String(mustChange));
      }
    }
    if (photos.length) {
      f.append('consent', 'true');
      f.append('consentVersion', CONSENT_VERSION);
      photos.forEach((p, i) => f.append('photos', p.blob, `photo-${i + 1}.${p.blob.type === 'image/png' ? 'png' : 'jpg'}`));
    } else if (mode === 'create') {
      f.append('consent', v.consent ? 'true' : 'false');
      f.append('consentVersion', CONSENT_VERSION);
    }
    return [...f.keys()].length ? f : null;
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    setErr(null);
    setServerField(null);
    if (Object.keys(errors).length) return;
    const form = changes();
    if (!form) {
      setErr(t(lang, 'empNothing'));
      return;
    }
    setBusy(true);
    try {
      if (mode === 'create') {
        const r = await client.createEmployee(form);
        onCreated?.(r.user);
      } else {
        onSaved?.(await client.updateEmployee(user!.id, form));
      }
    } catch (x) {
      const m = employeeError(x);
      const text = employeeMessage(x);
      if (m?.field && m.field !== 'consent') setServerField({ field: m.field, text });
      // Every refusal says plainly that nothing was saved, except the two that say what is left.
      const partial = x instanceof ApiError && (x.code === 'partial_identity' || x.code === 'partial_password');
      setErr(partial ? text : `${text} ${t(lang, 'empNotSaved')}`);
      setBusy(false);
    }
  };

  const who = user ? user.displayName || user.login || user.email : '';
  return (
    <Modal title={user ? tf(lang, 'empEditTitle', { name: who }) : t(lang, 'empAdd')} onClose={onClose} escape={!busy} wide>
      <form onSubmit={(e) => void submit(e)} className="form emp-form" noValidate data-testid="emp-form">
        {mode === 'create' && <p className="muted">{t(lang, 'empAddHint')}</p>}
        {external && <p className="muted" data-testid="emp-external">{tf(lang, 'empExternal', { who: current?.email || current?.login || who })}</p>}
        {loading ? (
          <LoadingState label={t(lang, 'admLoading')} />
        ) : (
          <>
            <div className="emp-grid">
              <TextField label={t(lang, 'empFirstName')} required maxLength={80} autoComplete="off" value={v.firstName} error={shown('firstName')} onChange={(e) => set('firstName', e.target.value)} data-testid="emp-first" />
              <TextField label={t(lang, 'empLastName')} required={!external} maxLength={80} autoComplete="off" value={v.lastName} error={shown('lastName')} onChange={(e) => set('lastName', e.target.value)} data-testid="emp-last" />
              {external ? null : <><TextField
                label={t(lang, 'empLogin')}
                required
                maxLength={32}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                hint={t(lang, 'empLoginHint')}
                value={v.login}
                error={shown('login')}
                onChange={(e) => set('login', e.target.value.toLowerCase())}
                data-testid="emp-login"
              />
              <TextField label={t(lang, 'empEmail')} type="email" maxLength={254} autoComplete="off" optionalText={t(lang, 'uiOptional')} hint={t(lang, 'empEmailHint')} value={v.email} error={shown('email')} onChange={(e) => set('email', e.target.value)} data-testid="emp-email" /></>}
            </div>
            {external ? null : <div className="emp-password">
              <TextField
                label={t(lang, mode === 'create' ? 'empPassword' : 'empNewPassword')}
                type="password"
                required={mode === 'create'}
                maxLength={128}
                autoComplete="new-password"
                hint={t(lang, mode === 'create' ? 'empPasswordHint' : 'empNewPasswordHint')}
                value={v.password}
                error={shown('password')}
                onChange={(e) => {
                  set('password', e.target.value);
                  setCopied(false);
                }}
                data-testid="emp-password"
              />
              <ActionBar align="start" context="inline">
                <Button size="sm" onClick={generate} data-testid="emp-generate">{t(lang, 'empGenerate')}</Button>
                {v.password && <Button size="sm" variant="ghost" onClick={() => void copy()}>{t(lang, 'empCopy')}</Button>}
              </ActionBar>
              <Status text={copied ? t(lang, 'empCopied') : ''} />
              {(mode === 'create' || v.password) && <Checkbox label={t(lang, 'empMustChange')} checked={mustChange} onChange={(e) => setMustChange(e.target.checked)} data-testid="emp-must-change" />}
            </div>}
            <div className="emp-grid">
              <DateTimePicker mode="date" lang={lang} label={t(lang, 'empHiredOn')} hint={t(lang, 'empHiredOnHint')} value={hiredOn} onChange={(e) => setHiredOn(e.target.value)} data-testid="emp-hired-on" />
            </div>
            {mode === 'create' && (
              <div className="emp-grid">
                <Select label={t(lang, 'empRole')} value={role} onChange={(e) => setRole(e.target.value as Role)} data-testid="emp-role">
                  <option value="member">{t(lang, 'admRoleMember')}</option>
                  <option value="org_admin">{t(lang, 'admRoleAdmin')}</option>
                </Select>
                {depts.length > 0 && (
                  <Select label={t(lang, 'empDepartment')} value={dept} onChange={(e) => setDept(e.target.value)} data-testid="emp-dept">
                    <option value="">{t(lang, 'admNoDepartment')}</option>
                    {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </Select>
                )}
              </div>
            )}
            <fieldset className="emp-photos" aria-describedby="emp-photos-hint">
              <legend>{t(lang, 'empPhotos')}</legend>
              <p className="muted" id="emp-photos-hint">
                {t(lang, 'empPhotosHint')}
                {mode === 'edit' && current ? ` ${tf(lang, 'empCurrentPhotos', { n: current.photos.length })}. ${t(lang, 'empPhotosReplaceHint')}` : ''}
              </p>
              {photos.length > 0 && (
                <ul className="emp-thumbs">
                  {photos.map((p, i) => (
                    <li key={p.id} data-testid="emp-thumb">
                      <img src={p.url} alt={tf(lang, 'empPhotoAlt', { n: i + 1 })} className="emp-thumb" />
                      <IconButton label={tf(lang, 'empPhotoRemove', { n: i + 1 })} icon={<IconTrash size={16} />} onClick={() => removePhoto(p.id)} />
                    </li>
                  ))}
                </ul>
              )}
              <FileField label={t(lang, 'empPhotoFile')} accept="image/jpeg,image/png" clearAfterPick disabled={photos.length >= MAX_PHOTOS} onFile={addPhoto} error={shown('photos')} data-testid="emp-file" />
              <Camera onShot={addPhoto} disabled={photos.length >= MAX_PHOTOS} />
              {(mode === 'create' || photos.length > 0) && (
                <Checkbox label={t(lang, 'empConsent')} checked={v.consent} onChange={(e) => set('consent', e.target.checked)} data-testid="emp-consent" />
              )}
              {shown('consent') && <p className="dx-field__error" role="alert">{shown('consent')}</p>}
            </fieldset>
          </>
        )}
        <ErrorBox text={err} />
        <ActionBar context="dialog">
          <Button onClick={onClose} disabled={busy}>{t(lang, 'cancel')}</Button>
          <Button type="submit" variant="primary" loading={busy} disabled={loading} data-testid="emp-save">{t(lang, mode === 'create' ? 'empCreate' : 'empSave')}</Button>
        </ActionBar>
      </form>
    </Modal>
  );
}
