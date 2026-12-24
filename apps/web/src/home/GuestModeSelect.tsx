import type { GuestMode } from '../api';
import type { Lang } from '../i18n';
import { Select } from '../ui';
import { tx } from './text';

const RANK: Record<GuestMode, number> = { off: 0, waiting_room: 1, open: 2 };

/** The default for a new meeting: the waiting room when the organization allows guests at all, otherwise off. */
export function defaultGuestMode(max: GuestMode): GuestMode {
  return max === 'off' ? 'off' : 'waiting_room';
}

/**
 * The choices a host has under the organization's limit; a current value above the limit stays listed so it is not hidden.
 * A personal workspace has no "only my organisation": its meetings are always for everyone (migration 049).
 */
export function guestModeChoices(max: GuestMode, current?: GuestMode, personal = false): GuestMode[] {
  return (['off', 'waiting_room', 'open'] as const).filter((m) => (RANK[m] <= RANK[max] || m === current) && !(personal && m === 'off'));
}

/**
 * "Who can join" (owner decision 2026-12-22): "only my organisation" (members only) or "everyone" with the link or code,
 * through the waiting room or straight in, within what the organization allows.
 */
export function GuestModeSelect({ lang, value, max, onChange, disabled, testId = 'guest-mode', personal = false, hint = true }: { lang: Lang; value: GuestMode; max: GuestMode; onChange: (m: GuestMode) => void; disabled?: boolean; testId?: string; personal?: boolean; /** The choices speak for themselves in the short new-meeting form. */ hint?: boolean }) {
  const label: Record<GuestMode, string> = { off: tx(lang, 'hNewGuestsOff'), waiting_room: tx(lang, 'hNewGuestsWait'), open: tx(lang, 'hNewGuestsOpen') };
  return (
    <Select label={tx(lang, 'hNewGuests')} hint={hint ? tx(lang, personal ? 'hNewGuestsHintPersonal' : 'hNewGuestsHint') : undefined} data-testid={testId} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as GuestMode)}>
      {guestModeChoices(max, value, personal).map((m) => (
        <option key={m} value={m}>
          {label[m]}
        </option>
      ))}
    </Select>
  );
}
