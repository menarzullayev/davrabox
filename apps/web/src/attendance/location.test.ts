import { describe, expect, it, vi } from 'vitest';
import { getFix, isComputerBrowser, LocationError } from './location';

const geo = (impl: (ok: PositionCallback, err: PositionErrorCallback) => void) => ({ getCurrentPosition: vi.fn(impl) }) as unknown as Geolocation;
const shell = (getLocation: () => Promise<unknown>, native = true) => ({ Capacitor: { isNativePlatform: () => native, Plugins: { LocationCheck: { getLocation } } } }) as never;

describe('isComputerBrowser', () => {
  it('phones and tablets are not computers; a desktop browser is', () => {
    expect(isComputerBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36')).toBe(true);
    expect(isComputerBrowser('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Safari/605.1.15')).toBe(true);
    for (const ua of ['Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/120 Mobile Safari/537.36', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1', 'Mozilla/5.0 (iPad; CPU OS 17_0) Safari/604.1']) expect(isComputerBrowser(ua)).toBe(false);
  });
});

describe('getFix', () => {
  it('a browser on a computer reports source desktop (the server then applies the office-network rule)', async () => {
    const g = geo((ok) => ok({ coords: { latitude: 41.3, longitude: 69.2, accuracy: 18 } } as GeolocationPosition));
    expect((await getFix(undefined, g, true)).source).toBe('desktop');
  });
  it('browser: reads the position, mock is unknown, asks for a fresh high-accuracy fix', async () => {
    const g = geo((ok) => ok({ coords: { latitude: 41.3, longitude: 69.2, accuracy: 18 } } as GeolocationPosition));
    expect(await getFix(undefined, g, false)).toEqual({ lat: 41.3, lng: 69.2, accuracy_m: 18, mock: null, source: 'browser' });
    expect((g.getCurrentPosition as ReturnType<typeof vi.fn>).mock.calls[0]![2]).toMatchObject({ enableHighAccuracy: true, maximumAge: 0 });
  });
  it.each([
    [1, 'permission_denied'],
    [2, 'unavailable'],
    [3, 'timeout'],
  ])('browser error code %i is %s', async (code, want) => {
    const g = geo((_ok, err) => err({ code } as GeolocationPositionError));
    await expect(getFix(undefined, g)).rejects.toMatchObject({ code: want });
  });
  it('no geolocation at all is unsupported', async () => {
    await expect(getFix(undefined, undefined)).rejects.toBeInstanceOf(LocationError);
    await expect(getFix(undefined, undefined)).rejects.toMatchObject({ code: 'unsupported' });
  });
  it('the Android shell uses the plugin and passes its mock flag on', async () => {
    const g = geo(() => {
      throw new Error('the browser must not be asked');
    });
    expect(await getFix(shell(async () => ({ lat: 1, lng: 2, accuracy: 5, mock: true })), g)).toEqual({ lat: 1, lng: 2, accuracy_m: 5, mock: true, source: 'android' });
  });
  it('plugin refusals are mapped; unknown ones are "unavailable"', async () => {
    await expect(getFix(shell(() => Promise.reject(new Error('permission_denied'))))).rejects.toMatchObject({ code: 'permission_denied' });
    await expect(getFix(shell(() => Promise.reject(new Error('timeout'))))).rejects.toMatchObject({ code: 'timeout' });
    await expect(getFix(shell(() => Promise.reject(new Error('location_disabled'))))).rejects.toMatchObject({ code: 'disabled' });
    // Android 12+: only "Approximate" was allowed; the page sends the person to the app's permission screen.
    await expect(getFix(shell(() => Promise.reject(new Error('approximate_only'))))).rejects.toMatchObject({ code: 'approximate' });
    await expect(getFix(shell(() => Promise.reject(new Error('something new'))))).rejects.toMatchObject({ code: 'unavailable' });
  });
  it('a page that merely has window.Capacitor but is not native uses the browser', async () => {
    const g = geo((ok) => ok({ coords: { latitude: 3, longitude: 4, accuracy: 9 } } as GeolocationPosition));
    expect((await getFix(shell(async () => ({}), false), g, false)).source).toBe('browser');
  });
});
