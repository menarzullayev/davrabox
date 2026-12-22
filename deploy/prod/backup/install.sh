#!/usr/bin/env bash
# Install or update the SamMeet backup on the host (run as root from the repository checkout):
#   sudo deploy/prod/backup/install.sh
# Copies the scripts to /usr/local/lib/davrabox-backup (a later git pull does not change what root runs until this is run
# again), links davrabox-backup and davrabox-restore into /usr/local/sbin, installs the systemd units and enables the timer.
# /etc/davrabox/backup.env is created from the template only if it does not exist; it is never overwritten.
set -euo pipefail
[[ "$(id -u)" == 0 ]] || { echo "run as root" >&2; exit 1; }
src="$(dirname "$(readlink -f "$0")")"
lib=/usr/local/lib/davrabox-backup

command -v docker >/dev/null || { echo "docker is missing" >&2; exit 1; }
command -v curl >/dev/null || { echo "curl is missing (apt-get install curl)" >&2; exit 1; }

install -d -m 755 "$lib"
install -m 755 "$src/common.sh" "$src/backup.sh" "$src/restore.sh" "$lib/"
ln -sfn "$lib/backup.sh" /usr/local/sbin/davrabox-backup
ln -sfn "$lib/restore.sh" /usr/local/sbin/davrabox-restore

install -d -m 700 /etc/davrabox
if [[ ! -e /etc/davrabox/backup.env ]]; then
  install -m 600 "$src/backup.env.example" /etc/davrabox/backup.env
  echo "created /etc/davrabox/backup.env from the template: fill it in (OFFSITE_ENABLED=false keeps local copies only)"
fi
install -d -m 755 /var/lib/node_exporter/textfile_collector

install -m 644 "$src"/systemd/davrabox-backup.service "$src"/systemd/davrabox-backup-alert.service \
  "$src"/systemd/davrabox-backup.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now davrabox-backup.timer
for img in $(. "$src/common.sh"; echo "$RESTIC_IMAGE $RCLONE_IMAGE"); do docker pull -q "$img" >/dev/null; done
echo "installed. Next timer run: $(systemctl show -P NextElapseUSecRealtime davrabox-backup.timer)"
