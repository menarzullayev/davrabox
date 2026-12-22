// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api';
import { dictionaries } from '../i18n';
import { AccountBlockedScreen, blockedKey } from './AccountBlocked';

afterEach(cleanup);

describe('a closed account', () => {
  it.each([
    ['organization suspended', 'acSuspended'],
    ['organization closed', 'acClosed'],
    ['account is disabled', 'acDisabled'],
    ['seat limit reached', 'acSeats'],
  ])('"%s" has a reason of its own', (detail, key) => {
    expect(blockedKey(new ApiError(403, detail))).toBe(key);
  });

  it('other failures do not close the app', () => {
    for (const e of [new ApiError(403, 'forbidden'), new ApiError(500, 'organization suspended'), new Error('network'), null]) expect(blockedKey(e)).toBeNull();
  });

  it('says why, and offers to try again or use another account', () => {
    const onRetry = vi.fn();
    const onSignOut = vi.fn();
    render(<AccountBlockedScreen lang="en" onLang={vi.fn()} theme="dark" onTheme={vi.fn()} reason="acSuspended" busy={false} onRetry={onRetry} onSignOut={onSignOut} />);
    expect(screen.getByText(dictionaries.en.acSuspended)).toBeTruthy();
    fireEvent.click(screen.getByTestId('ac-retry'));
    fireEvent.click(screen.getByTestId('ac-signout'));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });
});
