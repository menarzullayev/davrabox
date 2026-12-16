import { createPortal } from 'react-dom';
import { useBackLayer } from '../platform/back';
import { IconButton } from './Button';
import { IconX } from './icons';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';

export type PopoverAlign = 'start' | 'end';
interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Pure placement maths (unit tested): below the anchor when it fits, above when there is more room there,
 * aligned to the anchor's start or end edge, always clamped inside the viewport margin.
 */
export function computePlacement(
  anchor: Box,
  panel: { width: number; height: number },
  viewport: { width: number; height: number },
  align: PopoverAlign = 'start',
  gap = 6,
  margin = 8,
): { left: number; top: number; side: 'bottom' | 'top' } {
  const rawLeft = align === 'start' ? anchor.left : anchor.right - panel.width;
  const maxLeft = viewport.width - panel.width - margin;
  const left = Math.max(margin, Math.min(rawLeft, maxLeft));
  const below = viewport.height - anchor.bottom - gap - margin;
  const above = anchor.top - gap - margin;
  if (panel.height <= below || below >= above) return { left, top: anchor.bottom + gap, side: 'bottom' };
  return { left, top: Math.max(margin, anchor.top - gap - panel.height), side: 'top' };
}

// Open floating layers, innermost last: Escape closes only the innermost one (a dropdown inside the settings panel closes alone).
const layers: object[] = [];
/** Registers an open layer for Escape handling; returns whether this layer is the innermost one right now. */
export function useEscapeLayer(active: boolean): () => boolean {
  const token = useRef({}).current;
  useEffect(() => {
    if (!active) return;
    layers.push(token);
    return () => {
      const i = layers.indexOf(token);
      if (i >= 0) layers.splice(i, 1);
    };
  }, [active, token]);
  return useCallback(() => layers[layers.length - 1] === token, [token]);
}

export interface PopoverProps {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  align?: PopoverAlign;
  role?: string;
  /** Make the panel at least as wide as the anchor (dropdown lists). */
  matchAnchorWidth?: boolean;
  id?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  /** On a phone the panel opens as a bottom sheet with a title and a close button instead of a floating box (decision 55). */
  sheet?: { title: string; closeLabel: string };
  children: ReactNode;
}

const NARROW_SHEET = '(max-width: 640px)';
function useNarrowSheet(enabled: boolean): boolean {
  const [narrow, setNarrow] = useState(() => enabled && typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(NARROW_SHEET).matches);
  useEffect(() => {
    if (!enabled || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(NARROW_SHEET);
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [enabled]);
  return enabled && narrow;
}

/** Open panels, oldest first: a tap inside a panel opened later (a dropdown inside the settings panel) is not outside. */
const openPanels: HTMLElement[] = [];

/**
 * Floating panel anchored to an element. Closes on outside pointer-down, Escape (focus returns to the anchor) and
 * when the page is resized. Placement is `position: fixed`, and the panel is rendered at the top of the page (or of the
 * open modal dialog), so no ancestor can clip it or move it: a parent panel with a backdrop filter (the glass styles)
 * becomes the reference box of fixed children, which pushed a nested dropdown off the screen.
 */
export function Popover({ open, anchorRef, onClose, align = 'start', role, matchAnchorWidth, sheet, children, ...aria }: PopoverProps) {
  const asSheet = useNarrowSheet(Boolean(sheet));
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number; minWidth?: number } | null>(null);
  const isTop = useEscapeLayer(open);
  useBackLayer(open, onClose);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const place = () => {
      const a = anchorRef.current;
      const p = panel.current;
      if (!a || !p) return;
      const r = a.getBoundingClientRect();
      // The content's own height, not the box capped by an earlier max-height: a panel that grew must be placed again.
      const height = Math.max(p.offsetHeight, p.scrollHeight);
      const vh = window.innerHeight;
      const { left, top, side } = computePlacement(r, { width: p.offsetWidth, height }, { width: window.innerWidth, height: vh }, align);
      const minWidth = matchAnchorWidth ? { minWidth: r.width } : {};
      // Above the anchor (the call's control bar, a field low on the page): pinned by its bottom edge, so a panel that grows
      // (a section opened inside it) grows upwards and never over its own anchor; never taller than the room above it.
      if (side === 'top') setPos({ left, bottom: vh - (r.top - 6), maxHeight: Math.max(120, r.top - 6 - 8), ...minWidth });
      // Below: never taller than the room left under its top edge, so a long list in a short window scrolls inside the panel.
      else setPos({ left, top, maxHeight: Math.max(120, vh - top - 8), ...minWidth });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, anchorRef, align, matchAnchorWidth]);

  useEffect(() => {
    if (!open) return;
    const self = panel.current;
    if (self) openPanels.push(self);
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      // A bottom sheet opened from inside this panel is portaled elsewhere in the page; tapping it is not an outside tap.
      if (panel.current?.contains(t) || anchorRef.current?.contains(t) || (t as Element).closest?.('.dx-sheet-root')) return;
      // Nor is a tap inside a panel opened from this one (it is rendered elsewhere in the page too).
      const at = self ? openPanels.indexOf(self) : -1;
      if (at >= 0 && openPanels.slice(at + 1).some((p) => p.contains(t))) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTop()) {
        e.preventDefault(); // a dialog around the panel must not take the same Escape as its own
        e.stopPropagation();
        onClose();
        anchorRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      const i = self ? openPanels.indexOf(self) : -1;
      if (i >= 0) openPanels.splice(i, 1);
    };
  }, [open, onClose, anchorRef, isTop]);

  if (!open) return null;
  const host = typeof document === 'undefined' ? null : (anchorRef.current?.closest('dialog[open]') ?? document.body);
  const el = asSheet && sheet ? (
    <div className="dx-sheet-root">
      <div className="dx-sheet__backdrop" onClick={onClose} />
      <div ref={panel} className="dx-sheet dx-sheet--panel" role={role} {...aria}>
        <div className="dx-sheet__grab" aria-hidden="true" />
        <div className="dx-sheet__head">
          <div className="dx-sheet__title">{sheet.title}</div>
          <IconButton label={sheet.closeLabel} icon={<IconX size={18} />} tooltip={false} onClick={onClose} />
        </div>
        <div className="dx-sheet__scroll">{children}</div>
      </div>
    </div>
  ) : (
    <div ref={panel} className="dx-popover" role={role} data-pending={pos ? undefined : ''} style={pos ?? { left: 0, top: 0 }} {...aria}>
      {children}
    </div>
  );
  return host ? createPortal(el, host) : el;
}
