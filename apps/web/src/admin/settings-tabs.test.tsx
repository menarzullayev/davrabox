// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SettingsView } from '../api';
import { ToastProvider } from '../ui';
import { AdminSettings } from './AdminSettings';
import { AdminCtx } from './ui';

afterEach(cleanup);
beforeAll(() => {
  // jsdom has no modal dialogs (see modal.test.tsx).
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});

const VIEW: SettingsView = {
  items: [{ key: 'whoMayRecord', group: 'recording', type: 'choice', options: ['host', 'everyone'], value: 'host', orgValue: 'host', locked: false }],
  recordingEnabled: true,
  mailEnabled: true,
};

function setup() {
  const onTab = vi.fn();
  render(
    <ToastProvider dismissLabel="Dismiss" regionLabel="Notifications">
      <AdminCtx.Provider value={{ client: {}, lang: 'en', report: () => 'errGeneric', me: undefined } as never}>
        <AdminSettings lang="en" api={{ load: async () => VIEW, save: vi.fn() }} tab="recording" onTab={onTab} />
      </AdminCtx.Provider>
    </ToastProvider>,
  );
  return onTab;
}

describe('admin settings tabs', () => {
  it('switches at once while nothing is changed', async () => {
    const onTab = setup();
    await screen.findByTestId('org-settings');
    fireEvent.click(screen.getAllByRole('tab')[3]!);
    expect(onTab).toHaveBeenCalledWith('notifications');
  });

  it('asks before a tab switch would drop unsaved changes', async () => {
    const onTab = setup();
    fireEvent.click(await screen.findByTestId('os-lock-whoMayRecord'));
    fireEvent.click(screen.getAllByRole('tab')[3]!);
    expect(onTab).not.toHaveBeenCalled();
    expect(screen.getByText('The unsaved changes on this tab will be lost. Switch tabs anyway?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard and switch' }));
    expect(onTab).toHaveBeenCalledWith('notifications');
  });
});
