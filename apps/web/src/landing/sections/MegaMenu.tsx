import { createPortal } from 'react-dom';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { tx } from '../../home/text';
import type { Lang } from '../../i18n';
import { IconButton, IconMenu, IconX, useEscapeLayer } from '../../ui';
import { MENU, type MenuLink } from '../menu';

function Item({ lang, item, onNavigate }: { lang: Lang; item: MenuLink; onNavigate: () => void }) {
  const Icon = item.icon;
  return (
    <li>
      <a className="ln-mm__item" href={item.href} onClick={onNavigate} data-testid={`menu-${item.id}`}>
        <span className="ln-mm__icon" aria-hidden="true">
          <Icon size={20} />
        </span>
        <span className="ln-mm__text">
          <span className="ln-mm__title">{tx(lang, item.title)}</span>
          <span className="ln-mm__desc">{tx(lang, item.desc)}</span>
        </span>
      </a>
    </li>
  );
}

/** Wide screens: the section links as plain links in the header (owner decision 2026-12-20: no drop-down panels). */
export function MegaMenu({ lang }: { lang: Lang }) {
  return (
    <div className="ln-mm">
      <nav aria-label={tx(lang, 'lnMenuLabel')}>
        <ul className="ln-mm__bar">
          {MENU.map((it) => (
            <li key={it.id} className="ln-mm__top">
              <a className="ln-mm__trigger ln-mm__link" href={it.href} data-testid={`menu-${it.id}`}>
                {tx(lang, it.title)}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

/**
 * Narrow screens: a menu button opens a sheet with the same links, each with a one-line description. Modal: focus moves
 * into the sheet and is kept there, Escape or the close button closes it and focus returns to the menu button.
 */
export function MenuSheet({ lang }: { lang: Lang }) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const isTop = useEscapeLayer(open);

  const close = useCallback(() => {
    setOpen(false);
    requestAnimationFrame(() => btnRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    sheetRef.current?.querySelector<HTMLElement>('button, a')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (!isTop()) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
        return;
      }
      if (e.key !== 'Tab' || !sheetRef.current) return;
      const f = [...sheetRef.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled])')];
      if (!f.length) return;
      const first = f[0]!;
      const last = f[f.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close, isTop]);

  return (
    <>
      <IconButton
        ref={btnRef}
        className="ln-sheet__open"
        label={tx(lang, 'lnMenuOpen')}
        icon={<IconMenu size={22} />}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        tooltip={false}
        data-testid="menu-open"
      />
      {/* In the body: the header's backdrop-filter makes it the containing block of fixed children, which squeezed the sheet to the header's height. */}
      {open ? createPortal(
        <div className="ln-sheet" data-testid="menu-sheet">
          <div className="ln-sheet__scrim" onClick={close} aria-hidden="true" />
          <div className="ln-sheet__panel lg-panel" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={sheetRef}>
            <div className="ln-sheet__head">
              <h2 className="ln-sheet__title" id={titleId}>
                {tx(lang, 'lnMenuLabel')}
              </h2>
              <IconButton label={tx(lang, 'lnMenuClose')} icon={<IconX size={20} />} onClick={close} tooltip={false} data-testid="menu-close" />
            </div>
            <ul className="ln-mm__grid">
              {MENU.map((it) => (
                <Item key={it.id} lang={lang} item={it} onNavigate={() => setOpen(false)} />
              ))}
            </ul>
          </div>
        </div>,
        document.body,
      ) : null}
    </>
  );
}
