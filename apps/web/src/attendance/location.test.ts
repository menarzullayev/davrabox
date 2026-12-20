import { describe, expect, it, vi } from 'vitest';
import { getFix, LocationError } from './location';

const geo = (impl: (ok: PositionCallback, err: PositionErrorCallback) => void) => ({ getCurrentPosition: vi.fn(impl) }) as unknown as Geolocation;
const shell = (getLocation: () => Promise<unknown>, native = true) => ({ Capacitor: { isNativePlatform: () => native, Plugins: { LocationCheck: { getLocation } } } }) as never;

describe('getFix', () => {
  it('browser: reads the position, mock is unknown, asks for a fresh high-accuracy fix', async () => {
    const g = geo((ok) => ok({ coords: { latitude: 41.3, longitude: 69.2, accuracy: 18 } } as GeolocationPosition));
    expect(await getFix(undefined, g)).toEqual({ lat: 41.3, lng: 69.2, accuracy_m: 18, mock: null, source: 'browser' });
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
    await expect(getFix(shell(() => Promise.reject(new Error('location_disabled'))))).rejects.toMatchObject({ code: 'unavailable' });
  });
  it('a page that merely has window.Capacitor but is not native uses the browser', async () => {
    const g = geo((ok) => ok({ coords: { latitude: 3, longitude: 4, accuracy: 9 } } as GeolocationPosition));
    expect((await getFix(shell(async () => ({}), false), g)).source).toBe('browser');
  });
});
