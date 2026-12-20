import { createContext, useContext, useMemo, useSyncExternalStore } from 'react';
import { IDLE_STORE, type ParticipantLive } from './session/live';
import type { Store } from './session/store';
import type { ParticipantView } from './types';

/** Where a tile finds the live state of its person. Absent (the lab, plain tests): the view's own fields are used. */
export const LiveContext = createContext<((id: string) => Store<ParticipantLive>) | null>(null);

/**
 * The view with its live fields (speaking, mute, camera, connection) taken from this person's own store. Only the component
 * that calls this re-renders when they change; everything above it is left alone.
 */
export function useLiveView(p: ParticipantView): ParticipantView {
  const find = useContext(LiveContext);
  const store = find ? find(p.id) : IDLE_STORE;
  const live = useSyncExternalStore(store.subscribe, store.get, store.get);
  return useMemo(
    () => (find ? { ...p, speaking: live.speaking, micMuted: live.micMuted, camOn: live.camOn, sharing: live.sharing, ...(live.quality ? { quality: live.quality } : {}) } : p),
    [find, p, live],
  );
}
