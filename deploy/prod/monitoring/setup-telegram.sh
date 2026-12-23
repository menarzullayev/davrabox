#!/usr/bin/env bash
# Turns on the Telegram alerts (docs/monitoring.md). The owner runs it once, on the server, in a terminal:
#   sudo bash /opt/davrabox/repo/deploy/prod/monitoring/setup-telegram.sh
# It asks for the @BotFather token without showing it, finds the chat, installs the host watchdog, saves both values for the
# watchdog and the API, sends a test message and restarts the API (a few seconds). Safe to run again, e.g. with a new token.
# The token is never printed and never put on a command line.
set -euo pipefail
umask 077

here=$(cd "$(dirname "$0")" && pwd)
PROD_DIR=${PROD_DIR:-$(cd "$here/.." && pwd)}
CONFIG_FILE=${CONFIG_FILE:-/etc/sammeet-monitor.env}
BACKUP_ENV=${BACKUP_ENV:-/etc/davrabox/backup.env}
STATE_DIR=${STATE_DIR:-/var/lib/sammeet-monitor}
INSTALLER=${INSTALLER:-$here/install.sh}
TELEGRAM_API=${TELEGRAM_API:-https://api.telegram.org}
WAIT_TRIES=${WAIT_TRIES:-40}
WAIT_SECONDS=${WAIT_SECONDS:-3}
export CONFIG_FILE STATE_DIR TELEGRAM_API

fail() { echo "XATO: $*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || fail "sudo bilan ishga tushiring"
[ -f "$PROD_DIR/.env" ] || fail "$PROD_DIR/.env topilmadi"

# api METHOD: calls the bot API; the token goes through curl's stdin, where `ps` cannot see it.
api() { printf 'url = "%s/bot%s/%s"\n' "$TELEGRAM_API" "$TOKEN" "$1" | curl -sS --max-time 20 -K -; }

# set_value FILE NAME VALUE: replaces the NAME= line or adds it; keeps the file's owner and mode.
set_value() {
  local tmp
  tmp=$(mktemp)
  NAME=$2 VALUE=$3 awk '
    index($0, ENVIRON["NAME"] "=") == 1 { if (!done) print ENVIRON["NAME"] "=" ENVIRON["VALUE"]; done = 1; next }
    { print }
    END { if (!done) print ENVIRON["NAME"] "=" ENVIRON["VALUE"] }' "$1" >"$tmp"
  cat "$tmp" >"$1"
  rm -f "$tmp"
}

read -rsp "Telegram bot tokeni (yozganingiz ko‘rinmaydi): " TOKEN || true
echo
TOKEN=$(printf '%s' "$TOKEN" | tr -d '[:space:]')
[[ "$TOKEN" =~ ^[0-9]{6,12}:[A-Za-z0-9_-]{30,60}$ ]] || fail "bu BotFather tokeniga o‘xshamaydi"
me=$(api getMe) || fail "Telegram bilan bog‘lanib bo‘lmadi"
[[ "$me" == *'"ok":true'* ]] || fail "Telegram bu tokenni qabul qilmadi"
bot=$(printf '%s' "$me" | sed -n 's/.*"username":"\([A-Za-z0-9_]*\)".*/\1/p')
echo "Token to‘g‘ri: @$bot"

echo "Endi Telegramda @$bot ni oching (yoki uni guruhga qo‘shing) va unga /start deb yozing. Kutyapman..."
CHAT=""
for _ in $(seq 1 "$WAIT_TRIES"); do
  # The newest chat that wrote to the bot. A group id is negative.
  CHAT=$(api getUpdates | grep -oE '"chat":\{"id":-?[0-9]+' | tail -n1 | grep -oE -- '-?[0-9]+$' || true)
  [ -n "$CHAT" ] && break
  sleep "$WAIT_SECONDS"
done
[ -n "$CHAT" ] || fail "botga xabar kelmadi; /start yozib, skriptni qayta ishga tushiring"

# Anyone can write to a bot, so the owner confirms with a code that only the chosen chat receives.
code=$(od -An -N2 -tu2 /dev/urandom | tr -d ' ')
code=$(printf '%05d' "$code")
printf 'url = "%s/bot%s/sendMessage"\n' "$TELEGRAM_API" "$TOKEN" |
  curl -sS --max-time 20 -K - --data-urlencode "chat_id=$CHAT" --data-urlencode "text=SamMeet: tasdiqlash kodi $code" |
  grep -q '"ok":true' || fail "bot bu chatga yoza olmadi"
read -rp "Telegramga kelgan 5 xonali kodni yozing: " typed || true
[ "$(printf '%s' "$typed" | tr -d '[:space:]')" = "$code" ] || fail "kod mos kelmadi, hech narsa o‘zgartirilmadi"

bash "$INSTALLER"
set_value "$CONFIG_FILE" TELEGRAM_BOT_TOKEN "$TOKEN"
set_value "$CONFIG_FILE" TELEGRAM_CHAT_ID "$CHAT"

cp -p "$PROD_DIR/.env" "$PROD_DIR/.env.bak-$(date -u +%Y%m%dT%H%M%SZ)-before-telegram"
set_value "$PROD_DIR/.env" TELEGRAM_BOT_TOKEN "$TOKEN"
set_value "$PROD_DIR/.env" TELEGRAM_CHAT_ID "$CHAT"

if [ -f "$BACKUP_ENV" ] && ! grep -qE '^ALERT_COMMAND=.' "$BACKUP_ENV"; then
  set_value "$BACKUP_ENV" ALERT_COMMAND "'/usr/local/sbin/sammeet-watchdog backup-failed'"
fi

bash "$here/watchdog.sh" test
[ "$(cat "$STATE_DIR/.last_send" 2>/dev/null)" = 200 ] || fail "sinov xabari yetib bormadi"

cd "$PROD_DIR"
docker compose -p davrabox --env-file .env -f docker-compose.yml -f docker-compose.shared-host.yml up -d --no-deps api
echo "Tayyor: Telegramga sinov xabari yuborildi, server har daqiqada tekshiriladi."
