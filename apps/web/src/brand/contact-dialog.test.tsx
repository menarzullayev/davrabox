// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ContactDialog } from './ContactDialog';
import { CONTACT_EMAIL } from './contact';

afterEach(cleanup);
describe('contact dialog', () => {
  it('opens for our mail links instead of the mail program, with the subject kept', async () => {
    render(<><a href={`mailto:${CONTACT_EMAIL}?subject=SamMeet%20plan`}>Write</a><ContactDialog lang="en" /></>);
    expect(screen.queryByTestId('contact-dialog')).toBeNull();
    expect(fireEvent.click(screen.getByText('Write'))).toBe(false); // the browser does not follow the link
    expect((await screen.findByTestId('contact-dialog')).textContent).toContain(CONTACT_EMAIL);
    expect(screen.getByTestId('contact-gmail').getAttribute('href')).toContain('su=SamMeet%20plan');
  });
  it('leaves other links and its own "mail program" link alone', () => {
    render(<><a href="mailto:someone@example.com">Other</a><a href={`mailto:${CONTACT_EMAIL}`} data-mail-app="">App</a><ContactDialog lang="en" /></>);
    expect(fireEvent.click(screen.getByText('Other'))).toBe(true);
    expect(fireEvent.click(screen.getByText('App'))).toBe(true);
    expect(screen.queryByTestId('contact-dialog')).toBeNull();
  });
});
