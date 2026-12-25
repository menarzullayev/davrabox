import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../http';
import { t, type Lang } from '../i18n';
import { PageHead } from '../pages/PageHead';
import { guardLeaving } from '../shell/nav';
import { Badge, ConfirmDialog, EmptyState, Tabs } from '../ui';
import type { FilesClient } from './filesApi';
import { Loading, useLoad } from './HrViews';
import { ft } from './i18n-files';
import { Obyektivka } from './Obyektivka';
import { PersonDetails } from './PersonDetails';
import { PersonDocs } from './PersonDocs';
import './people-files.css';

export const PERSON_TABS = ['documents', 'details', 'sheet'] as const;
export type PersonTab = (typeof PERSON_TABS)[number];

/** One employee's file: the documents, the personal details and the sheet made of them. The open tab is a part of the address. */
export function PersonFile({ client, lang, id, tab: wanted, onTab, onBack }: { client: FilesClient; lang: Lang; id: string; tab: string; onTab: (t: PersonTab) => void; onBack: () => void }) {
  const tab = PERSON_TABS.find((x) => x === wanted) ?? 'documents';
  // An address of somebody who is no longer there says so, instead of asking to try again.
  const file = useLoad(() => client.person(id).catch((e: unknown) => (e instanceof ApiError && (e.status === 404 || e.status === 400) ? ('gone' as const) : Promise.reject(e))), [client, id]);
  const data = file.data === 'gone' ? null : file.data;
  const [saved, setSaved] = useState<Pick<NonNullable<typeof data>, 'details' | 'version'> | null>(null);
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState<(() => void) | null>(null);
  const leaving = useRef(false); // the person has answered: the guard does not ask again
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    const off = guardLeaving((go) => {
      if (leaving.current) return false;
      setPending(() => go);
      return true;
    });
    return () => {
      off();
      window.removeEventListener('beforeunload', warn);
    };
  }, [dirty]);
  const leave = (go: () => void) => (dirty ? setPending(() => go) : go());
  const onDirty = useCallback((d: boolean) => setDirty(d), []);
  const full = useMemo(() => (data ? { ...data, ...saved } : null), [data, saved]);

  return (
    <section className="adm-stack hr-view ef-page" aria-labelledby="hr-person" data-testid="person-file">
      <div className="ef-head">
        <PageHead
          back={{ label: t(lang, 'hrTabFiles'), onClick: () => leave(onBack), testId: 'file-back' }}
          title={full?.employee.name ?? t(lang, 'hrTabFiles')}
          titleId="hr-person"
          lead={full ? <>{[full.employee.department ?? t(lang, 'hrNoDepartment'), full.details?.position].filter(Boolean).join(', ')}{full.employee.active ? null : <> <Badge>{ft(lang, 'left')}</Badge></>}</> : <>&nbsp;</> /* on phones a head without a line of its own is taken out of the page */}
        />
      </div>
      <Loading lang={lang} failed={file.failed && !full} ready={file.data !== null} retry={file.load} />
      {file.data === 'gone' ? <div className="board"><EmptyState compact title={ft(lang, 'gone')} /></div> : null}
      {full ? (
        <Tabs
          label={full.employee.name}
          value={tab}
          onChange={(x) => x !== tab && leave(() => onTab(x as PersonTab))}
          tabs={[
            { id: 'documents', label: ft(lang, 'documents'), panel: <PersonDocs client={client} lang={lang} file={full} reload={file.load} stale={file.failed} /> },
            { id: 'details', label: ft(lang, 'details'), panel: <PersonDetails client={client} lang={lang} file={full} onDirty={onDirty} onSaved={setSaved} /> },
            { id: 'sheet', label: ft(lang, 'sheet'), panel: <Obyektivka client={client} lang={lang} file={full} onFill={() => onTab('details')} /> },
          ]}
        />
      ) : null}
      <ConfirmDialog
        open={pending !== null}
        title={ft(lang, 'leaveTitle')}
        message={ft(lang, 'leaveAsk')}
        confirmLabel={ft(lang, 'leaveYes')}
        cancelLabel={ft(lang, 'leaveNo')}
        closeLabel={t(lang, 'uiClose')}
        danger
        onConfirm={() => {
          const go = pending;
          setPending(null);
          leaving.current = true;
          go?.();
          leaving.current = false;
        }}
        onCancel={() => setPending(null)}
        confirmTestId="file-leave"
      />
    </section>
  );
}
