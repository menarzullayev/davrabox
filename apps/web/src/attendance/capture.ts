import type { Assessment, FrameIssue } from './face-guide';

/** The capture could not get a usable frame for an item although the person was guided. */
export class CaptureError extends Error {
  constructor(public readonly issue: FrameIssue | 'aborted') {
    super(issue);
  }
}

export interface CaptureEnv {
  /** Shows what to do now (the item and its place in the sequence). */
  onPrompt(item: string, index: number): void;
  /** Tells the person what is wrong with the current frame. */
  onHint(issue: FrameIssue | null): void;
  assess(item: string): Promise<Assessment>;
  grab(): Promise<string>;
  sleep(ms: number): Promise<void>;
  aborted(): boolean;
}

export const TURN_MS = 1400; // time to move the head after a prompt
export const POLL_MS = 250;
export const GIVE_UP_MS = 9000; // with a detector: the frame stayed unusable this long (a head turn and a pause fit in it)

/** One frame per item, taken after the person had time to turn and, when the device can judge, once the frame is usable. */
export async function captureSequence(items: string[], env: CaptureEnv): Promise<string[]> {
  const frames: string[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    env.onPrompt(item, i);
    await env.sleep(TURN_MS);
    let waited = 0;
    for (;;) {
      if (env.aborted()) throw new CaptureError('aborted');
      const a = await env.assess(item);
      if (a === null || a === 'unknown') break; // usable, or no way to know: timed capture
      env.onHint(a);
      if (waited >= GIVE_UP_MS) throw new CaptureError(a);
      await env.sleep(POLL_MS);
      waited += POLL_MS;
    }
    env.onHint(null);
    frames.push(await env.grab());
  }
  return frames;
}
