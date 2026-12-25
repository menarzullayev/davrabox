// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContactDialog } from '../brand/ContactDialog';
import OrgRequestWindow from './OrgRequestWindow';
import { ORG_REQUEST_TEXT } from './org-request-text';
import { Pricing } from './sections/More';

afterEach(cleanup);
const en = ORG_REQUEST_TEXT.en;
const type = (id: string, value: string) => fireEvent.change(screen.getByTestId(id), { target: { value } });
const fill = () => {
  type('or-org', ' Namuna MChJ ');
  type('or-name', 'Dilnoza');
  type('or-contact', '+998 90 123-45-67');
  type('or-employees', '40');
};
const setup = (status: number) => {
  const post = vi.fn(async (path: string, _body?: unknown) => (path.endsWith('challenge') ? { status: 200, body: {} } : { status, body: {} }));
  render(<OrgRequestWindow lang="en" plan="business" subject="S" onClose={() => undefined} deps={{ post, solve: async () => 'solved' }} />);
  return post;
};

describe('organisation request form', () => {
  it('the Business button of the pricing opens the form; its email link opens the address window', async () => {
    render(<><Pricing lang="en" /><ContactDialog lang="en" /></>);
    fireEvent.click(screen.getAllByRole('link', { name: 'Contact us' })[0]!);
    expect(await screen.findByTestId('org-request')).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: en.mail }));
    expect(await screen.findByTestId('contact-dialog')).toBeTruthy();
    expect(screen.queryByTestId('org-request')).toBeNull();
  });
  it('names every missing field and sends nothing', () => {
    const post = setup(201);
    fireEvent.click(screen.getByTestId('or-send'));
    for (const k of ['errOrg', 'errName', 'errContact', 'errEmployees'] as const) expect(screen.getByText(en[k])).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
  });
  it('sends what was typed and says so', async () => {
    const post = setup(201);
    fill();
    fireEvent.click(screen.getByTestId('or-send'));
    expect(await screen.findByTestId('or-done')).toBeTruthy();
    expect(post).toHaveBeenLastCalledWith('/v1/public/org-request', { orgName: 'Namuna MChJ', name: 'Dilnoza', contact: '+998 90 123-45-67', employees: 40, plan: 'business', altcha: 'solved' });
  });
  it.each([[429, en.errRate], [503, en.errSend]])('a refusal (%s) keeps the form filled', async (status, text) => {
    setup(status);
    fill();
    fireEvent.click(screen.getByTestId('or-send'));
    await waitFor(() => expect(screen.getByText(text)).toBeTruthy());
    expect((screen.getByTestId('or-name') as HTMLInputElement).value).toBe('Dilnoza');
  });
});
