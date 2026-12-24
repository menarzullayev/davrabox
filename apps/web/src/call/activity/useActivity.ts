import { useCallback, useEffect, useRef, useState } from 'react';
import { RoomEvent, type Encryption_Type, type Participant, type RemoteParticipant, type Room } from 'livekit-client';
import { isPlaintextInE2ee } from '../../e2ee/inbound';
import { ACT_TOPIC, EMPTY_ACT, isManagerRole, leadManager, parseAct, reduceAct, snapshot, type ActMsg, type ActState, type PollDef, type Sender } from './protocol';
import { closePoll, createPoll, readPolls, votePoll, type PollsAccess } from './polls-client';

/** Refetches are merged: one request at a time, at most one per this long. */
export const POLL_REFETCH_MS = 400;

/** Audited events (the API records that they happened, never their content). */
export type ActivityEvent = 'qa.anon.on' | 'qa.anon.off' | 'board.draw.grant' | 'board.draw.revoke';

const roleOf = (p: Participant | undefined): string | undefined => p?.attributes?.role;

export interface ActivityApi {
  state: ActState;
  /** I am the host or a co-host (server-set role attribute). */
  manager: boolean;
  send(m: ActMsg): void;
  /** Polls live on the API: these call it, then tell the others to refetch. */
  createPoll(def: PollDef): void;
  endPoll(id: string): void;
  votePoll(id: string, choices: number[]): void;
  /** The last poll call failed (shown until the next one works). */
  pollError: boolean;
  /** Unseen new polls / questions while their panel is closed. */
  unseen: { polls: number; qa: number };
  markSeen(kind: 'polls' | 'qa'): void;
  /** The latest poll opened by someone else (for the notice over the stage). */
  lastPoll: { id: string; q: string } | null;
  clearLastPoll(): void;
  /** Applies a stored snapshot after a reload. */
  restore(snapshotText: string): void;
}

/**
 * Polls and Q&A state for one call. Q&A messages travel as LiveKit text streams (chunked, encrypted in E2EE meetings); the
 * state is reduced identically in every browser and the lead manager sends a snapshot to anyone who joins late. Polls and
 * ballots are held by the API: after a change the browser sends a content-free poke and everyone refetches (debounced).
 */
export function useActivity(room: Room | null, connected: boolean, openPanel: string | null, onEvent: (e: ActivityEvent) => void, persist?: (snapshotText: string) => void, pollsAccess?: PollsAccess): ActivityApi {
  const [state, setState] = useState<ActState>(EMPTY_ACT);
  const stateRef = useRef(state);
  stateRef.current = state;
  const [unseen, setUnseen] = useState({ polls: 0, qa: 0 });
  const [lastPoll, setLastPoll] = useState<{ id: string; q: string } | null>(null);
  const panelRef = useRef(openPanel);
  panelRef.current = openPanel;
  const [, setRoleTick] = useState(0);
  const [pollError, setPollError] = useState(false);
  const accessRef = useRef(pollsAccess);
  accessRef.current = pollsAccess;
  const fetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fetching = useRef(false);
  const again = useRef(false);
  const polled = useRef(false);
  const persistRef = useRef(persist);
  persistRef.current = persist;
  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const me = room?.localParticipant;
  const manager = isManagerRole(roleOf(me));

  const amLead = useCallback(() => {
    if (!room) return false;
    const all = [room.localParticipant, ...Array.from(room.remoteParticipants.values())].map((p) => ({ id: p.identity, role: roleOf(p) }));
    return leadManager(all) === room.localParticipant.identity;
  }, [room]);

  const transmit = useCallback(
    (m: ActMsg, to?: string[]) => {
      if (!room) return;
      void room.localParticipant.sendText(JSON.stringify(m), { topic: ACT_TOPIC, destinationIdentities: to }).catch(() => undefined);
    },
    [room],
  );

  const fetchPolls = useCallback(async () => {
    const a = accessRef.current;
    if (!a) return;
    if (fetching.current) {
      again.current = true;
      return;
    }
    fetching.current = true;
    try {
      const polls = await readPolls(a);
      const known = new Set(stateRef.current.polls.map((p) => p.id));
      const mineId = room?.localParticipant.identity;
      const fresh = polled.current ? polls.filter((p) => !known.has(p.id) && p.open && p.by !== mineId) : [];
      polled.current = true;
      const after = { ...stateRef.current, polls };
      stateRef.current = after;
      setState(after);
      if (fresh.length) {
        const last = fresh[fresh.length - 1]!;
        setLastPoll({ id: last.id, q: last.q });
        if (panelRef.current !== 'polls') setUnseen((u) => ({ ...u, polls: u.polls + fresh.length }));
      }
    } catch {
      /* the next poke or reload refetches */
    } finally {
      fetching.current = false;
      if (again.current) {
        again.current = false;
        scheduleFetchRef.current();
      }
    }
  }, [room]);
  const scheduleFetch = useCallback(() => {
    if (fetchTimer.current) return;
    fetchTimer.current = setTimeout(() => {
      fetchTimer.current = null;
      void fetchPolls();
    }, POLL_REFETCH_MS);
  }, [fetchPolls]);
  const scheduleFetchRef = useRef(scheduleFetch);
  scheduleFetchRef.current = scheduleFetch;

  const apply = useCallback(
    (m: ActMsg, from: Sender, local: boolean) => {
      const before = stateRef.current;
      const after = reduceAct(before, m, from, Date.now());
      if (after === before) return;
      stateRef.current = after;
      setState(after);
      // The lead manager keeps a snapshot on the server (24 h) so a reload brings the polls and questions back (decision 77).
      if (persistRef.current && amLead() && !persistTimer.current) {
        persistTimer.current = setTimeout(() => {
          persistTimer.current = null;
          persistRef.current?.(JSON.stringify(snapshot(stateRef.current)));
        }, 2000);
      }
      if (!local && m.t === 'qa.ask' && panelRef.current !== 'qa') setUnseen((u) => ({ ...u, qa: u.qa + 1 }));
    },
    [amLead],
  );

  useEffect(() => {
    if (!room || !connected) return undefined;
    const handler = (reader: { readAll(): Promise<string>; info: { encryptionType: Encryption_Type } }, info: { identity: string }) => {
      if (isPlaintextInE2ee(room, reader.info.encryptionType)) return;
      void reader
        .readAll()
        .then((text) => {
          const m = parseAct(text);
          if (!m) return;
          const p = room.remoteParticipants.get(info.identity);
          if (!p) return; // only people in the room
          if (m.t === 'poll.poke') {
            scheduleFetchRef.current();
            return;
          }
          apply(m, { id: p.identity, name: p.name || p.identity, role: roleOf(p) }, false);
        })
        .catch(() => undefined);
    };
    try {
      room.registerTextStreamHandler(ACT_TOPIC, handler);
    } catch {
      /* already registered (StrictMode remount of the same room) */
    }
    const onJoin = (p: RemoteParticipant) => {
      // Late joiner: the lead manager sends what is going on (open and closed polls with counts, the questions, settings).
      setTimeout(() => {
        const s = stateRef.current;
        if (amLead() && (s.qa.length || s.anon)) transmit(snapshot(s), [p.identity]);
      }, 800);
    };
    const onAttrs = () => setRoleTick((n) => n + 1);
    room.on(RoomEvent.ParticipantConnected, onJoin).on(RoomEvent.ParticipantAttributesChanged, onAttrs).on(RoomEvent.ParticipantDisconnected, onAttrs);
    return () => {
      room.off(RoomEvent.ParticipantConnected, onJoin).off(RoomEvent.ParticipantAttributesChanged, onAttrs).off(RoomEvent.ParticipantDisconnected, onAttrs);
      try {
        room.unregisterTextStreamHandler(ACT_TOPIC);
      } catch {
        /* not registered */
      }
      if (fetchTimer.current) clearTimeout(fetchTimer.current);
      fetchTimer.current = null;
    };
  }, [room, connected, apply, amLead, transmit]);

  // On connect (and so after a reload) read the polls from the API.
  useEffect(() => {
    if (room && connected && pollsAccess) scheduleFetchRef.current();
  }, [room, connected, !!pollsAccess, pollsAccess?.rev]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = useCallback(
    (m: ActMsg) => {
      if (!room) return;
      const lp = room.localParticipant;
      const meSender: Sender = { id: lp.identity, name: lp.name || lp.identity, role: roleOf(lp) };
      transmit(m);
      apply(m, meSender, true);
      if (m.t === 'qa.cfg') onEvent(m.anon ? 'qa.anon.on' : 'qa.anon.off');
    },
    [room, transmit, apply, onEvent],
  );

  /** One poll call: the API decides; on success the others are poked to refetch, and so is this browser. */
  const pollCall = useCallback(
    (run: (a: PollsAccess) => Promise<unknown>) => {
      const a = accessRef.current;
      if (!a) return;
      void run(a)
        .then(() => {
          setPollError(false);
          transmit({ t: 'poll.poke' });
        })
        .catch(() => setPollError(true))
        .finally(() => scheduleFetchRef.current());
    },
    [transmit],
  );
  const markSeen = useCallback((kind: 'polls' | 'qa') => setUnseen((u) => (u[kind] ? { ...u, [kind]: 0 } : u)), []);
  /** Puts back the snapshot the server kept (questions and settings; polls are read from the API). */
  const restore = useCallback((text: string) => {
    const m = parseAct(text);
    if (!m || m.t !== 'snap') return;
    const after = reduceAct(stateRef.current, m, { id: 'history', name: '', role: 'host' }, Date.now());
    stateRef.current = after;
    setState(after);
  }, []);
  return {
    state,
    manager,
    send,
    createPoll: (def) => pollCall((a) => createPoll(a, def)),
    endPoll: (id) => pollCall((a) => closePoll(a, id)),
    votePoll: (id, choices) => pollCall((a) => votePoll(a, id, choices)),
    pollError, unseen,
    markSeen,
    lastPoll,
    clearLastPoll: () => setLastPoll(null),
    restore,
  };
}
