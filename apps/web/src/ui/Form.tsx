import type { FormHTMLAttributes, HTMLAttributes } from 'react';

export interface FormProps extends FormHTMLAttributes<HTMLFormElement> {
  /** Cap the width at 30rem. */
  narrow?: boolean;
}

/** A column of fields with the kit's gap; end it with an `ActionBar`. Works anywhere, not only inside the admin console. */
export function Form({ narrow, className, ...rest }: FormProps) {
  return <form {...rest} className={`dx-form${narrow ? ' dx-form--narrow' : ''}${className ? ` ${className}` : ''}`} />;
}

export interface StackProps extends HTMLAttributes<HTMLElement> {
  as?: 'div' | 'section';
}

/** Vertical rhythm between the blocks of a page section. */
export function Stack({ as: Tag = 'div', className, ...rest }: StackProps) {
  return <Tag {...rest} className={`dx-stack${className ? ` ${className}` : ''}`} />;
}
