# Shared settings and helpers of backup.sh and restore.sh (sourced, not run). See docs/backup-restore.md.
# shellcheck shell=bash disable=SC2034

# --- Configuration ------------------------------------------------------------------------------------------------------
# Root-only file with the off-site target and its keys (template: backup.env.example), in shell syntax.
BACKUP_CONFIG="${BACKUP_CONFIG:-/etc/davrabox/backup.env}"
if [[ -r "$BACKUP_CONFIG" ]]; then
  set -a
  # shellcheck disable=SC1090
  . "$BACKUP_CONFIG"
  set +a
fi

PROJECT="${COMPOSE_PROJECT:-davrabox}"
DEPLOY_DIR="${DEPLOY_DIR:-/opt/davrabox/repo/deploy/prod}"
ENV_FILE="${ENV_FILE:-$DEPLOY_DIR/.env}"
COMPOSE_EXTRA="${COMPOSE_EXTRA--f docker-compose.shared-host.yml}"
BACKUP_DIR="${BACKUP_DIR:-/opt/davrabox/backups}"
KEEP_DAYS="${KEEP_DAYS:-7}"
PG_CONTAINER="${PG_CONTAINER:-${PROJECT}-postgres-1}"
DATA_NETWORK="${DATA_NETWORK:-${PROJECT}_data}"
DATABASES=(davra keycloak)
# Volumes copied as tar files. caddy-data = TLS certificates and the ACME account (Caddy re-issues them if lost, but a
# rebuild then waits on Let's Encrypt rate limits). Missing volumes are skipped.
VOLUMES="${VOLUMES:-caddy-data}"

OFFSITE_ENABLED="${OFFSITE_ENABLED:-true}"
BACKUP_HOST="${BACKUP_HOST:-sammeet-prod}"
RESTIC_IMAGE="${RESTIC_IMAGE:-restic/restic:0.20.0@sha256:93999df80d4ac6cb148e82d2ef1fe6a81996f17ff535e772723538211b31555a}"
RCLONE_IMAGE="${RCLONE_IMAGE:-rclone/rclone:1.76.1@sha256:62dae32d3bf7a5d665b6bdb184ae8a154f94a4ef3481de0172d9f25768166134}"
RESTIC_CACHE="${RESTIC_CACHE:-/var/cache/davrabox-restic}"
# Network of the restic container: the default bridge reaches the internet. CI points it at a local "off-site" MinIO.
RESTIC_NETWORK="${RESTIC_NETWORK:-bridge}"
KEEP_DAILY="${KEEP_DAILY:-7}"
KEEP_WEEKLY="${KEEP_WEEKLY:-4}"
KEEP_MONTHLY="${KEEP_MONTHLY:-6}"
# Day of week (1 = Monday ... 7 = Sunday) for the heavier jobs: prune (frees space) and reading back a share of the data.
PRUNE_WEEKDAY="${PRUNE_WEEKDAY:-7}"
CHECK_DATA_WEEKDAY="${CHECK_DATA_WEEKDAY:-7}"
CHECK_READ_DATA_SUBSET="${CHECK_READ_DATA_SUBSET:-10%}"

METRICS_FILE="${METRICS_FILE:-/var/lib/node_exporter/textfile_collector/davrabox_backup.prom}"
STATUS_FILE="${STATUS_FILE:-$BACKUP_DIR/last-run.json}"
ALERT_WEBHOOK_URL="${ALERT_WEBHOOK_URL:-}"
HEALTHCHECK_URL="${HEALTHCHECK_URL:-}"
ALERT_COMMAND="${ALERT_COMMAND:-}"

# Variables handed to the restic container by name (docker -e NAME): values never appear on a command line.
RESTIC_ENV_VARS=(RESTIC_REPOSITORY RESTIC_PASSWORD AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_DEFAULT_REGION
  AWS_SESSION_TOKEN B2_ACCOUNT_ID B2_ACCOUNT_KEY RESTIC_REST_USERNAME RESTIC_REST_PASSWORD RESTIC_COMPRESSION
  RESTIC_PACK_SIZE RESTIC_READ_CONCURRENCY)

# --- Helpers ------------------------------------------------------------------------------------------------------------
log() { echo "[$(basename "$0") $(date -u +%H:%M:%S)] $*" >&2; }
die() { log "ERROR: $*"; exit 1; }

dc() {
  # shellcheck disable=SC2086
  (cd "$DEPLOY_DIR" && docker compose --env-file "$ENV_FILE" -f docker-compose.yml $COMPOSE_EXTRA "$@")
}

# Value of KEY in a compose .env file, without surrounding quotes or a trailing " # comment".
env_get() {
  local key="$1" file="${2:-$ENV_FILE}" v
  v="$(sed -n "s/^${key}=//p" "$file" | tail -1)"
  v="$(printf '%s' "$v" | sed -E 's/[[:space:]]+#.*$//; s/^[[:space:]]+//; s/[[:space:]]+$//')"
  v="${v#\"}"; v="${v%\"}"; v="${v#\'}"; v="${v%\'}"
  printf '%s' "$v"
}


# restic in a container. Extra docker options go before "--": restic_run -v a:b -- backup ...
restic_run() {
  local opts=()
  while [[ $# -gt 0 && "$1" != "--" ]]; do opts+=("$1"); shift; done
  [[ "${1:-}" == "--" ]] && shift
  [[ -n "${RESTIC_REPOSITORY:-}" && -n "${RESTIC_PASSWORD:-}" ]] || die "RESTIC_REPOSITORY / RESTIC_PASSWORD are not set ($BACKUP_CONFIG)"
  mkdir -p "$RESTIC_CACHE"
  local envs=() v
  for v in "${RESTIC_ENV_VARS[@]}"; do
    if [[ -n "${!v:-}" ]]; then export "${v?}"; envs+=(-e "$v"); fi
  done
  docker run --rm -i --network "$RESTIC_NETWORK" --hostname "$BACKUP_HOST" \
    -v "$RESTIC_CACHE:/cache" -e RESTIC_CACHE_DIR=/cache "${envs[@]}" "${opts[@]}" \
    "$RESTIC_IMAGE" "$@"
}

# rclone in a container on the data network, with the live MinIO as remote "live:" (root credentials from .env).
rclone_live() {
  local opts=()
  while [[ $# -gt 0 && "$1" != "--" ]]; do opts+=("$1"); shift; done
  [[ "${1:-}" == "--" ]] && shift
  RCLONE_CONFIG_LIVE_ACCESS_KEY_ID="$(env_get S3_ACCESS_KEY)"
  RCLONE_CONFIG_LIVE_SECRET_ACCESS_KEY="$(env_get S3_SECRET_KEY)"
  [[ -n "$RCLONE_CONFIG_LIVE_ACCESS_KEY_ID" ]] || die "S3_ACCESS_KEY is empty in $ENV_FILE"
  export RCLONE_CONFIG_LIVE_ACCESS_KEY_ID RCLONE_CONFIG_LIVE_SECRET_ACCESS_KEY
  docker run --rm -i --network "$DATA_NETWORK" \
    -e RCLONE_CONFIG_LIVE_TYPE=s3 -e RCLONE_CONFIG_LIVE_PROVIDER=Minio \
    -e RCLONE_CONFIG_LIVE_ENDPOINT="${MINIO_URL:-http://minio:9000}" \
    -e RCLONE_CONFIG_LIVE_ACCESS_KEY_ID -e RCLONE_CONFIG_LIVE_SECRET_ACCESS_KEY \
    "${opts[@]}" "$RCLONE_IMAGE" "$@"
}

pg_image() { docker inspect -f '{{.Config.Image}}' "$PG_CONTAINER"; }
psql_live() { docker exec -i "$PG_CONTAINER" sh -c 'psql -U "$POSTGRES_USER" -v ON_ERROR_STOP=1 -X -q "$@"' psql "$@"; }

json_escape() { printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' | tr '\n\t\r' '   '; }
