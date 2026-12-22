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
systemctl daemon-reload
systemctl enable --now sammeet-watchdog.timer
echo "installed. Test message: sudo sammeet-watchdog test   |   last runs: journalctl -u sammeet-watchdog -n 20"
