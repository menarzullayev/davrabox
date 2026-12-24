import type { ReactNode } from 'react';
import type { IconComponent } from '../ui';
import { onLinkClick } from './nav';

/** One row of the side panel or of the phone's "More" sheet: a real link that opens in place on a plain click. */
export function NavLink({ href, label, icon: Icon, current, testId, onClick, badge }: { href: string; label: string; icon: IconComponent; current: boolean; testId: string; onClick?: () => void; badge?: ReactNode }) {
  return (
    <a
      className="sh-link"
      href={href}
      aria-current={current ? 'page' : undefined}
      data-testid={testId}
      title={label}
      onClick={(e) => {
        onClick?.();
        if (href !== '/help') onLinkClick(e, href);
      }}
    >
      <Icon size={20} />
      <span className="sh-link__label">{label}</span>
      {badge}
    </a>
  );
}
