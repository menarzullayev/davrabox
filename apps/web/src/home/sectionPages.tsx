import { lazy } from 'react';

/*
 * The app's section pages (recordings, whiteboards, attendance, settings, appearance, profile, devices) are chunks of
 * their own: Home and the check-in card, the first screen of every visit, do not download them. The devices check also
 * keeps the call SDK out of Home (DevicesPage imports it only when the check runs).
 */
const load = {
  recordings: () => import('../pages/RecordingsPage'),
  whiteboards: () => import('../pages/WhiteboardsPage'),
  attendance: () => import('../attendance/HrPage'),
  settings: () => import('../pages/SettingsPage'),
  profile: () => import('../profile/ProfilePage'),
  devices: () => import('../pages/DevicesPage'),
};

export const sectionPages = {
  RecordingsPage: lazy(() => load.recordings().then((m) => ({ default: m.RecordingsPage }))),
  WhiteboardsPage: lazy(() => load.whiteboards().then((m) => ({ default: m.WhiteboardsPage }))),
  HrPage: lazy(() => load.attendance().then((m) => ({ default: m.HrPage }))),
  SettingsPage: lazy(() => load.settings().then((m) => ({ default: m.SettingsPage }))),
  AppearancePage: lazy(() => load.settings().then((m) => ({ default: m.AppearancePage }))),
  ProfilePage: lazy(() => load.profile().then((m) => ({ default: m.ProfilePage }))),
  DevicesPage: lazy(() => load.devices().then((m) => ({ default: m.DevicesPage }))),
};

type NetworkInfo = { saveData?: boolean; effectiveType?: string };

let preloaded = false;
/**
 * Fetches the section chunks in the background once Home is idle, so a tap on a tab opens at once. Skipped on Data
 * Saver and on 2G/3G connections, where those bytes would compete with what the person is actually using.
 */
export function preloadSections(): () => void {
  if (preloaded || typeof window === 'undefined' || import.meta.env.MODE === 'test') return () => undefined;
  const net = (navigator as Navigator & { connection?: NetworkInfo }).connection;
  if (net?.saveData || (net?.effectiveType && net.effectiveType !== '4g')) return () => undefined;
  const run = () => {
    preloaded = true;
    for (const f of Object.values(load)) void f().catch(() => undefined);
  };
  const timer = window.setTimeout(() => {
    if ('requestIdleCallback' in window) window.requestIdleCallback(run, { timeout: 5000 });
    else run();
  }, 4000);
  return () => window.clearTimeout(timer);
}
