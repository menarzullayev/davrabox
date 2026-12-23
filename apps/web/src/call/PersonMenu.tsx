import { t, type Lang } from '../i18n';
import { IconButton, IconCameraOff, IconHand, IconMic, IconMicOff, IconMore, IconPin, IconRecord, IconScreenShare, IconShield, IconSpotlight, IconX, Menu, type MenuItem } from '../ui';
import { fmt } from './announcer';
import type { ManageActions, ParticipantView } from './types';

/**
 * The host side's actions on one person, in the order Zoom users expect: audio, video, screen, hand, then the stage
 * (pin, spotlight), then roles, and removing last (danger, it asks first). Only what applies now is listed.
 */
export function personMenuItems(lang: Lang, p: ParticipantView, manage: ManageActions | null, onPin?: (id: string) => void): MenuItem[] {
  const items: MenuItem[] = [];
  if (manage) {
    const may = p.may ?? { mic: true, screen: true };
    const unmuteOpen = manage.perms?.unmute !== false;
    if (!p.micMuted) items.push({ id: 'mute', label: t(lang, 'hcMute'), icon: <IconMicOff size={16} />, testId: 'pm-mute', onSelect: () => manage.onMute(p.id) });
    else if (!may.mic && manage.onAllow) items.push({ id: 'allow-mic', label: t(lang, 'hcAllowTalk'), icon: <IconMic size={16} />, testId: 'pm-allow-mic', onSelect: () => manage.onAllow?.(p.id, 'mic', true) });
    else if (manage.onAskUnmute) items.push({ id: 'ask', label: t(lang, 'hcAskUnmute'), icon: <IconMic size={16} />, testId: 'pm-ask-unmute', onSelect: () => manage.onAskUnmute?.(p.id) });
    if (!unmuteOpen && p.allowed?.mic && manage.onAllow) items.push({ id: 'revoke-mic', label: t(lang, 'hcRevokeTalk'), icon: <IconMicOff size={16} />, testId: 'pm-revoke-mic', onSelect: () => manage.onAllow?.(p.id, 'mic', false) });
    if (p.camOn && manage.onStopVideo) items.push({ id: 'video', label: t(lang, 'hcStopVideo'), icon: <IconCameraOff size={16} />, testId: 'pm-stop-video', onSelect: () => manage.onStopVideo?.(p.id) });
    if (p.sharing && manage.onStopShare) items.push({ id: 'stop-share', label: t(lang, 'hcStopShare'), icon: <IconScreenShare size={16} />, testId: 'pm-stop-share', onSelect: () => manage.onStopShare?.(p.id) });
    if (manage.onAllow) {
      if (!may.screen) items.push({ id: 'allow-screen', label: t(lang, 'hcAllowShare'), icon: <IconScreenShare size={16} />, testId: 'pm-allow-screen', onSelect: () => manage.onAllow?.(p.id, 'screen', true) });
      else if (p.allowed?.screen) items.push({ id: 'revoke-screen', label: t(lang, 'hcRevokeShare'), icon: <IconScreenShare size={16} />, testId: 'pm-revoke-screen', onSelect: () => manage.onAllow?.(p.id, 'screen', false) });
      // Local recording: a member (with an account: the flag needs one) when the host's "Who may record" or this permission
      // says so. Not offered when everyone may record anyway, nor to a co-host when only the host may hand it out.
      const rule = manage.recordRule ?? 'cohost';
      if (p.may && !p.guest && rule !== 'all' && (rule !== 'host' || manage.isHost)) {
        const on = !!p.allowed?.record;
        items.push({ id: on ? 'revoke-record' : 'allow-record', label: t(lang, on ? 'hcRevokeRecord' : 'hcAllowRecord'), icon: <IconRecord size={16} />, testId: on ? 'pm-revoke-record' : 'pm-allow-record', onSelect: () => manage.onAllow?.(p.id, 'record', !on) });
      }
    }
    if (p.handUp && manage.onLowerHand) items.push({ id: 'hand', label: t(lang, 'hcLowerHand'), icon: <IconHand size={16} />, testId: 'pm-lower-hand', onSelect: () => manage.onLowerHand?.(p.id) });
  }
  const stage: MenuItem[] = [];
  if (onPin) stage.push({ id: 'pin', label: p.pinned ? t(lang, 'pinOff') : t(lang, 'pinOn'), icon: <IconPin size={16} />, testId: 'pm-pin', onSelect: () => onPin(p.id) });
  if (manage?.onSpotlight) stage.push({ id: 'spot', label: p.spotlit ? t(lang, 'spotOff') : t(lang, 'spotOn'), icon: <IconSpotlight size={16} />, testId: 'pm-spotlight', onSelect: () => manage.onSpotlight?.(p.spotlit ? null : p.id) });
  if (stage.length && items.length) stage[0]!.separatorBefore = true;
  items.push(...stage);
  if (manage?.isHost && !p.guest && !p.owner) {
    items.push({
      id: 'cohost',
      label: p.isCohost ? t(lang, 'hcRevokeCohost') : t(lang, 'hcMakeCohost'),
      icon: <IconShield size={16} />,
      testId: 'pm-cohost',
      separatorBefore: items.length > 0,
      onSelect: () => manage.onToggleCohost(p.id),
    });
  }
  // As the server decides: never the meeting's host, and a co-host only by the host.
  if (manage && !p.owner && (manage.isHost || !p.isCohost)) items.push({ id: 'remove', label: t(lang, 'hcRemove'), icon: <IconX size={16} />, tone: 'danger', testId: 'pm-remove', separatorBefore: items.length > 0, onSelect: () => manage.onRemove(p.id) });
  return items;
}

/** One "More" button per person (tile or roster row) instead of a row of small icons that crowd and overlap. */
export function PersonMenu({ lang, p, manage, onPin, variant = 'ghost', testId = 'person-menu', tabIndex }: { lang: Lang; p: ParticipantView; manage: ManageActions | null; onPin?: (id: string) => void; variant?: 'ghost' | 'secondary'; testId?: string; tabIndex?: number }) {
  const items = personMenuItems(lang, p, manage, onPin);
  if (items.length === 0) return null;
  return (
    <Menu
      align="end"
      items={items}
      trigger={(tp) => (
        <IconButton {...tp} label={fmt(t(lang, 'hcMenu'), { name: p.name || p.id })} icon={<IconMore size={16} />} size="sm" variant={variant} tooltip={false} tabIndex={tabIndex} data-testid={testId} />
      )}
    />
  );
}
