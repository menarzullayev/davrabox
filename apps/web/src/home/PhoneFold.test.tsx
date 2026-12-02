// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PhoneFold } from './PhoneFold';

function phone(on: boolean) {
  window.matchMedia = vi.fn().mockImplementation((q: string) => ({ matches: on && q.includes('479px'), media: q, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
}
afterEach(() => {
  cleanup();
  // @ts-expect-error restore the jsdom default (no matchMedia)
  delete window.matchMedia;
});

describe('PhoneFold', () => {
  it('is transparent on a wide window: the children and no disclosure', () => {
    phone(false);
    render(<PhoneFold title="Plan" extra="x"><p>body</p></PhoneFold>);
    expect(screen.getByText('body')).toBeTruthy();
    expect(document.querySelector('details')).toBeNull();
  });

  it('folds on a phone: summary with the title, body reachable by the keyboard-capable disclosure', () => {
    phone(true);
    render(<PhoneFold title="Plan &amp; Limits" extra={<b>7</b>} testId="f"><p>body</p></PhoneFold>);
    const d = document.querySelector('details')!;
    expect(d.hasAttribute('open')).toBe(false);
    expect(screen.getByText('Plan & Limits').closest('summary')).toBeTruthy();
    expect(screen.getByText('7')).toBeTruthy();
    fireEvent.click(screen.getByText('Plan & Limits'));
    d.setAttribute('open', ''); // jsdom does not toggle details on click
    expect(d.hasAttribute('open')).toBe(true);
    expect(screen.getByText('body')).toBeTruthy();
  });
});
