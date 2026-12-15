/**
 * A metronome for the recorder. Browsers throttle timers and stop requestAnimationFrame in a hidden tab, which would freeze
 * the recorded picture as soon as the recorder switches to another tab; timers inside a worker keep their pace.
 * Messages in: { fps } to (re)start, { fps: 0 } to stop. Out: a bare tick.
 */
const scope = self as unknown as { addEventListener(t: 'message', f: (e: MessageEvent<{ fps: number }>) => void): void; postMessage(m: unknown): void };
let timer: ReturnType<typeof setInterval> | undefined;

scope.addEventListener('message', (e) => {
  if (timer !== undefined) clearInterval(timer);
  timer = undefined;
  const fps = Number(e.data?.fps);
  if (fps > 0) timer = setInterval(() => scope.postMessage(0), Math.max(5, Math.round(1000 / fps)));
});
