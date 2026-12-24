// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RecordingEngine, type SourceSnapshot, type Sources } from './engine';
import { REC_TOPIC, currentRecorders, decodeRec, encodeRec, legacyServerRecording, parseMetaRecorders } from './protocol';
import {
  MIME_CANDIDATES,
  QUALITY_TIERS,
  bytesPerHour,
  fitContain,
  fitCover,
  formatBytes,
  formatElapsed,
  frameLayout,
  isLive,
  pickFormat,
  pickQuality,
  planScene,
  recNext,
  recordingFileName,
  type RecEvent,
  type RecState,
} from './pure';
import { FileSink, MemorySink, isDiskFull, openSink } from './sink';
import { FakeAudioContext, FakeRecorder, FakeTrack, stubMedia } from './test-stubs';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('format choice', () => {
  it('prefers MP4 (H.264/AAC) where the browser records it, then WebM VP9, then VP8', () => {
    expect(pickFormat(() => true)).toEqual({ mime: 'video/mp4;codecs=avc1,mp4a', ext: 'mp4' });
    expect(pickFormat((m) => m.startsWith('video/webm'))).toEqual({ mime: 'video/webm;codecs=vp9,opus', ext: 'webm' });
    expect(pickFormat((m) => m === 'video/webm;codecs=vp8,opus')).toEqual({ mime: 'video/webm;codecs=vp8,opus', ext: 'webm' });
    expect(pickFormat((m) => m === 'video/mp4')).toEqual({ mime: 'video/mp4', ext: 'mp4' });
  });

  it('no MediaRecorder, nothing supported, or a throwing probe: null (the button is hidden)', () => {
    expect(pickFormat(null)).toBeNull();
    expect(pickFormat(() => false)).toBeNull();
    expect(pickFormat(() => {
      throw new Error('x');
    })).toBeNull();
    expect(MIME_CANDIDATES[0]).toBe('video/mp4;codecs=avc1,mp4a');
  });
});

describe('file name', () => {
  const at = new Date(2026, 11, 15, 9, 5);
  it('is "SamMeet <title> <YYYY-MM-DD HH-mm>.<ext>" in local time', () => {
    expect(recordingFileName('Weekly sync', at, 'mp4')).toBe('SamMeet Weekly sync 2026-12-15 09-05.mp4');
    expect(recordingFileName('Haftalik yig‘ilish', at, 'webm')).toBe('SamMeet Haftalik yig‘ilish 2026-12-15 09-05.webm');
  });

  it('drops characters no file system accepts, collapses spaces, trims dots and long titles', () => {
    expect(recordingFileName('a/b\\c:d*e?"f"<g>|h\u0007', at, 'mp4')).toBe('SamMeet a b c d e f g h 2026-12-15 09-05.mp4');
    expect(recordingFileName('  ..Plan..  ', at, 'mp4')).toBe('SamMeet Plan 2026-12-15 09-05.mp4');
    expect(recordingFileName('', at, 'mp4')).toBe('SamMeet 2026-12-15 09-05.mp4');
    expect(recordingFileName('x'.repeat(300), at, 'mp4').length).toBeLessThan(120);
  });
});

describe('picture layout', () => {
  it('without a strip the featured picture fills the frame', () => {
    expect(frameLayout(1280, 720, 0)).toEqual({ main: { x: 0, y: 0, w: 1280, h: 720 }, strip: [] });
  });

  it('a strip of 16:9 tiles is centred along the bottom, the main picture above it, nothing overlaps', () => {
    const l = frameLayout(1280, 720, 3);
    expect(l.strip).toHaveLength(3);
    for (const r of l.strip) {
      expect(Math.abs(r.w / r.h - 16 / 9)).toBeLessThan(0.02);
      expect(r.y).toBeGreaterThanOrEqual(l.main.y + l.main.h);
      expect(r.y + r.h).toBeLessThanOrEqual(720);
    }
    const left = l.strip[0]!.x;
    const right = 1280 - (l.strip[2]!.x + l.strip[2]!.w);
    expect(Math.abs(left - right)).toBeLessThanOrEqual(1);
    for (let i = 1; i < 3; i++) expect(l.strip[i]!.x).toBeGreaterThan(l.strip[i - 1]!.x + l.strip[i - 1]!.w);
  });

  it('many tiles shrink to fit the width', () => {
    const l = frameLayout(1280, 720, 8);
    const last = l.strip[7]!;
    expect(l.strip[0]!.x).toBeGreaterThanOrEqual(0);
    expect(last.x + last.w).toBeLessThanOrEqual(1280);
  });

  it('contain letterboxes the whole picture; cover fills the box and crops around the centre', () => {
    expect(fitContain(1920, 1080, { x: 0, y: 0, w: 1000, h: 1000 })).toMatchObject({ dx: 0, dw: 1000, dh: 563, dy: 219 });
    expect(fitContain(0, 0, { x: 5, y: 5, w: 10, h: 10 }).dw).toBe(0);
    const c = fitCover(640, 480, { x: 10, y: 20, w: 160, h: 90 });
    expect(c).toMatchObject({ dx: 10, dy: 20, dw: 160, dh: 90, sx: 0, sw: 640 });
    expect(c.sh).toBeCloseTo(360);
    expect(c.sy).toBeCloseTo(60);
  });

  it('a shared screen is the main picture with every camera in the strip; otherwise the featured person is large', () => {
    expect(planScene(['a', 'b', 'c'], { sharerId: 'b', featuredId: 'c' })).toEqual({ shareOf: 'b', mainOf: null, strip: ['a', 'b', 'c'], more: 0 });
    expect(planScene(['a', 'b', 'c'], { featuredId: 'c' })).toEqual({ shareOf: null, mainOf: 'c', strip: ['a', 'b'], more: 0 });
    expect(planScene(['a', 'b'], { featuredId: 'gone' })).toEqual({ shareOf: null, mainOf: 'a', strip: ['b'], more: 0 });
    expect(planScene(['a', 'b'], { sharerId: 'gone' }).shareOf).toBeNull();
    expect(planScene([], {})).toEqual({ shareOf: null, mainOf: null, strip: [], more: 0 });
    const big = planScene(Array.from({ length: 12 }, (_, i) => `p${i}`), { featuredId: 'p0', maxStrip: 8 });
    expect(big.strip).toHaveLength(8);
    expect(big.more).toBe(3);
  });
});

describe('quality', () => {
  it('1080p on a strong computer, 720p by default, 480p on a weak one or a phone; steps down on demand', () => {
    expect(pickQuality({ cores: 12, memoryGb: 16 }).height).toBe(1080);
    expect(pickQuality({}).height).toBe(720);
    expect(pickQuality({ cores: 12, memoryGb: 16, mobile: true }).height).toBe(480);
    expect(pickQuality({ cores: 2 }).height).toBe(480);
    expect(pickQuality({ cores: 12, memoryGb: 16 }, 1).height).toBe(720);
    expect(pickQuality({}, 9)).toBe(QUALITY_TIERS[QUALITY_TIERS.length - 1]);
    for (const q of QUALITY_TIERS) expect(q.fps).toBeGreaterThanOrEqual(24);
  });
});

describe('state machine', () => {
  const run = (evs: RecEvent[], from: RecState = 'idle') => evs.reduce(recNext, from);
  it('goes idle → starting → recording ⇄ paused → stopping → idle', () => {
    expect(run(['start'])).toBe('starting');
    expect(run(['start', 'started'])).toBe('recording');
    expect(run(['start', 'started', 'pause'])).toBe('paused');
    expect(run(['start', 'started', 'pause', 'resume'])).toBe('recording');
    expect(run(['start', 'started', 'pause', 'stop'])).toBe('stopping');
    expect(run(['start', 'started', 'stop', 'stopped'])).toBe('idle');
  });

  it('ignores events that do not apply, and a failed start goes back to idle', () => {
    expect(run(['pause'])).toBe('idle');
    expect(run(['start', 'start'])).toBe('starting');
    expect(run(['start', 'fail'])).toBe('idle');
    expect(run(['start', 'started', 'resume'])).toBe('recording');
    expect(run(['start', 'started', 'stop', 'stop', 'pause'])).toBe('stopping');
    expect(run(['start', 'started', 'fail'])).toBe('stopping');
    expect(isLive('recording') && isLive('paused') && !isLive('stopping') && !isLive('idle')).toBe(true);
  });
});

describe('numbers on screen', () => {
  it('elapsed time and sizes', () => {
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(65_400)).toBe('1:05');
    expect(formatElapsed(3_725_000)).toBe('1:02:05');
    expect(formatBytes(1500)).toBe('1 KB');
    expect(formatBytes(12.4 * 1024 ** 2)).toBe('12.4 MB');
    expect(formatBytes(1.25 * 1024 ** 3)).toBe('1.25 GB');
  });

  it('the size per hour comes from the bitrates first, then from what was really written', () => {
    const q = { videoBps: 2_500_000, audioBps: 128_000 };
    expect(bytesPerHour(0, 1000, q)).toBe(Math.round((2_628_000 / 8) * 3600));
    expect(bytesPerHour(10 * 1024 ** 2, 60_000, q)).toBe(Math.round(((10 * 1024 ** 2) / 60_000) * 3_600_000));
  });
});

describe('who is recording (protocol)', () => {
  it('data-channel messages are tiny, strict and round-trip', () => {
    expect(REC_TOPIC).toBe('rec');
    for (const s of ['on', 'paused', 'off'] as const) expect(decodeRec(encodeRec(s))).toBe(s);
    const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
    expect(decodeRec(enc({ t: 'rec', s: 'maybe' }))).toBeNull();
    expect(decodeRec(enc({ t: 'chat', s: 'on' }))).toBeNull();
    expect(decodeRec(new TextEncoder().encode('not json'))).toBeNull();
    expect(decodeRec(new Uint8Array(0))).toBeNull();
    expect(decodeRec(new Uint8Array(1000))).toBeNull();
  });

  it('reads the server-written map strictly and tells an old server recording apart', () => {
    expect([...parseMetaRecorders('{"rec":{"u1":{"n":"A"},"u2":{"n":"B","p":true},"bad id":{"n":"x"},"u3":1}}').entries()]).toEqual([['u1', false], ['u2', true]]);
    expect(parseMetaRecorders('nope').size).toBe(0);
    expect(parseMetaRecorders(undefined).size).toBe(0);
    expect(legacyServerRecording('{"recording":true}')).toBe(true);
    expect(legacyServerRecording('{"recording":true,"rec":{"u1":{"n":"A"}}}')).toBe(false);
    expect(legacyServerRecording('{}')).toBe(false);
  });

  it('only people in the room count; the recorder’s own latest word wins over the server map', () => {
    const names: Record<string, string> = { u1: 'Aziz', u2: 'Dilnoza', u4: 'Jasur' };
    const nameOf = (id: string) => names[id];
    const meta = new Map([['u1', false], ['u2', true], ['u3', false]]);
    const live = new Map([['u1', 'paused' as const], ['u4', 'on' as const], ['u2', 'off' as const]]);
    expect(currentRecorders(meta, live, nameOf)).toEqual([
      { id: 'u1', name: 'Aziz', paused: true },
      { id: 'u4', name: 'Jasur', paused: false },
    ]);
    expect(currentRecorders(meta, new Map(), nameOf).map((r) => r.id)).toEqual(['u1', 'u2']);
  });
});

describe('sinks', () => {
  it('FileSink writes in order, counts bytes, keeps the first failure and still closes', async () => {
    const written: number[] = [];
    let fail: Error | null = null;
    const out = { write: vi.fn(async (b: Blob) => {
      if (fail) throw fail;
      written.push(b.size);
    }), close: vi.fn(async () => undefined) };
    const s = new FileSink(out, 'x.webm');
    await s.write(new Blob([new Uint8Array(3)]));
    await s.write(new Blob([new Uint8Array(5)]));
    expect(written).toEqual([3, 5]);
    expect(s.bytes).toBe(8);
    fail = Object.assign(new Error('no space left'), { name: 'QuotaExceededError' });
    await expect(s.write(new Blob([new Uint8Array(1)]))).rejects.toThrow();
    await expect(s.write(new Blob([new Uint8Array(1)]))).rejects.toThrow();
    await s.close();
    await s.close();
    expect(out.close).toHaveBeenCalledTimes(1);
    expect(isDiskFull(fail)).toBe(true);
    expect(isDiskFull(new Error('network'))).toBe(false);
  });

  it('a file the browser could not finish is an error, not a saved recording; giving up never throws', async () => {
    const out = () => ({ write: async () => undefined, close: async () => Promise.reject(new Error('stream errored')) });
    await expect(new FileSink(out(), 'x.webm').close()).rejects.toThrow('stream errored');
    await expect(new FileSink(out(), 'x.webm').abort()).resolves.toBeUndefined();
  });

  it('MemorySink downloads one file on close, nothing when empty', async () => {
    const save = vi.fn();
    const s = new MemorySink('a.webm', 'video/webm;codecs=vp9,opus', save);
    await s.write(new Blob([new Uint8Array(4)]));
    await s.close();
    await s.close();
    expect(save).toHaveBeenCalledTimes(1);
    expect((save.mock.calls[0]![0] as Blob).type).toBe('video/webm');
    expect(save.mock.calls[0]![1]).toBe('a.webm');
    const empty = vi.fn();
    await new MemorySink('b.webm', 'video/webm', empty).close();
    expect(empty).not.toHaveBeenCalled();
  });

  it('openSink uses the save picker when there is one, returns null when the person cancels, and falls back to memory', async () => {
    const writable = { write: vi.fn(async () => undefined), close: vi.fn(async () => undefined) };
    const picker = vi.fn(async (_o: unknown) => ({ name: 'chosen.mp4', createWritable: async () => writable }));
    const s = await openSink('SamMeet x.mp4', 'video/mp4;codecs=avc1,mp4a', picker);
    expect(s?.kind).toBe('file');
    expect(s?.name).toBe('chosen.mp4');
    expect(picker.mock.calls[0]![0]).toMatchObject({ suggestedName: 'SamMeet x.mp4', types: [{ accept: { 'video/mp4': ['.mp4'] } }] });
    expect(await openSink('a.mp4', 'video/mp4', async () => Promise.reject(Object.assign(new Error('x'), { name: 'AbortError' })))).toBeNull();
    expect((await openSink('a.mp4', 'video/mp4', async () => Promise.reject(new Error('SecurityError'))))?.kind).toBe('memory');
    expect((await openSink('a.mp4', 'video/mp4', null))?.kind).toBe('memory');
  });
});

describe('recording engine (MediaRecorder, canvas and WebAudio stubbed)', () => {
  const person = (id: string, over: Partial<SourceSnapshot['people'][number]> = {}) => ({ id, name: id.toUpperCase(), camera: null, screen: null, audio: [], speaking: false, ...over });
  function sources(snap: () => SourceSnapshot): Sources & { disposed: boolean; big: string[] } {
    const s = { disposed: false, big: [] as string[], snapshot: snap, sizes: (b: Set<string>) => void (s.big = [...b]), dispose: () => void (s.disposed = true) };
    return s;
  }
  const q = QUALITY_TIERS[1]!;
  const fmt = { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' as const };

  it('records the canvas and the mixed voices, hands one-second chunks to the sink, pauses, and closes everything on stop', async () => {
    const { g } = stubMedia();
    const mic = new FakeTrack('mic-a', 'audio') as unknown as MediaStreamTrack;
    let people = [person('me'), person('a', { audio: [mic], speaking: true })];
    const src = sources(() => ({ people, sharerId: null, speakerId: 'a' }));
    const save = vi.fn();
    const sink = new MemorySink('f.webm', fmt.mime, save);
    const onError = vi.fn();
    const e = new RecordingEngine(src, q, fmt, sink, { onError }, { identity: 'me', trackIds: () => new Set() });
    e.start();
    const rec = FakeRecorder.last!;
    expect(rec.opts).toEqual({ mimeType: fmt.mime, videoBitsPerSecond: q.videoBps, audioBitsPerSecond: q.audioBps });
    expect(rec.timeslice).toBe(1000);
    expect(rec.stream.getTracks().map((t) => t.id)).toEqual(['canvas', 'mix']);
    expect(FakeAudioContext.sources).toEqual(['mic-a']);
    // The featured speaker is drawn large, the other in the strip, with names.
    const texts = g.calls.filter((c) => c.fn === 'fillText').map((c) => c.args[0]);
    expect(texts).toEqual(expect.arrayContaining(['A', 'ME']));
    rec.emit(1000);
    await new Promise((r) => setTimeout(r, 0));
    expect(e.bytes).toBe(1000);
    e.pause();
    expect(rec.state).toBe('paused');
    const pausedAt = e.elapsedMs;
    await new Promise((r) => setTimeout(r, 30));
    expect(e.elapsedMs).toBe(pausedAt);
    e.resume();
    // Somebody leaves: their voice is taken out of the mix on the next sync.
    people = [person('me')];
    (e as unknown as { syncAudio(): void }).syncAudio();
    expect(FakeAudioContext.sources).toEqual([]);
    await Promise.all([e.stop(), e.stop()]);
    expect(rec.state).toBe('inactive');
    expect(save).toHaveBeenCalledTimes(1);
    expect((save.mock.calls[0]![0] as Blob).size).toBe(1010);
    expect(src.disposed).toBe(true);
    expect(rec.stream.getTracks().every((t) => (t as unknown as FakeTrack).stopped)).toBe(true);
    expect(onError).not.toHaveBeenCalled();
  });

  it('a shared screen becomes the large picture; a full disk stops with the "disk" error', async () => {
    stubMedia();
    const screenTrack = new FakeTrack('scr') as unknown as MediaStreamTrack;
    const src = sources(() => ({ people: [person('me'), person('a', { screen: screenTrack })], sharerId: 'a', speakerId: null }));
    const out = { write: vi.fn(async () => Promise.reject(Object.assign(new Error('full'), { name: 'QuotaExceededError' }))), close: vi.fn(async () => undefined) };
    const onError = vi.fn();
    const e = new RecordingEngine(src, q, fmt, new FileSink(out, 'f.webm'), { onError }, { identity: 'me', trackIds: () => new Set() });
    e.start();
    e.draw();
    expect(src.big).toEqual(['a:screen']);
    FakeRecorder.last!.emit(10);
    await new Promise((r) => setTimeout(r, 0));
    expect(onError).toHaveBeenCalledWith('disk');
    await e.stop();
    expect(out.close).toHaveBeenCalledTimes(1);
  });

  it('a recorder that cannot be built or started frees the audio context, the canvas capture and the sources', () => {
    stubMedia();
    const src = sources(() => ({ people: [person('me')], sharerId: null, speakerId: null }));
    vi.stubGlobal('MediaRecorder', class { constructor() { throw new Error('NotSupportedError'); } });
    expect(() => new RecordingEngine(src, q, fmt, new MemorySink('f.webm', fmt.mime, vi.fn()), { onError: vi.fn() })).toThrow();
    expect(FakeAudioContext.last?.closed).toBe(true);
    expect(src.disposed).toBe(true);

    stubMedia();
    const src2 = sources(() => ({ people: [person('me')], sharerId: null, speakerId: null }));
    const e = new RecordingEngine(src2, q, fmt, new MemorySink('f.webm', fmt.mime, vi.fn()), { onError: vi.fn() });
    const rec = FakeRecorder.last!;
    rec.start = () => { throw new Error('InvalidStateError'); };
    expect(() => e.start()).toThrow();
    expect(FakeAudioContext.last?.closed).toBe(true);
    expect(src2.disposed).toBe(true);
    expect(rec.stream.getTracks().every((t) => (t as unknown as FakeTrack).stopped)).toBe(true);
  });

  it('stop frees everything even when closing the file fails', async () => {
    stubMedia();
    const src = sources(() => ({ people: [person('me')], sharerId: null, speakerId: null }));
    const sink = new MemorySink('f.webm', fmt.mime, () => { throw new Error('download blocked'); });
    const e = new RecordingEngine(src, q, fmt, sink, { onError: vi.fn() });
    e.start();
    const rec = FakeRecorder.last!;
    await expect(e.stop()).rejects.toThrow('download blocked');
    expect(FakeAudioContext.last?.closed).toBe(true);
    expect(src.disposed).toBe(true);
    expect(rec.stream.getTracks().every((t) => (t as unknown as FakeTrack).stopped)).toBe(true);
  });
});
