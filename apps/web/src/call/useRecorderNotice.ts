import { useEffect, useRef } from 'react';
import { t, type Lang } from '../i18n';
import { fmt } from './announcer';

/** Somebody else starts recording (or was already when this person joined): said once in words, besides the badge. */
export function useRecorderNotice(others: ReadonlyArray<{ id: string; name: string }>, say: (message: string) => void, lang: Lang): void {
  const told = useRef(new Set<string>());
  useEffect(() => {
    const fresh = others.filter((r) => !told.current.has(r.id));
    told.current = new Set(others.map((r) => r.id));
    if (fresh.length) say(fmt(t(lang, 'lrNoticeOther'), { name: fresh.map((r) => r.name).join(', ') }));
  }, [others, say, lang]);
}
