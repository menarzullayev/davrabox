import { useEffect, useState, type ReactNode } from 'react';
import { IconChevronDown } from '../ui';

const PHONE = '(max-width: 479px)';

/** True on a phone-width window; follows rotation and resizing. Without matchMedia (tests) it is false: the desktop layout. */
export function useIsPhone(): boolean {
  const [phone, setPhone] = useState(() => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(PHONE).matches : false));
  useEffect(() => {
    if (!window.matchMedia) return;
    const m = window.matchMedia(PHONE);
    const on = () => setPhone(m.matches);
    on();
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return phone;
}

/**
 * Secondary home cards (personal room, plan) fold to one row on a phone: the signed-in home was 4.4 screens long (device test
 * 2026-12-02). On wider windows the card is exactly what it was. The folded row is a native disclosure (keyboard, screen reader
 * and Find-in-page work); `children` is the card's full content, whose own heading is hidden by CSS while folded away.
 */
export function PhoneFold({ title, extra, children, testId }: { title: string; extra?: ReactNode; children: ReactNode; testId?: string }) {
  const phone = useIsPhone();
  if (!phone) return <>{children}</>;
  return (
    <details className="hm-fold" data-testid={testId}>
      <summary className="hm-fold__sum">
        <span className="hm-fold__title">{title}</span>
        {extra ? <span className="hm-fold__extra">{extra}</span> : null}
        <IconChevronDown size={18} className="hm-fold__chev" aria-hidden="true" />
      </summary>
      <div className="hm-fold__body">{children}</div>
    </details>
  );
}
