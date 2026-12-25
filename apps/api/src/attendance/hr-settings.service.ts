import type { Pool, PoolClient } from 'pg';
import { withTenant } from '../db/tenant.js';
import type { AuthedUser } from '../auth/auth.guard.js';

/** The kinds of documents kept for an employee. The CHECK of hr_settings.required_docs lists the same. */
export const DOC_KINDS = ['passport', 'workbook', 'diploma', 'military', 'medical086', 'photo', 'pinfl', 'application', 'contract', 'certificate', 'signedOrder', 'other'] as const;
export type DocKind = (typeof DOC_KINDS)[number];

export interface HrSettings {
  fullName: string;
  city: string;
  address: string;
  tin: string;
  headName: string;
  headPosition: string;
  requiredDocs: DocKind[];
}

const EMPTY: HrSettings = { fullName: '', city: '', address: '', tin: '', headName: '', headPosition: '', requiredDocs: ['passport', 'workbook'] };

/** The organisation's settings inside a tenant transaction; the defaults while nothing was saved. */
export async function readHrSettings(c: PoolClient): Promise<HrSettings> {
  const r = await c.query('SELECT full_name AS "fullName", city, address, tin, head_name AS "headName", head_position AS "headPosition", required_docs AS "requiredDocs" FROM hr_settings');
  return (r.rows[0] as HrSettings | undefined) ?? { ...EMPTY, requiredDocs: [...EMPTY.requiredDocs] };
}

/** The letterhead of HR orders and the documents asked of an employee (administrators only; the controller checks the role). */
export class HrSettingsService {
  constructor(private readonly pool: Pool) {}

  get(a: AuthedUser): Promise<HrSettings> {
    return withTenant(this.pool, a.orgId, readHrSettings);
  }

  save(a: AuthedUser, s: HrSettings): Promise<HrSettings> {
    return withTenant(this.pool, a.orgId, async (c) => {
      await c.query(
        `INSERT INTO hr_settings (org_id, full_name, city, address, tin, head_name, head_position, required_docs) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (org_id) DO UPDATE SET full_name = excluded.full_name, city = excluded.city, address = excluded.address, tin = excluded.tin,
           head_name = excluded.head_name, head_position = excluded.head_position, required_docs = excluded.required_docs, updated_at = now()`,
        [a.orgId, s.fullName, s.city, s.address, s.tin, s.headName, s.headPosition, s.requiredDocs],
      );
      await c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [a.orgId, a.userId, 'attendance.order.settings.update', a.orgId]);
      return readHrSettings(c);
    });
  }
}
