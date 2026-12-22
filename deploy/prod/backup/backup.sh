#!/usr/bin/env bash
# Nightly backup of the SamMeet production data: a local copy for quick rollbacks plus an encrypted off-site copy (restic).
# Installed by install.sh as /usr/local/sbin/davrabox-backup and run by davrabox-backup.timer as root. Runbook (Uzbek):
# docs/backup-restore.md.
#
#   davrabox-backup [run]            one full backup (what the timer runs)
#   davrabox-backup init             once: create the encrypted off-site repository
#   davrabox-backup check [SUBSET]   verify the off-site repository; SUBSET (e.g. 10% or 100%) also reads that share of the data
#   davrabox-backup prune            apply the retention policy now and free space
#   davrabox-backup snapshots        list the off-site snapshots
#   davrabox-backup notify-failure   report a failed run (used by davrabox-backup-alert.service)
#
# One run:
#   1. pg_dump (custom format) of davra and keycloak, each checked with pg_restore --list; the roles (pg_dumpall -g)
#   2. tar of the volumes in VOLUMES (Caddy's certificates), .env (keys that decrypt files and passcodes), deploy/prod/secrets
#   3. SHA256SUMS of the above, in BACKUP_DIR/<UTC time>/ (kept KEEP_DAYS days on this disk)
#   4. MinIO mirrored object by object (rclone sync over the S3 API) into BACKUP_DIR/minio-mirror (one current copy)
#   5. restic backup of 3 + 4 to RESTIC_REPOSITORY: encrypted (AES-256) before it leaves the host, deduplicated, compressed
#   6. read back: the off-site SHA256SUMS must equal the local one; restic check (structure) every night, part of the data
#      on CHECK_DATA_WEEKDAY; retention KEEP_DAILY/WEEKLY/MONTHLY (default 7/4/6), prune on PRUNE_WEEKDAY
#   7. status: METRICS_FILE (node-exporter textfile), STATUS_FILE (JSON), HEALTHCHECK_URL ping, and on failure
#      ALERT_WEBHOOK_URL (JSON POST) and ALERT_COMMAND
# Any failure stops the run, leaves no half-written local backup, exits non-zero and raises the alert hooks.
set -Eeuo pipefail
umask 077
# shellcheck source=common.sh
. "$(dirname "$(readlink -f "$0")")/common.sh"

STAGE="start"
STARTED="$(date -u +%s)"
SNAPSHOT_ID=""
DATA_ADDED=0
TOTAL_BYTES=0

write_status() {
  local ok="$1" msg="$2" now; now="$(date -u +%s)"
  local last_success=0 last_check=0
  if [[ -f "$METRICS_FILE" ]]; then
    last_success="$(sed -n 's/^davrabox_backup_last_success_timestamp_seconds //p' "$METRICS_FILE")"
    last_check="$(sed -n 's/^davrabox_backup_last_check_success_timestamp_seconds //p' "$METRICS_FILE")"
  fi
  [[ "$ok" == 1 ]] && last_success="$now"
  if [[ "$ok" == 1 && "$STAGE" == "done" ]] && offsite; then last_check="$now"; fi
  if [[ -n "$METRICS_FILE" ]]; then
    mkdir -p "$(dirname "$METRICS_FILE")"
    local tmp="$METRICS_FILE.$$"
    cat >"$tmp" <<EOF
# HELP davrabox_backup_last_run_timestamp_seconds End of the last backup run (success or not).
# TYPE davrabox_backup_last_run_timestamp_seconds gauge
davrabox_backup_last_run_timestamp_seconds $now
# HELP davrabox_backup_last_success_timestamp_seconds End of the last fully successful backup (off-site copy written and read back).
# TYPE davrabox_backup_last_success_timestamp_seconds gauge
davrabox_backup_last_success_timestamp_seconds ${last_success:-0}
# HELP davrabox_backup_last_check_success_timestamp_seconds Last successful restic check of the off-site repository.
# TYPE davrabox_backup_last_check_success_timestamp_seconds gauge
davrabox_backup_last_check_success_timestamp_seconds ${last_check:-0}
# HELP davrabox_backup_last_status 1 if the last run succeeded, 0 if it failed.
# TYPE davrabox_backup_last_status gauge
davrabox_backup_last_status $ok
# HELP davrabox_backup_duration_seconds Duration of the last run.
# TYPE davrabox_backup_duration_seconds gauge
davrabox_backup_duration_seconds $((now - STARTED))
# HELP davrabox_backup_offsite_added_bytes New data the last run added to the off-site repository (after dedup, before compression).
# TYPE davrabox_backup_offsite_added_bytes gauge
davrabox_backup_offsite_added_bytes ${DATA_ADDED:-0}
# HELP davrabox_backup_source_bytes Size of everything the last run backed up.
# TYPE davrabox_backup_source_bytes gauge
davrabox_backup_source_bytes ${TOTAL_BYTES:-0}
# HELP davrabox_backup_offsite_enabled 1 if an off-site copy is configured.
# TYPE davrabox_backup_offsite_enabled gauge
davrabox_backup_offsite_enabled $([[ "$OFFSITE_ENABLED" == true ]] && echo 1 || echo 0)
EOF
    chmod 644 "$tmp" && mv "$tmp" "$METRICS_FILE"
  fi
  mkdir -p "$(dirname "$STATUS_FILE")"
  printf '{"status":"%s","host":"%s","stage":"%s","message":"%s","snapshot":"%s","finished_at":"%s","duration_seconds":%d}\n' \
    "$([[ "$ok" == 1 ]] && echo success || echo failure)" "$(json_escape "$BACKUP_HOST")" "$STAGE" "$(json_escape "$msg")" \
    "$SNAPSHOT_ID" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$((now - STARTED))" >"$STATUS_FILE"
}

notify() {
  local ok="$1" msg="$2"
  write_status "$ok" "$msg" || log "could not write the status files"
  if [[ -n "$HEALTHCHECK_URL" ]]; then
    curl -fsS -m 10 --retry 3 -o /dev/null "$HEALTHCHECK_URL$([[ "$ok" == 1 ]] || echo /fail)" || log "healthcheck ping failed"
  fi
  [[ "$ok" == 1 ]] && return 0
  if [[ -n "$ALERT_WEBHOOK_URL" ]]; then
    curl -fsS -m 10 --retry 3 -o /dev/null -H 'Content-Type: application/json' --data-binary "@$STATUS_FILE" "$ALERT_WEBHOOK_URL" \
      || log "alert webhook failed"
  fi
  if [[ -n "$ALERT_COMMAND" ]]; then
    BACKUP_STATUS=failure BACKUP_STAGE="$STAGE" BACKUP_MESSAGE="$msg" BACKUP_STATUS_FILE="$STATUS_FILE" \
      bash -c "$ALERT_COMMAND" || log "ALERT_COMMAND failed"
  fi
}

FAIL_DETAIL=""
PARTIAL=""
on_error() { FAIL_DETAIL="exit $? at line $1: $2"; }
on_exit() {
  local code=$?
  [[ -n "$PARTIAL" ]] && rm -rf "$PARTIAL"
  if [[ "$code" != 0 ]]; then
    notify 0 "stage '$STAGE' failed (${FAIL_DETAIL:-exit $code})"
  fi
  exit "$code"
}

offsite() { [[ "$OFFSITE_ENABLED" == true ]]; }

do_init() {
  offsite || die "OFFSITE_ENABLED is not true"
  # init refuses at once when a repository is there (probing with another command would retry for minutes on a missing one).
  local out
  if ! out="$(restic_run -- init 2>&1)"; then
    if grep -qiE 'already (exists|initialized)' <<<"$out"; then log "repository already exists: nothing to do"; return; fi
    printf '%s\n' "$out" >&2; die "restic init failed"
  fi
  printf '%s\n' "$out" >&2
  log "repository created. Store RESTIC_PASSWORD outside this server now (docs/backup-restore.md, step 0)."
}

do_check() {
  local subset="${1:-}"
  if [[ -n "$subset" ]]; then restic_run -- check --read-data-subset="$subset"; else restic_run -- check; fi
}

do_forget() {
  local prune=()
  [[ "${1:-}" == prune || "$(date -u +%u)" == "$PRUNE_WEEKDAY" ]] && prune=(--prune)
  restic_run -- forget --host "$BACKUP_HOST" --tag nightly --group-by host,tags \
    --keep-daily "$KEEP_DAILY" --keep-weekly "$KEEP_WEEKLY" --keep-monthly "$KEEP_MONTHLY" "${prune[@]}"
}

do_run() {
  trap 'on_error "$LINENO" "$BASH_COMMAND"' ERR
  trap on_exit EXIT
  local ts tmp out
  ts="$(date -u +%Y%m%dT%H%M%SZ)"
  mkdir -p "$BACKUP_DIR"
  chmod 700 "$BACKUP_DIR"
  tmp="$(mktemp -d "$BACKUP_DIR/.partial-$ts.XXXX")"
  PARTIAL="$tmp"
  log "backup $ts starting (off-site: $OFFSITE_ENABLED)"

  STAGE="postgres"
  local db n
  for db in "${DATABASES[@]}"; do
    # -Z0: uncompressed, so restic can deduplicate unchanged tables between nights; restic compresses it instead.
    docker exec "$PG_CONTAINER" sh -c "pg_dump -U \"\$POSTGRES_USER\" -Fc -Z0 --no-password '$db'" </dev/null >"$tmp/$db.dump"
    [[ -s "$tmp/$db.dump" ]] || die "dump of $db is empty"
    n="$(docker exec -i "$PG_CONTAINER" pg_restore --list <"$tmp/$db.dump" | grep -c ' TABLE ' || true)"
    [[ "$n" -gt 0 ]] || die "dump of $db lists no tables"
    log "$db: $(du -h "$tmp/$db.dump" | cut -f1), $n tables"
  done
  docker exec "$PG_CONTAINER" sh -c 'pg_dumpall -U "$POSTGRES_USER" --globals-only --no-password' </dev/null >"$tmp/globals.sql"
  grep -q 'CREATE ROLE' "$tmp/globals.sql" || die "globals dump has no roles"

  STAGE="files"
  local vol img
  img="$(pg_image)"
  for vol in $VOLUMES; do
    if docker volume inspect "${PROJECT}_$vol" >/dev/null 2>&1; then
      docker run --rm --network none -v "${PROJECT}_$vol:/data:ro" "$img" tar cf - -C /data . </dev/null >"$tmp/volume-$vol.tar"
      log "volume $vol: $(du -h "$tmp/volume-$vol.tar" | cut -f1)"
    else
      log "volume ${PROJECT}_$vol does not exist: skipped"
    fi
  done
  cp "$ENV_FILE" "$tmp/env"
  if [[ -d "$DEPLOY_DIR/secrets" ]]; then tar cf "$tmp/secrets.tar" -C "$DEPLOY_DIR" secrets; fi
  (cd "$tmp" && sha256sum -- * >SHA256SUMS)
  mv "$tmp" "$BACKUP_DIR/$ts"
  PARTIAL=""
  out="$BACKUP_DIR/$ts"

  STAGE="minio"
  mkdir -p "$BACKUP_DIR/minio-mirror"
  # Object by object over the S3 API: consistent per object and readable by any S3 store, not tied to MinIO's disk format.
  rclone_live -v "$BACKUP_DIR/minio-mirror:/mirror" -- sync live: /mirror --fast-list --stats-one-line --stats=0 </dev/null
  rclone_live -v "$BACKUP_DIR/minio-mirror:/mirror:ro" -- check live: /mirror --one-way --size-only </dev/null
  log "minio: $(find "$BACKUP_DIR/minio-mirror" -type f | wc -l) objects, $(du -sh "$BACKUP_DIR/minio-mirror" | cut -f1)"

  if offsite; then
    STAGE="offsite-upload"
    local summary
    summary="$(restic_run -v "$out:/backup/db:ro" -v "$BACKUP_DIR/minio-mirror:/backup/minio:ro" -- \
      backup --json --quiet --host "$BACKUP_HOST" --tag nightly /backup/db /backup/minio </dev/null | tail -1)"
    SNAPSHOT_ID="$(printf '%s' "$summary" | sed -n 's/.*"snapshot_id":"\([0-9a-f]*\)".*/\1/p')"
    DATA_ADDED="$(printf '%s' "$summary" | sed -n 's/.*"data_added":\([0-9]*\).*/\1/p')"
    TOTAL_BYTES="$(printf '%s' "$summary" | sed -n 's/.*"total_bytes_processed":\([0-9]*\).*/\1/p')"
    [[ -n "$SNAPSHOT_ID" ]] || die "restic did not report a snapshot: $summary"
    log "off-site snapshot ${SNAPSHOT_ID:0:8}: added $DATA_ADDED bytes of $TOTAL_BYTES"

    STAGE="offsite-verify"
    # Read the checksums back from the new snapshot: proves the copy is there and decrypts with the key we hold.
    restic_run -- dump "$SNAPSHOT_ID" /backup/db/SHA256SUMS </dev/null | cmp -s - "$out/SHA256SUMS" \
      || die "SHA256SUMS read back from snapshot $SNAPSHOT_ID differs from the local one"

    STAGE="offsite-retention"
    do_forget </dev/null

    STAGE="offsite-check"
    if [[ "$(date -u +%u)" == "$CHECK_DATA_WEEKDAY" ]]; then do_check "$CHECK_READ_DATA_SUBSET"; else do_check; fi </dev/null
  else
    log "OFFSITE_ENABLED=$OFFSITE_ENABLED: local copy only (it does not survive losing this host)"
  fi

  STAGE="local-retention"
  local newest
  newest="$(find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20*Z' | sort | tail -1)"
  find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20*Z' -mtime "+$KEEP_DAYS" ! -path "$newest" -print -exec rm -rf {} +
  find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '.partial-*' -mtime +1 -exec rm -rf {} +

  STAGE="done"
  trap - ERR EXIT
  notify 1 "backup $ts ok"
  log "done: $out ($(du -sh "$out" | cut -f1))${SNAPSHOT_ID:+, off-site snapshot ${SNAPSHOT_ID:0:8}}"
}

case "${1:-run}" in
  run) do_run ;;
  init) do_init ;;
  check) do_check "${2:-}" ;;
  prune) do_forget prune ;;
  snapshots) restic_run -- snapshots --host "$BACKUP_HOST" ;;
  notify-failure)
    # The script reports its own failures; this covers a run that was killed or timed out before it could.
    if [[ -f "$STATUS_FILE" ]] && grep -q '"status":"failure"' "$STATUS_FILE" && [[ -n "$(find "$STATUS_FILE" -mmin -15)" ]]; then
      log "failure already reported by the run itself"
    else
      STAGE="killed"; notify 0 "davrabox-backup.service failed without reporting (killed or timed out); see journalctl -u davrabox-backup"
    fi ;;
  *) die "unknown command '$1' (run | init | check [SUBSET] | prune | snapshots | notify-failure)" ;;
esac
