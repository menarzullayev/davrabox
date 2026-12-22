#!/usr/bin/env bash
# Starts (up) or removes (down) the throw-away stack the browser e2e suites run against: Postgres, Keycloak with the dev
# realm (users admin.demo and user.demo, plus owner.demo, the platform administrator), LiveKit, MinIO, Caddy on https://localhost:8443, the API on :3000, the built
# web app (vite preview) on :5173 and face-service and clamd stand-ins on :58090 and :53310. All passwords are generated here for this run and written to $E2E_STACK_DIR/env.
#   bash apps/e2e/ci-stack.sh up       # needs `pnpm install` and `pnpm --filter "@davrabox/web..." build` done
#   set -a; . "$E2E_STACK_DIR/env"; set +a; bash apps/e2e/run-suite.sh
#   bash apps/e2e/ci-stack.sh down
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
dir="${E2E_STACK_DIR:-${RUNNER_TEMP:-/tmp}/davra-e2e}"
dc() { docker compose -p davra-e2e --env-file "$dir/compose.env" -f "$root/deploy/compose/docker-compose.yml" -f "$root/deploy/compose/docker-compose.e2e.yml" "$@"; }

if [ "${1:-}" = down ]; then
  [ -f "$dir/compose.env" ] || exit 0
  [ -f "$dir/api.pid" ] && kill "$(cat "$dir/api.pid")" 2>/dev/null || true
  [ -f "$dir/web.pid" ] && kill "$(cat "$dir/web.pid")" 2>/dev/null || true
  [ -f "$dir/face.pid" ] && kill "$(cat "$dir/face.pid")" 2>/dev/null || true
  [ -f "$dir/clamd.pid" ] && kill "$(cat "$dir/clamd.pid")" 2>/dev/null || true
  dc down -v --remove-orphans
  exit 0
fi
[ "${1:-}" = up ] || { echo "usage: $0 up|down" >&2; exit 2; }

mkdir -p "$dir"
r() { openssl rand -hex "${1:-12}"; }
demo="Pw-$(r 9)"
cat >"$dir/compose.env" <<ENV
POSTGRES_PASSWORD=$(r)
APP_DB_PASSWORD=$(r)
KEYCLOAK_DB_PASSWORD=$(r)
REDIS_PASSWORD=$(r)
KEYCLOAK_ADMIN_PASSWORD=$(r)
DEMO_USER_PASSWORD=$demo
ADMIN_API_CLIENT_SECRET=$(r 20)
LIVEKIT_API_KEY=e2e$(r 4)
LIVEKIT_API_SECRET=$(r 20)
S3_ACCESS_KEY=e2e$(r 6)
S3_SECRET_KEY=$(r 16)
FILE_MASTER_KEY=$(openssl rand -base64 32)
FACE_SERVICE_TOKEN=$(r 24)
LAN_IP=127.0.0.1
PUBLIC_HOST=localhost:8443
DAVRA_TUNNEL_HOST=e2e.invalid
ENV
chmod 600 "$dir/compose.env"
set -a; . "$dir/compose.env"; set +a

# Variables of the suites and of the API process.
cat "$dir/compose.env" >"$dir/env"
cat >>"$dir/env" <<ENV
E2E_BASE_URL=https://localhost:8443
E2E_KEYCLOAK_URL=http://127.0.0.1:8180/auth
KEYCLOAK_ADMIN_URL=http://127.0.0.1:8180/auth
KEYCLOAK_ADMIN_CLIENT_SECRET=$ADMIN_API_CLIENT_SECRET
MIGRATE_DATABASE_URL=postgres://davra_admin:$POSTGRES_PASSWORD@127.0.0.1:55432/davra
DATABASE_URL=postgres://davra_app:$APP_DB_PASSWORD@127.0.0.1:55432/davra
KEYCLOAK_ISSUER=https://localhost:8443/auth/realms/davrabox
KEYCLOAK_JWKS_URL=http://127.0.0.1:8180/auth/realms/davrabox/protocol/openid-connect/certs
LIVEKIT_URL=wss://localhost:8443/livekit
LIVEKIT_API_URL=http://127.0.0.1:7880
S3_ENDPOINT=http://127.0.0.1:59000
FACE_SERVICE_URL=http://127.0.0.1:58090
E2E_FACE_STUB_URL=http://127.0.0.1:58090
CLAMAV_HOST=127.0.0.1
CLAMAV_PORT=53310
CORS_ORIGINS=https://localhost:8443
SIGNUP_IP_PER_HOUR=1000
SIGNUP_DAILY_CAP=100000
ENV
chmod 600 "$dir/env"

dc up -d --wait --wait-timeout 240 postgres keycloak livekit minio caddy
for i in $(seq 1 90); do curl -sf http://127.0.0.1:8180/auth/realms/davrabox >/dev/null && break; sleep 2; done
curl -sf http://127.0.0.1:8180/auth/realms/davrabox >/dev/null

set -a; . "$dir/env"; set +a
cd "$root"
pnpm --filter @davrabox/api migrate
# The database is the only source of organisations and roles (ADR 0004): sign-in never creates them from token claims.
# Seed the dev realm's organisation "demo" with admin.demo as its admin, as sign-up and an invitation would; user.demo
# becomes a member on first sign-in.
kc_token=$(curl -sf -d grant_type=client_credentials -d client_id=davrabox-admin-api -d "client_secret=$ADMIN_API_CLIENT_SECRET" \
  http://127.0.0.1:8180/auth/realms/davrabox/protocol/openid-connect/token | node -pe 'JSON.parse(require("fs").readFileSync(0)).access_token')
admin_sub=$(curl -sf -H "Authorization: Bearer $kc_token" "http://127.0.0.1:8180/auth/admin/realms/davrabox/users?username=admin.demo&exact=true" \
  | node -pe 'JSON.parse(require("fs").readFileSync(0))[0].id')
docker exec -e PGPASSWORD="$POSTGRES_PASSWORD" davra-e2e-postgres psql -h 127.0.0.1 -U davra_admin -d davra -v ON_ERROR_STOP=1 -q \
  -c "SELECT 1 FROM provision_user('demo', 'Demo', '$admin_sub', 'admin.demo@davrabox.local', 'Admin Demo', 'org_admin')" >/dev/null
# The platform administrator (platform.e2e.mjs): the API reads the list once, when it starts.
PLATFORM_OWNER_SUBS=$(node "$root/apps/e2e/seed-owner.mjs")
export PLATFORM_OWNER_SUBS
echo "PLATFORM_OWNER_SUBS=$PLATFORM_OWNER_SUBS" >>"$dir/env"
# The face service's stand-in (apps/e2e/face-stub.mjs): the real one needs its models and a live head-turning person.
nohup node "$root/apps/e2e/face-stub.mjs" >"$dir/face.log" 2>&1 &
echo $! >"$dir/face.pid"
for i in $(seq 1 20); do curl -sf http://127.0.0.1:58090/healthz >/dev/null && break; sleep 0.5; done
# clamd's stand-in (apps/e2e/clamd-stub.mjs): chat files are scanned for real by the API, only EICAR is "infected".
nohup node "$root/apps/e2e/clamd-stub.mjs" >"$dir/clamd.log" 2>&1 &
echo $! >"$dir/clamd.pid"
nohup pnpm --filter @davrabox/api start >"$dir/api.log" 2>&1 &
echo $! >"$dir/api.pid"
nohup pnpm --filter @davrabox/web exec vite preview >"$dir/web.log" 2>&1 &
echo $! >"$dir/web.pid"
for i in $(seq 1 60); do curl -skf https://localhost:8443/app >/dev/null && curl -skf https://localhost:8443/api/healthz >/dev/null 2>&1 && break; sleep 2; done
curl -skf https://localhost:8443/app >/dev/null || { echo "web is not reachable through Caddy"; tail -20 "$dir/web.log" "$dir/api.log"; exit 1; }
echo "stack is up; variables for the suites: $dir/env"
