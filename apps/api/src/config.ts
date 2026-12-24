import { z } from 'zod';

/** Compose passes an unset variable as an empty string. */
const emptyIsUnset = (v: unknown) => (v === '' ? undefined : v);

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  MIGRATE_DATABASE_URL: z.string().min(1).optional(),
  // One or more accepted token issuers (comma separated): the same Keycloak is reached by several public hosts.
  KEYCLOAK_ISSUER: z
    .string()
    .min(1)
    .transform((v) => v.split(',').map((x) => x.trim()).filter(Boolean))
    .pipe(z.array(z.string().url()).min(1)),
  KEYCLOAK_JWKS_URL: z.string().url().optional(), // internal URL for key fetch; defaults to issuer-based
  KEYCLOAK_AUDIENCE: z.string().default('davrabox-web'),
  LIVEKIT_URL: z.string().url(), // ws(s):// URL handed to clients
  LIVEKIT_API_URL: z.string().url(), // http(s):// URL used by the server
  // true = always hand LIVEKIT_URL to clients as is (a hosted LiveKit such as LiveKit Cloud); false = per-host /livekit proxy.
  LIVEKIT_URL_FIXED: z.enum(['0', '1', 'true', 'false']).default('0').transform((v) => v === '1' || v === 'true'),
  LIVEKIT_API_KEY: z.string().min(1),
  LIVEKIT_API_SECRET: z.string().min(32),
  // File sharing is optional: without S3, ClamAV and a master key the endpoints answer 503 instead of storing anything.
  S3_ENDPOINT: z.string().url().optional(),
  S3_BUCKET: z.string().min(3).default('davra-files'),
  S3_ACCESS_KEY: z.string().min(1).optional(),
  S3_SECRET_KEY: z.string().min(8).optional(),
  CLAMAV_HOST: z.string().min(1).optional(),
  CLAMAV_PORT: z.coerce.number().int().default(3310),
  FILE_MASTER_KEY: z.string().min(1).optional(),
  // Face service for employee attendance (reference photo enrolment). Optional: without both, photo upload answers 503.
  FACE_SERVICE_URL: z.string().url().optional(),
  FACE_SERVICE_TOKEN: z.string().min(8).optional(),
  // Key for the recoverable copy of meeting passcodes (host/co-host "show passcode"): base64 of 32 bytes. Optional: when
  // unset, a key derived from FILE_MASTER_KEY is used; with neither, passcodes are kept as a hash only.
  PASSCODE_KEY: z.string().min(1).optional(),
  // Email notifications of "My settings" (lobby, cancelled meeting, new sign-in) go through the same relay as Keycloak's mail
  // (Brevo in production, Mailpit in the dev stack). Without SMTP_HOST no email is sent and the settings page says so.
  SMTP_HOST: z.string().min(1).optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_FROM: z.string().email().default('no-reply@mail.sammeet.uz'),
  SMTP_FROM_NAME: z.string().default('SamMeet'),
  // Recordings are made in the recorder's browser (owner decision 2026-12-15); the server records nothing. The bucket below
  // only holds what was recorded before: it stays downloadable and deletable with the S3 settings above and FILE_MASTER_KEY.
  RECORDING_BUCKET: z.string().min(3).default('davra-recordings'),
  RECORDING_S3_REGION: z.string().min(1).default('us-east-1'),
  // BYOK (customer-held keys, Vault Transit): by default a customer's Vault address must be public https (SSRF guard).
  // Self-hosted installations whose Vault lives on a private network set this to 1 (private addresses and http accepted).
  BYOK_ALLOW_PRIVATE_VAULT: z.enum(['0', '1', 'true', 'false']).default('0').transform((v) => v === '1' || v === 'true'),
  // Admin console user management is optional: without these the user-management endpoints answer 503.
  // The client is a confidential service-account client limited to view-users, manage-users, view-realm, query-users.
  KEYCLOAK_ADMIN_URL: z.string().url().optional(), // e.g. http://host:8180/auth
  KEYCLOAK_ADMIN_REALM: z.string().min(1).default('davrabox'),
  KEYCLOAK_ADMIN_REALM_CLIENT_ID: z.string().min(1).default('davrabox-admin-api'),
  KEYCLOAK_ADMIN_CLIENT_SECRET: z.string().min(8).optional(),
  // Retention (privacy/retention.job.ts). The audit log is never deleted by it.
  RETENTION_RECORDINGS_DAYS: z.coerce.number().int().min(1).max(3650).default(90),
  RETENTION_FILES_DAYS: z.coerce.number().int().min(1).max(3650).default(90),
  RETENTION_SIGNUP_EVENTS_DAYS: z.coerce.number().int().min(1).max(3650).default(90),
  RETENTION_MEETINGS_DAYS: z.coerce.number().int().min(1).max(3650).default(365),
  // Error tracking (GlitchTip, Sentry-compatible): empty = disabled, nothing is loaded or sent. Validated at start-up, never fatal.
  GLITCHTIP_DSN: z.string().optional(),
  GLITCHTIP_ENVIRONMENT: z.string().optional(),
  GLITCHTIP_RELEASE: z.string().optional(),
  // Monitoring (docs/monitoring.md). The API's own threshold alerter sends to Telegram only when both values are set;
  // otherwise it writes `"msg":"alert"` log lines. SYNTHETIC_PROBE_TOKEN turns on GET /health/checkin (404 while unset).
  // Never fatal: a malformed value only switches the feature off (and says so in the log), it cannot stop the API.
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_CHAT_ID: z.string().optional(),
  ALERT_SITE_NAME: z.string().max(40).optional(),
  SYNTHETIC_PROBE_TOKEN: z.string().optional(),
  METRICS_PORT: z.coerce.number().int().default(9100),
  METRICS_HOST: z.string().default('0.0.0.0'),
  API_PORT: z.coerce.number().int().default(3000),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  MEETING_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(600),
  // SIEM forwarding of audit rows (off unless the URL is set). https only; plain http is accepted for localhost (tests).
  AUDIT_WEBHOOK_URL: z.preprocess(emptyIsUnset, z
    .string()
    .url()
    .refine((u) => {
      const x = new URL(u);
      return x.protocol === 'https:' || (x.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(x.hostname));
    }, 'must be https (http only for localhost)')
    .optional()),
  AUDIT_WEBHOOK_SECRET: z.preprocess(emptyIsUnset, z.string().min(16).optional()),
  AUDIT_FORWARD_INTERVAL_MS: z.coerce.number().int().min(100).max(3_600_000).default(5000),
}).refine((c) => !c.AUDIT_WEBHOOK_URL || !!c.AUDIT_WEBHOOK_SECRET, { path: ['AUDIT_WEBHOOK_SECRET'], message: 'required when AUDIT_WEBHOOK_URL is set' });

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const keys = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid configuration: ${keys}`);
  }
  return parsed.data;
}
