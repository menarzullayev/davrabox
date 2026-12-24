/**
 * A recording that a lost connection stopped: the call screen that comes back by itself is a new one, so what happened is kept
 * here (in memory, for the same meeting, for a few minutes) and said there, with the way to go on recording.
 */
const KEEP_MS = 10 * 60_000;
let cut: { code: string; at: number } | null = null;

export const markCutOff = (code: string): void => void (cut = { code, at: Date.now() });
export const wasCutOff = (code: string): boolean => cut?.code === code && Date.now() - cut.at < KEEP_MS;
export const clearCutOff = (): void => void (cut = null);
