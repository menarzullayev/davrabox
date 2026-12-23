/**
 * Keeps the screen on during a call. In a phone's browser a dark screen freezes the page: the microphone stops and the media
 * server drops the person after a while. The browser takes the lock back whenever the page is hidden, so it is asked for
 * again on every return. Where it is not supported nothing happens. Returns the release.
 */
export function keepScreenOn(): () => void {
  const api = (navigator as { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
  if (!api) return () => undefined;
  let held: { release(): Promise<void> } | null = null;
  let over = false;
  const ask = () => {
    if (over || document.visibilityState !== 'visible') return;
    api.request('screen').then(
      (l) => {
        if (over) void l.release().catch(() => undefined);
        else held = l;
      },
      () => undefined, // battery saver or a policy refused it: the call goes on as before
    );
  };
  ask();
  document.addEventListener('visibilitychange', ask);
  return () => {
    over = true;
    document.removeEventListener('visibilitychange', ask);
    void held?.release().catch(() => undefined);
  };
}
