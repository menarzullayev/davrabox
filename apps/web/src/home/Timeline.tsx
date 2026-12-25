import { copyJoinLink } from './copyLink';
export { copyJoinLink }; // kept here for the existing imports

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Badge, Button, EmptyState, Menu, Tabs, IconButton, IconCalendar, IconCheck, IconEdit, IconLink, IconLock, IconMore, IconPlus, IconShield, IconTrash, IconUsers, IconX, Skeleton, type MenuItem } from '../ui';
import type { Key, Lang } from '../i18n';
import { TAB_GROUPS, TAB_ORDER, createdLabel, defaultTab, displayZone, formatClock, shortDate, formatCode, joinLink, listedOnly, tabSize, timelineSize, type MeetingTab, type Timeline, type TimelineGroup, type TimelineMeeting } from './logic';
import { dayNames, tx } from './text';
import { buildShareLink, loadStoredKey } from '../e2ee/keys';
import { PasscodeReveal } from './PasscodeReveal';

const TAB_KEY: Record<MeetingTab, Key> = { ongoing: 'hTabOngoing', upcoming: 'hTabUpcoming', ended: 'hTabEnded' };
const TAB_EMPTY_KEY: Record<MeetingTab, Key> = { ongoing: 'hTabEmptyOngoing', upcoming: 'hTabEmptyUpcoming', ended: 'hTabEmptyEnded' };

const GROUP_KEY: Record<TimelineGroup, Key> = {
  now: 'hGroupNow',
  later: 'hGroupLater',
  upcoming: 'hGroupUpcoming',
  recent: 'hGroupRecent',
  earlier: 'hGroupEarlier',
};

/** A group longer than this is folded behind a "show all" button (the list used to grow without bound). */
export const GROUP_CAP = 6;

export interface MeetingRowProps {
  lang: Lang;
  m: TimelineMeeting;
  group: TimelineGroup;
  /** The clock the "created" label is measured against. */
  now: Date;
  busy: boolean;
  onJoin: (m: TimelineMeeting) => void;
  onCopy: (m: TimelineMeeting) => Promise<boolean>;
  /** Offered to the host of the meeting when set (calendar integration). */
  onCalendar?: (m: TimelineMeeting) => void;
  /** Host side: change who may join without an account. */
  onGuests?: (m: TimelineMeeting) => void;
  /** Host: cancel a meeting (it can no longer be joined). */
  onCancel?: (m: TimelineMeeting) => void;
  /** Host: "Edit meeting" (title, time, passcode, waiting room). */
  onEdit?: (m: TimelineMeeting) => void;
}

/** The host's actions of a row, folded into one "more" menu so a row shows only Copy link and Join (like Zoom). */
export function rowMenuItems(lang: Lang, m: TimelineMeeting, group: TimelineGroup, a: Pick<MeetingRowProps, 'onCalendar' | 'onGuests' | 'onCancel' | 'onEdit'>): MenuItem[] {
  if (!m.is_host) return [];
  const items: MenuItem[] = [];
  // A meeting without a time waits in the list and can still be changed; it is removed, not "cancelled" (listedOnly).
  const ended = Boolean(m.ended_at) || (group === 'earlier' && m.start !== null);
  const remove = listedOnly(m, group);
  if (a.onEdit && !ended) items.push({ id: 'edit', testId: 'edit-row', label: tx(lang, 'rowEdit'), icon: <IconEdit size={18} />, onSelect: () => a.onEdit!(m) });
  if (a.onCalendar && !ended) items.push({ id: 'cal', testId: 'cal-row', label: tx(lang, 'calActionAria', { title: m.title }), icon: <IconCalendar size={18} />, onSelect: () => a.onCalendar!(m) });
  if (a.onGuests && !ended) items.push({ id: 'guests', testId: 'guests-row', label: tx(lang, 'hEditGuestsAria', { title: m.title }), icon: <IconUsers size={18} />, onSelect: () => a.onGuests!(m) });
  if (a.onCancel && group !== 'now') {
    items.push({
      id: 'cancel',
      testId: 'cancel-row',
      label: tx(lang, remove ? 'tlDelete' : 'tlCancel'),
      icon: remove ? <IconTrash size={18} /> : <IconX size={18} />,
      tone: 'danger',
      separatorBefore: items.length > 0,
      onSelect: () => a.onCancel!(m),
    });
  }
  return items;
}

function MeetingRow({ lang, m, group, now, busy, onJoin, onCopy, onCalendar, onGuests, onCancel, onEdit }: MeetingRowProps) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    if (!(await onCopy(m))) return;
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1800);
  };

  const created = m.start ? null : createdLabel(m.created, now, dayNames(lang).months);
  const menu = rowMenuItems(lang, m, group, { onCalendar, onGuests, onCancel, onEdit });
  return (
    <li className="hm-row" data-group={group}>
      <div className="hm-row__time dx-tabular">{m.start ? (
          <>
            {/* Groups that span days (later days, the past) need the date too, not only the clock. */}
            {group === 'upcoming' || group === 'earlier' ? <span className="hm-row__date" data-testid="row-date">{shortDate(m.start)}</span> : null}
            {formatClock(m.start)}
          </>
        ) : (
          // No start time: a quiet dash (the words wrapped onto two lines in the narrow time column); readers still hear them.
          <span className="hm-row__notime" title={tx(lang, 'hNoTime')}>
            <span aria-hidden="true">—</span>
            <span className="dx-sr-only">{tx(lang, 'hNoTime')}</span>
          </span>
        )}</div>
      <div className="hm-row__rail" aria-hidden="true">
        <span className="hm-row__dot" />
      </div>
      <div className="hm-row__card">
        <div className="hm-row__main">
          <p className="hm-row__title" title={m.title}>
            {m.title}
          </p>
          <div className="hm-row__meta">
            <span className="code dx-tabular">{formatCode(m.code)}</span>
            {m.passcode ? (
              <PasscodeReveal lang={lang} passcode={m.passcode} testId={`row-passcode-${m.code}`} />
            ) : m.has_passcode ? (
              <span className="hm-row__chip">
                <IconShield size={14} />
                {tx(lang, 'hHasPasscode')}
              </span>
            ) : null}
            {m.locked ? (
              <Badge tone="warning">
                <IconLock size={12} />
                {tx(lang, 'hLocked')}
              </Badge>
            ) : null}
            {/* Every new meeting is encrypted: only one that needs its full link says so. */}
            {m.e2ee && !m.e2ee_auto ? (
              <Badge tone="success">
                <IconLock size={12} />
                {tx(lang, 'e2eeRowBadge')}
              </Badge>
            ) : null}
            {created ? (
              <span className="hm-row__created" data-testid="row-created">
                {tx(lang, created.key, 'vars' in created ? created.vars : undefined)}
              </span>
            ) : null}
            {m.is_host ? <Badge tone="gold">{tx(lang, 'hHostYou')}</Badge> : null}
            {group === 'now' ? (
              <Badge tone="success" dot>
                {tx(lang, 'hNowBadge')}
              </Badge>
            ) : null}
          </div>
        </div>
        <div className="hm-row__actions">
          <IconButton label={tx(lang, copied ? 'hLinkCopied' : 'hCopyLink')} icon={copied ? <IconCheck /> : <IconLink />} onClick={() => void copy()} />
          {m.ended_at ? null : (
            <Button variant={group === 'now' ? 'primary' : 'secondary'} size="sm" loading={busy} aria-label={tx(lang, 'hJoinRowAria', { title: m.title })} onClick={() => onJoin(m)}>
              {tx(lang, 'join')}
            </Button>
          )}
          {menu.length > 0 ? (
            <Menu
              align="end"
              items={menu}
              trigger={(p) => <IconButton {...p} label={tx(lang, 'rowMore', { title: m.title })} icon={<IconMore />} data-testid="row-more" />}
            />
          ) : (
            <span className="hm-row__slot" aria-hidden="true" />
          )}
        </div>
      </div>
    </li>
  );
}

export interface TimelineViewProps {
  lang: Lang;
  /** null while the first load is running. */
  timeline: Timeline | null;
  now: Date;
  joiningCode: string | null;
  onJoin: (m: TimelineMeeting) => void;
  onCopy: (m: TimelineMeeting) => Promise<boolean>;
  onNew: () => void;
  onCalendar?: (m: TimelineMeeting) => void;
  onGuests?: (m: TimelineMeeting) => void;
  onCancel?: (m: TimelineMeeting) => void;
  onEdit?: (m: TimelineMeeting) => void;
  /** The list could not be loaded: an error state with Retry replaces "no meetings yet". */
  failed?: boolean;
  onRetry?: () => void;
  /** The home screen's short list: what is next as one list, without the Ongoing / Upcoming / Ended tabs. */
  compact?: boolean;
  /** "Recent activity": a tab of its own, so ended meetings are not listed twice on one page. */
  activity?: ReactNode;
}

/** Meetings as a day timeline in three tabs (Ongoing / Upcoming / Ended); inside a tab a rail with a dot per meeting, grouped as before. */
export function TimelineView({ lang, timeline, now, joiningCode, onJoin, onCopy, onNew, onCalendar, onGuests, onCancel, onEdit, failed, onRetry, compact, activity }: TimelineViewProps) {
  const [open, setOpen] = useState<Partial<Record<TimelineGroup, boolean>>>({});
  const [picked, setPicked] = useState<MeetingTab | 'activity' | null>(null);
  if (!timeline) {
    return (
      <div className="hm-skeletons" aria-busy="true" aria-label={tx(lang, 'hListLoading')} role="status">
        {[0, 1, 2].map((i) => (
          <div className="hm-skeleton-row" key={i}>
            <Skeleton width={44} height={16} />
            <Skeleton height={64} radius={14} />
          </div>
        ))}
      </div>
    );
  }
  if (failed && timelineSize(timeline) === 0) {
    return (
      <div className="hm-empty" role="alert">
        <EmptyState
          as="h3"
          title={tx(lang, 'hListFailedTitle')}
          description={tx(lang, 'hListFailedText')}
          action={
            onRetry ? (
              <Button variant="secondary" data-testid="meetings-retry" onClick={onRetry}>
                {tx(lang, 'hRetry')}
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }
  if (timelineSize(timeline) === 0) {
    // On the home page the "New meeting" tile is right above: one line says it, no second button.
    if (compact) return <p className="hm-none">{tx(lang, 'hNearNone')}</p>;
    return (
      <div className="hm-empty">
        <EmptyState
          as="h3"
          title={tx(lang, 'hEmptyTitle')}
          description={tx(lang, 'hEmptyText')}
          action={
            <Button variant="primary" size="lg" icon={<IconPlus size={18} />} data-testid="new-meeting-empty" onClick={onNew}>
              {tx(lang, 'newMeeting')}
            </Button>
          }
        />
        {activity}
      </div>
    );
  }
  const tab = picked ?? defaultTab(timeline);
  const groups = (tabId: MeetingTab, list: readonly TimelineGroup[] = TAB_GROUPS[tabId]) => {
    const shown = list.filter((g) => timeline[g].length > 0);
    if (shown.length === 0) return <p className="hm-tab-empty" data-testid={`tab-empty-${tabId}`}>{tx(lang, TAB_EMPTY_KEY[tabId])}</p>;
    return (
      <div className="hm-days">
        {shown.map((g) => (
          <section className="hm-group" data-group={g} key={g} aria-labelledby={`hm-g-${g}`}>
            {/* The tab says it already, with the same number, when its list is one group. */}
            <h3 className={!compact && shown.length === 1 && list.length === 1 ? 'dx-sr-only' : 'hm-group__title'} id={`hm-g-${g}`}>
              {tx(lang, GROUP_KEY[g])}
              <span className="hm-group__count dx-tabular">{timeline[g].length}</span>
            </h3>
            <ul className="hm-list" data-untimed={timeline[g].every((m) => !m.start) ? '' : undefined}>
              {(open[g] || timeline[g].length <= GROUP_CAP ? timeline[g] : timeline[g].slice(0, GROUP_CAP)).map((m) => (
                <MeetingRow key={m.id} lang={lang} m={m} group={g} now={now} busy={joiningCode === m.code} onJoin={onJoin} onCopy={onCopy} onCalendar={onCalendar} onGuests={onGuests} onCancel={onCancel} onEdit={onEdit} />
              ))}
            </ul>
            {timeline[g].length > GROUP_CAP ? (
              <Button variant="ghost" size="sm" data-testid={`group-more-${g}`} aria-expanded={!!open[g]} onClick={() => setOpen((o) => ({ ...o, [g]: !o[g] }))}>
                {open[g] ? tx(lang, 'hShowLess') : tx(lang, 'hShowAll', { n: timeline[g].length })}
              </Button>
            ) : null}
          </section>
        ))}
      </div>
    );
  };
  if (compact) return groups('upcoming', ['now', 'later', 'upcoming', 'recent']);
  return (
    <div className="hm-tabs">
      <Tabs
        label={tx(lang, 'hTabsAria')}
        value={tab}
        onChange={(id) => setPicked(id as MeetingTab | 'activity')}
        tabs={[
          ...TAB_ORDER.map((id) => ({ id: id as string, label: tx(lang, TAB_KEY[id]), count: tabSize(timeline, id), panel: groups(id) })),
          ...(activity ? [{ id: 'activity', label: tx(lang, 'raTitle'), panel: activity }] : []),
        ]}
      />
      <p className="hm-zone" data-testid="hm-zone">{tx(lang, 'hTimeZone', { zone: displayZone() })}</p>
    </div>
  );
}

