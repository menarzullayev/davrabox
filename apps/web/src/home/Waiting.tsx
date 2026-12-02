import { useEffect, useRef } from 'react';
import { api, ApiError, type JoinedResult } from '../api';
import { freshToken } from '../auth';
import { FRESH } from '../data/freshness';
import type { Lang } from '../i18n';
import { WaitingView } from './AuthScreens';

/** Asks about the join request every FRESH.live interval (3 s, only while the tab is visible) until the host admits, denies or removes it. */
export function Waiting({ lang, code, requestId, guestToken, onAdmitted, onFailed, onCancel }: {
  lang: Lang;
  code: string;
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
    const tick = async () => {
      if (done.current || document.visibilityState === 'hidden') return;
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
  return <WaitingView lang={lang} code={code} onCancel={onCancel} />;
}
