#!/usr/bin/env bash
# Turns on the "server is completely down" alert (docs/monitoring.md, section 4). The owner runs it once, on the server:
#   sudo bash /opt/davrabox/repo/deploy/prod/monitoring/setup-heartbeat.sh
# It asks for the ping address of an outside service (healthchecks.io) without showing it, tries it, saves it for the watchdog
# and installs the current watchdog. From then on the server pings that address every minute; when the pings stop, the
# service writes to Telegram. Safe to run again. Nothing else restarts.
set -euo pipefail
umask 077

here=$(cd "$(dirname "$0")" && pwd)
CONFIG_FILE=${CONFIG_FILE:-/etc/sammeet-monitor.env}
INSTALLER=${INSTALLER:-$here/install.sh}
START=${START:-systemctl start sammeet-watchdog.service}

fail() { echo "XATO: $*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || fail "sudo bilan ishga tushiring"

read -rsp "Ping manzili (https://hc-ping.com/... ; yozganingiz ko‘rinmaydi): " URL || true
echo
URL=$(printf '%s' "$URL" | tr -d '[:space:]')
# The settings file is read by a shell: only plain address characters are let in.
[[ "$URL" =~ ^https://[A-Za-z0-9.-]+/[A-Za-z0-9._/~-]{8,200}$ ]] || fail "bu ping manziliga o‘xshamaydi (https://hc-ping.com/ bilan boshlanadi)"
printf 'url = "%s"\n' "$URL" | curl -fsS -o /dev/null --max-time 15 -K - || fail "manzil javob bermadi, hech narsa o‘zgartirilmadi"
echo "Manzil ishlayapti."

bash "$INSTALLER"
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
VALUE=$URL awk '
  index($0, "HEARTBEAT_URL=") == 1 { if (!done) print "HEARTBEAT_URL=" ENVIRON["VALUE"]; done = 1; next }
  { print }
  END { if (!done) print "HEARTBEAT_URL=" ENVIRON["VALUE"] }' "$CONFIG_FILE" >"$tmp"
cat "$tmp" >"$CONFIG_FILE" # keeps the file's owner and mode
$START
echo "Tayyor: server endi har daqiqada signal yuboradi. Signal to‘xtasa, tashqi xizmat Telegramga yozadi."
