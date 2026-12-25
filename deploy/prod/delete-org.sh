#!/usr/bin/env bash
# Delete one organization the supported way (decision 114): back up the database, then run the API image's delete-org CLI
# with the owner role. The slug is retired, so an old sign-in token cannot re-create the organization.
#   ./delete-org.sh <slug>                    dry run: prints what would be deleted
#   ./delete-org.sh <slug> --yes              deletes (keeps the trial mailbox record, as production should)
#   ./delete-org.sh <slug> --yes --forget-signup   test/staging reset: the same mailbox may sign up again
# Run from deploy/prod on the host. Never use hand-written SQL for this.
set -euo pipefail
cd "$(dirname "$0")"
slug="${1:?usage: delete-org.sh <slug> [--yes] [--forget-signup]}"
shift
dc() { docker compose --env-file .env -f docker-compose.yml ${COMPOSE_EXTRA:-} "$@"; }

if [[ " $* " == *" --yes "* ]]; then
  # The dump holds every organization: only for this account, and only for a week.
  umask 077
  mkdir -p backups
  chmod 700 backups
  find backups -maxdepth 1 -name 'davra-before-delete-*.dump' -mtime +7 -delete
  out="backups/davra-before-delete-${slug}-$(date -u +%Y%m%dT%H%M%SZ).dump"
  dc exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -Fc davra' </dev/null >"$out"
  [[ -s "$out" ]] || { echo "backup is empty, nothing deleted" >&2; exit 1; }
  echo "backup: $out ($(du -h "$out" | cut -f1))"
fi
dc run --rm -T migrate dist/db/delete-org-cli.js "$slug" "$@" </dev/null
