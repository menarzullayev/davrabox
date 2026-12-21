import { cloneElement, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';

export interface TooltipProps {
  content: ReactNode;
  /** A single focusable element; it receives aria-describedby while the tooltip is open. */
  children: ReactElement<{ 'aria-describedby'?: string }>;
  /** Hover delay in ms (focus opens it immediately). */
  delay?: number;
  side?: 'top' | 'bottom';
}

/**
 * Accessible tooltip (WCAG 1.4.13): opens on hover and keyboard focus, stays open while the pointer is over the
 * bubble, closes with Escape without moving focus, and the text is also exposed through aria-describedby.
 */
export function Tooltip({ content, children, delay = 400, side = 'top' }: TooltipProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pop = useRef<HTMLSpanElement | null>(null);
  const [shift, setShift] = useState(0);
  // The side actually used: a bubble that has no room above (a button at the top of the window) opens below, and back.
  const [placed, setPlaced] = useState(side);

  useEffect(() => () => clearTimeout(timer.current), []);
  // Keep the bubble inside the screen: a button at the edge of a phone would otherwise push it off.
  useLayoutEffect(() => {
    if (!open) {
      setShift(0);
      setPlaced(side);
      return;
    }
    const el = pop.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const margin = 8;
    setShift(r.left < margin ? margin - r.left : r.right > window.innerWidth - margin ? window.innerWidth - margin - r.right : 0);
    if (placed === 'top' && r.top < margin) setPlaced('bottom'); // one way only, so a tiny window cannot make it flicker
  }, [open, content, side, placed]);

  const show = (immediate: boolean) => {
    clearTimeout(timer.current);
    if (immediate) setOpen(true);
    else timer.current = setTimeout(() => setOpen(true), delay);
  };
  const hide = () => {
    clearTimeout(timer.current);
    setOpen(false);
  };
  // Keyboard focus only (what :focus-visible means for a button): a tap on a phone focuses the button too, and must not
  // leave a bubble over the page; a mouse already opens it by hovering.
  const pressed = useRef(false);
  const setPressed = (v: boolean) => {
    pressed.current = v; // focus lands between pointerdown and pointerup
  };
  const onFocus = () => {
    const byPointer = pressed.current;
    pressed.current = false;
    if (!byPointer) show(true);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLSpanElement>) => {
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      hide();
    }
  };

  return (
    <span className="dx-tip" onMouseEnter={() => show(false)} onMouseLeave={hide} onPointerDown={() => setPressed(true)} onPointerUp={() => setPressed(false)} onPointerCancel={() => setPressed(false)} onFocus={onFocus} onBlur={hide} onKeyDown={onKeyDown}>
      {cloneElement(children, { 'aria-describedby': open ? id : undefined })}
      {open ? (
        <span ref={pop} className="dx-tip__pop" data-side={placed} role="tooltip" id={id} style={shift ? { transform: `translateX(calc(-50% + ${shift}px))` } : undefined}>
          <span className="dx-tip__bubble">{content}</span>
        </span>
      ) : null}
    </span>
  );
}
