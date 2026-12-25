// The microphone, camera and speaker the person picked last on this device. Always asked for as "ideal", never "exact": a
// device that is not plugged in today must not stop the call, the browser then takes another one.
import type { DeviceKind } from './DeviceBlock';

export const DEVICE_CHOICE_KEY = 'callDevices';
type Choice = Partial<Record<DeviceKind, string>>;

export function readDevice(kind: DeviceKind): string | undefined {
  try {
    const id = (JSON.parse(localStorage.getItem(DEVICE_CHOICE_KEY) ?? 'null') as Choice | null)?.[kind];
    return typeof id === 'string' && id ? id : undefined;
  } catch {
    return undefined;
  }
}

export function writeDevice(kind: DeviceKind, id: string): void {
  try {
    const all: Choice = {};
    for (const k of ['audioinput', 'videoinput', 'audiooutput'] as const) all[k] = readDevice(k);
    localStorage.setItem(DEVICE_CHOICE_KEY, JSON.stringify({ ...all, [kind]: id }));
  } catch {
    /* storage unavailable: the browser's default device next time */
  }
}

/** The constraint for the remembered device; nothing when none was picked. */
export function idealDevice(kind: DeviceKind): { deviceId?: { ideal: string } } {
  const id = readDevice(kind);
  return id ? { deviceId: { ideal: id } } : {};
}
