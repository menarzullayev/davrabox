import { Suspense, lazy, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Lang } from '../i18n';
import { t } from '../i18n';
import { Alert, Button, Dialog, IconEdit, IconPlus, IconTrash, IconWhiteboard, TextField, IconButton, useToast } from '../ui';
import { LibraryHead } from './LibraryHead';
import { PageHead } from './PageHead';
import { tx } from '../home/text';
import { createBoard, listBoards, removeBoard, renameBoard, restoreBoard, type BoardMeta } from './boards-store';
import { dateText } from '../ui/dates';

const PersonalBoard = lazy(() => import('./PersonalBoard'));

/** The open board lives in the address (`?board=<id>`), so the browser's Back closes it instead of leaving the Library. */
const BOARD_PARAM = 'board';
function boardInUrl(): string | null {
  try {
    return new URL(location.href).searchParams.get(BOARD_PARAM);
  } catch {
    return null;
  }
}
function urlWithBoard(id: string | null): string {
  const u = new URL(location.href);
  if (id) u.searchParams.set(BOARD_PARAM, id);
  else u.searchParams.delete(BOARD_PARAM);
  return u.pathname + u.search + u.hash;
}

function when(lang: Lang, ms: number): string {
  try {
    return dateText(lang, new Date(ms), { time: true, shortYear: true });
  } catch {
    return new Date(ms).toISOString();
  }
}

/**
 * "Whiteboards" (owner decision 1): personal boards that live on this device only (never on the server), with PNG/SVG export.
 * The board inside a meeting stays ephemeral and end-to-end encrypted in E2EE meetings; this is a separate, private place.
 */
export function WhiteboardsPage({ lang }: { lang: Lang }) {
  const [boards, setBoards] = useState<BoardMeta[]>(() => listBoards());
  const [open, setOpenState] = useState<BoardMeta | null>(() => {
    const id = boardInUrl();
    return id ? (listBoards().find((b) => b.id === id) ?? null) : null;
  });
  const toast = useToast();
  // Back/Forward move between the list and a board.
  useEffect(() => {
    const onPop = () => {
      const id = boardInUrl();
      const list = listBoards();
      setBoards(list);
      setOpenState(id ? (list.find((b) => b.id === id) ?? null) : null);
    };
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);
  const setOpen = (b: BoardMeta | null) => {
    try {
      if (b) history.pushState({ board: b.id }, '', urlWithBoard(b.id));
      else if ((history.state as { board?: string } | null)?.board) {
        history.back(); // the popstate handler closes the board
        return;
      } else history.replaceState(history.state, '', urlWithBoard(null));
    } catch {
      /* the address is a nicety: the board opens or closes either way */
    }
    setOpenState(b);
  };
  const undone = useRef(false);
  const [failed, setFailed] = useState(false);
  const [naming, setNaming] = useState<{ mode: 'new' | 'rename'; board?: BoardMeta } | null>(null);
  const [name, setName] = useState('');
  const [removing, setRemoving] = useState<BoardMeta | null>(null);
  const reload = () => setBoards(listBoards());

  const submitName = (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim() || tx(lang, 'bdUntitled');
    try {
      if (naming?.mode === 'rename' && naming.board) {
        renameBoard(naming.board.id, n);
        reload();
      } else {
        const b = createBoard(n);
        reload();
        setOpen(b);
      }
      setFailed(false);
      setNaming(null);
    } catch {
      setFailed(true);
    }
  };

  if (open) {
    return (
      <main id="hm-main" className="home hm-main pb-main" tabIndex={-1} data-testid="whiteboards-page">
        <PageHead
          title={open.name}
          back={{
            label: tx(lang, 'bdBack'),
            testId: 'pb-back',
            onClick: () => {
              reload();
              setOpen(null);
            },
          }}
        />
        <Suspense fallback={<p className="pg-empty">{tx(lang, 'bdLoading')}</p>}>
          <PersonalBoard lang={lang} id={open.id} name={open.name} />
        </Suspense>
      </main>
    );
  }

  return (
    <main id="hm-main" className="home hm-main" tabIndex={-1} data-testid="whiteboards-page">
      <LibraryHead
        lang={lang}
        tab="whiteboards"
        action={
          <Button variant="primary" icon={<IconPlus size={18} />} data-testid="bd-new" onClick={() => {
            setName('');
            setNaming({ mode: 'new' });
          }}>
            {tx(lang, 'bdNew')}
          </Button>
        }
      />
      <p className="lb-note">{tx(lang, 'bdLead')}</p>
      {failed ? <Alert tone="danger">{tx(lang, 'bdSaveFailed')}</Alert> : null}
      {boards.length === 0 ? (
        <section className="lb-state" data-testid="bd-empty" aria-labelledby="bd-empty-h">
          <span className="lb-state__icon" aria-hidden="true"><IconWhiteboard size={28} /></span>
          <h2 className="lb-state__title" id="bd-empty-h">{tx(lang, 'bdEmpty')}</h2>
          <p className="lb-state__text">{tx(lang, 'bdEmptyHint')}</p>
          <Button variant="primary" icon={<IconPlus size={18} />} data-testid="bd-new-empty" onClick={() => {
            setName('');
            setNaming({ mode: 'new' });
          }}>
            {tx(lang, 'bdNew')}
          </Button>
        </section>
      ) : (
        <ul className="lb-grid">
          {boards.map((b) => (
            <li key={b.id} className="lb-card" data-testid="bd-item">
              <div className="lb-card__thumb" aria-hidden="true">
                <IconWhiteboard size={28} />
              </div>
              <div className="lb-card__body">
                <p className="lb-card__title" title={b.name}>{b.name}</p>
                <p className="lb-card__meta">{tx(lang, 'bdUpdated', { when: when(lang, b.updatedAt) })}</p>
              </div>
              <div className="lb-card__actions">
                <Button variant="secondary" size="sm" data-testid="bd-open" aria-label={`${tx(lang, 'bdOpen')}: ${b.name}`} onClick={() => setOpen(b)}>
                  {tx(lang, 'bdOpen')}
                </Button>
                <IconButton variant="ghost" size="sm" icon={<IconEdit size={16} />} label={`${tx(lang, 'bdRename')}: ${b.name}`} onClick={() => {
                  setName(b.name);
                  setNaming({ mode: 'rename', board: b });
                }} />
                <IconButton variant="danger-ghost" size="sm" icon={<IconTrash size={16} />} label={`${tx(lang, 'bdDelete')}: ${b.name}`} data-testid="bd-delete" onClick={() => setRemoving(b)} />
              </div>
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={naming !== null}
        onClose={() => setNaming(null)}
        closeLabel={t(lang, 'uiClose')}
        title={tx(lang, naming?.mode === 'rename' ? 'bdRename' : 'bdNew')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setNaming(null)}>
              {t(lang, 'cancel')}
            </Button>
            <Button variant="primary" type="submit" form="bd-name-form" data-testid="bd-name-save">
              {t(lang, naming?.mode === 'rename' ? 'admSave' : 'create')}
            </Button>
          </>
        }
      >
        <form id="bd-name-form" className="hm-new__form" onSubmit={submitName}>
          <TextField label={tx(lang, 'bdName')} maxLength={80} value={name} placeholder={tx(lang, 'bdUntitled')} data-testid="bd-name" onChange={(e) => setName(e.target.value)} />
        </form>
      </Dialog>
      <Dialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        closeLabel={t(lang, 'uiClose')}
        title={tx(lang, 'bdDelete')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoving(null)}>
              {t(lang, 'cancel')}
            </Button>
            <Button variant="danger" data-testid="bd-delete-confirm" onClick={() => {
              const snap = removing ? removeBoard(removing.id) : null;
              setRemoving(null);
              reload();
              if (!snap) return;
              // The drawing lives only on this device: a slip of the hand is undone from the toast for a while.
              undone.current = false;
              toast({
                tone: 'success',
                title: tx(lang, 'bdDeleted', { name: snap.meta.name }),
                duration: 10_000,
                description: (
                  <Button variant="secondary" size="sm" data-testid="bd-undo" onClick={() => {
                    if (undone.current) return;
                    undone.current = true;
                    try {
                      restoreBoard(snap);
                      reload();
                    } catch {
                      setFailed(true);
                    }
                  }}>
                    {tx(lang, 'bdUndo')}
                  </Button>
                ),
              });
            }}>
              {tx(lang, 'bdDelete')}
            </Button>
          </>
        }
      >
        <p className="hm-new__lead">{tx(lang, 'bdDeleteConfirm', { name: removing?.name ?? '' })}</p>
      </Dialog>
    </main>
  );
}
