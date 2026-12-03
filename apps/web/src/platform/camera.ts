// Camera helpers shared by the device check (/app/devices) and the pre-join screen, so both behave alike (decision 43).

export const MIRROR_KEY = 'davra.mirror';

/** The picture is mirrored for the front camera and a webcam (like a mirror), never for the back camera, whatever the saved preference. */
export function shouldMirror(facing: string | undefined, pref: boolean): boolean {
  return facing === 'environment' ? false : pref;
}

/** The camera after `currentId` in the list (wraps around); null when there is nothing to flip to. */
export function nextCameraId(ids: string[], currentId: string): string | null {
  if (ids.length < 2) return null;
  const i = ids.indexOf(currentId);
  return ids[(i + 1) % ids.length] ?? null;
}

export function readMirror(): boolean {
  try {
    return localStorage.getItem(MIRROR_KEY) !== '0';
  } catch {
    return true;
  }
}

export function writeMirror(on: boolean): void {
  try {
    localStorage.setItem(MIRROR_KEY, on ? '1' : '0');
  } catch {
    /* storage unavailable: the choice lasts for this visit only */
  }
}
