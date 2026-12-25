import type { Pool, PoolClient } from 'pg';
import { withTenant } from '../db/tenant.js';
import type { AuthedUser } from '../auth/auth.guard.js';
import { AttendanceError } from './attendance.service.js';
import type { OrderKind } from './orders.service.js';

const refuse = (status: number, code: string) => new AttendanceError(status, code, { code });
const MAX_TEMPLATES = 200;

export interface OrderTemplateInput {
  kind: OrderKind;
  name: string;
  body: string;
}

/** Texts with places in braces that orders are composed from (administrators only; the controller checks the role). */
export class OrderTemplatesService {
  constructor(private readonly pool: Pool) {}

  private audit(c: PoolClient, a: AuthedUser, action: string, target: string) {
    return c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [a.orgId, a.userId, action, target]);
  }

  list(a: AuthedUser) {
    return withTenant(this.pool, a.orgId, async (c) => {
      const r = await c.query('SELECT id, kind, name, body, updated_at FROM hr_order_templates ORDER BY lower(name), id');
      return {
        items: r.rows.map((x) => ({
          id: x.id as string,
          kind: x.kind as OrderKind,
          name: x.name as string,
          body: x.body as string,
          updatedAt: (x.updated_at as Date).toISOString(),
        })),
      };
    });
  }

  create(a: AuthedUser, i: OrderTemplateInput) {
    return withTenant(this.pool, a.orgId, async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended('attendance.order_templates:' || $1::text, 0))", [a.orgId]); // two at once must not pass the limit
      if ((await c.query('SELECT count(*)::int AS n FROM hr_order_templates')).rows[0].n >= MAX_TEMPLATES) throw refuse(409, 'too_many');
      const r = await c.query('INSERT INTO hr_order_templates (org_id, kind, name, body) VALUES ($1, $2, $3, $4) ON CONFLICT (org_id, lower(name)) DO NOTHING RETURNING id', [a.orgId, i.kind, i.name, i.body]);
      if (!r.rowCount) throw refuse(409, 'name_taken');
      const id = r.rows[0].id as string;
      await this.audit(c, a, 'attendance.order.template.create', id);
      return { id };
    });
  }

  async update(a: AuthedUser, id: string, i: OrderTemplateInput) {
    try {
      return await withTenant(this.pool, a.orgId, async (c) => {
        const r = await c.query('UPDATE hr_order_templates SET kind = $2, name = $3, body = $4, updated_at = now() WHERE id = $1', [id, i.kind, i.name, i.body]);
        if (!r.rowCount) throw new AttendanceError(404, 'template not found');
        await this.audit(c, a, 'attendance.order.template.update', id);
        return { id };
      });
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw refuse(409, 'name_taken');
      throw e;
    }
  }

  /** The orders made from it stay as they are and only forget which template it was. */
  remove(a: AuthedUser, id: string) {
    return withTenant(this.pool, a.orgId, async (c) => {
      if (!(await c.query('DELETE FROM hr_order_templates WHERE id = $1', [id])).rowCount) throw new AttendanceError(404, 'template not found');
      await this.audit(c, a, 'attendance.order.template.delete', id);
      return { id };
    });
  }
}
