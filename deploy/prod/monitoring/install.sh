#!/usr/bin/env bash
# One-time install of the host watchdog (docs/monitoring.md). Run as root from the repository checkout on the server:
#   sudo bash deploy/prod/monitoring/install.sh
# Safe to run again (updates the script and units, never overwrites /etc/sammeet-monitor.env).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
[ "$(id -u)" = 0 ] || { echo "run as root (sudo)" >&2; exit 1; }

install -m 755 -o root -g root "$here/watchdog.sh" /usr/local/sbin/sammeet-watchdog
if [ ! -f /etc/sammeet-monitor.env ]; then
  install -m 600 -o root -g root "$here/monitor.env.example" /etc/sammeet-monitor.env
  echo "created /etc/sammeet-monitor.env: put TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in it"
fi
install -d -m 700 /var/lib/sammeet-monitor
install -m 644 "$here/systemd/sammeet-watchdog.service" "$here/systemd/sammeet-watchdog.timer" /etc/systemd/system/
# Only where LiveKit serves TURN over TLS with Caddy's certificate (the shared-host variant).
if docker inspect davrabox-livekit-1 --format '{{range .Mounts}}{{.Destination}} {{end}}' 2>/dev/null | grep -q '/caddy'; then
  install -m 644 "$here/systemd/davrabox-livekit-restart.service" "$here/systemd/davrabox-livekit-restart.timer" /etc/systemd/system/
  livekit_timer=1
fi
systemctl daemon-reload
[ -z "${livekit_timer:-}" ] || systemctl enable --now davrabox-livekit-restart.timer
systemctl enable --now sammeet-watchdog.timer
echo "installed. Test message: sudo sammeet-watchdog test   |   last runs: journalctl -u sammeet-watchdog -n 20"
