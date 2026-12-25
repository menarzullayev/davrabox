// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { openLinksHere } from './page-links';

it('a page without the application opens a link of this site in its place, and nothing else', () => {
  const go = vi.fn();
  openLinksHere(window, go);
  const send = (url: unknown) => window.dispatchEvent(new CustomEvent('sammeet:join', { detail: { url } }));
  send(`${location.origin}/j/12345678901#k=abc`);
  expect(go).toHaveBeenCalledWith(`${location.origin}/j/12345678901#k=abc`);
  send('https://example.test/j/12345678901');
  send(undefined);
  expect(go).toHaveBeenCalledTimes(1);
});
