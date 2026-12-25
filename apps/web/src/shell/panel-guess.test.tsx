// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AppShell } from './AppShell';
import { PanelGuess, PlatformOwner, type PanelRights } from './platform-owner';

afterEach(cleanup);
const no = () => undefined;
const show = (guess: PanelRights | null, owner = false) =>
  render(
    <PlatformOwner.Provider value={owner}>
      <PanelGuess.Provider value={guess}>
        <AppShell lang="en" onLang={no} theme="dark" onTheme={no} current="home" isAdmin={false} who="A" onSignOut={no} onNew={no}>
          <p />
        </AppShell>
      </PanelGuess.Provider>
    </PlatformOwner.Provider>,
  );

describe('the way into the admin panel', () => {
  const at = (isAdmin: boolean, owner: boolean) => {
    render(
      <PlatformOwner.Provider value={owner}>
        <AppShell lang="en" onLang={no} theme="dark" onTheme={no} current="home" isAdmin={isAdmin} who="A" onSignOut={no} onNew={no}>
          <p />
        </AppShell>
      </PlatformOwner.Provider>,
    );
    fireEvent.click(screen.getByTestId('account-menu'));
    const link = screen.queryByRole('link', { name: 'Admin panel' })?.getAttribute('href');
    return [link, screen.queryByTestId('account-admin') !== null];
  };
  it('is in the panel and in the account menu: the organisation for its administrator, every organisation for the platform administrator', () => {
    expect(at(true, false)).toEqual(['/admin', true]);
    cleanup();
    expect(at(false, true)).toEqual(['/platform', true]);
  });
  it('is not there for anybody else', () => {
    expect(at(false, false)).toEqual([undefined, false]);
  });
});

describe('the side panel of a reloaded page', () => {
  it('has the platform rows while the server has not answered, as last time', () => {
    const { container } = show({ platform: true, isAdmin: false, access: null });
    expect(screen.getByTestId('platform-link')).toBeTruthy();
    expect(container.querySelector('.sh')!.hasAttribute('data-console')).toBe(true); // the wide panel at once
  });
  it('follows the answers alone once they are here', () => {
    const { container } = show(null);
    expect(screen.queryByTestId('platform-link')).toBeNull();
    expect(container.querySelector('.sh')!.hasAttribute('data-console')).toBe(false);
    cleanup();
    show(null, true);
    expect(screen.getByTestId('platform-link')).toBeTruthy();
  });
});
