// @vitest-environment jsdom
import { beforeEach, expect, it } from 'vitest';
import { keepInvite, takeInvite } from './pending-invite';

const INVITE = 'a_b-'.repeat(4);

beforeEach(() => sessionStorage.clear());

it('gives the kept invitation back once', () => {
  keepInvite({ token: INVITE, switchTo: 'a@b.uz' });
  expect(takeInvite()).toEqual({ token: INVITE, switchTo: 'a@b.uz' });
  expect(takeInvite()).toBeNull();
});

it('ignores anything that is not an invitation', () => {
  for (const raw of ['', 'abc', '{"token":"a/../b?x=1"}', '{"token":5}', '[]']) {
    sessionStorage.setItem('pendingInvite', raw);
    expect(takeInvite()).toBeNull();
  }
});
