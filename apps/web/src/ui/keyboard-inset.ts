/**
 * Some phone browsers (older Android WebViews and Chromium builds) do not shrink the layout when the on-screen keyboard opens, so a
 * bottom sheet's input row ends up under the keyboard. The visual viewport knows the real size: this publishes the height the keyboard
 * covers as --kb-inset and the visible height as --vvh, which the sheets use. Where the browser already resizes the layout the
 * inset is 0 and nothing changes.
 */
export function keyboardInset(innerHeight: number, vvHeight: number, vvOffsetTop: number): number {
  const covered = Math.round(innerHeight - vvHeight - vvOffsetTop);
  return covered > 80 ? covered : 0; // small differences are browser bars, not a keyboard
}

export function installKeyboardInset(win: Window = window): () => void {
  const vv = win.visualViewport;
  if (!vv) return () => undefined;
  const root = win.document.documentElement;
  const apply = () => {
    root.style.setProperty('--kb-inset', `${keyboardInset(win.innerHeight, vv.height, vv.offsetTop)}px`);
    root.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
  };
  apply();
  vv.addEventListener('resize', apply);
  vv.addEventListener('scroll', apply);
  return () => {
    vv.removeEventListener('resize', apply);
    vv.removeEventListener('scroll', apply);
    root.style.removeProperty('--kb-inset');
    root.style.removeProperty('--vvh');
  };
}
