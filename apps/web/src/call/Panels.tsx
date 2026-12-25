import { formatFileSize } from './fileSize';
import { memo, useEffect, useRef, type FormEvent, type ReactNode } from 'react';
import { t, type Lang } from '../i18n';
import { MAX_CHAT_LENGTH } from '../signals';
import { Avatar, Badge, Button, IconButton, IconChat, IconChevronDown, IconHand, IconImage, IconMic, IconMicMuteAll, IconMicOff, IconPaperclip, IconPin, IconRecord, IconScreenShare, IconSend, IconShield, IconSpotlight, IconX, Select, Switch } from '../ui';
import { fmt } from './announcer';
import { ChatImage, isPreviewable } from './ChatImage';
import { InviteBlock, type InviteInfo } from './InviteBlock';
import { PersonMenu } from './PersonMenu';
import { useLiveView } from './useLive';
import { RemovedPeople } from './RemovedPeople';
import type { ChatLineView, JoinRequestView, ManageActions, ParticipantView } from './types';

export function Drawer({ id, label, title, onClose, lang, testId, children }: { id: string; label: string; title: string; onClose(): void; lang: Lang; testId: string; children: ReactNode }) {
  const root = useRef<HTMLElement>(null);
  // Escape closes the drawer when focus is inside it (popovers and menus stop Escape themselves).
  useEffect(() => {
    const el = root.current;
    if (!el) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onClose();
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <>
      <div className="dv-scrim" onClick={onClose} aria-hidden="true" />
      <aside ref={root} className="chat dv-drawer" id={id} aria-label={label} data-testid={testId}>
        <div className="dv-drawer__head">
          <h2>{title}</h2>
          <IconButton label={t(lang, 'uiClose')} icon={<IconX size={18} />} tooltip={false} onClick={onClose} />
        </div>
        {children}
      </aside>
    </>
  );
}

export interface ChatPanelProps {
  lang: Lang;
  lines: ChatLineView[];
  /** Everyone except yourself: the recipients of a private message. */
  others: Array<{ id: string; name: string }>;
  target: string;
  onTarget(id: string): void;
  draft: string;
  onDraft(v: string): void;
  onSend(e: FormEvent): void;
  onAttach(file: File | undefined): void;
  onSave(f: { id: string; name: string }): void;
  /** Fetches a shared file's bytes so a picture can be shown in the chat (without it every file is a plain attachment). */
  fetchBlob?(f: { id: string; name: string }): Promise<Blob>;
  /** End-to-end encrypted meeting: files would pass through the server, so attaching is switched off and explained. */
  noFiles?: boolean;
  /** Why this person may not send files here (the host's rule); the attach buttons are hidden and this is said instead. */
  filesBlocked?: string;
  /** The reason there are no files is that the person is a guest, not that the meeting is encrypted. */
  guest?: boolean;
  /** Why nothing can be sent to the chosen recipient now (the host's chat rule, or still connecting): said up front, Send is off. */
  blocked?: string;
  onClose(): void;
}

export function ChatPanel(p: ChatPanelProps) {
  const { lang } = p;
  const fileInput = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const pick = (accept: string) => {
    if (!fileInput.current) return;
    fileInput.current.accept = accept;
    fileInput.current.click();
  };
  // Opening the chat puts the cursor in the message box (on a touch screen that would bring up the keyboard over the messages
  // and the recipient, so there the list takes the focus); new lines keep the list scrolled to the end.
  useEffect(() => {
    (window.matchMedia?.('(pointer: coarse)').matches ? list : input).current?.focus({ preventScroll: true });
  }, []);
  // Follows the newest line (the list is capped at 200, so its length stops changing) unless the person scrolled up to
  // read: then new lines do not pull them away. Your own message always brings the list to the end.
  const last = p.lines[p.lines.length - 1];
  const pinned = useRef(true);
  useEffect(() => {
    const el = list.current;
    if (el && (pinned.current || last?.mine)) el.scrollTop = el.scrollHeight;
  }, [last?.id, last?.mine]);
  return (
    <Drawer id="dv-chat" label={t(lang, 'chat')} title={t(lang, 'chat')} onClose={p.onClose} lang={lang} testId="chat-panel">
      {/* role=log without aria-live: new lines are announced by the debounced live region, not line by line. */}
      <div className="chat-lines dv-lines" data-testid="chat-lines" ref={list} onScroll={(e) => { const el = e.currentTarget; pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48; }} role="log" aria-live="off" tabIndex={0} aria-label={t(lang, 'chat')}>
        {p.lines.length === 0 ? (
          <div className="dv-chat-empty">
            <span className="dv-chat-empty__icon" aria-hidden="true"><IconChat size={22} /></span>
            <p className="dv-empty">{t(lang, 'clChatEmpty')}</p>
            <p className="dv-chat-empty__hint">{t(lang, 'clChatEmptyHint')}</p>
          </div>
        ) : null}
        {p.lines.map((l) => (
          <div className={`chat-line dv-line${l.mine ? ' mine' : ''}`} key={l.id} data-testid="chat-line">
            {l.mine ? null : <Avatar name={l.from} size={28} decorative />}
            <div className="dv-line__body">
              <div className="dv-line__meta">
                <strong>{l.from}</strong>
                {l.priv ? <Badge tone="gold" className="tag">{l.mine && l.to ? `${t(lang, 'privateTo')} ${l.to}` : t(lang, 'privateTag')}</Badge> : null}
              </div>
              {/* Plain text only: React escapes it, nothing is parsed as HTML or turned into a link. */}
              {l.file && p.fetchBlob && isPreviewable(l.file) ? (
                <ChatImage lang={lang} file={l.file} fetchBlob={p.fetchBlob} onSave={p.onSave} />
              ) : l.file ? (
                <button type="button" className="file-chip dv-file" onClick={() => p.onSave(l.file!)} data-testid="file-chip">
                  <IconPaperclip size={16} />
                  <span className="dv-file__name">{l.file.name}</span>
                  <span className="muted">({formatFileSize(l.file.size)})</span>
                </button>
              ) : (
                <div className="chat-text">{l.text}</div>
              )}
            </div>
          </div>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          if (p.blocked) {
            e.preventDefault();
            return;
          }
          p.onSend(e);
        }}
        className="chat-form dv-form"
      >
        <div className="dv-form__to" data-private={p.target ? '' : undefined}>
          <Select label={t(lang, 'clChatTo')} value={p.target} onChange={(e) => p.onTarget(e.target.value)} data-testid="chat-target">
            <option value="">{t(lang, 'toEveryone')}</option>
            {p.others.map((o) => (
              <option key={o.id} value={o.id}>{o.name}</option>
            ))}
          </Select>
        </div>
        {p.blocked ? <p className="dv-empty" data-testid="chat-blocked" role="status">{p.blocked}</p> : null}
        {p.noFiles ? <p className="dv-empty" data-testid="e2ee-nofiles">{t(lang, p.guest ? 'hGuestNoFiles' : 'e2eeNoFiles')}</p> : p.filesBlocked ? <p className="dv-empty" data-testid="files-blocked">{p.filesBlocked}</p> : null}
        <div className="dv-form__row">
          {p.noFiles || p.filesBlocked ? null : (
            <>
              <input ref={fileInput} type="file" hidden onChange={(e) => { p.onAttach(e.target.files?.[0]); e.target.value = ''; }} data-testid="file-input" />
              <IconButton label={t(lang, 'attach')} icon={<IconPaperclip size={18} />} variant="ghost" tooltip={false} onClick={() => pick('')} data-testid="attach" />
              {/* On a phone this opens the gallery or the camera straight away (decision 53): the same hidden input, limited to pictures. */}
              <IconButton label={t(lang, 'attachPhoto')} icon={<IconImage size={18} />} variant="ghost" tooltip={false} onClick={() => pick('image/*')} data-testid="attach-photo" />
            </>
          )}
          <input
            ref={input}
            className="dx-input"
            value={p.draft}
            maxLength={MAX_CHAT_LENGTH}
            placeholder={t(lang, 'chatPlaceholder')}
            aria-label={t(lang, 'chatPlaceholder')}
            onChange={(e) => p.onDraft(e.target.value)}
            data-testid="chat-input"
            autoComplete="off"
          />
          <IconButton label={t(lang, 'send')} icon={<IconSend size={18} />} variant="primary" tooltip={false} type="submit" disabled={!!p.blocked} data-testid="chat-send" />
        </div>
      </form>
    </Drawer>
  );
}

export interface PeoplePanelProps {
  lang: Lang;
  participants: ParticipantView[];
  /** Invite people (absent for guests): the link, Telegram and the code, folded at the top of the list. */
  invite?: InviteInfo;
  manage: ManageActions | null;
  onPin?(id: string): void;
  onRenameSelf?(): void;
  /** Waiting-room requests: answered here while the panel covers the corner card. */
  requests?: JoinRequestView[];
  onDecide?(id: string, admit: boolean): void;
  onClose(): void;
}

/** One row of the roster. Memoised and reading its own person's live state, so a speaking change redraws one row, not the list. */
const RosterRow = memo(function RosterRow({ base, lang, manage, onPin, onRenameSelf }: { base: ParticipantView; lang: Lang; manage: ManageActions | null; onPin?(id: string): void; onRenameSelf?(): void }) {
  const p = useLiveView(base);
  return (
    <li className="dv-person" data-testid="roster-person">
      <Avatar name={p.name || '?'} id={p.id} size={36} src={p.avatarUrl} decorative />
      <div className="dv-person__name">
        <strong>{p.name || p.id}{p.local ? ` (${t(lang, 'you')})` : ''}</strong>
        {p.subtitle ? <span className="dv-person__sub" data-testid="roster-subtitle">{p.subtitle}</span> : null}
        <span className="dv-person__state">
          {p.isCohost ? <span><IconShield size={14} />{t(lang, 'cohostBadge')}</span> : null}
          {p.sharing ? <span><IconScreenShare size={14} />{t(lang, 'hcSharing')}</span> : null}
          {p.micMuted ? <span><IconMicOff size={14} />{p.may && !p.may.mic ? t(lang, 'hcNoTalk') : t(lang, 'clWordMuted')}</span> : null}
          {manage && p.allowed?.mic && manage.perms?.unmute === false ? <span data-testid="roster-can-talk"><IconMic size={14} />{t(lang, 'hcCanTalk')}</span> : null}
          {manage && p.allowed?.screen && manage.perms?.share === 'host' ? <span data-testid="roster-can-share"><IconScreenShare size={14} />{t(lang, 'hcCanShare')}</span> : null}
          {manage && p.allowed?.record && manage.recordRule !== 'all' ? <span data-testid="roster-can-record"><IconRecord size={14} />{t(lang, 'hcCanRecord')}</span> : null}
          {p.handUp ? <span className="dv-person__hand"><IconHand size={14} />{t(lang, 'clWordHand')}</span> : null}
          {p.spotlit ? <span><IconSpotlight size={14} />{t(lang, 'spotTag')}</span> : p.pinned ? <span><IconPin size={14} />{t(lang, 'pinnedTag')}</span> : null}
        </span>
        {manage && p.handUp && manage.onAllow && p.may && !p.may.mic ? (
          <span className="dv-person__cta">
            <Button size="sm" variant="primary" icon={<IconMic size={16} />} onClick={() => manage.onAllow?.(p.id, 'mic', true)} data-testid="roster-allow-talk">
              {t(lang, 'hcAllowTalk')}
            </Button>
          </span>
        ) : null}
      </div>
      {p.local && onRenameSelf ? (
        <span className="dv-person__actions">
          <Button size="sm" variant="ghost" onClick={onRenameSelf} data-testid="roster-rename">
            {t(lang, 'clRename')}
          </Button>
        </span>
      ) : null}
      {!p.local && (manage || onPin) ? (
        <span className="dv-person__actions">
          {onPin ? (
            <IconButton label={`${p.pinned ? t(lang, 'pinOff') : t(lang, 'pinOn')}: ${p.name}`} icon={<IconPin size={16} />} size="sm" variant="ghost" tooltip={false} aria-pressed={!!p.pinned} onClick={() => onPin(p.id)} data-testid="roster-pin" />
          ) : null}
          {manage ? <PersonMenu lang={lang} p={p} manage={manage} testId="roster-menu" /> : null}
        </span>
      ) : null}
    </li>
  );
});

/**
 * Roster with state and, for the host side, the meeting-wide permissions (who may unmute and share), mute all / lower all
 * hands, the waiting room, and one actions menu per person (the same menu as on the tiles).
 */
export function PeoplePanel({ lang, participants, invite, manage, onPin, onRenameSelf, requests = [], onDecide, onClose }: PeoplePanelProps) {
  const anyHand = participants.some((p) => p.handUp && !p.local);
  return (
    <Drawer id="dv-people" label={t(lang, 'clPeopleTitle')} title={`${t(lang, 'clPeopleTitle')} (${participants.length})`} onClose={onClose} lang={lang} testId="people-panel">
      <div className="dv-roster-wrap">
      {/* Inviting someone is the first thing people look for in this list (owner request 2026-12-09). */}
      {invite ? (
        <details className="dv-roster__invite" data-testid="people-invite">
          <summary>
            <span>{t(lang, 'clInvitePeople')}</span>
            <IconChevronDown size={18} />
          </summary>
          <InviteBlock lang={lang} invite={invite} compact />
        </details>
      ) : null}
      {manage ? (
        <div className="dv-roster__head">
          {manage.perms && manage.onPerms ? (
            <fieldset className="dv-perms" data-testid="meeting-perms">
              <legend>{t(lang, 'hcPermsTitle')}</legend>
              <Switch label={t(lang, 'hcPermUnmute')} checked={manage.perms.unmute} onChange={(e) => manage.onPerms?.({ unmute: e.target.checked })} data-testid="perm-unmute" />
              <Switch label={t(lang, 'hcPermShare')} checked={manage.perms.share === 'all'} onChange={(e) => manage.onPerms?.({ share: e.target.checked ? 'all' : 'host' })} data-testid="perm-share" />
            </fieldset>
          ) : null}
          <div className="dv-roster__tools">
            {manage.onMuteAll ? (
              <Button variant="secondary" size="sm" icon={<IconMicMuteAll size={16} />} onClick={manage.onMuteAll} data-testid="mute-all">
                {t(lang, 'muteAll')}
              </Button>
            ) : null}
            {manage.onLowerAllHands && anyHand ? (
              <Button variant="secondary" size="sm" icon={<IconHand size={16} />} onClick={manage.onLowerAllHands} data-testid="lower-all-hands">
                {t(lang, 'hcLowerAll')}
              </Button>
            ) : null}
          </div>
          {requests.length > 0 && onDecide ? (
            <section className="dv-roster__requests" aria-label={t(lang, 'requests')}>
              <h3>{t(lang, 'requests')} ({requests.length})</h3>
              {requests.map((r) => (
                <div className="dv-request" key={r.id} data-testid="roster-request">
                  <Avatar name={r.name} id={r.id} size={28} decorative />
                  <span className="dv-request__name">{r.name}</span>
                  <Button variant="primary" size="sm" onClick={() => onDecide(r.id, true)}>{t(lang, 'admit')}</Button>
                  <Button variant="secondary" size="sm" onClick={() => onDecide(r.id, false)}>{t(lang, 'deny')}</Button>
                </div>
              ))}
            </section>
          ) : null}
        </div>
      ) : null}
      <ul className="dv-roster" aria-label={t(lang, 'clParticipants')}>
        {participants.map((p) => (
          <RosterRow key={p.id} base={p} lang={lang} manage={manage} onPin={onPin} onRenameSelf={onRenameSelf} />
        ))}
      </ul>
      {manage?.removed ? <RemovedPeople lang={lang} people={participants.length} list={manage.removed.list} onAllow={manage.removed.allow} /> : null}
      </div>
    </Drawer>
  );
}

/** Waiting-room requests for managers: a card in the corner of the stage that stays until each person is answered. */
export function RequestsTray({ lang, requests, onDecide }: { lang: Lang; requests: JoinRequestView[]; onDecide(id: string, admit: boolean): void }) {
  if (requests.length === 0) return null;
  return (
    <section className="requests dv-requests" aria-label={t(lang, 'requests')}>
      <h2>{t(lang, 'requests')} <span className="dv-requests__n">{fmt('{n}', { n: requests.length })}</span></h2>
      {requests.slice(0, 4).map((r) => (
        <div className="request dv-request" key={r.id} data-testid="join-request">
          <Avatar name={r.name} id={r.id} size={32} decorative />
          <span className="dv-request__name">{r.name}</span>
          <Button variant="primary" size="sm" onClick={() => onDecide(r.id, true)}>{t(lang, 'admit')}</Button>
          <Button variant="secondary" size="sm" onClick={() => onDecide(r.id, false)}>{t(lang, 'deny')}</Button>
        </div>
      ))}
      {requests.length > 4 ? <p className="dv-requests__more">+{requests.length - 4}</p> : null}
    </section>
  );
}
