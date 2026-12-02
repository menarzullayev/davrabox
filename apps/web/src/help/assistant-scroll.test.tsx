// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AssistantLauncher } from './AssistantLauncher';

const scrollTo = (y: number) => {
  Object.defineProperty(window, 'scrollY', { value: y, configurable: true });
  act(() => {
    window.dispatchEvent(new Event('scroll'));
  });
};
const away = () => screen.getByTestId('assistant-open').hasAttribute('data-away');
afterEach(() => {
  cleanup();
  scrollTo(0);
});

describe('the assistant button steps aside while scrolling down (decision 37)', () => {
  it('stays near the top, hides on scrolling down, returns on scrolling up', () => {
    render(<AssistantLauncher lang="en" page="landing" />);
    expect(away()).toBe(false);
    scrollTo(60);
    expect(away()).toBe(false); // too close to the top to bother
    scrollTo(400);
    expect(away()).toBe(true);
    scrollTo(300);
    expect(away()).toBe(false);
    scrollTo(0);
    expect(away()).toBe(false);
  });
  it('ignores jitter smaller than a step', () => {
    render(<AssistantLauncher lang="en" page="landing" />);
    scrollTo(400);
    expect(away()).toBe(true);
    scrollTo(396);
    expect(away()).toBe(true);
  });
});
