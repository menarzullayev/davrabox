import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { PersonalRoom, PersonalRoomView } from '../api';
import { t, type Lang } from '../i18n';
import { Alert, Badge, Button, Checkbox, Dialog, IconButton, IconCopy, IconLock, IconMore, IconRefresh, IconSettings, IconUnlock, IconUsers, Menu, Skeleton, Switch, TextField, useToast, type MenuItem } from '../ui';
import type { HomeApi } from './homeApi';
import { rememberPasscode, storedPasscode } from './link-passcode';
import { formatCode } from './logic';
import { copyJoinLink } from './Timeline';
import { tx } from './text';
import { PhoneFold } from './PhoneFold';
import { PasscodeReveal } from './PasscodeReveal';

export interface PersonalRoomCardProps {
  lang: Lang;
  api: Pick<HomeApi, 'personalRoom' | 'ensurePersonalRoom' | 'updatePersonalRoom' | 'regeneratePersonalRoom'>;
  /** The person's name, for the room title shown to the people who join. */
  name: string;
  onJoin: (code: string) => Promise<void>;
}

/**
 * "My personal room" (owner decision 3): a fixed number and link with copy, enter, settings (waiting room, passcode, guests
 * within the organization's policy) and "regenerate link". The server enforces every rule; this card only offers what can be saved.
 */
export function PersonalRoomCard({ lang, api, name, onJoin }: PersonalRoomCardProps) {
  const toast = useToast();
  const [view, setView] = useState<PersonalRoomView | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [setupPass, setSetupPass] = useState('');
  const [editing, setEditing] = useState(false);
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [joining, setJoining] = useState(false);
  // "Copy with passcode": the server keeps only a hash, so after a reload the owner types the passcode once more for the link.
  const [askPass, setAskPass] = useState(false);
  const [askValue, setAskValue] = useState('');

  const load = useCallback(() => {
    setFailed(false);
    api.personalRoom().then(setView, () => setFailed(true));
  }, [api]);
  useEffect(load, [load]);

  const setRoom = (room: PersonalRoom) => setView((v) => (v ? { ...v, room } : v));

  if (failed) {
    return (
      <section className="hm-card hm-pr" aria-labelledby="hm-pr-h" data-testid="personal-room">
        <h2 className="hm-card__title" id="hm-pr-h">
          {tx(lang, 'prTitle')}
        </h2>
        <Alert tone="danger">{t(lang, 'errGeneric')}</Alert>
        <div className="hm-pr__actions">
          <Button variant="secondary" icon={<IconRefresh size={16} />} onClick={load}>
            {tx(lang, 'hRetry')}
          </Button>
        </div>
      </section>
    );
  }
  if (!view) {
    return (
      <section className="hm-card hm-pr" aria-busy="true" data-testid="personal-room">
        <Skeleton height="1.5rem" width="40%" />
        <Skeleton height="2.5rem" width="70%" />
      </section>
    );
  }

  const room = view.room;
  if (!room) {
    const needPass = view.policy.requirePasscode;
    const create = async (e: FormEvent) => {
      e.preventDefault();
      if (busy) return;
      setBusy(true);
      try {
        const created = await api.ensurePersonalRoom({ title: tx(lang, 'prNameTemplate', { name: name || t(lang, 'appName') }).slice(0, 200), ...(setupPass ? { passcode: setupPass } : {}) });
        if (setupPass) rememberPasscode(created.code, setupPass);
        setRoom(created);
      } catch {
        toast({ tone: 'danger', title: tx(lang, 'prSaveFailed') });
      } finally {
        setBusy(false);
      }
    };
    return (
      <section className="hm-card hm-pr" aria-labelledby="hm-pr-h" data-testid="personal-room">
        <PhoneFold title={tx(lang, 'prTitle')} testId="pr-fold">
        <h2 className="hm-card__title" id="hm-pr-h">
          {tx(lang, 'prTitle')}
        </h2>
        <p className="hm-card__lead">{tx(lang, 'prSetupLead')}</p>
        <form className="hm-pr__setup" onSubmit={(e) => void create(e)}>
          {needPass ? (
            <TextField label={t(lang, 'passcode')} secret required minLength={6} maxLength={64} autoComplete="new-password" hint={tx(lang, 'prPasscodeRequired')} value={setupPass} onChange={(e) => setSetupPass(e.target.value)} data-testid="pr-setup-passcode" />
          ) : null}
          <Button type="submit" variant="secondary" loading={busy} data-testid="pr-setup">
            {tx(lang, 'prSetup')}
          </Button>
        </form>
        </PhoneFold>
      </section>
    );
  }

  const copy = async () => {
    const ok = await copyJoinLink(location.origin, room.code, null); // plain link: never the passcode
    toast(ok ? { tone: 'success', title: tx(lang, 'hLinkCopied') } : { tone: 'danger', title: tx(lang, 'hCopyFailed') });
  };
  const copyWithPass = async () => {
    // The server gives the owner the passcode (rooms whose passcode was set before that: this tab's copy, else ask once).
    const known = room.passcode || storedPasscode(room.code);
    if (!known) {
      setAskPass(true);
      return;
    }
    const ok = await copyJoinLink(location.origin, room.code, known);
    toast(ok ? { tone: 'success', title: tx(lang, 'hLinkCopied') } : { tone: 'danger', title: tx(lang, 'hCopyFailed') });
  };
  const confirmPass = async (e: FormEvent) => {
    e.preventDefault();
    if (!askValue) return;
    rememberPasscode(room.code, askValue);
    setAskValue('');
    setAskPass(false);
    const ok = await copyJoinLink(location.origin, room.code, askValue);
    toast(ok ? { tone: 'success', title: tx(lang, 'hLinkCopied') } : { tone: 'danger', title: tx(lang, 'hCopyFailed') });
  };
  const enter = async () => {
    setJoining(true);
    try {
      await onJoin(room.code);
    } finally {
      setJoining(false);
    }
  };
  const regenerate = async () => {
    setBusy(true);
    try {
      const r = await api.regeneratePersonalRoom();
      setRoom(r);
      setConfirmRegen(false);
      toast({ tone: 'success', title: tx(lang, 'prRegenDone', { code: formatCode(r.code) }) });
    } catch {
      toast({ tone: 'danger', title: tx(lang, 'prSaveFailed') });
    } finally {
      setBusy(false);
    }
  };

  // One primary action and one copy button; the rarer ones live in "more" so the card stays small.
  const more: MenuItem[] = [
    ...(room.hasPasscode ? [{ id: 'copy-pass', label: tx(lang, 'prCopyPass'), icon: <IconLock size={16} />, testId: 'pr-copy-pass', onSelect: () => void copyWithPass() }] : []),
    { id: 'regen', label: tx(lang, 'prRegenerate'), icon: <IconRefresh size={16} />, testId: 'pr-regenerate', separatorBefore: room.hasPasscode, onSelect: () => setConfirmRegen(true) },
  ];

  return (
    <section className="hm-card hm-pr" aria-labelledby="hm-pr-h" data-testid="personal-room">
      <PhoneFold title={tx(lang, 'prTitle')} testId="pr-fold" extra={<strong className="dx-tabular">{formatCode(room.code)}</strong>}>
      <div className="hm-pr__head">
        <div>
          <h2 className="hm-card__title" id="hm-pr-h">
            {tx(lang, 'prTitle')}
          </h2>
          <p className="hm-card__lead">{tx(lang, 'prLead')}</p>
        </div>
        <IconButton variant="ghost" size="sm" icon={<IconSettings size={18} />} label={tx(lang, 'prEdit')} data-testid="pr-edit" onClick={() => setEditing(true)} />
      </div>
      <p className="hm-pr__number">
        <span className="hm-pr__label">{tx(lang, 'prNumber')}</span>
        <strong className="dx-tabular" data-testid="pr-code">
          {formatCode(room.code)}
        </strong>
      </p>
      <div className="hm-pr__badges">
        <Badge tone={room.waitingRoom ? 'success' : 'neutral'}>
          <IconUsers size={12} />
          {tx(lang, room.waitingRoom ? 'prWaitingOn' : 'prWaitingOff')}
        </Badge>
        <Badge tone={room.hasPasscode ? 'success' : 'neutral'}>
          {room.hasPasscode ? <IconLock size={12} /> : <IconUnlock size={12} />}
          {tx(lang, room.hasPasscode ? 'prPasscodeOn' : 'prPasscodeOff')}
        </Badge>
      </div>
      {room.passcode ? (
        <p className="hm-pr__pass">
          <PasscodeReveal lang={lang} passcode={room.passcode} testId="pr-pass-view" onCopied={(ok) => toast(ok ? { tone: 'success', title: tx(lang, 'hPasscodeCopied') } : { tone: 'danger', title: tx(lang, 'hCopyFailed') })} />
        </p>
      ) : null}
      <div className="hm-pr__actions">
        <Button variant="secondary" loading={joining} data-testid="pr-start" onClick={() => void enter()}>
          {tx(lang, 'prStart')}
        </Button>
        <Button variant="secondary" icon={<IconCopy size={18} />} data-testid="pr-copy" onClick={() => void copy()}>
          {tx(lang, 'prCopy')}
        </Button>
        <Menu align="end" items={more} trigger={(p) => <IconButton {...p} label={tx(lang, 'prMore')} icon={<IconMore />} data-testid="pr-more" />} />
      </div>
      </PhoneFold>

      <Dialog
        open={askPass}
        onClose={() => setAskPass(false)}
        closeLabel={t(lang, 'uiClose')}
        title={tx(lang, 'prCopyPassTitle')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAskPass(false)}>
              {t(lang, 'cancel')}
            </Button>
            <Button variant="primary" type="submit" form="pr-copy-pass-form" data-testid="pr-copy-pass-go">
              {tx(lang, 'prCopyPass')}
            </Button>
          </>
        }
      >
        <form id="pr-copy-pass-form" className="hm-new__form" onSubmit={(e) => void confirmPass(e)}>
          <p className="hm-new__lead">{tx(lang, 'prCopyPassBody')}</p>
          <TextField label={tx(lang, 'prPasscode')} secret maxLength={64} value={askValue} data-testid="pr-copy-pass-input" onChange={(e) => setAskValue(e.target.value)} />
        </form>
      </Dialog>
      <Dialog
        open={confirmRegen}
        onClose={() => setConfirmRegen(false)}
        closeLabel={t(lang, 'uiClose')}
        title={tx(lang, 'prRegenTitle')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmRegen(false)}>
              {t(lang, 'cancel')}
            </Button>
            <Button variant="danger" loading={busy} data-testid="pr-regenerate-confirm" onClick={() => void regenerate()}>
              {tx(lang, 'prRegenConfirm')}
            </Button>
          </>
        }
      >
        <p className="hm-new__lead">{tx(lang, 'prRegenBody')}</p>
      </Dialog>
      <RoomSettingsDialog lang={lang} open={editing} room={room} policy={view.policy} onClose={() => setEditing(false)} onSave={async (p) => setRoom(await api.updatePersonalRoom(p))} />
    </section>
  );
}

interface RoomSettingsDialogProps {
  lang: Lang;
  open: boolean;
  room: PersonalRoom;
  policy: PersonalRoomView['policy'];
  onClose: () => void;
  onSave: (patch: { passcode?: string | null; waitingRoom?: boolean }) => Promise<void>;
}

const FORM = 'hm-pr-form';

function RoomSettingsDialog({ lang, open, room, policy, onClose, onSave }: RoomSettingsDialogProps) {
  const toast = useToast();
  const [waiting, setWaiting] = useState(room.waitingRoom);
  const [pass, setPass] = useState('');
  const [remove, setRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [passBad, setPassBad] = useState(false);

  useEffect(() => {
    if (!open) return;
    setWaiting(room.waitingRoom);
    setPass('');
    setRemove(false);
    setFailed(false);
    setPassBad(false);
  }, [open, room]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!remove && pass.length > 0 && pass.length < 6) {
      setPassBad(true);
      document.getElementById('pr-pass')?.focus();
      return;
    }
    const patch: { passcode?: string | null; waitingRoom?: boolean } = {};
    if (waiting !== room.waitingRoom) patch.waitingRoom = waiting;
    if (pass) patch.passcode = pass;
    else if (remove) patch.passcode = null;
    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      await onSave(patch);
      // The server keeps only a hash: this tab remembers the new passcode so "copy link" can carry it (until the page is reloaded).
      if (pass) rememberPasscode(room.code, pass);
      toast({ tone: 'success', title: tx(lang, 'prSaved') });
      onClose();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      closeLabel={t(lang, 'uiClose')}
      title={tx(lang, 'prEdit')}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t(lang, 'cancel')}
          </Button>
          <Button variant="primary" type="submit" form={FORM} loading={busy} data-testid="pr-save">
            {t(lang, 'admSave')}
          </Button>
        </>
      }
    >
      <form id={FORM} className="hm-new__form" noValidate onSubmit={(e) => void submit(e)}>
        {failed ? <Alert tone="danger">{tx(lang, 'prSaveFailed')}</Alert> : null}
        <Switch label={tx(lang, 'prWaiting')} hint={tx(lang, 'hNewWaitingHint')} checked={waiting} data-testid="pr-waiting" onChange={(e) => setWaiting(e.target.checked)} />
        <TextField
          id="pr-pass"
          label={tx(lang, 'prPasscode')}
          secret
          maxLength={64}
          error={passBad ? tx(lang, 'hPassShort') : undefined}
          autoComplete="new-password"
          hint={policy.requirePasscode ? tx(lang, 'prPasscodeRequired') : room.hasPasscode ? tx(lang, 'prPasscodeKeep') : tx(lang, 'prPasscodeHint')}
          value={pass}
          disabled={remove}
          data-testid="pr-passcode"
          onChange={(e) => {
            setPass(e.target.value);
            setPassBad(false);
          }}
        />
        {room.hasPasscode && !policy.requirePasscode ? <Checkbox label={tx(lang, 'prPasscodeRemove')} checked={remove} data-testid="pr-passcode-remove" onChange={(e) => setRemove(e.target.checked)} /> : null}
        <p className="hm-card__lead">{tx(lang, 'prGuestsNote')}</p>
      </form>
    </Dialog>
  );
}
