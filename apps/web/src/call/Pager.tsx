import { useLayoutEffect, useRef } from 'react';
import { t, type Lang } from '../i18n';
import { IconButton, IconChevronLeft, IconChevronRight } from '../ui';
import { fmt } from './announcer';

/**
 * Previous / next page of a gallery with more people than fit on one page. The page number is a polite status (read out when
 * it changes); a button that becomes disabled by the click hands the focus to the other one, so a keyboard user never loses it.
 */
export function Pager({ lang, page, pages, onPage }: { lang: Lang; page: number; pages: number; onPage(next: number): void }) {
  const box = useRef<HTMLElement>(null);
  const prev = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const fromClick = useRef(false);
  useLayoutEffect(() => {
    if (!fromClick.current) return;
    fromClick.current = false;
    const a = document.activeElement;
    if (a instanceof HTMLButtonElement && !a.disabled && box.current?.contains(a)) return;
    (page >= pages - 1 ? prev : next).current?.focus();
  }, [page, pages]);
  const go = (to: number) => {
    fromClick.current = true;
    onPage(Math.min(pages - 1, Math.max(0, to)));
  };
  return (
    <nav ref={box} className="dv-pager" aria-label={t(lang, 'clPages')} data-testid="pager">
      <IconButton ref={prev} variant="secondary" size="sm" tooltip={false} icon={<IconChevronLeft size={18} />} label={t(lang, 'clPagePrev')} disabled={page <= 0} onClick={() => go(page - 1)} data-testid="page-prev" />
      <span className="dv-pager__page" role="status" aria-live="polite" data-testid="page-indicator">{fmt(t(lang, 'clPageOf'), { p: page + 1, n: pages })}</span>
      <IconButton ref={next} variant="secondary" size="sm" tooltip={false} icon={<IconChevronRight size={18} />} label={t(lang, 'clPageNext')} disabled={page >= pages - 1} onClick={() => go(page + 1)} data-testid="page-next" />
    </nav>
  );
}
