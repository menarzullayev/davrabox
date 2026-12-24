import { t, type Lang } from '../i18n';
import { Button, IconButton, IconCalendar, IconCamera, IconEnter, IconPlus, IconSettings, type IconComponent } from '../ui';
import { formatCode } from './logic';
import { tx } from './text';

export type HomePanel = 'join' | 'room';

function Tile({ icon: Icon, title, sub, onClick, testId, primary, busy, expanded }: { icon: IconComponent; title: string; sub: string; onClick: () => void; testId: string; primary?: boolean; busy?: boolean; expanded?: boolean }) {
  return (
    <Button variant={primary ? 'primary' : 'secondary'} className="hm-tile__btn" onClick={onClick} loading={busy} aria-expanded={expanded} data-testid={testId}>
      <span className="hm-tile__icon"><Icon size={24} /></span>
      <span className="hm-tile__text">
        <strong>{title}</strong>
        <small aria-hidden="true">{sub}</small>
      </span>
    </Button>
  );
}

/**
 * The four things a person comes to the home screen for (owner's choice from mockups, 2026-12-24): start now, join, schedule, the
 * personal room. Join and the room open right under the tiles; the rest act at once.
 */
export function HomeTiles({ lang, busy, open, onOpen, onNew, onOptions, onSchedule, room }: { lang: Lang; busy: boolean; open: HomePanel | null; onOpen: (p: HomePanel | null) => void; onNew: () => void; onOptions: () => void; onSchedule: () => void; /** The personal room's number; null before there is one; undefined = no personal room here. */ room?: string | null }) {
  const toggle = (p: HomePanel) => onOpen(open === p ? null : p);
  return (
    <div className="hm-tiles">
      {/* The big part starts at once; the small one opens the full form (title, passcode, waiting room). */}
      <div className="hm-tile-new">
        <Tile icon={IconPlus} title={t(lang, 'newMeeting')} sub={tx(lang, 'hTileNew')} onClick={onNew} testId="start-now" primary busy={busy} />
        <IconButton variant="primary" className="hm-options" icon={<IconSettings size={18} />} label={tx(lang, 'hNewWithOptions')} data-testid="new-meeting" onClick={onOptions} />
      </div>
      <Tile icon={IconEnter} title={tx(lang, 'join')} sub={tx(lang, 'hTileJoin')} onClick={() => toggle('join')} testId="open-join" expanded={open === 'join'} />
      <Tile icon={IconCalendar} title={tx(lang, 'qkSchedule')} sub={tx(lang, 'hTileSchedule')} onClick={onSchedule} testId="schedule-meeting" />
      {room === undefined ? null : <Tile icon={IconCamera} title={tx(lang, 'prTitle')} sub={room ? formatCode(room) : tx(lang, 'hTileRoom')} onClick={() => toggle('room')} testId="open-room" expanded={open === 'room'} />}
    </div>
  );
}
