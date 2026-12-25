// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dictionaries } from '../i18n';
import JoinOrg, { joinErrorKey, type JoinOrgDeps, type PostResult } from './JoinOrg';

const en = dictionaries.en;
const TOKEN = 'A'.repeat(43);
const GOOD = 'Kz7!mQ2#vLp9xRt4';

function setup(accept: PostResult = { status: 201, body: { email: 'new@acme.example' } }, peek: PostResult = { status: 200, body: { orgName: 'Acme', email: 'new@acme.example', expiresAt: '2030-01-01T00:00:00Z' } }) {
  const post = vi.fn(async (path: string) => (path.endsWith('peek') ? peek : accept));
  const signIn = vi.fn();
  const deps: JoinOrgDeps = { post, signIn, token: () => TOKEN };
  localStorage.setItem('lang', 'en');
  render(<JoinOrg deps={deps} />);
  return { post, signIn };
}
const ready = () => screen.findByTestId('jo-submit');
function fill(v: Partial<Record<'first' | 'last' | 'password', string>> = {}) {
  const x = { first: 'Ali', last: 'Valiyev', password: GOOD, ...v };
  fireEvent.change(screen.getByLabelText(new RegExp(`^${en.lnJoFirst}`)), { target: { value: x.first } });
  fireEvent.change(screen.getByLabelText(new RegExp(`^${en.lnJoLast}`)), { target: { value: x.last } });
  fireEvent.change(screen.getByLabelText(new RegExp(`^${en.lnSuPassword}`)), { target: { value: x.password } });
}
const submit = () => fireEvent.submit(screen.getByTestId('jo-submit').closest('form')!);

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('opening the link', () => {
  it('asks the server about the token from the link, never putting it in a URL, and shows the organization and the email', async () => {
    const { post } = setup();
    await ready();
    expect(post).toHaveBeenCalledWith('/v1/public/invitations/peek', { token: TOKEN });
    expect(screen.getByText(en.lnJoLead.replace('{org}', 'Acme'))).toBeTruthy();
    expect((screen.getByTestId('jo-email') as HTMLInputElement).value).toBe('new@acme.example');
  });

  it('says which documents the new account accepts, with links that keep the form open', async () => {
    setup();
    await ready();
    const links = [...screen.getByTestId('jo-terms').querySelectorAll('a')];
    expect(links.map((a) => [a.getAttribute('href'), a.target])).toEqual([['/terms', '_blank'], ['/privacy', '_blank']]);
  });

  it.each([404, 400])('a %s answer shows the "link is not valid" page and no form', async (status) => {
    setup({ status: 201, body: {} }, { status, body: { code: 'invalid_invite' } });
    expect(await screen.findByTestId('join-invalid')).toBeTruthy();
    expect(screen.queryByTestId('jo-submit')).toBeNull();
  });

  it('an unreachable server offers to check again instead of a form that cannot be sent', async () => {
    const { post } = setup({ status: 201, body: {} }, { status: 503, body: {} });
    fireEvent.click(await screen.findByTestId('jo-retry'));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(en.lnJoUnchecked)).toBeTruthy();
    expect(screen.queryByTestId('jo-submit')).toBeNull();
  });
});

describe('accepting', () => {
  it('posts the chosen name and password with the token, then starts sign-in with the email', async () => {
    const { post, signIn } = setup();
    await ready();
    fill();
    submit();
    await waitFor(() => expect(signIn).toHaveBeenCalledWith('new@acme.example'));
    expect(post).toHaveBeenLastCalledWith('/v1/public/invitations/accept', { token: TOKEN, firstName: 'Ali', lastName: 'Valiyev', password: GOOD });
  });

  it.each([
    ['a short password', { password: 'short-11-ch' }, en.lnSuPasswordRule],
    ['a simple password', { password: 'aaaaaaaaaaaa' }, en.lnSuPasswordWeak],
    ['the email as password', { password: 'new@acme.example' }, en.lnSuPasswordNotEmail],
    ['an empty first name', { first: ' ' }, en.lnJoErrFirst],
    ['an empty last name', { last: ' ' }, en.lnJoErrLast],
  ])('refuses %s without calling the server', async (_n, v, message) => {
    const { post } = setup();
    await ready();
    fill(v);
    submit();
    expect(screen.getByText(message)).toBeTruthy();
    expect(document.activeElement?.getAttribute('aria-invalid')).toBe('true'); // focus moves to the field with the error
    expect(post).toHaveBeenCalledTimes(1); // only the peek
  });

  it('a link that died meanwhile (404) turns into the invalid page', async () => {
    setup({ status: 404, body: { code: 'invalid_invite' } });
    await ready();
    fill();
    submit();
    expect(await screen.findByTestId('join-invalid')).toBeTruthy();
  });

  it.each([
    [409, 'email_taken', en.lnJoErrTaken],
    [409, 'seat_limit', en.lnJoErrSeat],
    [400, 'weak_password', en.lnSuPasswordWeak],
    [429, 'rate_limited', en.lnSuErrUnavailable],
    [500, undefined, en.lnSuErrUnavailable],
  ])('maps %s %s to its message and does not start sign-in', async (status, code, message) => {
    const { signIn } = setup({ status, body: { code } });
    await ready();
    fill();
    submit();
    expect(await screen.findByText(message)).toBeTruthy();
    expect(signIn).not.toHaveBeenCalled();
    expect((screen.getByTestId('jo-submit') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('joinErrorKey', () => {
  it('has a message for every answer the API can give', () => {
    expect(joinErrorKey(409, 'email_taken')).toBe('lnJoErrTaken');
    expect(joinErrorKey(409, 'seat_limit')).toBe('lnJoErrSeat');
    expect(joinErrorKey(400, 'weak_password')).toBe('lnSuPasswordWeak');
    expect(joinErrorKey(503, 'unavailable')).toBe('lnSuErrUnavailable');
  });
});

describe('an invited email that already has an account (decisions 88-90)', () => {
  const peekExisting: PostResult = { status: 200, body: { orgName: 'Acme', email: 'new@acme.example', expiresAt: '2030-01-01T00:00:00Z', existingAccount: true } };
  function setupExisting(user: { token: string; email: string } | null, answer: PostResult = { status: 201, body: { orgSlug: 'acme-team', orgName: 'Acme' } }) {
    const post = vi.fn(async (path: string, _b: unknown, _t?: string) => (path.endsWith('peek') ? peekExisting : answer));
    const signInHere = vi.fn();
    const accepted = vi.fn();
    const deps: JoinOrgDeps = { post, signIn: vi.fn(), token: () => TOKEN, user: async () => user, signInHere, accepted };
    localStorage.setItem('lang', 'en');
    render(<JoinOrg deps={deps} />);
    return { post, signInHere, accepted };
  }

  it('signed in as the invited email: no password form, Join and Decline; Join sends the account token and opens the organisation', async () => {
    const { post, accepted } = setupExisting({ token: 'acct-token', email: 'New@Acme.example' });
    await screen.findByTestId('join-existing');
    expect(screen.queryByTestId('jo-password')).toBeNull();
    fireEvent.click(screen.getByTestId('jo-accept'));
    await waitFor(() => expect(accepted).toHaveBeenCalledWith('acme-team'));
    expect(post).toHaveBeenLastCalledWith('/v1/me/invitations/accept', { token: TOKEN }, 'acct-token');
  });

  it('not signed in: one button that goes to the sign-in and comes back with the token', async () => {
    const { signInHere, post } = setupExisting(null);
    await screen.findByTestId('join-existing');
    expect(screen.queryByTestId('jo-accept')).toBeNull();
    fireEvent.click(screen.getByTestId('jo-signin'));
    expect(signInHere).toHaveBeenCalledWith(TOKEN);
    expect(post).toHaveBeenCalledTimes(1); // only the peek
  });

  it('signed in as ANOTHER email: says which email, offers sign-in again, no accept button', async () => {
    setupExisting({ token: 'other', email: 'someone@else.example' });
    await screen.findByTestId('join-existing');
    expect(screen.getByText(en.lnJoWrongEmail.replace('{email}', 'new@acme.example'))).toBeTruthy();
    expect(screen.queryByTestId('jo-accept')).toBeNull();
    expect(screen.getByTestId('jo-signin')).toBeTruthy();
  });

  it('signed in as another email: the button leaves that account and goes on with the invited one', async () => {
    localStorage.setItem('lang', 'en');
    const switchAccount = vi.fn();
    render(<JoinOrg deps={{ post: vi.fn(async () => peekExisting), signIn: vi.fn(), token: () => TOKEN, user: async () => ({ token: 'other', email: 'someone@else.example' }), signInHere: vi.fn(), switchAccount }} />);
    fireEvent.click(await screen.findByTestId('jo-signin'));
    expect(switchAccount).toHaveBeenCalledWith(TOKEN, 'new@acme.example');
  });

  it('Decline ends it with a message', async () => {
    const { post } = setupExisting({ token: 'acct-token', email: 'new@acme.example' }, { status: 200, body: { ok: true } });
    await screen.findByTestId('join-existing');
    fireEvent.click(screen.getByTestId('jo-decline'));
    expect(post).not.toHaveBeenCalledWith('/v1/me/invitations/decline', expect.anything(), expect.anything()); // asks first
    fireEvent.click(await screen.findByTestId('jo-decline-confirm'));
    expect(await screen.findByTestId('join-declined')).toBeTruthy();
    expect(post).toHaveBeenLastCalledWith('/v1/me/invitations/decline', { token: TOKEN }, 'acct-token');
  });

  it.each([
    [403, 'email_not_verified', en.lnJoNotVerified],
    [409, 'seat_limit', en.lnJoErrSeat],
    [500, undefined, en.lnSuErrUnavailable],
  ])('maps %s %s to its message and stays on the page', async (status, code, message) => {
    const { accepted } = setupExisting({ token: 't', email: 'new@acme.example' }, { status, body: { code } });
    await screen.findByTestId('join-existing');
    fireEvent.click(screen.getByTestId('jo-accept'));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(accepted).not.toHaveBeenCalled();
  });

  it('a link that died meanwhile (404) turns into the invalid page', async () => {
    setupExisting({ token: 't', email: 'new@acme.example' }, { status: 404, body: { code: 'invalid_invite' } });
    await screen.findByTestId('join-existing');
    fireEvent.click(screen.getByTestId('jo-accept'));
    expect(await screen.findByTestId('join-invalid')).toBeTruthy();
  });
});

describe('an invited email with no account yet', () => {
  const fresh: PostResult = { status: 200, body: { orgName: 'Acme', email: 'new@acme.example', expiresAt: '2030-01-01T00:00:00Z', existingAccount: false } };
  function setupFresh(user: { token: string; email: string } | null) {
    const post = vi.fn(async (path: string) => (path.endsWith('peek') ? fresh : { status: 201, body: { orgSlug: 'acme-team' } }));
    const signInHere = vi.fn();
    const accepted = vi.fn();
    localStorage.setItem('lang', 'en');
    render(<JoinOrg deps={{ post, signIn: vi.fn(), token: () => TOKEN, user: async () => user, signInHere, accepted }} />);
    return { post, signInHere, accepted };
  }

  it('shows the account form with an "Already have an account? Sign in" link that goes to the sign-in and comes back', async () => {
    const { signInHere } = setupFresh(null);
    await ready();
    fireEvent.click(screen.getByTestId('jo-have-account'));
    expect(signInHere).toHaveBeenCalledWith(TOKEN);
  });

  it('a signed-in person (a new Google account without an organisation) answers the invitation instead of filling in a password', async () => {
    const { accepted, post } = setupFresh({ token: 'google-token', email: 'new@acme.example' });
    await screen.findByTestId('join-existing');
    expect(screen.queryByTestId('jo-password')).toBeNull();
    fireEvent.click(screen.getByTestId('jo-accept'));
    await waitFor(() => expect(accepted).toHaveBeenCalledWith('acme-team'));
    expect(post).toHaveBeenLastCalledWith('/v1/me/invitations/accept', { token: TOKEN }, 'google-token');
  });
});
