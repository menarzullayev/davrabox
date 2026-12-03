// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Participant } from 'livekit-client';
import { LiveMedia } from './LiveMedia';

const participant = (facing: string | undefined, muted = false) =>
  ({
    getTrackPublication: () => ({ isMuted: muted, track: { attach: vi.fn(), detach: vi.fn(), mediaStreamTrack: { getSettings: () => ({ facingMode: facing }) } } }),
  }) as unknown as Participant;

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('your own camera in the call (decision 49)', () => {
  it('is mirrored for the front camera by default and follows the saved switch', () => {
    const { container, rerender } = render(<LiveMedia p={participant('user')} kind="camera" local />);
    expect(container.querySelector('video')!.hasAttribute('data-mirror')).toBe(true);
    localStorage.setItem('davra.mirror', '0');
    rerender(<LiveMedia p={participant('user')} kind="camera" local />);
    expect(container.querySelector('video')!.hasAttribute('data-mirror')).toBe(false);
  });
  it('is never mirrored for the back camera, a remote participant or a screen share', () => {
    expect(render(<LiveMedia p={participant('environment')} kind="camera" local />).container.querySelector('video')!.hasAttribute('data-mirror')).toBe(false);
    cleanup();
    expect(render(<LiveMedia p={participant('user')} kind="camera" local={false} />).container.querySelector('video')!.hasAttribute('data-mirror')).toBe(false);
    cleanup();
    expect(render(<LiveMedia p={participant('user')} kind="share" local />).container.querySelector('video')!.hasAttribute('data-mirror')).toBe(false);
  });
});
