import { useCallback, useEffect, useState } from 'react';
import { t, type Lang } from '../i18n';
import { Alert, IconChevronDown, Select } from '../ui';

export type DeviceKind = 'audioinput' | 'videoinput' | 'audiooutput';

export interface DevicesControl {
  /** The devices of a kind (labels are known once the browser has given permission, which a call already has). */
  list(kind: DeviceKind): Promise<Array<{ id: string; label: string }>>;
  /** The device in use now, if known. */
  active(kind: DeviceKind): string | undefined;
  /** Switches the live call to the device; rejects when the device cannot be opened. */
  pick(kind: DeviceKind, id: string): Promise<void>;
  /** The speaker choice is not supported everywhere (Safari, iOS): then it is not offered. */
  canPickSpeaker: boolean;
}

type Lists = Record<DeviceKind, Array<{ id: string; label: string }>>;
const EMPTY: Lists = { audioinput: [], videoinput: [], audiooutput: [] };

/** Microphone, camera and speaker chosen inside the call (decision 58). A device that fails to open leaves the call as it was and says so. */
export function DeviceBlock({ lang, devices }: { lang: Lang; devices: DevicesControl }) {
  const [lists, setLists] = useState<Lists>(EMPTY);
  const [chosen, setChosen] = useState<Partial<Record<DeviceKind, string>>>({});
  const [failed, setFailed] = useState(false);
  const refresh = useCallback(async () => {
    const [a, v, o] = await Promise.all([devices.list('audioinput'), devices.list('videoinput'), devices.canPickSpeaker ? devices.list('audiooutput') : Promise.resolve([])]);
    setLists({ audioinput: a, videoinput: v, audiooutput: o });
  }, [devices]);
  useEffect(() => {
    void refresh();
    navigator.mediaDevices?.addEventListener?.('devicechange', refresh);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', refresh);
  }, [refresh]);

  const value = (kind: DeviceKind) => chosen[kind] ?? devices.active(kind) ?? lists[kind][0]?.id ?? '';
  const change = async (kind: DeviceKind, id: string) => {
    const before = value(kind);
    setChosen((c) => ({ ...c, [kind]: id }));
    setFailed(false);
    try {
      await devices.pick(kind, id);
    } catch {
      setChosen((c) => ({ ...c, [kind]: before })); // the call keeps using what it had
      setFailed(true);
    }
  };
  const row = (kind: DeviceKind, label: string, testId: string) =>
    lists[kind].length > 0 ? (
      <Select label={label} value={value(kind)} data-testid={testId} onChange={(e) => void change(kind, e.target.value)}>
        {lists[kind].map((d, i) => (
          <option key={d.id} value={d.id}>
            {d.label || `${label} ${i + 1}`}
          </option>
        ))}
      </Select>
    ) : null;
  if (!lists.audioinput.length && !lists.videoinput.length && !lists.audiooutput.length) return null;
  return (
    <details className="dv-devices dv-more__appearance" data-testid="devices">
      <summary className="dv-more__appearance-title">
        <span>{t(lang, 'clDevTitle')}</span>
        <IconChevronDown size={18} />
      </summary>
      <div className="dv-devices__body">
        {row('audioinput', t(lang, 'clDevMic'), 'dev-mic')}
        {row('videoinput', t(lang, 'clDevCam'), 'dev-cam')}
        {devices.canPickSpeaker ? row('audiooutput', t(lang, 'clDevSpeaker'), 'dev-speaker') : null}
        {failed ? (
          <div data-testid="dev-fail">
            <Alert tone="danger">{t(lang, 'clDevFail')}</Alert>
          </div>
        ) : null}
      </div>
    </details>
  );
}
