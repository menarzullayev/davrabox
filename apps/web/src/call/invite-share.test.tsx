// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { telegramShareUrl } from '../home/copyLink';
import { InviteBlock, ReadyCard, type InviteInfo } from './InviteBlock';

afterEach(cleanup);

const LINK = 'https://davrabox.test/j/30812345678#k=SECRETKEY';
const invite = (): InviteInfo => ({ code: '308 1234 5678', title: 'Planning', link: () => LINK, copyLink: vi.fn(async () => true), copyCode: vi.fn(async () => true) });

describe('sending the meeting link from inside the call (owner request 2026-12-09)', () => {
  it('builds Telegram share links with the link and a line of text', () => {
    const u = new URL(telegramShareUrl(LINK, 'Join the meeting: Planning'));
    expect(u.origin + u.pathname).toBe('https://t.me/share/url');
    expect(u.searchParams.get('url')).toBe(LINK);
    expect(u.searchParams.get('text')).toBe('Join the meeting: Planning');
  });

  it('offers one button only: copy the link; the key never sits in the page', async () => {
    const inv = invite();
    const { container } = render(<InviteBlock lang="en" invite={inv} />);
    expect(container.innerHTML).not.toContain('SECRETKEY');
    expect(screen.queryByTestId('invite-telegram')).toBeNull();
    expect(screen.queryByTestId('invite-share')).toBeNull();
    expect(container.querySelectorAll('button')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('invite-copy-link'));
    await waitFor(() => expect(inv.copyLink).toHaveBeenCalledTimes(1));
  });

  it('the "meeting has started" row offers copy, and closes', () => {
    const onClose = vi.fn();
    render(<ReadyCard lang="en" invite={invite()} onClose={onClose} />);
    expect(screen.getByRole('heading', { name: 'Your meeting has started' })).toBeTruthy();
    expect(screen.getByTestId('invite-copy-link')).toBeTruthy();
    fireEvent.click(screen.getByTestId('ready-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
