// @vitest-environment jsdom
// Creating, listing, copying and joining an E2EE meeting from the home screen. A new meeting needs no key in the link;
// the link of one made before that carries it after the #, and it never goes into a request.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Meeting } from '../api';
import { HomeScreen, type HomeScreenProps } from '../home/HomeScreen';
import { LAB_NOW, labMeetings } from '../home/HomeLab';
import { copyJoinLink } from '../home/Timeline';
import { createEncrypted } from './create';
import { generateMeetingKey, loadStoredKey, storeKey } from './keys';
import { forgetPasscodes } from '../home/link-passcode';

const CODE = '30011112222';
beforeEach(() => sessionStorage.clear());
afterEach(cleanup);

const raf = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

function props(over: Partial<HomeScreenProps> = {}): HomeScreenProps {
  return {
    lang: 'en',
    onLang: vi.fn(),
    theme: 'dark',
    onTheme: vi.fn(),
    relayMode: false,
    onRelayMode: vi.fn(),
    profile: { name: 'Alisher Narzullayev' },
    isAdmin: false,
    meetings: labMeetings('few'),
    error: null,
    onDismissError: vi.fn(),
    initialCode: '',
    onJoin: vi.fn(async () => undefined),
    onCreate: vi.fn(async (d) => ({ id: 'new', code: CODE, title: d.title, waiting_room: d.waitingRoom, locked: false, scheduled_at: null, has_passcode: false, is_host: true, e2ee: true, e2ee_auto: true }) as Meeting),
    onSignOut: vi.fn(),
    now: LAB_NOW,
    ...over,
  };
}

async function openDialog() {
  fireEvent.click(screen.getByTestId('new-meeting'));
  await raf();
}

describe('the new-meeting dialog', () => {
  it('has no encryption switch: it says encryption is on and what that means for files', async () => {
    const onCreate = vi.fn(props().onCreate);
    render(<HomeScreen {...props({ onCreate })} />);
    await openDialog();
    expect(screen.queryByTestId('e2ee-toggle')).toBeNull();
    expect(screen.getByTestId('e2ee-auto').textContent).toMatch(/Encryption is on automatically.*files cannot be sent/);
    fireEvent.change(screen.getByTestId('meeting-title'), { target: { value: 'Standup' } });
    fireEvent.click(screen.getByTestId('new-meeting-submit'));
    await waitFor(() => expect(onCreate).toHaveBeenCalled());
    expect(onCreate.mock.calls[0]![0]).not.toHaveProperty('e2ee');
    expect(loadStoredKey(CODE)).toBeNull(); // nothing to keep: the link and the code both work
  });
});

describe('createEncrypted', () => {
  const made = (over: Partial<Meeting>) => ({ id: 'i', code: CODE, title: 'T', waiting_room: true, locked: false, scheduled_at: null, has_passcode: false, ...over }) as Meeting;

  it('gives the meeting the server made, encrypted', async () => {
    const cancel = vi.fn(async () => undefined);
    await expect(createEncrypted(async () => made({ e2ee: true, e2ee_auto: true }), cancel)).resolves.toMatchObject({ code: CODE });
    expect(cancel).not.toHaveBeenCalled();
  });

  it('a plain answer is cancelled and fails (decision 142)', async () => {
    const cancel = vi.fn(async () => undefined);
    await expect(createEncrypted(async () => made({ e2ee: false }), cancel)).rejects.toThrow(/without end-to-end encryption/);
    expect(cancel).toHaveBeenCalledWith(CODE);
  });
});

describe('the list', () => {
  const first = (over: Partial<Meeting>) => (labMeetings('few') ?? []).map((m, i) => (i === 0 ? { ...m, ...over } : m));

  it('marks only a meeting that needs its full link; every other new one is encrypted anyway', () => {
    const meetings = first({ e2ee: true });
    const { unmount } = render(<HomeScreen {...props({ meetings })} />);
    expect(within(screen.getByText(meetings[0]!.title).closest('li')!).getByText('Encrypted')).toBeTruthy();
    unmount();
    render(<HomeScreen {...props({ meetings: first({ e2ee: true, e2ee_auto: true }) })} />);
    expect(screen.queryByText('Encrypted')).toBeNull();
  });
});

describe('copying a link', () => {
  const written: string[] = [];
  beforeEach(() => {
    forgetPasscodes(); // an earlier test created a meeting with this code, and every new meeting now has a passcode
    written.length = 0;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (s: string) => void written.push(s) } });
  });

  it('includes the key when this tab holds it', async () => {
    const key = generateMeetingKey();
    storeKey(CODE, key);
    expect(await copyJoinLink('https://d.example', CODE)).toBe(true);
    expect(written[0]).toBe(`https://d.example/j/${CODE}#k=${key}`);
  });

  it('is the plain link when the tab has no key, and never invents one', async () => {
    await copyJoinLink('https://d.example', CODE);
    expect(written[0]).toBe(`https://d.example/j/${CODE}`);
  });
});

describe('the join field', () => {
  it('a pasted share link with a key remembers the key for that meeting and shows only the code', async () => {
    const key = generateMeetingKey();
    render(<HomeScreen {...props()} />);
    fireEvent.click(screen.getByTestId('open-join'));
    const input = document.querySelector<HTMLInputElement>('[data-testid=join-form] input[inputmode=numeric]')!;
    fireEvent.change(input, { target: { value: `https://davra.example/app?join=${CODE}#k=${key}` } });
    expect(input.value).toBe('300 1111 2222');
    expect(input.value).not.toContain(key);
    expect(loadStoredKey(CODE)).toBe(key);
  });

  it('a pasted link without a key stores nothing', () => {
    render(<HomeScreen {...props()} />);
    fireEvent.click(screen.getByTestId('open-join'));
    const input = document.querySelector<HTMLInputElement>('[data-testid=join-form] input[inputmode=numeric]')!;
    fireEvent.change(input, { target: { value: `https://davra.example/app?join=${CODE}` } });
    expect(loadStoredKey(CODE)).toBeNull();
  });
});
