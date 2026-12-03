import { Client } from 'pg';
import { deleteOrganization } from './delete-org.js';

// Usage (in the API image, with the owner URL, e.g. through the compose "migrate" service; see deploy/prod/delete-org.sh):
//   node dist/db/delete-org-cli.js <slug> [--forget-signup] [--yes]
// Without --yes nothing is deleted: it prints what would go.
const args = process.argv.slice(2);
const slug = args.find((a) => !a.startsWith('--'));
const url = process.env.MIGRATE_DATABASE_URL;
if (!url) throw new Error('MIGRATE_DATABASE_URL is required');
if (!slug) {
  console.error('usage: delete-org-cli <slug> [--forget-signup] [--yes]');
  process.exit(2);
}
const client = new Client({ connectionString: url });
await client.connect();
try {
  const r = await deleteOrganization(client, slug, { forgetSignup: args.includes('--forget-signup'), dryRun: !args.includes('--yes') });
  console.log(JSON.stringify(r));
  if (!r.deleted) console.log('dry run: nothing deleted; add --yes to delete');
} finally {
  await client.end();
}
