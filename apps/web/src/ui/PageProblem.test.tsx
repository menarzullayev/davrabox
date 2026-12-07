// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppErrorBoundary, NotFound } from './PageProblem';

function Broken(): never {
  throw new Error('boom');
}

describe('page problems', () => {
  afterEach(cleanup);
  it('a rendering error shows a message with Reload instead of a white page', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <AppErrorBoundary>
        <Broken />
      </AppErrorBoundary>,
    );
    expect(screen.getByTestId('page-broken')).toBeTruthy();
    expect(screen.getAllByRole('button').length).toBe(1);
    expect(screen.getByRole('link').getAttribute('href')).toBe('/app');
    quiet.mockRestore();
  });

  it('an unknown address says so and links home', () => {
    render(<NotFound lang="en" />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('This page does not exist');
    expect(screen.getByRole('link').getAttribute('href')).toBe('/app');
  });
});
