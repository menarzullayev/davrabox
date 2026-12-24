#!/usr/bin/env bash
# Puts a published release on this server. Run on the server, as root, from anywhere in the checkout:
#   sudo bash deploy/prod/deploy.sh sha-1234567
# Order: images first (nothing changes when one is missing), backup, no meeting running, code, migrations, api + web + face,
# health and public pages. When the new release does not become healthy and brought no migration, the previous one comes back;
# with a migration it stays and says so (migrations only move forward, README "Upgrade").
#   --during-meetings   do not stop when a meeting is running (it is interrupted for some seconds)
set -euo pipefail

tag=${1:-}
during=${2:-}
[[ "$tag" =~ ^sha-[0-9a-f]{7}$ ]] || { echo "usage: deploy.sh sha-<7 characters> [--during-meetings]" >&2; exit 2; }
[ "$(id -u)" = 0 ] || { echo "run as root (sudo)" >&2; exit 1; }
cd "$(dirname "$0")"
[ -f .env ] || { echo "no .env here" >&2; exit 1; }
repo=$(cd ../.. && pwd)
owner=$(stat -c %U "$repo")
host=${PUBLIC_HOST:-sammeet.uz}
export COMPOSE_FILE=${COMPOSE_FILE:-$(sed -n 's/^COMPOSE_FILE=//p' .env)}
export COMPOSE_FILE=${COMPOSE_FILE:-docker-compose.yml}
dc() { docker compose -p davrabox --env-file .env "$@" </dev/null; }
say() { printf '\n== %s\n' "$*"; }
sql() { docker exec davrabox-postgres-1 sh -c "psql -U \$POSTGRES_USER -d \$POSTGRES_DB -Atc \"$1\"" </dev/null; }
set_tag() { sed -i "s/^DAVRA_TAG=.*/DAVRA_TAG=$1/" .env; }

previous=$(sed -n 's/^DAVRA_TAG=//p' .env)
[ -n "$previous" ] || { echo "DAVRA_TAG is not set in .env" >&2; exit 1; }
say "$previous -> $tag"

say "Images"
DAVRA_TAG=$tag dc pull -q migrate api web face

say "Meetings"
rooms=$(docker exec davrabox-redis-1 sh -c 'REDISCLI_AUTH="${REDIS_PASSWORD:-}" redis-cli --no-auth-warning hlen rooms' </dev/null | tr -dc '0-9')
[ -n "$rooms" ] || { echo "cannot tell whether a meeting is running" >&2; exit 1; }
if [ "$rooms" != 0 ] && [ "$during" != "--during-meetings" ]; then
  echo "$rooms meeting(s) running: try again later" >&2
  exit 3
fi

say "Backup"
systemctl start davrabox-backup.service

say "Code"
sudo -u "$owner" git -C "$repo" fetch -q origin main
sudo -u "$owner" git -C "$repo" merge-base --is-ancestor "${tag#sha-}" origin/main || { echo "$tag is not on main" >&2; exit 1; }
sudo -u "$owner" git -C "$repo" merge --ff-only -q "${tag#sha-}"

say "Migrations"
before=$(sql 'SELECT count(*) FROM schema_migrations')
set_tag "$tag"
if ! dc run --rm --no-deps migrate; then
  set_tag "$previous"
  echo "the migration failed: $previous keeps running" >&2
  exit 1
fi
after=$(sql 'SELECT count(*) FROM schema_migrations')
echo "$((after - before)) new"

healthy() {
  local s i state
  for i in $(seq 1 40); do
    state=""
    for s in api web face; do state+="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "davrabox-$s-1" 2>/dev/null || echo missing) "; done
    [[ "$state" =~ ^((healthy|running)\ ){3}$ ]] && return 0
    sleep 3
  done
  echo "api, web, face: $state" >&2
  return 1
}
pages() {
  local p code
  for p in / /app /help /api/readyz /auth/realms/davrabox/.well-known/openid-configuration; do
    code=$(curl -s -o /dev/null -w '%{http_code}' --retry 3 --retry-all-errors --max-time 15 "https://$host$p" || true)
    echo "$code $p"
    [ "$code" = 200 ] || return 1
  done
}

say "Release"
if dc up -d --no-deps api web face && healthy && pages; then
  bash monitoring/install.sh >/dev/null
  say "$tag is live"
  exit 0
fi

if [ "$after" != "$before" ]; then
  echo "$tag is not healthy. It brought migrations, so $previous was NOT put back: see 'docker logs davrabox-api-1'." >&2
  exit 1
fi
say "Not healthy: back to $previous"
set_tag "$previous"
dc up -d --no-deps api web face
healthy && echo "$previous runs again" >&2
exit 1
