import { useEffect, useRef } from 'react';
import { api, ApiError, type JoinedResult } from '../api';
import { freshToken } from '../auth';
import { FRESH } from '../data/freshness';
import type { Lang } from '../i18n';
import { WaitingView } from './AuthScreens';

/** In a background tab the request is asked about this many times less often (it used to stop, so the person was never let in). */
export const HIDDEN_SLOWDOWN = 3;

/**
 * Asks about the join request every FRESH.live interval (3 s; a third as often in a background tab) until the host admits,
 * denies or removes it. "Cancel" withdraws the request, so the host stops seeing the person as waiting.
 */
export function Waiting({ lang, code, title, requestId, guestToken, onAdmitted, onFailed, onCancel }: {
  lang: Lang;
  code: string;
  /** The meeting's name, when the server sent it with the waiting answer. */
  title?: string;
  requestId: string;
  /** A guest (no account) polls with its own session token instead of a member token. */
  guestToken?: string;
  onAdmitted: (j: JoinedResult) => void;
  onFailed: (e: unknown) => void;
  onCancel: () => void;
}) {
  const done = useRef(false);
  useEffect(() => {
    done.current = false;
    let n = 0;
    const tick = async () => {
      n += 1;
      if (done.current || (document.visibilityState === 'hidden' && n % HIDDEN_SLOWDOWN !== 0)) return;
      try {
        const r = guestToken ? await api.guestStatus(guestToken, requestId) : await api.requestStatus(await freshToken(), code, requestId);
        if (r.status === 'joined' && !done.current) {
          done.current = true;
          onAdmitted(r);
        }
      } catch (e) {
        if (e instanceof ApiError && !done.current) {
          done.current = true;
          onFailed(e);
        }
      }
    };
    void tick();
    const id = setInterval(tick, FRESH.live.refetchInterval);
    return () => {
      done.current = true;
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, requestId]);
  const cancel = () => {
    done.current = true;
    // Best effort: the screen closes at once; a failed call only leaves the request until the host decides.
    void (guestToken ? api.guestWithdraw(guestToken, requestId) : freshToken().then((tk) => api.withdrawRequest(tk, code, requestId))).catch(() => undefined);
    onCancel();
  };
  return <WaitingView lang={lang} code={code} title={title} onCancel={cancel} />;
}
