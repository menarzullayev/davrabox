import type { HTMLAttributes } from 'react';

export type ActionBarAlign = 'end' | 'start' | 'between' | 'center';
/** Where the bar sits: under a form, in a dialog footer, beside a heading, in a table cell, or in running content. */
export type ActionBarContext = 'form' | 'dialog' | 'header' | 'row' | 'inline';
/** `phone`: at 40rem and below the buttons stack full width with the primary on top. `wrap`: they wrap. `none`: they stay in one line. */
export type ActionBarStack = 'wrap' | 'phone' | 'none';

export interface ActionBarProps extends HTMLAttributes<HTMLDivElement> {
  align?: ActionBarAlign;
  context?: ActionBarContext;
  stack?: ActionBarStack;
}

/**
 * The one place buttons are laid out. Put the secondary actions first and the primary one LAST in the DOM: the bar
 * keeps that order (the primary ends up on the right, or on top on a phone). Fields can sit in the bar too; in the
 * `form` context everything lines up on the bottom edge, so a button meets the bottom of a labelled field.
 */
export function ActionBar({ align = 'end', context = 'form', stack = 'wrap', className, ...rest }: ActionBarProps) {
  return <div {...rest} className={`dx-actions${className ? ` ${className}` : ''}`} data-align={align} data-context={context} data-stack={stack} />;
}
