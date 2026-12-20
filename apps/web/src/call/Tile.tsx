import { memo, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { t, type Lang } from '../i18n';
import { Avatar, IconButton, IconHand, IconMicOff, IconPin, IconScreenShare, IconShield, IconSpotlight, IconVolume } from '../ui';
import { fmt } from './announcer';
import type { Rect, TileShape, TileSlot } from './layout';
import { GLIDE_EASING, glideDuration, glideKeyframes, sameRect } from './motion';
import { PersonMenu } from './PersonMenu';
import { useLiveView } from './useLive';
import type { ManageActions, ParticipantView } from './types';

export type TileSize = 'xs' | 'sm' | 'md' | 'lg';
/** Size class from the shorter side of the tile: xs < 64 < sm < 96 < md < 200 < lg. */
export function tileSize(w: number, h: number): TileSize {
  const m = Math.min(w, h);
  return m < 64 ? 'xs' : m < 96 ? 'sm' : m < 200 ? 'md' : 'lg';
}

interface Common {
  rect: Rect;
  shape: TileShape;
  slot: TileSlot;
  hidden: boolean;
  featured: boolean;
  lang: Lang;
  /** Glide to the new box (false while the stage itself is being resized, so dragging a window never animates). */
  animate: boolean;
  reduced: boolean;
  /** Draws the picture of a person (the shared screen for kind 'share'); called by the tile itself, so a tile that does not re-render does not rebuild it. */
  renderMedia: (kind: 'camera' | 'share', p: ParticipantView) => ReactNode;
}

function useGlide(rect: Rect, shape: TileShape, animate: boolean, reduced: boolean) {
  const tile = useRef<HTMLDivElement>(null);
  const media = useRef<HTMLDivElement>(null);
  const prev = useRef<{ rect: Rect; shape: TileShape } | null>(null);
  useLayoutEffect(() => {
    const before = prev.current;
    prev.current = { rect, shape };
    const el = tile.current;
    if (!before || !animate || reduced || !el || typeof el.animate !== 'function') return;
    if (sameRect(before.rect, rect) && before.shape === shape) return;
    const kf = glideKeyframes(before.rect, rect, before.shape, shape);
    const opts = { duration: glideDuration(reduced), easing: GLIDE_EASING };
    el.animate(kf.tile, opts);
    media.current?.animate?.(kf.media, opts);
    // The rect fields, not the object identity, decide whether the tile moved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rect.x, rect.y, rect.w, rect.h, shape]);
  return { tile, media };
}

function boxStyle(rect: Rect): CSSProperties {
  const m = Math.min(rect.w, rect.h);
  return {
    width: rect.w,
    height: rect.h,
    transform: `translate3d(${rect.x}px, ${rect.y}px, 0)`,
    ['--tw' as string]: `${rect.w}px`,
    // The tile's left edge in the stage: a ring tile's centred name label is kept inside the stage with it (call.css).
    ['--tx' as string]: `${rect.x}px`,
    ['--tm' as string]: `${m}px`,
  };
}

/** Someone else's connection is poor or lost (your own is in the top bar). */
export function weakNet(p: ParticipantView): boolean {
  return !p.local && (p.quality === 'poor' || p.quality === 'lost');
}

/** One lit bar out of three: the "weak signal" mark on a tile. Decorative; the tile's name says it in words. */
function WeakSignal() {
  return (
    <svg width="14" height="14" viewBox="0 0 18 16" aria-hidden="true" focusable="false">
      <rect x="0.5" y="11" width="4.5" height="4" rx="1.2" className="on" />
      <rect x="6.5" y="6.5" width="4.5" height="8.5" rx="1.2" className="off" />
      <rect x="12.5" y="2" width="4.5" height="13" rx="1.2" className="off" />
    </svg>
  );
}

/** Plain-language state of a tile for the group's accessible name (colour is never the only cue). */
export function tileDescription(p: ParticipantView, lang: Lang): string {
  const parts = [p.name + (p.local ? ` (${t(lang, 'you')})` : '')];
  if (p.speaking) parts.push(t(lang, 'clWordSpeaking'));
  if (p.micMuted) parts.push(t(lang, 'clWordMuted'));
  if (!p.camOn) parts.push(t(lang, 'clWordCamOff'));
  if (p.handUp) parts.push(t(lang, 'clWordHand'));
  if (weakNet(p)) parts.push(t(lang, 'clWordPoorNet'));
  if (p.isCohost) parts.push(t(lang, 'cohostBadge'));
  if (p.spotlit) parts.push(t(lang, 'spotTag'));
  else if (p.pinned) parts.push(t(lang, 'pinnedTag'));
  return parts.join(', ');
}

/** One person's tile. Memoised: it re-renders when its own person's view or live state changes, or when its box moves. */
export const ParticipantTile = memo(function ParticipantTile({ p: base, manage, onPin, ...c }: Common & { p: ParticipantView; manage: ManageActions | null; onPin?: (id: string) => void }) {
  const p = useLiveView(base);
  const { tile, media } = useGlide(c.rect, c.shape, c.animate, c.reduced);
  const size = tileSize(c.rect.w, c.rect.h);
  const avatarPx = Math.round(Math.min(c.rect.w, c.rect.h) * (c.shape === 'circle' ? 0.56 : 0.36));
  // Pin is for everyone (their own stage); the host tools only for managers. Never on your own tile.
  const showActions = !p.local && (!!manage || !!onPin);
  return (
    <div
      ref={tile}
      className={`tile${p.speaking ? ' speaking' : ''}${c.featured ? ' featured' : ''}${p.handUp ? ' hand' : ''}${p.spotlit ? ' spotlit' : ''}${p.pinned ? ' pinned' : ''}`}
      data-identity={p.id}
      data-shape={c.shape}
      data-slot={c.slot}
      data-size={size}
      role="group"
      aria-label={tileDescription(p, c.lang)}
      tabIndex={showActions ? -1 : undefined}
      hidden={c.hidden}
      style={boxStyle(c.rect)}
    >
      <div ref={media} className="tile-media">
        {p.camOn ? null : (
          <span className="tile-avatar">
            <Avatar name={p.name || '?'} id={p.id} size={avatarPx} src={p.avatarUrl} decorative />
          </span>
        )}
        {c.renderMedia('camera', base)}
      </div>
      <span className="tile-ring" aria-hidden="true" />
      {p.handUp ? (
        <span className="tile-hand" aria-hidden="true">
          <IconHand size={size === 'xs' ? 12 : 16} />
        </span>
      ) : null}
      {/* The label is decoration for sighted users: the group's own name carries the same information. Its text
          (including the marker glyphs kept for the e2e contract) stays in the DOM. */}
      <span className="label" aria-hidden="true">
        {p.speaking ? <IconVolume size={14} className="mk-speaking" /> : null}
        <span className="label-name">
          {p.name || p.id}
          {p.local ? ` (${t(c.lang, 'you')})` : ''}
        </span>
        {p.micMuted ? (
          <span className="mk mk-muted">
            <IconMicOff size={14} />
            <span className="dx-sr-only">🔇</span>
          </span>
        ) : null}
        {p.handUp ? <span className="dx-sr-only">✋</span> : null}
        {weakNet(p) ? (
          <span className="mk mk-net" data-testid="tile-weak-net" title={t(c.lang, 'clWordPoorNet')}>
            <WeakSignal />
          </span>
        ) : null}
        {p.sharing ? (
          <span className="mk mk-share">
            <IconScreenShare size={14} />
          </span>
        ) : null}
        {p.isCohost ? (
          <span className="mk mk-cohost">
            <IconShield size={14} />
            <span className="dx-sr-only">★ {t(c.lang, 'cohostBadge')}</span>
          </span>
        ) : null}
        {p.spotlit ? (
          <span className="mk mk-spot" data-testid="tile-spotlit">
            <IconSpotlight size={14} />
          </span>
        ) : p.pinned ? (
          <span className="mk mk-pin" data-testid="tile-pinned">
            <IconPin size={14} />
          </span>
        ) : null}
      </span>
      {p.reaction ? (
        <span className="bloom" aria-hidden="true" key={p.reaction + p.id}>
          <span className="reaction" data-testid="reaction">{p.reaction}</span>
          <i>{p.reaction}</i>
          <i>{p.reaction}</i>
          <i>{p.reaction}</i>
        </span>
      ) : null}
      {showActions && size !== 'xs' ? (
        <span className="tile-actions">
          {onPin ? (
            <IconButton
              label={`${p.pinned ? t(c.lang, 'pinOff') : t(c.lang, 'pinOn')}: ${p.name || p.id}`}
              icon={<IconPin size={16} />}
              size="sm"
              variant="secondary"
              tooltip={false}
              tabIndex={-1}
              aria-pressed={!!p.pinned}
              data-testid="pin-toggle"
              onClick={() => onPin(p.id)}
            />
          ) : null}
          {manage ? <PersonMenu lang={c.lang} p={p} manage={manage} variant="secondary" testId="tile-menu" tabIndex={-1} /> : null}
        </span>
      ) : null}
    </div>
  );
});

/** The shared screen as its own tile. It has no data-identity: it is not a participant. */
export const ShareTile = memo(function ShareTile({ owner, ...c }: Common & { owner: ParticipantView }) {
  const { tile, media } = useGlide(c.rect, c.shape, c.animate, c.reduced);
  const text = fmt(t(c.lang, 'clScreenOf'), { name: owner.name });
  return (
    <div
      ref={tile}
      className={`tile share${c.featured ? ' featured' : ''}`}
      data-shape={c.shape}
      data-slot={c.slot}
      data-size={tileSize(c.rect.w, c.rect.h)}
      role="group"
      aria-label={text}
      hidden={c.hidden}
      style={boxStyle(c.rect)}
    >
      <div ref={media} className="tile-media">{c.renderMedia('share', owner)}</div>
      <span className="label" aria-hidden="true">
        <span className="label-name">{text}</span>
      </span>
    </div>
  );
});
