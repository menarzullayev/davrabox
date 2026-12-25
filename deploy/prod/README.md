# DavraBox production bundle (one Linux host, Docker Compose)

Verified on 2026-11-24 by starting every service from the published GHCR images on a clean machine: migrations applied,
Keycloak imported the production realm in production mode (`start`, not `start-dev`), the API answered `/healthz` through Caddy,
the web app carried the strict CSP and HSTS, and the Keycloak admin console, master realm, metrics and health paths returned 404 on the public site.
Not verified in that run: real TLS issuance (needs a public DNS name), LiveKit media from outside the host, ClamAV scans and MinIO uploads with real files.

## Host requirements
- Linux with Docker Engine 24+ and Compose v2, root or docker group, 4 vCPU / 8 GB RAM / 40 GB disk minimum (ClamAV 2 GB, Keycloak 1.5 GB, LiveKit 2 GB limits).
- Public IPv4, DNS `A` record for `PUBLIC_HOST` pointing at it.
- Firewall: allow **80/tcp, 443/tcp, 443/udp, 7881/tcp, 7882/udp, 3478/udp, 52000-52019/udp**. Nothing else is published (Keycloak's operator console binds to 127.0.0.1:8180).
- Without all of those ports WebRTC video does not reach participants outside the host's network (measured on a firewalled shared server: only 80/443 were open and media failed).

## First start
```
cd deploy/prod
cp .env.example .env              # fill every value; generate secrets with: openssl rand -base64 36
docker compose --env-file .env pull
docker compose --env-file .env up -d
```
`migrate` runs once and must finish with exit 0 before `api` starts. Check: `docker compose ps`, then `curl -sf https://$PUBLIC_HOST/api/healthz`.

### Second factor (optional for everybody, owner decision 2026-12-25)
The production realm uses the flow `browser-personal-2fa` (`scripts/keycloak-onboarding.mjs`): only people who turned two-step sign-in on in their profile are asked for a code. Nobody is forced, admins included. To switch enforcement on later (TOTP mandatory for `org_admin`, OTP or passkey for members who enrolled), once Keycloak is up:
```
ssh -L 8180:127.0.0.1:8180 <host>          # in another terminal
KEYCLOAK_URL=http://127.0.0.1:8180/auth KEYCLOAK_ADMIN_PASSWORD=... node scripts/keycloak-admin-2fa.mjs          # ON
KEYCLOAK_URL=http://127.0.0.1:8180/auth KEYCLOAK_ADMIN_PASSWORD=... node scripts/keycloak-admin-2fa.mjs --off   # OFF again
```
The e2e suites for the second factor are not part of `pnpm test`; run `pnpm --filter @davrabox/e2e test:2fa` after turning it ON.
Create the first organization admin in the Keycloak console (same tunnel, realm `davrabox`): attribute `org_slug`, realm role `org_admin`.

## Shared host behind a Cloudflare tunnel (`docker-compose.shared-host.yml`)
For a host that also runs other services (for example one 2-OCPU / 12 GB arm64 VM) and reaches the web through a Cloudflare tunnel.
Images are multi-arch (linux/amd64 and linux/arm64) from the Publish workflow.
- `.env`: `SITE_ADDRESS=http://:8088`, `SIGNUP_TRUSTED_PROXY_HOPS=2`, `TURN_HOST=turn.<your domain>` (DNS-only `A` record to the host).
- Tunnel ingress: `PUBLIC_HOST` -> `http://127.0.0.1:8088` (also `www.PUBLIC_HOST`, which Caddy redirects to `PUBLIC_HOST`).
  Production: tunnel `sammeet` (`/etc/cloudflared/sammeet.yml`, unit `cloudflared-sammeet.service`, its own origin certificate `/etc/cloudflared/sammeet-cert.pem`). The host runs other tunnels with a shared `/etc/cloudflared/config.yml`: always pass `--config /etc/cloudflared/sammeet.yml` and the tunnel id to `cloudflared tunnel route dns`, or the record lands on another tunnel.
- Firewall (cloud security list and host iptables): **80/tcp** (certificate for `TURN_HOST` only), **443/tcp** (TURN over TLS), **7881/tcp**, **7882/udp**.
- Resource slice, created once on the host. All containers join it; the other services on the host get twice its CPU weight when both are busy:
```
sudo tee /etc/systemd/system/davrabox.slice <<'UNIT'
[Slice]
MemoryMax=5G
CPUWeight=50
UNIT
sudo systemctl daemon-reload && sudo systemctl start davrabox.slice
```
- `.env`: `COMPOSE_FILE=docker-compose.yml:docker-compose.shared-host.yml`. With it every `docker compose --env-file .env ...` command of this page and of the runbooks uses both files; **without it they start LiveKit and Caddy with the wrong ports**.
- Start: `docker compose --env-file .env up -d`. LiveKit restarts until Caddy has the `TURN_HOST` certificate (first start, about a minute).
- LiveKit reads the TURN certificate only at start, and Caddy renews it 30 days before expiry: `monitoring/install.sh` installs a systemd timer that restarts LiveKit once a month at a quiet hour (running meetings end). The watchdog warns when the certificate that TURN serves is about to expire.

## Upgrade: Keycloak gets its own database role (`davra_keycloak`)
Keycloak no longer connects as `davra_admin`. Its role owns only the `keycloak` database. On an existing host, once:
```
# 1. add a value to .env (openssl rand -base64 36):  KEYCLOAK_DB_PASSWORD=...
# 2. recreate postgres so it gets the value, then move the role and the keycloak database (idempotent):
docker compose --env-file .env up -d postgres
./keycloak-db-role.sh
# 3. start Keycloak with the new role
docker compose --env-file .env up -d keycloak
```
A fresh host gets the role from the init script. Compose refuses to start while `KEYCLOAK_DB_PASSWORD` is empty.

## Update
Pick a tag from the Publish workflow (`sha-<commit>` or `vX.Y.Z`), set `DAVRA_TAG` in `.env`, then:
```
docker compose --env-file .env pull api web
docker compose --env-file .env up -d      # re-runs migrate, then recreates api/web
```
Migrations only move forward. To roll back the code, set the previous tag; a migration that already ran is NOT undone (there are no down migrations).

One command does all of it: `sudo bash deploy/prod/deploy.sh sha-<7 characters>` (images, no meeting running, backup, code,
migrations, api/web/face, health, public pages). When the release does not become healthy and brought no migration, it puts
the previous one back by itself. Files mounted into Caddy, Keycloak and LiveKit still need those services restarted by hand.

## Delete an organization (or reset test data)

Never delete organizations with hand-written SQL: a still-valid sign-in token would re-create the organization on its next
request. `./delete-org.sh <slug>` prints what would go (dry run); `--yes` first writes a database dump to `backups/` (it holds
every organization: readable by the operator only, removed by the next run once it is a week old), then
deletes the organization and retires its slug (an old token now gets 403 "organization closed"). The trial mailbox record
is kept so a deleted trial cannot be restarted with the same address; for a test/staging reset add `--forget-signup`.
On the shared host add the overlay: `COMPOSE_EXTRA="-f docker-compose.shared-host.yml" sudo -E ./delete-org.sh <slug> --yes`.

## Rotate a secret
Full steps for every secret, what breaks, and the incident checklist: `docs/runbook-secrets.md`. Short form: change the value in `.env`, then `docker compose --env-file .env up -d` (containers using it are recreated). Special cases:
- `LIVEKIT_API_KEY/SECRET`: update both, restart `livekit` and `api` together; running meetings end.
- `POSTGRES_PASSWORD`/`APP_DB_PASSWORD`/`KEYCLOAK_DB_PASSWORD`: also run `ALTER ROLE ... PASSWORD` inside Postgres (the init script only runs on an empty data directory).
- `FILE_MASTER_KEY`: files and meeting recordings already stored are encrypted under the old key; do not change it without re-encrypting them. The host's "show passcode" copy of meeting passcodes is encrypted under a key derived from it (unless `PASSCODE_KEY` is set): after a change, older meetings show no passcode to their host (joins are unaffected, they check the hash).
- `ADMIN_API_CLIENT_SECRET`: also update the `davrabox-admin-api` client secret in Keycloak.

## Probes, rate limits, shutdown
- `GET /api/healthz` is liveness (never touches a dependency). `GET /api/readyz` is readiness: Postgres, the media server's API and Redis, one boolean each, 503 when Postgres or the media server is down (Redis alone down is `degraded`, HTTP 200). The API container's Docker healthcheck runs `node dist/healthcheck.js /readyz` (the image is distroless: no shell, no curl).
- Rate limits are shared between API instances through the compose `redis` service (`REDIS_URL` with `REDIS_PASSWORD`, keys `davra:rl:*`; it has no persistence, so counters reset when it restarts). Without `REDIS_URL` they are counted per instance and the API logs a warning. `SIGNUP_TRUSTED_PROXY_HOPS` (default 1 = Caddy alone) is the single rule for the client address used by every limit: set it to 2 behind a Cloudflare tunnel, or clients can choose their own limit key.
- SIGTERM drains in-flight requests, closes the database pools and exits (`stop_grace_period: 30s`); proven on the real image by `scripts/check-graceful-shutdown.sh`.
- Security test record: `docs/security-testing.md`.

## Meeting recording
Recordings are made in the recorder's browser and saved on their own computer (owner decision 2026-12-15); the server runs no recorder and stores no recording. See `docs/recording.md`.

## Beta app downloads (`/downloads/`)

Caddy serves `deploy/prod/downloads/` (git-ignored) at `/downloads/`: the Android APK, the Windows installer,
`manifest.json` (read by the landing page) and `SHA256SUMS`. Fill it from successful GitHub Actions builds on main,
from a machine with `gh` signed in:

```sh
node scripts/publish-downloads.mjs --upload <user>@<host>:<repo dir>/deploy/prod/downloads --ssh-key <key file>
```

Without run ids the newest successful `android.yml` / `desktop.yml` runs on main are used (`--android-run`,
`--windows-run` pick others). Packages are copied first and the manifest last; `sha256sum -c` must pass on the server
before the new `manifest.json` goes live; older packages are then removed.

When the uplink of the machine running the script is slow, add `--server-fetch`: the server downloads the packages
itself from the same CI artifacts (about a minute for both on the server, against hours over a slow home uplink):

```sh
node scripts/publish-downloads.mjs --upload <user>@<host>:<repo dir>/deploy/prod/downloads --ssh-key <key file> --server-fetch
```

The script still downloads and hashes every package locally. For each package it asks GitHub for the artifact's
short-lived signed download URL and passes it to the server on stdin: the GitHub token stays on this machine, and the
URL is never on a command line. The server keeps a package only when its SHA-256 equals the local hash. Only
`SHA256SUMS` and `manifest.json` are copied from this machine. The server needs `curl`, `python3` and `sha256sum`.
The builds are unsigned betas (the landing page says so and shows the checksums). After the first deploy of this
change, recreate Caddy once so it mounts the folder: `docker compose ... up -d --force-recreate caddy`.

## Email, password reset, Google / Microsoft sign-in

Keycloak sends the verification and password-reset emails through Brevo (`KC_SMTP_*` in `.env`) and offers Google /
Microsoft sign-in (`IDP_*`). Both are applied to the realm by `scripts/keycloak-onboarding.mjs` after a Keycloak restart
(the email theme is a mounted folder). Owner steps, redirect URIs, DNS (`scripts/cloudflare-mail-dns.mjs`) and the exact
commands: [docs/email-and-social-signin.md](../../docs/email-and-social-signin.md).

## Disk: old release images

Each release leaves about 1 GB of images behind and nothing removes them by itself. When the disk passes 80 %, list the
`ghcr.io/menarzullayev/davrabox-{api,web,face}` tags with `docker images`, keep the running one and the two before it (for a
rollback), and remove the others by name with `docker rmi` (never `docker system prune`: other projects share this server).

## Help assistant

See `docs/help-assistant.md`. `.env`: `ANTHROPIC_API_KEY` (empty = FAQ mode), `ASSISTANT_DAILY_USD_CAP`,
`PLATFORM_OWNER_SUBS`; then `docker compose ... up -d api`.

## Backups
Nightly at 21:30 UTC (02:30 Tashkent) `davrabox-backup.timer` runs `deploy/prod/backup/backup.sh`: `pg_dump` of `davra` and
`keycloak` (checked with `pg_restore --list`), the roles, `.env`, `secrets/` and the Caddy certificates into
`/opt/davrabox/backups/<UTC time>/` (kept 7 days), MinIO mirrored over the S3 API into `/opt/davrabox/backups/minio-mirror`,
then an **encrypted off-site copy with restic** (retention 7 daily / 4 weekly / 6 monthly, read back and checked every night).
Failures raise a healthcheck ping, a webhook, a command and Prometheus metrics. The off-site target and its keys live in
`/etc/davrabox/backup.env` (template `backup/backup.env.example`); **keep `RESTIC_PASSWORD` outside the server**.
Install or update after a change to the scripts:
```
sudo deploy/prod/backup/install.sh
sudo davrabox-backup init                       # once, after filling /etc/davrabox/backup.env
sudo systemctl start davrabox-backup && journalctl -u davrabox-backup -n 30     # a run by hand
```
Restore (`davrabox-restore`: full server, one database, one user's rows, one object) and the provider choice: the Uzbek runbook
`docs/backup-restore.md`. CI proves the restore on every change (`.github/workflows/backup.yml`).

## Monitoring, alerts and error tracking
```
docker compose --env-file .env -f docker-compose.observability.yml up -d     # Prometheus, Alertmanager (to Telegram), Grafana, GlitchTip, blackbox, node-exporter
```
Self-hosted, nothing public except GlitchTip's event ingest through Caddy at `/_obs`. The Telegram bot token and chat id are files in `deploy/prod/secrets/` (git-ignored).
Setup (BotFather, chat id, GlitchTip projects and DSNs, SSH tunnel to Grafana), the alert list and the verification record are in `docs/observability.md`.
Validate the configuration with `deploy/prod/observability/check.sh`.

## Known limits (accepted or open)
- **Backups**: nightly, local plus encrypted off-site once `/etc/davrabox/backup.env` names a target (see Backups above). RPO up to 24 h (no WAL archiving).
- Single host, single instance of each service: no failover.
- Postgres, MinIO and ClamAV traffic is unencrypted on the internal Docker network.
- Monitoring and alerting are a separate, optional file (`docker-compose.observability.yml`): see `docs/observability.md`. Its data is not backed up either.
- The MinIO image comes from `cgr.dev`; when that registry fails (it did on 2026-11-24, HTTP 500) pulls fail until it recovers.
