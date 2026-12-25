// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { guardLeaving, navigate } from './nav';

let off = () => undefined as void;
afterEach(() => off());
const popped = () => new Promise<void>((r) => setTimeout(r, 50));

it('Back asks before unsaved changes are left: the address stays, and "leave" really goes back', async () => {
  history.replaceState({}, '', '/meetings');
  navigate('/admin/settings/security');
  const drawn = vi.fn();
  window.addEventListener('popstate', drawn);
  let go: (() => void) | null = null;
  off = guardLeaving((g) => {
    go = g;
    return true;
  });
  history.back();
  await popped();
  expect(location.pathname).toBe('/admin/settings/security');
  expect(drawn).not.toHaveBeenCalled(); // the other page was never drawn
  go!();
  await popped();
  expect(location.pathname).toBe('/meetings');
  expect(drawn).toHaveBeenCalledTimes(1);
  window.removeEventListener('popstate', drawn);
});

it('Back is free again once the changes are saved', async () => {
  history.replaceState({}, '', '/meetings');
  navigate('/admin/settings/security');
  const ask = vi.fn(() => true);
  guardLeaving(ask)();
  history.back();
  await popped();
  expect(ask).not.toHaveBeenCalled();
  expect(location.pathname).toBe('/meetings');
});
