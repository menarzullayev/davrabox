import type { ClientBase } from 'pg';

/**
 * The one supported way to delete an organization outside the trial purge (decision 114). It does what the purge does:
 * the rows go (every table references organizations with ON DELETE CASCADE), and the slug is retired so that a still-valid
 * sign-in token naming it is refused ("organization closed") instead of re-creating the organization through provision_user
 * (BUG-002). Must run with the database owner (MIGRATE_DATABASE_URL), never the application role.
 *
 * trial_signups rows survive by design: they keep a deleted trial from being restarted with the same mailbox. Test and
 * staging resets pass `forgetSignup` so the same mailbox can sign up again (BUG-003).
 */
export interface DeleteOrgOptions {
  forgetSignup?: boolean;
  dryRun?: boolean;
}
export interface DeleteOrgResult {
  slug: string;
  users: number;
  meetings: number;
  forgotSignups: number;
  deleted: boolean;
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;

export async function deleteOrganization(client: ClientBase, slug: string, opts: DeleteOrgOptions = {}): Promise<DeleteOrgResult> {
  if (!SLUG_RE.test(slug)) throw new Error('invalid organization slug');
  await client.query('BEGIN');
  try {
    const o = await client.query('SELECT id FROM organizations WHERE slug = $1 FOR UPDATE', [slug]);
    const id = (o.rows[0] as { id: string } | undefined)?.id;
    if (!id) throw new Error(`no organization "${slug}"`);
    const n = async (sql: string) => Number(((await client.query(sql, [id])).rows[0] as { n: string }).n);
    const users = await n('SELECT count(*) AS n FROM users WHERE org_id = $1');
    const meetings = await n('SELECT count(*) AS n FROM meetings WHERE org_id = $1');
    const forgotSignups = opts.forgetSignup ? ((await client.query('DELETE FROM trial_signups WHERE org_id = $1', [id])).rowCount ?? 0) : 0;
    await client.query("INSERT INTO signup_events (kind, reason, org_slug) VALUES ('retention', 'org_deleted', $1)", [slug]);
    await client.query('DELETE FROM organizations WHERE id = $1', [id]);
    await client.query('INSERT INTO retired_slugs (slug) VALUES ($1) ON CONFLICT DO NOTHING', [slug]);
    await client.query(opts.dryRun ? 'ROLLBACK' : 'COMMIT');
    return { slug, users, meetings, forgotSignups, deleted: !opts.dryRun };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  }
}
