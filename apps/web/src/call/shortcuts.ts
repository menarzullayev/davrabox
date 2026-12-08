import { useEffect, useRef } from 'react';

/** The call screen's single-key shortcuts (shown in the tooltips and in More). */
export const SHORTCUTS = { mic: 'M', cam: 'V' } as const;
export type ShortcutAction = keyof typeof SHORTCUTS;

/** True when the key press belongs to something the person is typing into (a field, a select, an editable area). */
export function isTypingTarget(el: EventTarget | null): boolean {
  if (!el || typeof (el as HTMLElement).closest !== 'function') return false;
  const node = el as HTMLElement;
  if (node.isContentEditable) return true;
  return node.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]') !== null;
}

/**
 * The action a key press asks for, or null. Plain keys only: with Ctrl, Alt or Meta (browser and system shortcuts), a held
 * key's repeats, a press already handled elsewhere, or focus in a text field, nothing happens.
 */
export function shortcutFor(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'metaKey' | 'repeat' | 'defaultPrevented' | 'target'>): ShortcutAction | null {
  if (e.ctrlKey || e.altKey || e.metaKey || e.repeat || e.defaultPrevented) return null;
  if (isTypingTarget(e.target)) return null;
  const k = e.key.toLowerCase();
  if (k === 'm') return 'mic';
  if (k === 'v') return 'cam';
  return null;
}

/** Listens on the window while `enabled` (the room is connected); the handlers may change on every render. */
export function useCallShortcuts(enabled: boolean, handlers: Record<ShortcutAction, () => void>): void {
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(() => {
    if (!enabled) return undefined;
    const onKey = (e: KeyboardEvent) => {
      const a = shortcutFor(e);
      if (!a) return;
      // A modal dialog (rename, leave) owns the keyboard: the shortcuts stay off behind it.
      if (document.querySelector('dialog[open]')) return;
      e.preventDefault();
      ref.current[a]();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled]);
}
