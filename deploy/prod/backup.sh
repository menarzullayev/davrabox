#!/usr/bin/env bash
# Daily backup of the SamMeet production data (owner decision 2026-12-16, replaces "no backups" of 2026-11-24).
# Installed as /usr/local/sbin/davrabox-backup (see systemd/davrabox-backup.service) and run by davrabox-backup.timer as root;
# by hand: sudo systemctl start davrabox-backup (log: journalctl -u davrabox-backup).
#
# What one backup holds (BACKUP_DIR/<UTC time>/):
#   davra.dump, keycloak.dump  pg_dump custom format of the application and the identity databases (pg_restore reads them)
#   globals.sql                roles and their attributes (pg_dumpall --globals-only), needed before a restore on a new host
#   minio-data.tar.gz          the object store volume (shared files, pictures; stored encrypted)
#   env                        deploy/prod/.env: the keys that decrypt files and passcodes. Without it the files are unreadable.
#   SHA256SUMS                 checksums of the above
# Every dump is checked with pg_restore --list before the backup counts; a failed run leaves nothing half-written behind
# and exits non-zero (systemctl status davrabox-backup shows it). Backups older than KEEP_DAYS are removed.
# They live on the same disk as the data: they protect against mistakes and broken upgrades, not against losing the host.
set -euo pipefail
umask 077

BACKUP_DIR="${BACKUP_DIR:-/opt/davrabox/backups}"
KEEP_DAYS="${KEEP_DAYS:-14}"
PROJECT="${COMPOSE_PROJECT:-davrabox}"
PG="${PROJECT}-postgres-1"
ENV_FILE="${ENV_FILE:-/opt/davrabox/repo/deploy/prod/.env}"
DATABASES=(davra keycloak)

ts="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$BACKUP_DIR"
tmp="$(mktemp -d "$BACKUP_DIR/.partial-$ts.XXXX")"
trap 'rm -rf "$tmp"' EXIT

log() { echo "[backup $ts] $*"; }

for db in "${DATABASES[@]}"; do
  docker exec "$PG" sh -c "pg_dump -U \"\$POSTGRES_USER\" -Fc --no-password '$db'" >"$tmp/$db.dump"
  [[ -s "$tmp/$db.dump" ]] || { log "dump of $db is empty"; exit 1; }
  # The archive must be readable by pg_restore and list real tables.
  n="$(docker exec -i "$PG" pg_restore --list <"$tmp/$db.dump" | grep -c ' TABLE ' || true)"
  [[ "$n" -gt 0 ]] || { log "dump of $db lists no tables"; exit 1; }
  log "$db: $(du -h "$tmp/$db.dump" | cut -f1), $n tables"
done

docker exec "$PG" sh -c 'pg_dumpall -U "$POSTGRES_USER" --globals-only --no-password' >"$tmp/globals.sql"
grep -q 'CREATE ROLE' "$tmp/globals.sql" || { log "globals dump has no roles"; exit 1; }

# The object store volume, read-only, through an image that is already on the host (no pull).
docker run --rm --network none -v "${PROJECT}_minio-data:/data:ro" "$(docker inspect -f '{{.Config.Image}}' "$PG")" \
  tar czf - -C /data . >"$tmp/minio-data.tar.gz"
gzip -t "$tmp/minio-data.tar.gz"
log "minio-data: $(du -h "$tmp/minio-data.tar.gz" | cut -f1)"

cp "$ENV_FILE" "$tmp/env"
(cd "$tmp" && sha256sum -- * >SHA256SUMS)

mv "$tmp" "$BACKUP_DIR/$ts"
trap - EXIT
log "done: $BACKUP_DIR/$ts ($(du -sh "$BACKUP_DIR/$ts" | cut -f1))"

# Retention: whole backup directories older than KEEP_DAYS; the newest one is always kept.
newest="$(ls -1d "$BACKUP_DIR"/20*Z 2>/dev/null | sort | tail -1)"
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20*Z' -mtime "+$KEEP_DAYS" ! -path "$newest" -print -exec rm -rf {} +
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '.partial-*' -mtime +1 -exec rm -rf {} +
