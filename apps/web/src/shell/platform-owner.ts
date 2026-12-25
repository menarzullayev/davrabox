// Whether the signed-in account is the platform administrator (GET /v1/platform/me). App.tsx provides it once, so every
// AppShell can show the "Platform" link without threading a prop through each screen.
import { createContext } from 'react';
import type { HrAccess } from '../attendance/hrApi';

export const PlatformOwner = createContext(false);

/**
 * The parts of the side panel the server has not answered for yet, as they were last time (data/last-known.ts), so a reloaded page
 * does not first draw a shorter panel. null = everything is answered. For drawing the panel only, never for access.
 */
export interface PanelRights {
  platform: boolean;
  isAdmin: boolean;
  access: HrAccess | null;
}
export const PanelGuess = createContext<PanelRights | null>(null);

export const PLATFORM_PATH = '/platform';
