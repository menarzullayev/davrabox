import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { AdminGuard } from '../src/admin/admin.controller.js';
import { AuditAdminGuard } from '../src/audit/audit.controller.js';
import { AppModule } from '../src/app.module.js';

// Who may call what, read from the real module: a new controller cannot be added without a guard, and nothing under
// /v1/admin without the administrator check.
type Cls = { name: string; prototype: object };
const paths = (c: Cls): string[] => [Reflect.getMetadata('path', c)].flat().map((p: string) => `/${p}`.replace('//', '/'));
const guardsOf = (t: object): Array<{ name: string }> => (Reflect.getMetadata('__guards__', t) as Array<{ name: string }> | undefined) ?? [];
function controllers(m: object, seen = new Set<object>()): Cls[] {
  const mod = (m as { module?: object }).module ?? m;
  if (seen.has(mod)) return [];
  seen.add(mod);
  const own = [...((Reflect.getMetadata('controllers', mod) as Cls[] | undefined) ?? []), ...((m as { controllers?: Cls[] }).controllers ?? [])];
  const imports = (Reflect.getMetadata('imports', mod) as object[] | undefined) ?? [];
  return [...own, ...imports.flatMap((i) => controllers(i, seen))];
}
interface Route { id: string; guards: string[] }
const routes: Route[] = controllers(AppModule).flatMap((c) =>
  Object.getOwnPropertyNames(c.prototype)
    .map((k) => ({ k, fn: (c.prototype as Record<string, object>)[k]! }))
    .filter(({ k, fn }) => k !== 'constructor' && typeof fn === 'function' && Reflect.hasMetadata('method', fn))
    .flatMap(({ fn }) =>
      paths(c).flatMap((base) =>
        [Reflect.getMetadata('path', fn)].flat().map((p: string) => ({
          id: `${['GET', 'POST', 'PUT', 'DELETE', 'PATCH'][Reflect.getMetadata('method', fn) as number] ?? 'ANY'} ${`${base}/${p}`.replace(/\/+/g, '/').replace(/\/$/, '')}`,
          guards: [...guardsOf(c), ...guardsOf(fn)].map((g) => g.name),
        })),
      ),
    ),
);

describe('every route of the API', () => {
  it('is read from the module', () => {
    expect(routes.length).toBeGreaterThan(200);
  });

  it('under /v1/admin asks for an administrator', () => {
    expect(routes.filter((r) => r.id.includes(' /v1/admin/') && !r.guards.some((g) => g === AdminGuard.name || g === AuditAdminGuard.name)).map((r) => r.id)).toEqual([]);
  });

  it('without a guard is one of the known open ones, each checked in its own way', () => {
    // A guest's session token, a kiosk's pairing code, LiveKit's signature, a CAPTCHA, a one-time state or token, or nothing private.
    const open = [
      'GET /healthz', 'GET /readyz', 'GET /health/checkin', 'GET /v1/avatars/:id', 'GET /v1/ext/openapi.json',
      'GET /v1/calendar/:provider/callback', 'POST /v1/kiosk/pair', 'POST /v1/livekit/webhook', 'POST /v1/rawlog',
      'POST /v1/onboarding/organization', 'POST /v1/onboarding/personal',
    ];
    const found = routes.filter((r) => r.guards.length === 0 && !/ \/v1\/(guest|public)\//.test(r.id)).map((r) => r.id);
    expect(found.sort()).toEqual(open.sort());
  });
});
