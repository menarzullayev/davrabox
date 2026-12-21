import { describe, expect, it, vi } from 'vitest';
import { canOpenSettings, checkPermissions, normState, openSettings, requestPermissions, type PermEnv } from './device-permissions';

const shell = (p: Record<string, unknown>): PermEnv => ({ Capacitor: { isNativePlatform: () => true, Plugins: { LocationCheck: p } } });

describe('device permissions for the check-in', () => {
  it('normalises the states of Capacitor and the browser', () => {
    expect(normState('granted')).toBe('granted');
    expect(normState('prompt-with-rationale')).toBe('prompt');
    expect(normState('denied')).toBe('denied');
    expect(normState(undefined)).toBe('unknown');
  });

  it('in the Android app asks the plugin for both, and falls back to location alone on an older build', async () => {
    const requestPermissions = vi.fn(async (o?: { permissions: string[] }) => {
      if (o?.permissions.includes('camera')) throw new Error('not a valid alias');
      return { location: 'granted' };
    });
    expect(await requestPermissionsWith(shell({ requestPermissions }))).toEqual({ camera: 'unknown', location: 'granted' });
    expect(requestPermissions).toHaveBeenCalledTimes(2);
    const both = vi.fn(async () => ({ camera: 'granted', location: 'denied' }));
    expect(await requestPermissionsWith(shell({ requestPermissions: both }))).toEqual({ camera: 'granted', location: 'denied' });
    expect(both).toHaveBeenCalledWith({ permissions: ['camera', 'location'] });
  });

  it('checks without prompting: the plugin in the app, the Permissions API in a browser (camera unknown where unsupported)', async () => {
    expect(await checkPermissions(shell({ checkPermissions: async () => ({ camera: 'prompt', location: 'granted' }) }))).toEqual({ camera: 'prompt', location: 'granted' });
    const query = vi.fn(async ({ name }: { name: string }) => {
      if (name === 'camera') throw new TypeError('unsupported');
      return { state: 'denied' };
    });
    expect(await checkPermissions(undefined, query)).toEqual({ camera: 'unknown', location: 'denied' });
    expect(await checkPermissions(undefined, undefined)).toEqual({ camera: 'unknown', location: 'unknown' });
  });

  it('opens the settings only where the app can', async () => {
    const loc = vi.fn(async () => undefined);
    const app = vi.fn(async () => undefined);
    expect(await openSettings('location', shell({ openLocationSettings: loc, openAppSettings: app }))).toBe(true);
    expect(loc).toHaveBeenCalledWith();
    expect(app).not.toHaveBeenCalled();
    expect(await openSettings('app', shell({ openLocationSettings: loc, openAppSettings: app }))).toBe(true);
    expect(app).toHaveBeenCalledTimes(1);
    expect(await openSettings('app', shell({}))).toBe(false); // an older app build
    expect(await openSettings('app', undefined)).toBe(false); // a browser
    expect(canOpenSettings(undefined)).toBe(false);
    expect(canOpenSettings({ Capacitor: { isNativePlatform: () => false } })).toBe(false);
  });
});

const requestPermissionsWith = (env: PermEnv) => requestPermissions(env, undefined);
