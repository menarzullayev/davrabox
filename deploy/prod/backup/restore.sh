#!/usr/bin/env bash
# Restore SamMeet data from a backup made by backup.sh. Installed by install.sh as /usr/local/sbin/davrabox-restore; run as
# root from anywhere. Step-by-step runbook (Uzbek): docs/backup-restore.md.
#
# SOURCE below is "latest", an off-site snapshot id (davrabox-restore snapshots), or a local backup directory
# (/opt/davrabox/backups/<UTC time>). Off-site snapshots are downloaded into a temporary directory first.
#
#   davrabox-restore snapshots                     list the off-site snapshots
#   davrabox-restore fetch SOURCE DIR              download a whole snapshot into DIR and verify its checksums
#   davrabox-restore full DIR [--yes]              rebuild a lost server from a fetched DIR: databases, MinIO, volumes
#   davrabox-restore db davra|keycloak SOURCE [--yes]   roll ONE database back (a safety dump of the current one is kept)
#   davrabox-restore scratch SOURCE                load the davra database of SOURCE into a separate container to look at
#   davrabox-restore user USER_ID SOURCE [--apply] put back one user's deleted rows (dry run unless --apply)
#   davrabox-restore object BUCKET/KEY SOURCE      put back one MinIO object
#   davrabox-restore scratch-stop                  remove the scratch container
set -Eeuo pipefail
umask 077
# shellcheck source=common.sh
. "$(dirname "$(readlink -f "$0")")/common.sh"

SCRATCH="${PROJECT}-restore-scratch"
YES=false
APPLY=false
ARGS=()
for a in "$@"; do
  case "$a" in
    --yes) YES=true ;;
    --apply) APPLY=true ;;
    *) ARGS+=("$a") ;;
  esac
done
set -- "${ARGS[@]}"

confirm() {
  local word="$1" text="$2" answer
  $YES && return 0
  [[ -t 0 ]] || die "$text — run with --yes to proceed without a terminal"
  read -r -p "$text Type '$word' to continue: " answer
  [[ "$answer" == "$word" ]] || die "cancelled"
}

TMPDIRS=()
STOPPED=()
cleanup() { local d; for d in "${TMPDIRS[@]}"; do rm -rf "$d"; done; }
trap cleanup EXIT

# Resolve SOURCE to a directory holding db/ (and minio/ when wanted) in SRC_DIR. Extra arguments: restic --include patterns.
SRC_DIR=""
source_dir() {
  local src="$1" d; shift
  if [[ -d "$src" ]]; then
    if [[ -d "$src/db" ]]; then SRC_DIR="$src"; return; fi
    # A local backup directory (BACKUP_DIR/<time>) holds the db files directly; minio is the shared current mirror.
    d="$(mktemp -d)"; TMPDIRS+=("$d")
    ln -s "$(readlink -f "$src")" "$d/db"
    if [[ -d "$BACKUP_DIR/minio-mirror" ]]; then ln -s "$BACKUP_DIR/minio-mirror" "$d/minio"; fi
    SRC_DIR="$d"; return
  fi
  mkdir -p "$BACKUP_DIR"
  d="$(mktemp -d "$BACKUP_DIR/.restore-XXXX")"; TMPDIRS+=("$d")
  fetch_into "$src" "$d" "$@"
  SRC_DIR="$d"
}

fetch_into() {
  local snap="$1" dir="$2"; shift 2
  local inc=() p
  for p in "$@"; do inc+=(--include "$p"); done
  mkdir -p "$dir"
  [[ "$snap" == latest ]] && snap="latest --host $BACKUP_HOST --tag nightly"
  # shellcheck disable=SC2086
  restic_run -v "$(readlink -f "$dir"):/restore" -- restore $snap --target /restore "${inc[@]}" >&2
  # restic recreates the snapshot paths: /restore/backup/db, /restore/backup/minio
  if [[ -d "$dir/backup" ]]; then
    local x; for x in "$dir"/backup/*; do mv "$x" "$dir/"; done
    rmdir "$dir/backup"
  fi
  # A whole snapshot must have db/; a partial fetch (--include) has only what was asked for.
  [[ ${#inc[@]} -gt 0 || -d "$dir/db" ]] || die "snapshot has no db/ directory"
}

verify_dir() {
  local dir="$1"
  [[ -f "$dir/db/SHA256SUMS" ]] || die "$dir/db/SHA256SUMS missing"
  (cd "$dir/db" && sha256sum --quiet -c SHA256SUMS) || die "checksums in $dir/db do not match"
  log "checksums OK ($dir/db)"
}

wait_pg() {
  local i
  for i in $(seq 1 60); do
    docker exec "$PG_CONTAINER" sh -c 'pg_isready -U "$POSTGRES_USER" -q' 2>/dev/null && return 0
    sleep 2
  done
  die "postgres ($PG_CONTAINER) is not ready"
}

running() { [[ -n "$(dc ps -q --status running "$1" 2>/dev/null)" ]]; }

stop_writers() {
  STOPPED=()
  local s
  for s in "$@"; do
    if running "$s"; then dc stop "$s" >&2; STOPPED+=("$s"); fi
  done
}

start_stopped() { [[ ${#STOPPED[@]} -gt 0 ]] && dc start "${STOPPED[@]}" >&2 || true; }

# Drop database $1 and recreate it from dump file $2 with pg_restore --create, as the cluster owner: the database's owner,
# privileges and settings, the tables, row-level security policies and grants all come back as they were.
load_db() {
  local db="$1" dump="$2" n
  [[ " ${DATABASES[*]} " == *" $db "* ]] || die "unknown database $db"
  docker exec "$PG_CONTAINER" sh -c "dropdb -U \"\$POSTGRES_USER\" --if-exists --force '$db'" </dev/null
  docker exec -i "$PG_CONTAINER" sh -c 'pg_restore -U "$POSTGRES_USER" -d postgres --create --exit-on-error' <"$dump"
  n="$(psql_live -d "$db" -tA -c "SELECT count(*) FROM pg_tables WHERE schemaname='public'" </dev/null)"
  log "$db restored: $n tables"
}

cmd_full() {
  local dir="${1:?usage: full DIR}"
  verify_dir "$dir"
  if [[ -f "$ENV_FILE" ]]; then
    cmp -s "$ENV_FILE" "$dir/db/env" || die "$ENV_FILE differs from the backup's env. A full restore needs the backup's keys: move $ENV_FILE away (keep it!) and run again"
  else
    install -m 600 "$dir/db/env" "$ENV_FILE"
    log "installed the backup's env as $ENV_FILE"
  fi
  confirm restore "This REPLACES the databases, MinIO objects and volumes of compose project '$PROJECT' with the backup."

  # Only the data services; the application stays down until the data is back.
  stop_writers caddy web api face keycloak migrate livekit
  dc up -d --no-deps postgres minio >&2
  wait_pg
  # Roles with their password hashes as they were (the init script already made them on a fresh volume: errors for
  # existing roles are expected and harmless).
  psql_live -d postgres -v ON_ERROR_STOP=0 <"$dir/db/globals.sql" >/dev/null 2>&1 || true
  local db
  for db in "${DATABASES[@]}"; do load_db "$db" "$dir/db/$db.dump"; done

  local vol f
  for f in "$dir"/db/volume-*.tar; do
    [[ -e "$f" ]] || continue
    vol="$(basename "$f" .tar)"; vol="${vol#volume-}"
    docker volume inspect "${PROJECT}_$vol" >/dev/null 2>&1 || docker volume create \
      --label "com.docker.compose.project=$PROJECT" --label "com.docker.compose.volume=$vol" "${PROJECT}_$vol" >/dev/null
    docker run --rm -i --network none -v "${PROJECT}_$vol:/data" "$(pg_image)" sh -c 'find /data -mindepth 1 -delete && tar xf - -C /data' <"$f"
    log "volume $vol restored"
  done
  if [[ -f "$dir/db/secrets.tar" ]]; then tar xf "$dir/db/secrets.tar" -C "$DEPLOY_DIR"; log "deploy/prod/secrets restored"; fi

  restore_minio "$dir/minio"
  log "FULL RESTORE DONE. Next: check DAVRA_TAG in $ENV_FILE, then: cd $DEPLOY_DIR && docker compose --env-file .env -f docker-compose.yml $COMPOSE_EXTRA up -d"
}

restore_minio() {
  local mirror="$1" b n=0
  [[ -d "$mirror" ]] || { log "no MinIO mirror in the backup: objects not restored"; return; }
  local i
  for i in $(seq 1 30); do rclone_live -- lsd live: >/dev/null 2>&1 && break; sleep 2; done
  for b in "$mirror"/*/; do
    [[ -d "$b" ]] || continue
    b="$(basename "$b")"
    rclone_live -v "$(readlink -f "$mirror"):/mirror:ro" -- sync "/mirror/$b" "live:$b" --stats-one-line --stats=0 </dev/null
    rclone_live -v "$(readlink -f "$mirror"):/mirror:ro" -- check "/mirror/$b" "live:$b" --size-only </dev/null
    n=$((n + 1))
  done
  log "MinIO: $n bucket(s) restored"
}

cmd_db() {
  local db="${1:?usage: db davra|keycloak SOURCE}" src="${2:?usage: db davra|keycloak SOURCE}" dir
  [[ " ${DATABASES[*]} " == *" $db "* ]] || die "unknown database $db (davra | keycloak)"
  source_dir "$src" "/backup/db/$db.dump" "/backup/db/SHA256SUMS"; dir="$SRC_DIR"
  (cd "$dir/db" && grep " $db.dump\$" SHA256SUMS | sha256sum --quiet -c -) || die "checksum of $db.dump does not match"
  confirm "$db" "Database '$db' will be REPLACED by the backup (changes since then are lost; a safety dump is kept)."
  local safety
  safety="$BACKUP_DIR/pre-restore-$db-$(date -u +%Y%m%dT%H%M%SZ).dump"
  mkdir -p "$BACKUP_DIR"
  docker exec "$PG_CONTAINER" sh -c "pg_dump -U \"\$POSTGRES_USER\" -Fc '$db'" </dev/null >"$safety"
  [[ -s "$safety" ]] || die "safety dump failed: nothing changed"
  log "safety dump of the current $db: $safety"
  case "$db" in
    davra) stop_writers api ;;
    keycloak) stop_writers api keycloak ;;
  esac
  trap 'start_stopped; cleanup' EXIT
  load_db "$db" "$dir/db/$db.dump"
  start_stopped
  trap cleanup EXIT
  log "$db rolled back. To undo: davrabox-restore db $db with the safety dump (see docs/backup-restore.md)"
}

scratch_up() {
  local dump="$1"
  docker rm -f "$SCRATCH" >/dev/null 2>&1 || true
  # No network, no published port, a throw-away password: reachable only with docker exec.
  docker run -d --name "$SCRATCH" --network none -e POSTGRES_USER=davra_admin -e POSTGRES_DB=davra \
    -e POSTGRES_PASSWORD="$(head -c 18 /dev/urandom | base64)" "$(pg_image)" >/dev/null
  local i
  for i in $(seq 1 60); do
    docker exec "$SCRATCH" pg_isready -U davra_admin -q 2>/dev/null && docker exec "$SCRATCH" psql -U davra_admin -d davra -tAc 'select 1' >/dev/null 2>&1 && break
    sleep 1
  done
  # Read-only look: owners and grants are left out (the scratch cluster has no application roles).
  docker exec -i "$SCRATCH" pg_restore -U davra_admin -d davra --exit-on-error --no-owner --no-acl <"$dump"
}

cmd_scratch() {
  local src="${1:?usage: scratch SOURCE}" dir
  source_dir "$src" "/backup/db/davra.dump" "/backup/db/SHA256SUMS"; dir="$SRC_DIR"
  scratch_up "$dir/db/davra.dump"
  log "the backup's davra database is in container $SCRATCH. Look at it with:"
  log "  docker exec -it $SCRATCH psql -U davra_admin davra"
  log "remove it afterwards: davrabox-restore scratch-stop"
}

# Tables with a foreign key to users(id): table|column, one per line.
user_fk_sql="SELECT c.conrelid::regclass::text || '|' || a.attname
  FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
  WHERE c.contype = 'f' AND c.confrelid = 'public.users'::regclass AND array_length(c.conkey, 1) = 1
  ORDER BY 1"

cmd_user() {
  local uid="${1:?usage: user USER_ID SOURCE [--apply]}" src="${2:?usage: user USER_ID SOURCE [--apply]}" dir
  [[ "$uid" =~ ^[0-9a-fA-F-]{36}$ ]] || die "USER_ID must be a uuid (users.id)"
  source_dir "$src" "/backup/db/davra.dump" "/backup/db/SHA256SUMS"; dir="$SRC_DIR"
  scratch_up "$dir/db/davra.dump"
  local out; out="$(mktemp -d)"; TMPDIRS+=("$out")
  sx() { docker exec -i "$SCRATCH" psql -U davra_admin -d davra -X -q -v ON_ERROR_STOP=1 "$@"; }

  sx -tAc "SELECT 1 FROM users WHERE id = '$uid'" </dev/null | grep -q 1 || die "user $uid is not in this backup"
  # Every (table, column) that points at users, plus the users row itself. The audit log is append-only and chained: never rewritten.
  local pairs=("users|id") line
  while IFS= read -r line; do
    [[ -n "$line" && "$line" != audit_* ]] && pairs+=("$line")
  done < <(sx -tAc "$user_fk_sql" </dev/null)

  local sql="$out/apply.sql" t col cols n total=0
  {
    echo "\\set ON_ERROR_STOP 1"
    echo "BEGIN;"
    echo "CREATE TEMP TABLE _restore_report (tbl text, found int, inserted int DEFAULT 0, done bool DEFAULT false);"
  } >"$sql"
  local i=0
  for line in "${pairs[@]}"; do
    t="${line%%|*}"; col="${line##*|}"; i=$((i + 1))
    # Columns present in both the backup and the live table (the schema may have moved on), without generated columns.
    cols="$(sx -tAc "SELECT string_agg(quote_ident(attname), ',' ORDER BY attnum) FROM pg_attribute
      WHERE attrelid = '$t'::regclass AND attnum > 0 AND NOT attisdropped AND attgenerated = ''" </dev/null)"
    local live_cols
    live_cols="$(psql_live -d davra -tA -c "SELECT string_agg(quote_ident(attname), ',') FROM pg_attribute
      WHERE attrelid = to_regclass('$t') AND attnum > 0 AND NOT attisdropped AND attgenerated = ''" </dev/null)"
    [[ -n "$live_cols" ]] || { log "table $t no longer exists: skipped"; continue; }
    cols="$(comm -12 <(tr ',' '\n' <<<"$cols" | sort) <(tr ',' '\n' <<<"$live_cols" | sort) | paste -sd, -)"
    sx -c "\\copy (SELECT $cols FROM $t WHERE $col = '$uid') TO STDOUT" </dev/null >"$out/$i.copy"
    n="$(wc -l <"$out/$i.copy")"
    [[ "$n" -gt 0 ]] || continue
    total=$((total + n))
    {
      echo "CREATE TEMP TABLE _r$i AS SELECT $cols FROM $t WITH NO DATA;"
      echo "\\copy _r$i ($cols) FROM '/tmp/davrabox-user-restore/$i.copy'"
      echo "INSERT INTO _restore_report (tbl, found) VALUES ('$t.$col#$i', $n);"
    } >>"$sql"
  done
  log "user $uid: $total row(s) in the backup across ${#pairs[@]} table/column pairs"
  [[ "$total" -gt 0 ]] || { docker rm -f "$SCRATCH" >/dev/null; return; }
  # Insert rows that are missing (ON CONFLICT DO NOTHING keeps anything that still exists). A row whose parent is not back
  # yet fails with a foreign key error: retry such tables until no pass makes progress.
  cat >>"$sql" <<'EOF'
DO $$
DECLARE r record; progress bool := true; n int; v_tbl text; v_cols text;
BEGIN
  WHILE progress LOOP
    progress := false;
    FOR r IN SELECT * FROM _restore_report WHERE NOT done ORDER BY (_restore_report.tbl LIKE 'users.%') DESC, _restore_report.tbl LOOP
      v_tbl := split_part(split_part(r.tbl, '#', 1), '.', 1);
      SELECT string_agg(quote_ident(attname), ',') INTO v_cols FROM pg_attribute
        WHERE attrelid = ('pg_temp._r' || split_part(r.tbl, '#', 2))::regclass AND attnum > 0 AND NOT attisdropped;
      BEGIN
        EXECUTE format('INSERT INTO %I (%s) SELECT %s FROM pg_temp._r%s ON CONFLICT DO NOTHING', v_tbl, v_cols, v_cols, split_part(r.tbl, '#', 2));
        GET DIAGNOSTICS n = ROW_COUNT;
        UPDATE _restore_report SET inserted = n, done = true WHERE _restore_report.tbl = r.tbl;
        progress := true;
      EXCEPTION WHEN foreign_key_violation THEN
        NULL;
      END;
    END LOOP;
  END LOOP;
END $$;
SELECT split_part(tbl, '#', 1) AS "table.column", found AS in_backup, inserted AS put_back,
       CASE WHEN done THEN 'ok' ELSE 'BLOCKED (parent row missing)' END AS state
  FROM _restore_report ORDER BY 1;
EOF
  if $APPLY; then echo "COMMIT;" >>"$sql"; else echo "ROLLBACK;" >>"$sql"; fi

  docker exec "$PG_CONTAINER" rm -rf /tmp/davrabox-user-restore
  docker cp "$out" "$PG_CONTAINER:/tmp/davrabox-user-restore" >/dev/null
  docker exec "$PG_CONTAINER" sh -c 'psql -U "$POSTGRES_USER" -d davra -X -q -f /tmp/davrabox-user-restore/apply.sql; s=$?; rm -rf /tmp/davrabox-user-restore; exit $s'
  if $APPLY; then log "applied."; else log "DRY RUN: nothing was changed. Run again with --apply to put these rows back."; fi

  # Files the user uploaded: list them so single objects can be restored with "object".
  local keys
  keys="$(sx -tAc "SELECT 'davra-files/' || object_key FROM meeting_files WHERE uploader_id = '$uid'" </dev/null || true)"
  if [[ -n "$keys" ]]; then
    log "files uploaded by this user (restore each missing one with: davrabox-restore object <key> $src):"
    printf '  %s\n' $keys >&2
  fi
  docker rm -f "$SCRATCH" >/dev/null
}

cmd_object() {
  local key="${1:?usage: object BUCKET/KEY SOURCE}" src="${2:?usage: object BUCKET/KEY SOURCE}" dir
  [[ "$key" == */* && "$key" != *..* ]] || die "give BUCKET/KEY"
  source_dir "$src" "/backup/minio/$key"; dir="$SRC_DIR"
  [[ -f "$dir/minio/$key" ]] || die "$key is not in this backup"
  rclone_live -v "$(readlink -f "$dir/minio/$key"):/obj:ro" -- copyto /obj "live:$key" </dev/null
  log "object $key restored"
}

case "${1:-}" in
  snapshots) restic_run -- snapshots --host "$BACKUP_HOST" ;;
  fetch)
    [[ -n "${3:-}" ]] || die "usage: fetch SOURCE DIR"
    [[ ! -e "$3" || -z "$(ls -A "$3")" ]] || die "$3 is not empty"
    fetch_into "$2" "$3"; verify_dir "$3"; log "fetched into $3" ;;
  full) shift; cmd_full "$@" ;;
  db) shift; cmd_db "$@" ;;
  scratch) shift; cmd_scratch "$@" ;;
  scratch-stop) docker rm -f "$SCRATCH" >/dev/null && log "removed $SCRATCH" ;;
  user) shift; cmd_user "$@" ;;
  object) shift; cmd_object "$@" ;;
  *) sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
