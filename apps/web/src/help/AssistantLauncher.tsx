import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { t, type Lang } from '../i18n';
import { Button, IconChat } from '../ui';
import type { AssistantPage, TokenSource } from './assistant-api';
import './assistant.css';

// The chat window (and the FAQ it searches) is a chunk of its own: a visitor who never opens it downloads neither.
const AssistantPanel = lazy(() => import('./AssistantPanel'));

export interface AssistantLauncherProps {
  lang: Lang;
  page: AssistantPage;
  /** Signed-in pages pass the session token (only a platform owner's token changes anything: staging CLI tests). */
  token?: TokenSource;
}

/** Opens the assistant from elsewhere on the page: the phone "More" sheet, where the floating button is not shown (LT-7). */
export const OPEN_ASSISTANT = 'davra:open-assistant';
export const openAssistant = (): void => void window.dispatchEvent(new Event(OPEN_ASSISTANT));

const HIDE_AFTER = 120; // px from the top before the button may leave
const STEP = 12; // px of movement that counts as a direction (ignores jitter)

/** True while the page is being scrolled down (the button steps aside), false when scrolled up, at the top, or `hold` (owner decision 37). */
export function useAwayOnScrollDown(hold: boolean): boolean {
  const [away, setAway] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (Math.abs(y - last) < STEP) return;
      setAway(y > last && y > HIDE_AFTER);
      last = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  return away && !hold;
}

/**
 * Floating "Ask the assistant" button of the landing, /help, sign-in and home pages (decision 5e). Not used in the call:
 * the call's Help menu opens /help instead.
 */
export function AssistantLauncher({ lang, page, token }: AssistantLauncherProps) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const away = useAwayOnScrollDown(open);
  const close = useCallback(() => {
    setOpen(false);
    // Inside the app the button is hidden (opened from the header, on phones from "More"): the focus goes back there.
    requestAnimationFrame(() => (btnRef.current?.offsetParent ? btnRef.current : [...document.querySelectorAll<HTMLElement>('[data-testid=header-assistant], [data-testid=tab-more]')].find((e) => e.offsetParent))?.focus());
  }, []);
  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_ASSISTANT, onOpen);
    return () => window.removeEventListener(OPEN_ASSISTANT, onOpen);
  }, []);
  return (
    <>
      {open ? (
        <Suspense fallback={null}>
          <AssistantPanel lang={lang} page={page} token={token} onClose={close} />
        </Suspense>
      ) : null}
      <Button
        ref={btnRef}
        className="as-launch"
        data-away={away ? '' : undefined}
        variant="primary"
        icon={<IconChat size={20} />}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => (open ? close() : setOpen(true))}
        data-testid="assistant-open"
        title={t(lang, 'asOpen')}
      >
        <span className="as-launch__label">{t(lang, 'asOpen')}</span>
      </Button>
    </>
  );
}
