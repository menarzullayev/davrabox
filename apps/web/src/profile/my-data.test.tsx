// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiError } from '../api';
import { profileEn as en } from './i18n-profile.en';
import { ToastProvider } from '../ui';
import { MyDataCard } from './MyDataCard';

afterEach(cleanup);

function setup(eraseMe = vi.fn(async (_: string) => undefined)) {
  const onErased = vi.fn();
  render(
    <ToastProvider dismissLabel="Close" regionLabel="Notices">
      <MyDataCard lang="en" api={{ exportMe: vi.fn(async () => new Blob(['{}'])), eraseMe }} account="dilnoza@example.test" onErased={onErased} />
    </ToastProvider>,
  );
  fireEvent.click(screen.getByTestId('pf-data-erase'));
  return { eraseMe, onErased };
}
const type = (value: string) => fireEvent.change(screen.getByTestId('pf-erase-type'), { target: { value } });

it('the account is erased only after its email is typed', async () => {
  const { eraseMe, onErased } = setup();
  const go = screen.getByTestId<HTMLButtonElement>('pf-data-erase-confirm');
  type('someone@else.test');
  expect(go.disabled).toBe(true);
  type('Dilnoza@example.test');
  expect(go.disabled).toBe(false);
  fireEvent.submit(document.getElementById('pf-erase-form')!);
  await waitFor(() => expect(onErased).toHaveBeenCalled());
  expect(eraseMe).toHaveBeenCalledWith('Dilnoza@example.test');
});

it('an owner is told why the account stays', async () => {
  const { onErased } = setup(vi.fn(async () => Promise.reject(new ApiError(409, 'owner'))));
  type('dilnoza@example.test');
  fireEvent.submit(document.getElementById('pf-erase-form')!);
  expect(await screen.findByText(en.pfEraseBlocked)).toBeTruthy();
  expect(onErased).not.toHaveBeenCalled();
});
