// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Popover } from './Popover';

const media = (narrow: boolean) =>
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: narrow && q.includes('640'), addEventListener: vi.fn(), removeEventListener: vi.fn(), media: q }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const open = (onClose = vi.fn()) => {
  const anchor = createRef<HTMLButtonElement>();
  render(
    <>
      <button ref={anchor}>anchor</button>
      <Popover open anchorRef={anchor} onClose={onClose} role="group" aria-label="More" sheet={{ title: 'More', closeLabel: 'Close' }}>
        <p>content</p>
      </Popover>
    </>,
  );
  return onClose;
};

describe('Popover as a bottom sheet on a phone (decision 55)', () => {
  it('opens as a sheet with a title and a Close button that closes it', () => {
    media(true);
    const onClose = open();
    expect(document.querySelector('.dx-sheet')).toBeTruthy();
    expect(document.querySelector('.dx-popover')).toBeNull();
    expect(screen.getByText('content')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });
  it('the backdrop closes it too', () => {
    media(true);
    const onClose = open();
    fireEvent.click(document.querySelector('.dx-sheet__backdrop')!);
    expect(onClose).toHaveBeenCalled();
  });
  it('stays a floating panel on a wide screen', () => {
    media(false);
    open();
    expect(document.querySelector('.dx-popover')).toBeTruthy();
    expect(document.querySelector('.dx-sheet')).toBeNull();
  });
});
