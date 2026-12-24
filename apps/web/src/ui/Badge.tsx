import type { HTMLAttributes, ReactNode } from 'react';

export type Tone = 'neutral' | 'accent' | 'gold' | 'success' | 'warning' | 'danger';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: Tone;
  /** Leading status dot (colour is never the only cue: keep the text). */
  dot?: boolean;
  children: ReactNode;
}

/** A status starts with a capital wherever it is shown; the same words may stand inside a sentence elsewhere. */
const capital = (c: ReactNode): ReactNode =>
  typeof c === 'string' ? c.charAt(0).toLocaleUpperCase() + c.slice(1) : Array.isArray(c) && c.every((x) => typeof x === 'string' || typeof x === 'number') ? capital(c.join('')) : c;

export function Badge({ tone = 'neutral', dot, className, children, ...rest }: BadgeProps) {
  return (
    <span {...rest} className={`dx-badge${className ? ` ${className}` : ''}`} data-tone={tone}>
      {dot ? <span className="dx-badge__dot" aria-hidden="true" /> : null}
      {capital(children)}
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="dx-kbd">{children}</kbd>;
}
