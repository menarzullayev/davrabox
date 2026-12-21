// Whether the signed-in account is the platform administrator (GET /v1/platform/me). App.tsx provides it once, so every
// AppShell can show the "Platform" link without threading a prop through each screen.
import { createContext } from 'react';

export const PlatformOwner = createContext(false);

export const PLATFORM_PATH = '/app/platform';
