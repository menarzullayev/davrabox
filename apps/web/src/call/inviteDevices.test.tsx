// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeviceBlock, type DevicesControl } from './DeviceBlock';
import { InviteBlock } from './InviteBlock';

afterEach(cleanup);

describe('InviteBlock (decision 57)', () => {
  it('shows the code and copies the link, saying whether it worked', async () => {
    const copyLink = vi.fn(async () => true);
    const copyCode = vi.fn(async () => false);
    render(<InviteBlock lang="en" invite={{ code: '764 0668 6468', link: () => 'https://x.test/j/76406686468', copyLink, copyCode }} />);
    expect(screen.getByTestId('invite-code').textContent).toBe('764 0668 6468');
    fireEvent.click(screen.getByTestId('invite-copy-link'));
    await waitFor(() => expect(screen.getByTestId('invite-status').textContent).toBe('Copied'));
    expect(copyLink).toHaveBeenCalledTimes(1);
    copyLink.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByTestId('invite-copy-link'));
    await waitFor(() => expect(screen.getByTestId('invite-status').textContent).toBe('Could not copy'));
    expect(copyCode).not.toHaveBeenCalled();
  });
});

const dev = (over: Partial<DevicesControl> = {}): DevicesControl => ({
  canPickSpeaker: true,
  list: async (kind) => (kind === 'audioinput' ? [{ id: 'm1', label: 'Mic A' }, { id: 'm2', label: 'Mic B' }] : kind === 'videoinput' ? [{ id: 'c1', label: 'Front' }, { id: 'c2', label: 'Back' }] : [{ id: 's1', label: 'Speaker' }]),
  active: (kind) => (kind === 'audioinput' ? 'm1' : kind === 'videoinput' ? 'c1' : 's1'),
  pick: vi.fn(async () => undefined),
  ...over,
});

describe('DeviceBlock (decision 58)', () => {
  it('lists the devices, shows the one in use and switches the call', async () => {
    const d = dev();
    render(<DeviceBlock lang="en" devices={d} />);
    const mic = await screen.findByTestId('dev-mic');
    expect(mic.textContent).toContain('Mic A');
    fireEvent.click(mic);
    fireEvent.click(await screen.findByRole('option', { name: 'Mic B' }));
    await waitFor(() => expect(d.pick).toHaveBeenCalledWith('audioinput', 'm2'));
  });

  it('keeps the old device and says so when the new one cannot be opened', async () => {
    const d = dev({ pick: vi.fn(async () => Promise.reject(new Error('busy'))) });
    render(<DeviceBlock lang="en" devices={d} />);
    const cam = await screen.findByTestId('dev-cam');
    fireEvent.click(cam);
    fireEvent.click(await screen.findByRole('option', { name: 'Back' }));
    expect(await screen.findByTestId('dev-fail')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('dev-cam').textContent).toContain('Front'));
  });

  it('does not offer a speaker where the browser cannot choose one, and shows nothing without devices', async () => {
    render(<DeviceBlock lang="en" devices={dev({ canPickSpeaker: false })} />);
    await screen.findByTestId('dev-mic');
    expect(screen.queryByTestId('dev-speaker')).toBeNull();
    cleanup();
    const { container } = render(<DeviceBlock lang="en" devices={dev({ list: async () => [] })} />);
    await waitFor(() => expect(container.querySelector('[data-testid=devices]')).toBeNull());
  });
});
