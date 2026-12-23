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

  it('offers the organisations where the account still works', () => {
    const onOrg = vi.fn();
    const others = [{ slug: 'acme', name: 'Acme', kind: 'organization' as const }, { slug: 'p-1', name: 'p-1', kind: 'personal' as const }];
    render(<AccountBlockedScreen lang="en" onLang={vi.fn()} theme="dark" onTheme={vi.fn()} reason="acDisabled" busy={false} onRetry={vi.fn()} onSignOut={vi.fn()} others={others} onOrg={onOrg} />);
    const buttons = screen.getAllByTestId('ac-org');
    expect(buttons[0]!.textContent).toContain('Acme');
    expect(buttons[1]!.textContent).toContain(dictionaries.en.orgPersonal);
    fireEvent.click(buttons[0]!);
    expect(onOrg).toHaveBeenCalledWith('acme');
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
