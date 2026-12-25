// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { idealDevice } from '../call/device-choice';
import { PreJoin, SKIP_PREJOIN_KEY, readSkipPreJoin } from './PreJoin';

function track(kind: 'audio' | 'video', settings: { deviceId?: string; facingMode?: string } = {}) {
  return { kind, enabled: true, stop: vi.fn(), getSettings: () => settings } as unknown as MediaStreamTrack & { stop: ReturnType<typeof vi.fn> };
}
function stream(tracks: MediaStreamTrack[]) {
  return { getTracks: () => tracks, getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'), getVideoTracks: () => tracks.filter((t) => t.kind === 'video') } as unknown as MediaStream;
}
let gum: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  gum = vi.fn();
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: gum }, configurable: true });
  vi.stubGlobal('MediaStream', class { constructor(public t: MediaStreamTrack[]) {} getTracks() { return this.t; } getAudioTracks() { return this.t.filter((x) => x.kind === 'audio'); } getVideoTracks() { return this.t.filter((x) => x.kind === 'video'); } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const props = () => ({ lang: 'en' as const, title: 'Weekly sync', onJoin: vi.fn(), onCancel: vi.fn() });

describe('PreJoin', () => {
  it('shows the meeting, starts with both on, and hands the choice to the call', async () => {
    const a = track('audio');
    const v = track('video');
    gum.mockResolvedValue(stream([a, v]));
    const p = props();
    render(<PreJoin {...p} />);
    expect(screen.getByText('Weekly sync')).toBeTruthy();
    await waitFor(() => expect((screen.getByTestId('prejoin-mic') as HTMLInputElement).disabled).toBe(false));
    await userEvent.click(screen.getByTestId('prejoin-join'));
    expect(p.onJoin).toHaveBeenCalledWith({ mic: true, cam: true });
    expect(a.stop).toHaveBeenCalled(); // the devices are released before the call opens its own
    expect(v.stop).toHaveBeenCalled();
  });

  it('turning the microphone or camera off is what the call receives', async () => {
    gum.mockResolvedValue(stream([track('audio'), track('video')]));
    const p = props();
    render(<PreJoin {...p} />);
    await waitFor(() => expect((screen.getByTestId('prejoin-mic') as HTMLInputElement).disabled).toBe(false));
    await userEvent.click(screen.getByTestId('prejoin-mic'));
    await userEvent.click(screen.getByTestId('prejoin-cam'));
    await userEvent.click(screen.getByTestId('prejoin-join'));
    expect(p.onJoin).toHaveBeenCalledWith({ mic: false, cam: false });
  });

  it('remembers what the person switched off for the next visit (decision 42), and starts with both on the first time', async () => {
    gum.mockResolvedValue(stream([track('audio'), track('video')]));
    render(<PreJoin {...props()} />);
    await waitFor(() => expect((screen.getByTestId('prejoin-cam') as HTMLInputElement).disabled).toBe(false));
    expect((screen.getByTestId('prejoin-cam') as HTMLInputElement).checked).toBe(true);
    await userEvent.click(screen.getByTestId('prejoin-cam'));
    cleanup();
    const p2 = props();
    render(<PreJoin {...p2} />);
    await waitFor(() => expect((screen.getByTestId('prejoin-mic') as HTMLInputElement).disabled).toBe(false));
    expect((screen.getByTestId('prejoin-cam') as HTMLInputElement).checked).toBe(false);
    expect((screen.getByTestId('prejoin-mic') as HTMLInputElement).checked).toBe(true);
    await userEvent.click(screen.getByTestId('prejoin-join'));
    expect(p2.onJoin).toHaveBeenCalledWith({ mic: true, cam: false });
  });

  it('a refused camera is not remembered as the person choice, and the device check never stores one', async () => {
    gum.mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    render(<PreJoin {...props()} />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(localStorage.getItem('preJoinMedia')).toBeNull();
    cleanup();
    gum.mockResolvedValue(stream([track('audio'), track('video')]));
    render(<PreJoin {...props()} mode="test" />);
    await waitFor(() => expect((screen.getByTestId('prejoin-cam') as HTMLInputElement).disabled).toBe(false));
    await userEvent.click(screen.getByTestId('prejoin-cam'));
    expect(localStorage.getItem('preJoinMedia')).toBeNull();
  });

  it('mirrors the front camera by default, never the back camera, and remembers the switch (decision 43)', async () => {
    gum.mockResolvedValue(stream([track('audio'), track('video', { deviceId: 'front', facingMode: 'user' })]));
    render(<PreJoin {...props()} />);
    await waitFor(() => expect((screen.getByTestId('prejoin-mirror') as HTMLInputElement).disabled).toBe(false));
    expect(screen.getByTestId('prejoin-video').hasAttribute('data-mirror')).toBe(true);
    await userEvent.click(screen.getByTestId('prejoin-mirror'));
    expect(screen.getByTestId('prejoin-video').hasAttribute('data-mirror')).toBe(false);
    expect(localStorage.getItem('davra.mirror')).toBe('0');
    cleanup();
    localStorage.setItem('davra.mirror', '1');
    gum.mockResolvedValue(stream([track('audio'), track('video', { deviceId: 'back', facingMode: 'environment' })]));
    render(<PreJoin {...props()} />);
    await waitFor(() => expect((screen.getByTestId('prejoin-mirror') as HTMLInputElement).disabled).toBe(true));
    expect(screen.getByTestId('prejoin-video').hasAttribute('data-mirror')).toBe(false);
  });

  it('Flip camera: only with two cameras; the old camera is released before the new one is requested; a failure reopens the old one', async () => {
    const enumerate = vi.fn(async () => [
      { kind: 'videoinput', deviceId: 'front' },
      { kind: 'videoinput', deviceId: 'back' },
    ]);
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: gum, enumerateDevices: enumerate }, configurable: true });
    const frontVideo = track('video', { deviceId: 'front', facingMode: 'user' });
    gum.mockResolvedValueOnce(stream([track('audio'), frontVideo]));
    render(<PreJoin {...props()} />);
    const flip = await screen.findByTestId('prejoin-flip');
    const order: string[] = [];
    frontVideo.stop.mockImplementation(() => order.push('stop-old'));
    gum.mockImplementationOnce(async () => {
      order.push('request-new');
      return stream([track('video', { deviceId: 'back', facingMode: 'environment' })]);
    });
    await userEvent.click(flip);
    await waitFor(() => expect(screen.getByTestId('prejoin-video').hasAttribute('data-mirror')).toBe(false));
    expect(order).toEqual(['stop-old', 'request-new']);
    expect((gum.mock.calls.at(-1)![0] as { video: { deviceId: { exact: string } } }).video.deviceId.exact).toBe('back');
    // The next flip fails: the previous (back) camera is reopened and the picture stays.
    gum.mockRejectedValueOnce(new DOMException('busy', 'NotReadableError'));
    gum.mockResolvedValueOnce(stream([track('video', { deviceId: 'back', facingMode: 'environment' })]));
    await userEvent.click(screen.getByTestId('prejoin-flip'));
    await waitFor(() => expect(gum.mock.calls.length).toBe(4));
    expect((gum.mock.calls.at(-1)![0] as { video: { deviceId: { exact: string } } }).video.deviceId.exact).toBe('back');
    expect((screen.getByTestId('prejoin-cam') as HTMLInputElement).disabled).toBe(false);
  });

  it('no Flip camera with a single camera', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: gum, enumerateDevices: async () => [{ kind: 'videoinput', deviceId: 'only' }] }, configurable: true });
    gum.mockResolvedValue(stream([track('audio'), track('video', { deviceId: 'only' })]));
    render(<PreJoin {...props()} />);
    await waitFor(() => expect((screen.getByTestId('prejoin-cam') as HTMLInputElement).disabled).toBe(false));
    expect(screen.queryByTestId('prejoin-flip')).toBeNull();
  });

  it('while the devices are opening the switches show the choice (not a false "off") and cannot be pressed (decision 45)', async () => {
    let release: (s: MediaStream) => void = () => undefined;
    gum.mockReturnValue(new Promise<MediaStream>((r) => (release = r)));
    render(<PreJoin {...props()} />);
    expect(screen.getByRole('status').textContent).toBe('Starting the camera…');
    expect((screen.getByTestId('prejoin-cam') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByTestId('prejoin-cam') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByTestId('prejoin-mic') as HTMLInputElement).disabled).toBe(true);
    release(stream([track('audio'), track('video')]));
    await waitFor(() => expect((screen.getByTestId('prejoin-cam') as HTMLInputElement).disabled).toBe(false));
    expect(screen.queryByText('Starting the camera…')).toBeNull();
  });

  it('Join pressed before the devices answered hands over what the switches show', async () => {
    gum.mockReturnValue(new Promise<MediaStream>(() => undefined));
    const p = props();
    render(<PreJoin {...p} />);
    await userEvent.click(screen.getByTestId('prejoin-join'));
    expect(p.onJoin).toHaveBeenCalledWith({ mic: true, cam: true });
  });

  it('the camera chosen with Flip is remembered for the call and asked for (never forced) next time', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: gum, enumerateDevices: async () => ['front', 'back'].map((deviceId) => ({ kind: 'videoinput', deviceId })) }, configurable: true });
    gum.mockResolvedValueOnce(stream([track('audio'), track('video', { deviceId: 'front' })]));
    render(<PreJoin {...props()} />);
    const flip = await screen.findByTestId('prejoin-flip');
    expect(gum).toHaveBeenCalledWith({ video: true, audio: true });
    gum.mockResolvedValue(stream([track('video', { deviceId: 'back' })]));
    await userEvent.click(flip);
    await waitFor(() => expect(idealDevice('videoinput')).toEqual({ deviceId: { ideal: 'back' } }));
    cleanup();
    render(<PreJoin {...props()} />);
    await waitFor(() => expect(gum).toHaveBeenLastCalledWith({ video: { deviceId: { ideal: 'back' } }, audio: true }));
  });

  it('without permission it explains why, starts with both off and still lets the person join', async () => {
    gum.mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    const p = props();
    render(<PreJoin {...p} />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect((screen.getByTestId('prejoin-mic') as HTMLInputElement).disabled).toBe(true);
    await userEvent.click(screen.getByTestId('prejoin-join'));
    expect(p.onJoin).toHaveBeenCalledWith({ mic: false, cam: false });
  });

  it('a missing microphone does not hide the camera', async () => {
    gum.mockImplementation(async (c: { video?: boolean; audio?: boolean }) => {
      if (c.audio && c.video) throw new Error('no mic');
      if (c.video) return stream([track('video')]);
      throw new Error('no mic');
    });
    const p = props();
    render(<PreJoin {...p} />);
    await waitFor(() => expect((screen.getByTestId('prejoin-cam') as HTMLInputElement).disabled).toBe(false));
    expect((screen.getByTestId('prejoin-mic') as HTMLInputElement).disabled).toBe(true);
    await userEvent.click(screen.getByTestId('prejoin-join'));
    expect(p.onJoin).toHaveBeenCalledWith({ mic: false, cam: true });
  });

  it('releases the devices when the person cancels or leaves the screen', async () => {
    const a = track('audio');
    gum.mockResolvedValue(stream([a]));
    const p = props();
    const { unmount } = render(<PreJoin {...p} />);
    await waitFor(() => expect((screen.getByTestId('prejoin-mic') as HTMLInputElement).disabled).toBe(false));
    await userEvent.click(screen.getByTestId('prejoin-cancel'));
    expect(p.onCancel).toHaveBeenCalled();
    unmount();
    expect(a.stop).toHaveBeenCalled();
  });

  it('remembers "do not show this next time" only when ticked at joining', async () => {
    gum.mockResolvedValue(stream([track('audio')]));
    render(<PreJoin {...props()} />);
    await waitFor(() => expect((screen.getByTestId('prejoin-mic') as HTMLInputElement).disabled).toBe(false));
    expect(readSkipPreJoin()).toBe(false);
    await userEvent.click(screen.getByTestId('prejoin-join'));
    expect(localStorage.getItem(SKIP_PREJOIN_KEY)).toBeNull();
    cleanup();
    render(<PreJoin {...props()} />);
    await waitFor(() => expect((screen.getByTestId('prejoin-mic') as HTMLInputElement).disabled).toBe(false));
    await userEvent.click(screen.getByTestId('prejoin-skip'));
    await userEvent.click(screen.getByTestId('prejoin-join'));
    expect(readSkipPreJoin()).toBe(true);
  });

  it('keeps the layout class off the checkbox itself (it stretched the box across the screen)', async () => {
    gum.mockResolvedValue(stream([track('audio')]));
    render(<PreJoin {...props()} />);
    const box = screen.getByTestId('prejoin-skip');
    expect(box.classList.contains('pj__skip')).toBe(false);
    expect(box.closest('.pj__skip')).toBeTruthy();
    await waitFor(() => expect((screen.getByTestId('prejoin-mic') as HTMLInputElement).disabled).toBe(false));
  });

  it('a device that opens after the person already left the screen is stopped at once', async () => {
    const a = track('audio');
    let resolve: (s: MediaStream) => void = () => undefined;
    gum.mockReturnValue(new Promise<MediaStream>((r) => (resolve = r)));
    const { unmount } = render(<PreJoin {...props()} />);
    unmount();
    resolve(stream([a]));
    await waitFor(() => expect(a.stop).toHaveBeenCalled());
  });
});
