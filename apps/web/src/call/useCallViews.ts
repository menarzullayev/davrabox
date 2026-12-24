import { useMemo, useRef } from 'react';
import type { Participant } from 'livekit-client';
import { api } from '../api';
import { t, type Lang } from '../i18n';
import { isManagerRole } from './activity/protocol';
import { effectivePerms, mayPublish, type LivePerms, type RoomPolicy } from './policy';
import type { CallSession, CallState } from './session/CallSession';
import type { CallActions } from './session/actions';
import type { ManageActions, ParticipantView } from './types';
import type { Reaction } from '../signals';

/** The picture URL from a participant's server-set attributes (a random id; anything else is ignored). */
export function avatarOf(attrs: Record<string, string> | undefined): string | null {
  const id = attrs?.['avatar'];
  return id && /^[0-9a-f]{32}$/.test(id) ? `/api/v1/avatars/${id}` : null;
}

/** Job title and department the server wrote into the member's join token (empty when the meeting lets guests in). */
export function subtitleOf(attrs: Record<string, string> | undefined): string {
  return [attrs?.['title'], attrs?.['dept']].filter(Boolean).join(' · ');
}

export const displayName = (p: Participant, lang: Lang): string => (p.name || p.identity) + (p.identity.startsWith('guest:') ? ` (${t(lang, 'hGuestLabel')})` : '');

export interface ViewInput {
  participants: readonly Participant[];
  lang: Lang;
  /** The viewer has no account: no job titles or departments are shown to them. */
  guest: boolean;
  manages: boolean;
  policy: RoomPolicy;
  livePerm: LivePerms;
  guestsAllowed: boolean;
  hands: Record<string, boolean>;
  myHand: boolean;
  reactions: Record<string, Reaction>;
  pinnedId: string | null;
  spotlightId: string | null;
  /** The meeting's host, known to the host side once the server said so. */
  ownerId?: string;
}

/**
 * Plain props for the presentational layer. Local participant first: that order is the stable ring order. What changes many
 * times a minute (speaking, mute, camera, connection) is deliberately not here: each tile reads that for its own person.
 */
export function buildViews(i: ViewInput): ParticipantView[] {
  return i.participants.map((p, k) => {
    const attrs = p.attributes;
    const sub = i.guest ? '' : subtitleOf(attrs);
    const picture = avatarOf(attrs);
    const isGuest = p.identity.startsWith('guest:');
    return {
      id: p.identity,
      sid: p.sid,
      guest: isGuest,
      ...(i.manages && k !== 0 && !isManagerRole(attrs?.role)
        ? {
            may: mayPublish(i.policy, i.livePerm, i.guestsAllowed, p.identity),
            allowed: { mic: !!i.livePerm.allow?.[p.identity]?.mic, screen: !!i.livePerm.allow?.[p.identity]?.screen, record: !!i.livePerm.allow?.[p.identity]?.record },
          }
        : {}),
      name: displayName(p, i.lang),
      local: k === 0,
      speaking: false,
      micMuted: true,
      camOn: false,
      handUp: k === 0 ? i.myHand : !!i.hands[p.identity],
      reaction: i.reactions[p.identity] ?? null,
      isCohost: attrs?.role === 'cohost',
      ...(i.ownerId === p.identity ? { owner: true } : {}),
      pinned: i.pinnedId === p.identity,
      spotlit: i.spotlightId === p.identity,
      ...(picture ? { avatarUrl: picture } : {}),
      ...(sub ? { subtitle: sub } : {}),
    };
  });
}

const sameObj = (a: object | undefined, b: object | undefined): boolean => {
  if (a === b) return true;
  if (!a || !b) return false;
  const ka = Object.keys(a) as Array<keyof typeof a>;
  return ka.length === Object.keys(b).length && ka.every((k) => Object.is(a[k], (b as typeof a)[k]));
};
const sameView = (a: ParticipantView, b: ParticipantView): boolean =>
  (Object.keys(a) as Array<keyof ParticipantView>).length === Object.keys(b).length &&
  (Object.keys(a) as Array<keyof ParticipantView>).every((k) => (k === 'may' || k === 'allowed' ? sameObj(a[k], b[k]) : Object.is(a[k], b[k])));

/** Keeps the object of every participant whose view did not change, so a memoised tile is not rendered for nothing. */
export function useStableViews(next: ParticipantView[]): ParticipantView[] {
  const prev = useRef<ParticipantView[]>([]);
  const before = new Map(prev.current.map((v) => [v.id, v]));
  const merged = next.map((v) => {
    const old = before.get(v.id);
    return old && sameView(old, v) ? old : v;
  });
  if (merged.length === prev.current.length && merged.every((v, i) => v === prev.current[i])) return prev.current;
  prev.current = merged;
  return merged;
}

export interface ManageDeps {
  session: CallSession;
  actions: CallActions;
  manages: boolean;
  isHost: boolean;
  policy: RoomPolicy;
  livePerm: LivePerms;
  guestsAllowed: boolean;
  /** Opens the confirmation for removing somebody (the name is the one the tile shows). */
  askRemove(target: { id: string; name: string }): void;
  askMuteAll(): void;
}

/** What the host side may do to the others; one stable object until the meeting's rules or this person's role change. */
export function useManageActions(d: ManageDeps): ManageActions | null {
  const { session, actions, manages, isHost, policy, livePerm, guestsAllowed, askRemove, askMuteAll } = d;
  return useMemo(() => {
    if (!manages) return null;
    const call = (fn: (token: string, code: string) => Promise<unknown>, key?: string) => actions.hostCall((tk) => fn(tk, session.inputs.code), key);
    const lowerHand = actions.lowerHand;
    return {
      isHost,
      recordRule: policy.record,
      onMute: (id) => void call((tk, code) => api.mute(tk, code, id), `mute:${id}`),
      onStopVideo: (id) => void call((tk, code) => api.mute(tk, code, id, 'video'), `video:${id}`),
      onStopShare: (id) => void call((tk, code) => api.mute(tk, code, id, 'screen'), `screen:${id}`),
      onAllow: (id, what, allow) =>
        void call(
          (tk, code) =>
            api.setParticipantPermissions(tk, code, id, { [what]: allow }).then((r) => {
              const rest = { ...(session.state.livePerm.allow ?? {}) };
              if (r.mic || r.screen || r.record) rest[id] = { ...(r.mic ? { mic: true } : {}), ...(r.screen ? { screen: true } : {}), ...(r.record ? { record: true } : {}) };
              else delete rest[id];
              session.store.patch({ livePerm: { ...session.state.livePerm, allow: rest } });
            }),
          `allow:${id}`,
        ),
      onAskUnmute: (id) => void session.send({ t: 'ctl', op: 'unmute' }, { to: id }),
      onLowerHand: lowerHand,
      onLowerAllHands: () => Object.entries(session.state.hands).forEach(([id, up]) => up && lowerHand(id)),
      perms: effectivePerms(policy, livePerm, guestsAllowed),
      onPerms: (patch) => void call((tk, code) => api.setPermissions(tk, code, patch).then((r) => session.store.patch({ livePerm: { ...session.state.livePerm, ...r } })), 'perms'),
      removed: {
        list: async () => api.bans(await session.inputs.getToken(), session.inputs.code),
        allow: (id) => call((tk, code) => api.unban(tk, code, id), `unban:${id}`),
      },
      onRemove: (id) => {
        const p = session.state.participants.find((x) => x.identity === id);
        askRemove({ id, name: p ? displayName(p, session.inputs.lang) : id });
      },
      // The server rewrites the person's role attribute at once; their tile follows it (no list to keep here).
      onToggleCohost: (id) => {
        const is = session.state.participants.find((x) => x.identity === id)?.attributes?.['role'] === 'cohost';
        void call((tk, code) => api.setCohost(tk, code, id, !is), `cohost:${id}`);
      },
      onSpotlight: (id) => void call((tk, code) => api.spotlight(tk, code, id).then((r) => session.store.patch({ spotlightId: r.spotlight }))),
      onMuteAll: askMuteAll,
    };
  }, [session, actions, manages, isHost, policy, livePerm, guestsAllowed, askRemove, askMuteAll]);
}


/** The views of the participants, the sharer's view and the host side's actions for the current state of the session. */
export function useCallViews(i: {
  session: CallSession;
  actions: CallActions;
  st: CallState;
  lang: Lang;
  guest: boolean;
  manages: boolean;
  pinnedId: string | null;
  guestsAllowed: boolean;
  ownerId?: string;
  askRemove(target: { id: string; name: string }): void;
  askMuteAll(): void;
}) {
  const { session, actions, st, lang, guest, manages, pinnedId, guestsAllowed, ownerId, askRemove, askMuteAll } = i;
  const built = useMemo(
    () => buildViews({ participants: st.participants, lang, guest, manages, policy: st.policy, livePerm: st.livePerm, guestsAllowed, hands: st.hands, myHand: st.myHand, reactions: st.reactions, pinnedId, spotlightId: st.spotlightId, ownerId }),
    [st.participants, lang, guest, manages, st.policy, st.livePerm, guestsAllowed, st.hands, st.myHand, st.reactions, pinnedId, st.spotlightId, ownerId],
  );
  const views = useStableViews(built);
  const sharer = useMemo(() => views.find((v) => v.id === st.sharerId) ?? null, [views, st.sharerId]);
  const manage = useManageActions({ session, actions, manages, isHost: st.role === 'host', policy: st.policy, livePerm: st.livePerm, guestsAllowed, askRemove, askMuteAll });
  return { views, sharer, manage };
}
