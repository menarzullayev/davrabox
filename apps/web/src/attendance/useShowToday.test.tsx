// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useShowToday, zoneToday } from './useShowToday';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function Grid({ month, today }: { month: string; today: boolean }) {
  const box = useShowToday<HTMLDivElement>(month);
  return (
    <div ref={box} data-testid="box">
      <table><thead><tr><th>Name</th><th data-today={today ? '' : undefined}>24</th></tr></thead></table>
    </div>
  );
}

describe('month grids open on today', () => {
  it('takes the day of the attendance zone, not of UTC', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-24T20:30:00Z'));
    expect(zoneToday()).toBe('2026-12-25');
  });

  it('puts today in the middle of what the names leave free, and another month at its start', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.dataset['today'] === undefined ? 100 : 40; });
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockReturnValue(1000);
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(340);
    const r = render(<Grid month="2026-12" today />);
    expect(r.getByTestId('box').scrollLeft).toBe(800); // 1000 - 100 - (340 - 100 - 40) / 2
    r.rerender(<Grid month="2026-11" today={false} />);
    expect(r.getByTestId('box').scrollLeft).toBe(0);
  });
});
