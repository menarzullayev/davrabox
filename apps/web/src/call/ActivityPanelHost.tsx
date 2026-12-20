import type { Participant } from 'livekit-client';
import { t, type Lang } from '../i18n';
import { PollsPanel, QaPanel } from './activity/ActivityPanels';
import { isManagerRole, pollsCsv, qaCsv, visibleQuestions } from './activity/protocol';
import type { ActivityApi } from './activity/useActivity';
import { BoardPanel } from './board/BoardPanel';
import type { BoardApi } from './board/useBoard';
import { fileBase, saveBlob, stamp } from './download';
import type { PanelId } from './types';

export interface ActivityPanelHostProps {
  lang: Lang;
  panel: PanelId;
  activity: ActivityApi;
  board: BoardApi;
  participants: readonly Participant[];
  title: string;
  e2ee: boolean;
  /** The Q&A order is kept by the call screen, so it survives closing and reopening the panel. */
  qaSort: 'top' | 'new';
  onQaSort(s: 'top' | 'new'): void;
  onClose(): void;
}

/** The open one of the polls, Q&A and whiteboard panels (null for any other panel). */
export function ActivityPanelHost({ lang, panel, activity, board, participants, title, e2ee, qaSort, onQaSort, onClose }: ActivityPanelHostProps) {
  const nameOf = (id: string) => {
    const p = participants.find((x) => x.identity === id);
    return p ? p.name || p.identity : id;
  };
  const csv = (text: string, kind: 'polls' | 'qa') => saveBlob(new Blob([text], { type: 'text/csv;charset=utf-8' }), `${fileBase(title, 'meeting')}-${kind}-${stamp()}.csv`);
  if (panel === 'polls') {
    return (
      <PollsPanel
        lang={lang}
        polls={activity.state.polls}
        manager={activity.manager}
        error={activity.pollError}
        onCreate={activity.createPoll}
        onEnd={activity.endPoll}
        onVote={activity.votePoll}
        onCsv={() => csv(pollsCsv(activity.state.polls, nameOf), 'polls')}
        onClose={onClose}
      />
    );
  }
  if (panel === 'qa') {
    return (
      <QaPanel
        lang={lang}
        questions={visibleQuestions(activity.state.qa, activity.manager, qaSort)}
        manager={activity.manager}
        anonAllowed={activity.state.anon}
        myId={participants.find((x) => x.isLocal)?.identity ?? ''}
        sort={qaSort}
        onSort={onQaSort}
        onAsk={(text, anon) => activity.send({ t: 'qa.ask', id: crypto.randomUUID().toLowerCase(), text, anon })}
        onVote={(id, up) => activity.send({ t: 'qa.vote', id, up })}
        onMod={(id, op) => activity.send({ t: 'qa.mod', id, op })}
        onAnonAllowed={(on) => activity.send({ t: 'qa.cfg', anon: on })}
        onCsv={() => csv(qaCsv(activity.state.qa, t(lang, 'qaAnonName')), 'qa')}
        onClose={onClose}
      />
    );
  }
  if (panel === 'board') {
    return (
      <BoardPanel
        lang={lang}
        board={board}
        others={participants.filter((x) => !x.isLocal).map((x) => ({ id: x.identity, name: x.name || x.identity, manager: isManagerRole(x.attributes?.role) }))}
        title={title}
        e2ee={e2ee}
        onClose={onClose}
      />
    );
  }
  return null;
}
