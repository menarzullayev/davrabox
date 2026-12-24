import { useEffect, useState } from 'react';
import { loadStoredKey, storeKey } from '../e2ee/keys';

type E2eeModule = typeof import('../e2ee/provider');

/**
 * End-to-end encryption as this tab sees it. Every new meeting is automatic (`serverSaysAuto`): the browsers exchange the keys, so
 * nothing is asked and the link and the code both work. In a meeting from before that the key comes from this tab (link fragment, kept in sessionStorage), never from the
 * server. The tab is the authority (decision 142): holding a key for this code means the call is encrypted, whatever the
 * server's flag says (E2EE cannot be switched off after creation, so a mismatch means the server is wrong or hostile).
 */
export function useE2eeKey(code: string, serverSaysEncrypted: boolean, serverSaysAuto = false) {
  const [key, setKey] = useState<string | null>(() => loadStoredKey(code));
  const meeting = serverSaysEncrypted || key !== null;
  /** A key in this tab wins: a server cannot turn a link-key meeting into an automatic one for somebody who holds the key. */
  const auto = serverSaysEncrypted && serverSaysAuto && key === null;
  const ready = key !== null || auto;
  const mismatch = !serverSaysEncrypted && key !== null;
  const [mod, setMod] = useState<E2eeModule | null>(null);
  const [importFailed, setImportFailed] = useState(false);
  // The provider (and its worker) is a separate chunk that only encrypted meetings download.
  useEffect(() => {
    if (!meeting || !ready || mod) return;
    let stop = false;
    import('../e2ee/provider').then((m) => !stop && setMod(m)).catch(() => !stop && setImportFailed(true));
    return () => {
      stop = true;
    };
  }, [meeting, ready, mod]);
  return {
    key,
    auto,
    /** False: the meeting needs the key from the link and this tab has none. */
    ready,
    mod,
    meeting,
    mismatch,
    importFailed,
    /** The person pasted the full link into the gate. */
    enterKey: (k: string) => {
      storeKey(code, k);
      setKey(k);
    },
  };
}
