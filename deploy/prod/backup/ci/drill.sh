#!/usr/bin/env bash
# Restore drill (CI, .github/workflows/backup.yml): proves that backup.sh + restore.sh bring the data back.
# Uses the production compose file for postgres and minio (same images, names, networks and volumes), the real
# migrations, a second MinIO as the "off-site" target, and a small HTTP listener for the alert hooks. Then:
#   seed -> backup x2 -> fingerprint -> WIPE everything (containers, volumes, local backups, .env) -> fetch + full restore
#   -> same fingerprint; then single-database rollback, single-user restore, single-object restore, failure alert,
#   retention policy and a damaged repository being detected.
# Run as root on a throw-away Linux host with Docker:  sudo -E deploy/prod/backup/ci/drill.sh
# NEVER on a server with real data: it deletes the compose project's volumes.
set -Eeuo pipefail
here="$(dirname "$(readlink -f "$0")")"
repo="$(readlink -f "$here/../../../..")"
W="${DRILL_DIR:-/tmp/davrabox-drill}"
export DEPLOY_DIR="$repo/deploy/prod"
[[ "${CI:-}" == true || "${DRILL_I_KNOW:-}" == yes ]] || { echo "refusing to run outside CI (set DRILL_I_KNOW=yes on a throw-away host)" >&2; exit 1; }
[[ ! -e "$DEPLOY_DIR/.env" ]] || { echo "$DEPLOY_DIR/.env exists: refusing (this would wipe its data)" >&2; exit 1; }

rm -rf "$W"; mkdir -p "$W"
step() { echo; echo "::group::$*"; }
endstep() { echo "::endgroup::"; }
fail() { echo "::error::DRILL FAILED: $*"; exit 1; }
rnd() { openssl rand -hex "${1:-16}"; }

step "Set up throw-away secrets, config and the off-site target"
cat >"$DEPLOY_DIR/.env" <<EOF
PUBLIC_HOST=localhost
SITE_ADDRESS=localhost
ACME_EMAIL=ci@example.org
DAVRA_TAG=ci
POSTGRES_PASSWORD=$(rnd)
APP_DB_PASSWORD=$(rnd)
KEYCLOAK_DB_PASSWORD=$(rnd)
REDIS_PASSWORD=$(rnd)
FACE_SERVICE_TOKEN=$(rnd)
KEYCLOAK_ADMIN_PASSWORD=$(rnd)
ADMIN_API_CLIENT_SECRET=$(rnd)
LIVEKIT_API_KEY=ci
LIVEKIT_API_SECRET=$(rnd)
S3_ACCESS_KEY=ci$(rnd 6)
S3_SECRET_KEY=$(rnd)
FILE_MASTER_KEY=$(openssl rand -base64 32)
EOF
chmod 600 "$DEPLOY_DIR/.env"
mkdir -p "$DEPLOY_DIR/secrets" && echo "telegram-$(rnd 8)" >"$DEPLOY_DIR/secrets/telegram_bot_token"

OFF_USER="off$(rnd 6)"; OFF_PASS="$(rnd)"
MINIO_IMAGE="$(sed -n 's/^ *image: \(cgr.dev\/chainguard\/minio[^ ]*\).*/\1/p' "$DEPLOY_DIR/docker-compose.yml")"
docker network create drill-offsite >/dev/null
docker run -d --name drill-offsite --network drill-offsite -e MINIO_ROOT_USER="$OFF_USER" -e MINIO_ROOT_PASSWORD="$OFF_PASS" \
  "$MINIO_IMAGE" server /data --address :9000 >/dev/null

# Alert hook listener: every request is appended to hook.log as "<path> <body>".
cat >"$W/hook.py" <<'EOF'
import http.server, sys
log = sys.argv[1]
class H(http.server.BaseHTTPRequestHandler):
    def handle_any(self):
        n = int(self.headers.get('Content-Length') or 0)
        body = self.rfile.read(n).decode() if n else ''
        with open(log, 'a') as f: f.write(f"{self.path} {body}\n")
        self.send_response(200); self.end_headers()
    do_GET = do_POST = do_HEAD = handle_any
    def log_message(self, *a): pass
http.server.HTTPServer(('127.0.0.1', 58080), H).serve_forever()
EOF
touch "$W/hook.log"
python3 "$W/hook.py" "$W/hook.log" &
HOOK_PID=$!
trap 'kill $HOOK_PID 2>/dev/null || true' EXIT

write_config() { # $1 = file, $2 = restic password
  cat >"$1" <<EOF
OFFSITE_ENABLED=true
RESTIC_PASSWORD=$2
RESTIC_REPOSITORY=s3:http://drill-offsite:9000/sammeet-backup
AWS_ACCESS_KEY_ID=$OFF_USER
AWS_SECRET_ACCESS_KEY=$OFF_PASS
AWS_DEFAULT_REGION=us-east-1
RESTIC_NETWORK=drill-offsite
BACKUP_HOST=sammeet-drill
BACKUP_DIR=$W/backups
RESTIC_CACHE=$W/cache
METRICS_FILE=$W/metrics/davrabox_backup.prom
DEPLOY_DIR=$DEPLOY_DIR
COMPOSE_EXTRA=
HEALTHCHECK_URL=http://127.0.0.1:58080/hc
ALERT_WEBHOOK_URL=http://127.0.0.1:58080/hook
ALERT_COMMAND='echo "\$BACKUP_STAGE" > $W/alert-command.out'
PRUNE_WEEKDAY=$(date -u +%u)
CHECK_DATA_WEEKDAY=$(date -u +%u)
CHECK_READ_DATA_SUBSET=100%
EOF
  chmod 600 "$1"
}
write_config "$W/backup.env" "$(openssl rand -base64 33)"
export BACKUP_CONFIG="$W/backup.env"
# shellcheck source=../common.sh
. "$here/../common.sh"
B="$here/../backup.sh"
R="$here/../restore.sh"
endstep

wait_services() {
  local i
  for i in $(seq 1 90); do
    docker exec "$PG_CONTAINER" sh -c 'pg_isready -U "$POSTGRES_USER" -q' 2>/dev/null \
      && psql_live -d davra -tAc 'select 1' >/dev/null 2>&1 && break
    sleep 2
  done
  psql_live -d davra -tAc 'select 1' >/dev/null
  for i in $(seq 1 60); do rclone_live -- lsd live: >/dev/null 2>&1 && return 0; sleep 2; done
  fail "minio did not come up"
}

step "Start postgres + minio from the production compose file and apply the real migrations"
dc up -d postgres minio
wait_services
psql_live -d davra -c 'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())'
for f in "$repo"/apps/api/migrations/*.sql; do
  psql_live -d davra -1 -f - <"$f" >/dev/null || fail "migration $(basename "$f")"
  psql_live -d davra -c "INSERT INTO schema_migrations (name) VALUES ('$(basename "$f")')" >/dev/null
done
echo "$(ls "$repo"/apps/api/migrations/*.sql | wc -l) migrations applied"
endstep

ORG=11111111-1111-4111-8111-111111111111
U1=22222222-2222-4222-8222-222222222222
U2=33333333-3333-4333-8333-333333333333
M1=44444444-4444-4444-8444-444444444444
M2=55555555-5555-4555-8555-555555555555

step "Seed data: organisations, users, meetings, files, a Keycloak table, objects, Caddy volume"
psql_live -d davra <<SQL
INSERT INTO organizations (id, slug, name) VALUES ('$ORG', 'drill-org', 'Drill organisation');
INSERT INTO organizations (slug, name) SELECT 'bulk-' || g, 'Bulk org ' || g FROM generate_series(1, 300) g;
INSERT INTO users (id, org_id, external_sub, email, display_name, role) VALUES
  ('$U1', '$ORG', 'kc-sub-1', 'one@drill.test', 'Bir Foydalanuvchi', 'org_admin'),
  ('$U2', '$ORG', 'kc-sub-2', 'two@drill.test', 'Ikki Foydalanuvchi', 'member');
INSERT INTO meetings (id, org_id, code, title, host_user_id) VALUES
  ('$M1', '$ORG', '12345678901', 'Drill meeting of user one', '$U1'),
  ('$M2', '$ORG', '12345678902', 'Meeting of user two', '$U2');
INSERT INTO meeting_files (org_id, meeting_id, uploader_id, name, size_bytes, mime, sha256, object_key, wrapped_key)
  SELECT '$ORG', '$M1', '$U1', 'file-' || g || '.bin', 1024, 'application/octet-stream', repeat('a', 64), 'drill/u1-' || g, 'wrapped-' || g
  FROM generate_series(1, 5) g;
INSERT INTO meeting_files (org_id, meeting_id, uploader_id, name, size_bytes, mime, sha256, object_key, wrapped_key)
  VALUES ('$ORG', '$M2', '$U2', 'two.bin', 1024, 'application/octet-stream', repeat('b', 64), 'drill/u2-1', 'wrapped-u2');
SQL
psql_live -d keycloak <<SQL
CREATE TABLE user_entity (id text PRIMARY KEY, username text NOT NULL, email text);
INSERT INTO user_entity SELECT 'kc-sub-' || g, 'user' || g, 'user' || g || '@drill.test' FROM generate_series(1, 50) g;
ALTER TABLE user_entity OWNER TO davra_keycloak;
SQL
mkdir -p "$W/seed/davra-files/drill" "$W/seed/attendance-photos"
for i in 1 2 3 4 5; do head -c $((RANDOM * 8 + 1000)) /dev/urandom >"$W/seed/davra-files/drill/u1-$i"; done
head -c 4096 /dev/urandom >"$W/seed/davra-files/drill/u2-1"
head -c $((6 * 1024 * 1024)) /dev/urandom >"$W/seed/attendance-photos/big.bin"
for b in davra-files attendance-photos; do
  rclone_live -v "$W/seed:/seed:ro" -- copy "/seed/$b" "live:$b"
done
docker volume create --label com.docker.compose.project=davrabox --label com.docker.compose.volume=caddy-data davrabox_caddy-data >/dev/null
docker run --rm -v davrabox_caddy-data:/data "$(pg_image)" sh -c 'mkdir -p /data/caddy/certificates && head -c 3000 /dev/urandom > /data/caddy/certificates/site.key'
endstep

fingerprint() { # everything a restore must bring back, as sorted text
  local db
  for db in davra keycloak; do
    echo "== $db"
    psql_live -d "$db" -tA <<'SQL'
SELECT format('SELECT %L, count(*), md5(coalesce(string_agg(t::text, E''\n'' ORDER BY t::text), '''')) FROM %I t', tablename, tablename)
  FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename
\gexec
SELECT 'rls', relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' ORDER BY relname;
SELECT 'policy', polrelid::regclass::text, polname FROM pg_policy ORDER BY 2, 3;
SELECT 'grant', grantee, table_name, privilege_type FROM information_schema.role_table_grants WHERE grantee LIKE 'davra%' ORDER BY 2, 3, 4;
SELECT 'routine', p.proname, pg_get_userbyid(p.proowner), p.proacl::text FROM pg_proc p WHERE pronamespace = 'public'::regnamespace ORDER BY 2, 4;
SELECT 'trigger', tgrelid::regclass::text, tgname FROM pg_trigger WHERE NOT tgisinternal ORDER BY 2, 3;
SELECT 'sequence', sequencename, last_value FROM pg_sequences ORDER BY 2;
SELECT 'database', datname, pg_get_userbyid(datdba), has_database_privilege('davra_app', datname, 'CONNECT') FROM pg_database WHERE datname IN ('davra', 'keycloak') ORDER BY 2;
SELECT 'role', rolname, rolsuper, rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname LIKE 'davra%' ORDER BY 2;
SQL
  done
  echo "== minio"
  local b
  for b in $(rclone_live -- lsf live: --dirs-only | tr -d /); do
    rclone_live -- md5sum "live:$b" | sed "s|  |  $b/|"
  done | sort
  echo "== caddy-data"
  docker run --rm -v davrabox_caddy-data:/data:ro "$(pg_image)" sh -c 'cd /data && find . -type f -exec sha256sum {} + | sort'
  echo "== secrets"
  (cd "$DEPLOY_DIR" && sha256sum secrets/*)
}

app_login() { # the application role signs in with the password in .env (roles came back with the right hashes)
  docker exec -e PGPASSWORD="$(env_get APP_DB_PASSWORD)" "$PG_CONTAINER" psql -h 127.0.0.1 -U davra_app -d davra -tAc \
    "SELECT 1" | grep -qx 1 || fail "davra_app could not sign in with the password in .env"
}

step "Off-site repository: init, first backup"
"$B" init
"$B" init   # second time: must notice the repository exists
"$B" run
grep -q '^davrabox_backup_last_status 1' "$METRICS_FILE" || fail "metrics do not show success"
grep -q '^/hc ' "$W/hook.log" || fail "healthcheck was not pinged"
endstep

step "Change data, second backup (deduplicated)"
psql_live -d davra -c "UPDATE organizations SET name = name || ' (renamed)' WHERE slug LIKE 'bulk-1%'"
"$B" run
[[ "$(restic_run -- snapshots --host sammeet-drill --json | grep -o '"short_id"' | wc -l)" == 2 ]] || fail "expected 2 snapshots"
cat "$METRICS_FILE"
fingerprint >"$W/fp-before.txt"
app_login
wc -l "$W/fp-before.txt"
endstep

step "WIPE: containers, volumes, local backups, restic cache, .env and secrets (server lost)"
cp "$DEPLOY_DIR/.env" "$W/env-original"
dc down -v --remove-orphans
docker volume rm -f davrabox_caddy-data davrabox_pgdata davrabox_minio-data >/dev/null 2>&1 || true
rm -rf "$W/backups" "$W/cache" "$DEPLOY_DIR/.env" "$DEPLOY_DIR/secrets"
[[ -z "$(docker volume ls -q --filter name=davrabox_)" ]] || fail "volumes still exist"
endstep

step "Full restore from the off-site copy (only backup.env, the escrowed secret, survived)"
"$R" fetch latest "$W/restore"
"$R" full "$W/restore" --yes
cmp -s "$DEPLOY_DIR/.env" "$W/env-original" || fail ".env was not restored"
wait_services
fingerprint >"$W/fp-after.txt"
diff -u "$W/fp-before.txt" "$W/fp-after.txt" || fail "restored data differs from the backed-up data"
app_login
echo "FULL RESTORE: identical ($(wc -l <"$W/fp-after.txt") fingerprint lines)"
endstep

step "Single database rollback (davra and keycloak)"
psql_live -d davra -c "DELETE FROM meeting_files; UPDATE organizations SET name = 'broken'"
psql_live -d keycloak -c "DROP TABLE user_entity"
"$R" db davra latest --yes
"$R" db keycloak latest --yes
fingerprint >"$W/fp-db.txt"
diff -u "$W/fp-before.txt" "$W/fp-db.txt" || fail "database rollback differs"
ls "$W"/backups/pre-restore-davra-*.dump >/dev/null || fail "no safety dump was kept"
endstep

step "Single user's data (user one's meeting and files deleted)"
psql_live -d davra -c "DELETE FROM meetings WHERE host_user_id = '$U1'"
fingerprint >"$W/fp-user-deleted.txt"
"$R" user "$U1" latest | tee "$W/user-dry.txt"
grep -q 'meeting_files.uploader_id' "$W/user-dry.txt" || fail "dry run did not report meeting_files"
fingerprint >"$W/fp-user-dry.txt"
diff -q "$W/fp-user-deleted.txt" "$W/fp-user-dry.txt" >/dev/null || fail "dry run changed data"
"$R" user "$U1" latest --apply
fingerprint >"$W/fp-user.txt"
diff -u "$W/fp-before.txt" "$W/fp-user.txt" || fail "user restore differs"
endstep

step "Single object"
rclone_live -- deletefile live:davra-files/drill/u1-3
"$R" object davra-files/drill/u1-3 latest
fingerprint >"$W/fp-object.txt"
diff -u "$W/fp-before.txt" "$W/fp-object.txt" || fail "object restore differs"
endstep

step "Failure alert: wrong repository password"
write_config "$W/bad.env" "wrong-password"
: >"$W/hook.log"
if BACKUP_CONFIG="$W/bad.env" "$B" run; then fail "a backup with a wrong password succeeded"; fi
grep -q '^/hook .*"status":"failure".*"stage":"offsite-upload"' "$W/hook.log" || { cat "$W/hook.log"; fail "webhook did not get the failure"; }
grep -q '^/hc/fail' "$W/hook.log" || fail "healthcheck /fail was not pinged"
grep -q '^offsite-upload$' "$W/alert-command.out" || fail "ALERT_COMMAND did not run"
grep -q '^davrabox_backup_last_status 0' "$W/metrics/davrabox_backup.prom" || fail "metrics do not show the failure"
[[ -z "$(find "$W/backups" -maxdepth 1 -name '.partial-*')" ]] || fail "a partial backup was left behind"
"$B" notify-failure   # the alert unit right after: must not report twice
[[ "$(grep -c '^/hook ' "$W/hook.log")" == 1 ]] || fail "failure reported twice"
endstep

step "Retention: 200 nightly snapshots -> 7 daily / 4 weekly / 6 monthly"
mapfile -t envs < <(for v in "${RESTIC_ENV_VARS[@]}"; do [[ -n "${!v:-}" ]] && echo "-e" && echo "$v"; done)
docker run --rm --network "$RESTIC_NETWORK" "${envs[@]}" --entrypoint sh "$RESTIC_IMAGE" -c '
  mkdir -p /r && now=$(date +%s)
  for d in $(seq 199 -1 0); do
    echo "$d" > /r/day
    restic backup --quiet --host retention-test --tag nightly --time "$(date -u -d "@$((now - d * 86400))" "+%Y-%m-%d %H:%M:%S")" /r >/dev/null
  done'
restic_run -- forget --host retention-test --tag nightly --group-by host,tags --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune >/dev/null
kept="$(restic_run -- snapshots --host retention-test --json | grep -o '"short_id"' | wc -l)"
oldest="$(restic_run -- snapshots --host retention-test --json | grep -o '"time":"[0-9-]*' | sort | head -1 | cut -d'"' -f4)"
echo "kept $kept snapshots, oldest $oldest"
[[ "$kept" -ge 12 && "$kept" -le 17 ]] || fail "retention kept $kept snapshots"
[[ "$(($(date -u +%s) - $(date -u -d "$oldest" +%s)))" -gt $((120 * 86400)) ]] || fail "oldest kept snapshot is not ~6 months old"
endstep

step "Integrity check reads all data, then detects a damaged repository"
"$B" check 100%
pack="$(docker run --rm --network drill-offsite -e RCLONE_CONFIG_O_TYPE=s3 -e RCLONE_CONFIG_O_PROVIDER=Minio \
  -e RCLONE_CONFIG_O_ENDPOINT=http://drill-offsite:9000 -e RCLONE_CONFIG_O_ACCESS_KEY_ID="$OFF_USER" \
  -e RCLONE_CONFIG_O_SECRET_ACCESS_KEY="$OFF_PASS" "$RCLONE_IMAGE" lsf -R --files-only o:sammeet-backup/data | head -1)"
docker run --rm --network drill-offsite -e RCLONE_CONFIG_O_TYPE=s3 -e RCLONE_CONFIG_O_PROVIDER=Minio \
  -e RCLONE_CONFIG_O_ENDPOINT=http://drill-offsite:9000 -e RCLONE_CONFIG_O_ACCESS_KEY_ID="$OFF_USER" \
  -e RCLONE_CONFIG_O_SECRET_ACCESS_KEY="$OFF_PASS" "$RCLONE_IMAGE" deletefile "o:sammeet-backup/data/$pack"
if "$B" check; then fail "check passed on a repository with a missing pack"; fi
echo "damage detected"
endstep

echo
echo "RESTORE DRILL PASSED: full restore, database rollback, single user, single object, alerts, retention and integrity check."
