import { build } from 'esbuild';

// electron-updater stays external: electron-builder packages it as a production dependency.
// DAVRA_APP_URL (same name as the Android build) sets the address a packaged build opens by default, e.g. the production domain.
const define = { __DAVRA_APP_URL__: JSON.stringify(process.env.DAVRA_APP_URL?.trim() ?? '') };
const common = { bundle: true, platform: 'node', target: 'node22', external: ['electron', 'electron-updater'], format: 'cjs', sourcemap: false, logLevel: 'info', define };
await build({ ...common, entryPoints: ['src/main.ts'], outfile: 'dist/main.cjs' });
await build({ ...common, entryPoints: ['src/preload.ts'], outfile: 'dist/preload.cjs' });
