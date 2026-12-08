import type { AnchorHTMLAttributes, ReactNode } from 'react';
import type { ButtonSize, ButtonVariant } from './Button';

export interface ButtonLinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  href: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Icon before the label (decorative: the label names the link). */
  icon?: ReactNode;
  iconEnd?: ReactNode;
  fullWidth?: boolean;
  children: ReactNode;
}

/** A real link (navigation, opens in the same tab, works without script) drawn like a design-system button. */
/** Use it for navigation; use <Button> for actions. */
export function ButtonLink({ variant = 'secondary', size = 'md', icon, iconEnd, fullWidth, className, children, ...rest }: ButtonLinkProps) {
  return (
    <a {...rest} className={`dx-btn${className ? ` ${className}` : ''}`} data-variant={variant} data-size={size} data-full={fullWidth ? '' : undefined}>
      <span className="dx-btn__label">
        {icon}
        {children}
        {iconEnd}
      </span>
    </a>
  );
}
