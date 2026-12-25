import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadConfig } from '../src/config.js';
import { AuthGuard, POOL, VERIFIER } from '../src/auth/auth.guard.js';
import { AdminGuard } from '../src/admin/admin.controller.js';
import type { Identity } from '../src/auth/jwt.js';
import { HR_SETTINGS, HrSettingsController } from '../src/attendance/hr-settings.controller.js';
import { HrSettingsService } from '../src/attendance/hr-settings.service.js';
import { ORDER_TEMPLATES, OrderTemplatesController } from '../src/attendance/order-templates.controller.js';
import { OrderTemplatesService } from '../src/attendance/order-templates.service.js';
import { ORDERS, OrdersController } from '../src/attendance/orders.controller.js';
import { OrdersService } from '../src/attendance/orders.service.js';
import { withTenant } from '../src/db/tenant.js';
import { applyApiHardening } from '../src/security-headers.js';

// Integration: order templates and the letterhead over real HTTP against real Postgres (RLS).
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 6 });
const owner = new Pool({ connectionString: adminUrl, max: 2 });
const sfx = Math.random().toString(36).slice(2, 8);
const slugA = `tpl-a-${sfx}`;
const slugB = `tpl-b-${sfx}`;

const fakeVerifier = async (token: string): Promise<Identity> => JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as Identity;
@Module({
  controllers: [HrSettingsController, OrderTemplatesController, OrdersController],
  providers: [
    { provide: POOL, useValue: pool },
    { provide: VERIFIER, useValue: fakeVerifier },
    { provide: HR_SETTINGS, useValue: new HrSettingsService(pool) },
    { provide: ORDER_TEMPLATES, useValue: new OrderTemplatesService(pool) },
    { provide: ORDERS, useValue: new OrdersService(pool, { now: () => new Date('2026-12-16T10:00:00Z') }) },
    AuthGuard,
    AdminGuard,
  ],
})
class TestModule {}

let app: INestApplication;
let base = '';
interface Actor { token: string; orgId: string; userId: string }
async function mkUser(slug: string, sub: string, role: 'org_admin' | 'member' = 'member'): Promise<Actor> {
  const r = await pool.query('SELECT org_id, user_id FROM provision_user($1,$2,$3,$4,$5,$6)', [slug, slug, sub, `${sub}@t.local`, sub, role]);
  const identity: Identity = { sub, email: `${sub}@t.local`, name: sub, orgSlug: slug, role };
  return { token: Buffer.from(JSON.stringify(identity)).toString('base64url'), orgId: r.rows[0].org_id, userId: r.rows[0].user_id };
}
async function call(method: string, path: string, token: string | null, body?: unknown) {
  const res = await fetch(`${base}/v1/admin/attendance${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* empty */
  }
  return { status: res.status, body: json };
}
const uniq = () => Math.random().toString(36).slice(2, 8);
const auditOf = async (orgId: string, action: string) => (await owner.query('SELECT target FROM audit_log WHERE org_id = $1 AND action = $2', [orgId, action])).rows.map((r) => r.target as string);

let adminA: Actor, adminB: Actor, plain: Actor;
const T = '/order-templates';
const tpl = (o: object = {}) => ({ kind: 'hire', name: `T ${uniq()}`, body: '{F.I.SH.} ishga qabul qilinsin.', ...o });
const order = (o: object = {}) => ({ number: uniq(), date: '2026-12-16', kind: 'other', employeeId: null, from: null, to: null, title: '', templateId: null, body: '', absenceTypeId: null, ...o });
const templates = async (who: Actor) => (await call('GET', T, who.token)).body.items as any[];
const orders = async (who: Actor) => (await call('GET', '/orders?year=2026', who.token)).body;

beforeAll(async () => {
  app = await NestFactory.create(TestModule, { logger: false });
  applyApiHardening(app); // the real size limit of a request body
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;
  adminA = await mkUser(slugA, `ada-${sfx}`, 'org_admin');
  adminB = await mkUser(slugB, `adb-${sfx}`, 'org_admin');
  plain = await mkUser(slugA, `plain-${sfx}`);
});
afterAll(async () => {
  await app.close();
  await owner.query('DELETE FROM organizations WHERE slug = ANY($1)', [[slugA, slugB]]);
  await pool.end();
  await owner.end();
});

describe('order templates', () => {
  it('are created, changed and deleted; the audit log holds ids only', async () => {
    const made = await call('POST', T, adminA.token, tpl({ name: 'Hiring' }));
    expect(made.status).toBe(201);
    const id = made.body.id as string;
    expect((await templates(adminA)).find((x) => x.id === id)).toEqual({ id, kind: 'hire', name: 'Hiring', body: '{F.I.SH.} ishga qabul qilinsin.', updatedAt: expect.any(String) });
    expect((await call('PUT', `${T}/${id}`, adminA.token, tpl({ kind: 'transfer', name: 'Transfer', body: 'New' }))).body).toEqual({ id });
    expect((await templates(adminA)).find((x) => x.id === id)).toMatchObject({ kind: 'transfer', name: 'Transfer', body: 'New' });
    expect((await call('DELETE', `${T}/${id}`, adminA.token)).body).toEqual({ id });
    expect((await templates(adminA)).some((x) => x.id === id)).toBe(false);
    expect((await call('DELETE', `${T}/${id}`, adminA.token)).status).toBe(404);
    expect((await call('PUT', `${T}/${id}`, adminA.token, tpl())).status).toBe(404);
    for (const what of ['create', 'update', 'delete']) expect(await auditOf(adminA.orgId, `attendance.order.template.${what}`)).toContain(id);
  });
  it('a name is used once, in any case, but may be kept on saving', async () => {
    const a = (await call('POST', T, adminA.token, tpl({ name: 'Leave' }))).body.id;
    const b = (await call('POST', T, adminA.token, tpl({ name: 'Trip' }))).body.id;
    const again = await call('POST', T, adminA.token, tpl({ name: 'LEAVE' }));
    expect([again.status, again.body.code]).toEqual([409, 'name_taken']);
    const renamed = await call('PUT', `${T}/${b}`, adminA.token, tpl({ name: 'leave' }));
    expect([renamed.status, renamed.body.code]).toEqual([409, 'name_taken']);
    expect((await call('PUT', `${T}/${a}`, adminA.token, tpl({ name: 'leave' }))).status).toBe(200);
    expect((await call('POST', T, adminB.token, tpl({ name: 'Leave' }))).status).toBe(201); // another organisation has its own names
  });
  it('another organisation sees, changes and deletes nothing', async () => {
    const id = (await call('POST', T, adminA.token, tpl())).body.id;
    expect((await templates(adminB)).some((x) => x.id === id)).toBe(false);
    expect((await call('PUT', `${T}/${id}`, adminB.token, tpl())).status).toBe(404);
    expect((await call('DELETE', `${T}/${id}`, adminB.token)).status).toBe(404);
    const seen = await withTenant(pool, adminB.orgId, (c) => c.query('SELECT 1 FROM hr_order_templates WHERE id = $1', [id]));
    expect(seen.rowCount).toBe(0);
    await expect(withTenant(pool, adminB.orgId, (c) => c.query("INSERT INTO hr_order_templates (org_id, kind, name, body) VALUES ($1, 'other', 'x', 'x')", [adminA.orgId]))).rejects.toThrow(/row-level security/);
  });
  it('are for administrators only, the settings too', async () => {
    const id = (await call('POST', T, adminA.token, tpl())).body.id;
    for (const [method, path, body] of [['GET', T], ['POST', T, tpl()], ['PUT', `${T}/${id}`, tpl()], ['DELETE', `${T}/${id}`], ['GET', '/hr-settings'], ['PUT', '/hr-settings', {}]] as const) {
      expect((await call(method, path, plain.token, body)).status).toBe(403);
      expect((await call(method, path, null, body)).status).toBe(401);
    }
  });
  it('takes 20000 Cyrillic characters and stops at 200 templates', async () => {
    expect((await call('POST', T, adminB.token, tpl({ body: 'ж'.repeat(20_000) }))).status).toBe(201);
    expect((await call('POST', T, adminB.token, tpl({ body: 'ж'.repeat(20_001) }))).status).toBe(400);
    await owner.query("INSERT INTO hr_order_templates (org_id, kind, name, body) SELECT $1, 'other', 'fill ' || g, 'x' FROM generate_series(1, 200 - (SELECT count(*)::int FROM hr_order_templates WHERE org_id = $1)) g", [adminB.orgId]);
    const over = await call('POST', T, adminB.token, tpl());
    expect([over.status, over.body.code]).toEqual([409, 'too_many']);
  });
});

describe('orders made from a template', () => {
  it('keep their title and text when the template is changed and deleted', async () => {
    const templateId = (await call('POST', T, adminA.token, tpl())).body.id;
    const body = `Vali Aliyev ishga qabul qilinsin.\n${'ж'.repeat(19_000)}`;
    const made = await call('POST', '/orders', adminA.token, order({ title: 'Ishga qabul qilish haqida', templateId, body }));
    expect(made.status).toBe(201);
    const mine = async () => (await orders(adminA)).items.find((x: any) => x.id === made.body.id);
    const was = await mine();
    expect(was).toMatchObject({ title: 'Ishga qabul qilish haqida', templateId, body, signedDocumentId: null });
    await call('PUT', `${T}/${templateId}`, adminA.token, tpl({ body: 'Other text' }));
    expect(await mine()).toEqual(was);
    expect((await call('DELETE', `${T}/${templateId}`, adminA.token)).status).toBe(200);
    expect(await mine()).toEqual({ ...was, templateId: null });
  });
  it('a template that is gone, or belongs to another organisation, is not recorded; the order is', async () => {
    const templateId = (await call('POST', T, adminA.token, tpl())).body.id;
    const made = await call('POST', '/orders', adminB.token, order({ templateId }));
    expect(made.status).toBe(201);
    expect((await orders(adminB)).items.find((x: any) => x.id === made.body.id).templateId).toBeNull();
    await expect(owner.query('UPDATE hr_orders SET template_id = $2 WHERE id = $1', [made.body.id, templateId])).rejects.toThrow(/hr_orders_template_fk/);
  });
  it('an order without a title or a template is taken as before', async () => {
    const { title: _t, templateId: _i, ...old } = order();
    const made = await call('POST', '/orders', adminA.token, old);
    expect(made.status).toBe(201);
    expect((await orders(adminA)).items.find((x: any) => x.id === made.body.id)).toMatchObject({ title: '', templateId: null });
  });
});

describe('HR settings', () => {
  it('start with the defaults, are saved whole and head the orders of their own organisation only', async () => {
    const empty = { fullName: '', city: '', address: '', tin: '', headName: '', headPosition: '', requiredDocs: ['passport', 'workbook'] };
    expect((await call('GET', '/hr-settings', adminA.token)).body).toEqual(empty);
    const s = { fullName: '“Namuna” MChJ', city: 'Toshkent', address: 'Namuna ko‘chasi, 1', tin: '000000000', headName: 'A. Namunayev', headPosition: 'Direktor', requiredDocs: ['passport', 'medical086'] };
    expect((await call('PUT', '/hr-settings', adminA.token, s)).body).toEqual(s);
    expect((await call('GET', '/hr-settings', adminA.token)).body).toEqual(s);
    expect((await orders(adminA)).letterhead).toEqual(s);
    expect((await orders(adminB)).letterhead).toEqual(empty);
    const cleared = { ...empty, requiredDocs: [] };
    expect((await call('PUT', '/hr-settings', adminA.token, cleared)).body).toEqual(cleared); // nothing required is a choice, not the default
    expect((await call('GET', '/hr-settings', adminA.token)).body).toEqual(cleared);
    expect((await call('PUT', '/hr-settings', adminA.token, { ...s, requiredDocs: ['visa'] })).status).toBe(400);
    expect(await auditOf(adminA.orgId, 'attendance.order.settings.update')).toEqual([adminA.orgId, adminA.orgId]);
  });
});

it('both tables have forced row security', async () => {
  const r = await owner.query("SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname IN ('hr_order_templates', 'hr_settings')");
  expect(r.rows).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }, { relrowsecurity: true, relforcerowsecurity: true }]);
});
