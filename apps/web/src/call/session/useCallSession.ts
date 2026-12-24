import { useEffect, useMemo, useRef, useState } from 'react';
import { CallSession, type CallState, type SessionInputs } from './CallSession';
import { useStore } from './store';

type E2eeModule = typeof import('../../e2ee/provider');

/**
 * The call's session for this connection: a new one for a new token, key, loaded encryption code or retry, so nothing of the
 * previous connection carries over. It is started and taken down by an effect; `inputs` are what it reads when something
 * happens (the current language, callbacks, ...), kept current here, so no event handler works with a stale copy.
 */
export function useCallSession(conn: { url: string; token: string; e2ee: { key: string | null; auto?: boolean; mod: E2eeModule | null } | null }, inputs: SessionInputs, attempt: number): CallSession {
  const latest = useRef(inputs);
  latest.current = inputs;
  // React StrictMode runs an effect, its cleanup and the effect again: the discarded session is replaced, never restarted.
  const [generation, setGeneration] = useState(0);
  const key = conn.e2ee?.key ?? null;
  const auto = conn.e2ee?.auto ?? false;
  const mod = conn.e2ee?.mod ?? null;
  const encrypted = conn.e2ee !== null;
  const session = useMemo(
    () => new CallSession({ attempt: `${attempt}.${generation}`, url: conn.url, token: conn.token, e2ee: encrypted ? { key, auto, mod } : null }, () => latest.current),
    // The connection's identity: only these (and a retry) make a new session.
    [conn.url, conn.token, encrypted, key, auto, mod, attempt, generation],
  );
  useEffect(() => {
    if (session.isDisposed) {
      setGeneration((g) => g + 1);
      return undefined;
    }
    session.start();
    return () => session.dispose();
  }, [session]);
  return session;
}

/** One slice of the session's state: the component re-renders only when this value changes. */
export function useSession<S>(session: CallSession, select: (s: CallState) => S, eq?: (a: S, b: S) => boolean): S {
  return useStore(session.store, select, eq);
}
