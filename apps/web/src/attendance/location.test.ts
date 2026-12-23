import { describe, expect, it } from 'vitest';
import { checkinDevice, getFix, LocationError } from './location';

const shell = (getLocation?: () => Promise<unknown>, native = true) => ({ Capacitor: { isNativePlatform: () => native, Plugins: getLocation ? { LocationCheck: { getLocation } } : {} } }) as never;
const LAPTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36';
const PIXEL = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/120 Mobile Safari/537.36';

describe('checkinDevice', () => {
  it('only the Android app with the location plugin can check in', () => {
    expect(checkinDevice(shell(async () => ({})), PIXEL)).toBe('ready');
    expect(checkinDevice(shell(undefined), PIXEL)).toBe('update');
    expect(checkinDevice({}, PIXEL)).toBe('android');
    expect(checkinDevice({}, 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1')).toBe('iphone');
    expect(checkinDevice({}, LAPTOP)).toBe('computer');
    expect(checkinDevice(shell(async () => ({}), false), LAPTOP)).toBe('computer'); // window.Capacitor alone is not the app
  });
});

describe('getFix', () => {
  it('a browser is never asked for a position', async () => {
    await expect(getFix({})).rejects.toBeInstanceOf(LocationError);
    await expect(getFix({})).rejects.toMatchObject({ code: 'unsupported' });
  });
  it('the Android app uses the plugin and passes its mock flag on', async () => {
    expect(await getFix(shell(async () => ({ lat: 1, lng: 2, accuracy: 5, mock: true })))).toEqual({ lat: 1, lng: 2, accuracy_m: 5, mock: true, source: 'android' });
  });
  it.each([
    ['permission_denied', 'permission_denied'],
    ['timeout', 'timeout'],
    ['location_disabled', 'disabled'],
    ['approximate_only', 'approximate'], // Android 12+: the page sends the person to the app's permission screen
    ['something new', 'unavailable'],
  ])('plugin refusal %s is %s', async (message, code) => {
    await expect(getFix(shell(() => Promise.reject(new Error(message))))).rejects.toMatchObject({ code });
  });
});
