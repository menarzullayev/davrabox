// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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

  it('"Send via Telegram" opens Telegram on the press, and the key never sits in the page', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const { container } = render(<InviteBlock lang="en" invite={invite()} />);
    expect(container.innerHTML).not.toContain('SECRETKEY');
    fireEvent.click(screen.getByTestId('invite-telegram'));
    expect(open).toHaveBeenCalledTimes(1);
    expect(String(open.mock.calls[0]![0])).toContain(encodeURIComponent(LINK));
    open.mockRestore();
  });

  it('the "meeting has started" card offers copy and Telegram, and closes', () => {
    const onClose = vi.fn();
    render(<ReadyCard lang="en" invite={invite()} onClose={onClose} />);
    expect(screen.getByRole('heading', { name: 'Your meeting has started' })).toBeTruthy();
    expect(screen.getByTestId('invite-copy-link')).toBeTruthy();
    expect(screen.getByTestId('invite-telegram')).toBeTruthy();
    fireEvent.click(screen.getByTestId('ready-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
