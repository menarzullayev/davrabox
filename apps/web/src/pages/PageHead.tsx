import type { ReactNode } from 'react';
import { Button, IconChevronLeft, type IconComponent } from '../ui';
import { onLinkClick } from '../shell/nav';

export interface PageHeadTab {
  id: string;
  label: string;
  href: string;
  icon?: IconComponent;
  testId?: string;
}

export interface PageHeadProps {
  title: ReactNode;
  titleId?: string;
  /** One sentence under the title. */
  lead?: ReactNode;
  /** The page's main action(s), on the right of the title (under it on phones). */
  actions?: ReactNode;
  /** A way back to the list this page was opened from, above the title. */
  back?: { label: string; onClick: () => void; testId?: string };
  /** Link tabs under the title: each tab is a real address (Back, reload and shared links work). */
  tabs?: { label: string; items: readonly PageHeadTab[]; current: string };
}

/**
 * The one head of every page inside the app (Meetings, Library, Settings, an open whiteboard): title, optional lead,
 * actions, a way back and link tabs, always in the same places. The home greeting, landing, sign-in and legal pages keep
 * their own heads.
 */
export function PageHead({ title, titleId, lead, actions, back, tabs }: PageHeadProps) {
  return (
    <header className="pg-head lb-head">
      {back ? (
        <div className="pg-back">
          <Button variant="ghost" size="sm" icon={<IconChevronLeft size={18} />} data-testid={back.testId} onClick={back.onClick}>
            {back.label}
          </Button>
        </div>
      ) : null}
      <div className="lb-head__top">
        <div className="lb-head__text">
          <h1 className="pg-title" id={titleId}>
            {title}
          </h1>
          {lead ? <p className="pg-lead">{lead}</p> : null}
        </div>
        {actions ? <div className="lb-head__action">{actions}</div> : null}
      </div>
      {tabs ? (
        <nav className="lb-tabs" aria-label={tabs.label}>
          {tabs.items.map(({ id, label, href, icon: Icon, testId }) => (
            <a key={id} className="lb-tab" href={href} aria-current={tabs.current === id ? 'page' : undefined} data-testid={testId} onClick={(e) => onLinkClick(e, href)}>
              {Icon ? <Icon size={18} /> : null}
              <span>{label}</span>
            </a>
          ))}
        </nav>
      ) : null}
    </header>
  );
}
