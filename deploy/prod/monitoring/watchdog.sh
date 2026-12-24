#!/usr/bin/env bash
# SamMeet host watchdog (docs/monitoring.md). Runs once a minute from a systemd timer, holds no memory between runs (state is a
# few small files), and sends a Telegram message when a check turns bad, a reminder while it stays bad, and a message when
# it is fine again. Uses only bash, docker, df, /proc, openssl and curl, all already on the host.
#
#   watchdog.sh                 run every check once (what the timer does)
#   watchdog.sh notify "text"   send one message (hook for other scripts)
#   watchdog.sh backup-failed   message for a failed backup: the backup's ALERT_COMMAND (env BACKUP_STAGE, BACKUP_MESSAGE)
#   watchdog.sh test            send a test message
#
# Configuration: /etc/sammeet-monitor.env (root, mode 600), see monitor.env.example. DRY_RUN=1 prints instead of sending.
set -uo pipefail

CONFIG_FILE=${CONFIG_FILE:-/etc/sammeet-monitor.env}
# shellcheck disable=SC1090
[ -r "$CONFIG_FILE" ] && . "$CONFIG_FILE"

SITE=${SITE:-SamMeet}
COMPOSE_PROJECT=${COMPOSE_PROJECT:-davrabox}
EXPECTED_SERVICES=${EXPECTED_SERVICES:-"caddy web api face keycloak postgres livekit redis minio clamav"}
PUBLIC_HOST=${PUBLIC_HOST:-sammeet.uz}
# LiveKit's TURN over TLS (port 443 of this host), which has a certificate of its own. Empty = not checked.
TURN_HOST=${TURN_HOST-turn.${PUBLIC_HOST}}
DISK_PATHS=${DISK_PATHS:-"/ /var/lib/docker"}
DISK_PCT=${DISK_PCT:-80}
MEM_PCT=${MEM_PCT:-90}
MEM_RUNS=${MEM_RUNS:-3}
LOAD_PER_CPU=${LOAD_PER_CPU:-2.0}
LOAD_RUNS=${LOAD_RUNS:-5}
RESTARTS_CRIT=${RESTARTS_CRIT:-3}
RESTART_WINDOW_MIN=${RESTART_WINDOW_MIN:-15}
VIRUS_DB_DAYS=${VIRUS_DB_DAYS:-4}
# Public addresses opened the way a visitor does (DNS, Cloudflare, tunnel, Caddy); each must answer 200. Empty = off.
SITE_URLS=${SITE_URLS-"https://${PUBLIC_HOST}/ https://${PUBLIC_HOST}/api/readyz https://${PUBLIC_HOST}/auth/realms/davrabox/.well-known/openid-configuration"}
SITE_RUNS=${SITE_RUNS:-3}
CERT_DAYS=${CERT_DAYS:-14}
CERT_EVERY_MIN=${CERT_EVERY_MIN:-360}
BACKUP_DIR=${BACKUP_DIR:-/opt/davrabox/backups}
# Written by the backup on every run (deploy/prod/backup.sh, node-exporter textfile format). Preferred over the folder's age.
BACKUP_METRICS_FILE=${BACKUP_METRICS_FILE:-/var/lib/node_exporter/textfile_collector/davrabox_backup.prom}
# systemd units outside Docker that the site needs (the Cloudflare tunnel). Empty = none.
SYSTEMD_UNITS=${SYSTEMD_UNITS-cloudflared-sammeet.service}
BACKUP_MAX_AGE_H=${BACKUP_MAX_AGE_H:-26}
REMIND_MIN=${REMIND_MIN:-360}
STATE_DIR=${STATE_DIR:-/var/lib/sammeet-monitor}
PROC_DIR=${PROC_DIR:-/proc}
HEARTBEAT_URL=${HEARTBEAT_URL:-}
TELEGRAM_API=${TELEGRAM_API:-https://api.telegram.org}
DRY_RUN=${DRY_RUN:-0}
# CHECKS: which checks run (default all): containers units site disk memory cpu cert backup antivirus
NOW=${NOW:-$(date +%s)}

mkdir -p "$STATE_DIR" 2>/dev/null || true

# --- delivery ------------------------------------------------------------------------------------------------------------
send() {
  local text="$1"
  if [ "$DRY_RUN" = "1" ]; then
    printf 'SEND: %s\n' "$text"
    return 0
  fi
  if [ -z "${TELEGRAM_BOT_TOKEN:-}" ] || [ -z "${TELEGRAM_CHAT_ID:-}" ]; then
    logger -t sammeet-monitor "no Telegram configured: $text" 2>/dev/null || printf '%s\n' "$text" >&2
    return 0
  fi
  # The token goes through curl's config on stdin, never on the command line (where `ps` would show it).
  printf 'url = "%s/bot%s/sendMessage"\n' "$TELEGRAM_API" "$TELEGRAM_BOT_TOKEN" |
    curl -sS -o /dev/null -w '%{http_code}' --max-time 15 -K - \
      --data-urlencode "chat_id=${TELEGRAM_CHAT_ID}" \
      --data-urlencode "text=${text}" \
      --data-urlencode "disable_web_page_preview=true" >"$STATE_DIR/.last_send" 2>/dev/null
  local code
  code=$(cat "$STATE_DIR/.last_send" 2>/dev/null)
  [ "$code" = "200" ] && return 0
  logger -t sammeet-monitor "telegram delivery failed (HTTP ${code:-0})" 2>/dev/null || true
  # 400 = Telegram will never take this text or chat: sending the same again cannot help.
  [ "$code" = "400" ] && return 2
  return 1
}

# --- state: one file per check key holding "since lastSent text" --------------------------------------------------------
PENDING=()
safe_key() { printf '%s' "$1" | tr -c 'A-Za-z0-9_.-' '_'; }

# bad KEY SEVERITY TEXT: the check is failing now.
bad() {
  local key file icon since last
  key=$(safe_key "$1"); file="$STATE_DIR/alert.$key"
  icon="🟠"; [ "$2" = "critical" ] && icon="🔴"
  SEEN+=("$key")
  if [ ! -f "$file" ]; then
    printf '%s %s %s\n' "$NOW" "$NOW" "$3" >"$file"
    PENDING+=("$icon $3")
  else
    read -r since last _ <"$file"
    if [ $((NOW - last)) -ge $((REMIND_MIN * 60)) ]; then
      printf '%s %s %s\n' "$since" "$NOW" "$3" >"$file"
      PENDING+=("$icon Hali ham davom etyapti ($(((NOW - since) / 60)) daqiqa): $3")
    fi
  fi
}

# Every alert file not reported bad in this run is resolved. Only keys this run is responsible for (prefix list) are touched.
resolve_rest() {
  local f key since text seen s
  for f in "$STATE_DIR"/alert.*; do
    [ -e "$f" ] || continue
    key=${f##*/alert.}
    seen=0
    for s in "${SEEN[@]:-}"; do [ "$s" = "$key" ] && seen=1 && break; done
    [ "$seen" = 1 ] && continue
    read -r since _ text <"$f"
    rm -f "$f"
    PENDING+=("✅ Tiklandi ($(((NOW - since) / 60)) daqiqa davom etdi): $text")
  done
}

# A message that could not be delivered (no internet for a minute) waits in $STATE_DIR/outbox and goes out with the next run.
flush() {
  local body="" item waiting="" outbox="$STATE_DIR/outbox"
  [ -s "$outbox" ] && waiting=$(cat "$outbox")
  [ "${#PENDING[@]}" -eq 0 ] && [ -z "$waiting" ] && return 0
  for item in "${PENDING[@]:+${PENDING[@]}}"; do body+="${item}"$'\n\n'; done
  body=${body%$'\n\n'}
  # Telegram takes 4096 characters: when too much waits, the newest news is what matters.
  if [ -n "$waiting" ] && [ $(( ${#waiting} + ${#body} )) -le 3500 ]; then body="$waiting${body:+$'\n\n'$body}"; fi
  [ -n "$body" ] || body=$waiting
  send "$(printf '%s — server\n\n%s' "$SITE" "$body")"
  if [ $? -eq 1 ]; then printf '%s' "$body" >"$outbox"; else rm -f "$outbox"; fi
}

# counter KEY: consecutive bad runs (for noisy signals such as load); "counter_reset KEY" when fine.
counter() { local f="$STATE_DIR/count.$(safe_key "$1")" n=0; [ -f "$f" ] && read -r n <"$f"; n=$((n + 1)); echo "$n" >"$f"; echo "$n"; }
counter_reset() { rm -f "$STATE_DIR/count.$(safe_key "$1")"; }

# --- checks -------------------------------------------------------------------------------------------------------------
check_containers() {
  local f out svc line name state status restarts prev hist cut n
  if ! out=$(docker ps -a --filter "label=com.docker.compose.project=${COMPOSE_PROJECT}" \
      --format '{{.Label "com.docker.compose.service"}}|{{.State}}|{{.Status}}|{{.Names}}' 2>/dev/null); then
    bad docker critical "Docker javob bermayapti (docker ps ishlamadi). Barcha xizmatlar to‘xtagan bo‘lishi mumkin."
    # Nothing is known about the containers now: their open alerts stay open instead of being reported as recovered.
    for f in "$STATE_DIR"/alert.ctr_* "$STATE_DIR"/alert.antivirus_old; do [ -e "$f" ] && SEEN+=("${f##*/alert.}"); done
    return
  fi
  for svc in $EXPECTED_SERVICES; do
    line=$(printf '%s\n' "$out" | grep -m1 "^${svc}|" || true)
    if [ -z "$line" ]; then
      bad "ctr_missing_$svc" critical "Konteyner \"$svc\" topilmadi (o‘chirilgan yoki hech ishga tushmagan)."
      continue
    fi
    IFS='|' read -r _ state status name <<<"$line"
    if [ "$state" != "running" ]; then
      bad "ctr_down_$svc" critical "Konteyner \"$svc\" ishlamayapti (holati: $state)."
    elif [[ "$status" == *"(unhealthy)"* ]]; then
      bad "ctr_unhealthy_$svc" critical "Konteyner \"$svc\" ishlayapti, lekin sog‘lomlik tekshiruvidan o‘tmayapti (unhealthy)."
    fi
    # Restart loop: restarts counted within RESTART_WINDOW_MIN, from a history of "time count" lines per service.
    restarts=$(docker inspect -f '{{.RestartCount}}' "$name" 2>/dev/null || echo 0)
    [[ "$restarts" =~ ^[0-9]+$ ]] || restarts=0
    hist="$STATE_DIR/restarts.$(safe_key "$svc")"
    prev=$(tail -n1 "$hist" 2>/dev/null | cut -d' ' -f2)
    [ -n "$prev" ] && [ "$restarts" -lt "$prev" ] && : >"$hist" # container re-created: its counter starts again
    printf '%s %s\n' "$NOW" "$restarts" >>"$hist"
    cut=$((NOW - RESTART_WINDOW_MIN * 60))
    awk -v c="$cut" '$1 >= c' "$hist" >"$hist.tmp" 2>/dev/null && mv "$hist.tmp" "$hist"
    n=$(( restarts - $(head -n1 "$hist" | cut -d' ' -f2) ))
    if [ "$n" -ge "$RESTARTS_CRIT" ]; then
      bad "ctr_loop_$svc" critical "Konteyner \"$svc\" qayta-qayta ishga tushyapti: so‘nggi ${RESTART_WINDOW_MIN} daqiqada $n marta (restart loop)."
    fi
  done
}

check_disk() {
  local p use
  for p in $DISK_PATHS; do
    [ -d "$p" ] || continue
    use=$(df -P "$p" 2>/dev/null | awk 'NR==2 {gsub("%","",$5); print $5}')
    [ -n "$use" ] || continue
    if [ "$use" -ge "$DISK_PCT" ]; then
      bad "disk_$p" warning "Disk to‘lyapti: $p ${use}% band (chegara ${DISK_PCT}%)."
    fi
  done
}

check_memory() {
  local total avail pct n
  total=$(awk '/^MemTotal:/ {print $2}' "$PROC_DIR/meminfo")
  avail=$(awk '/^MemAvailable:/ {print $2}' "$PROC_DIR/meminfo")
  [ -n "$total" ] && [ -n "$avail" ] && [ "$total" -gt 0 ] || return
  pct=$(( (total - avail) * 100 / total ))
  if [ "$pct" -ge "$MEM_PCT" ]; then
    n=$(counter mem)
    [ "$n" -ge "$MEM_RUNS" ] && bad mem warning "Operativ xotira (RAM) tugayapti: ${pct}% band, ${MEM_RUNS}+ daqiqa (chegara ${MEM_PCT}%). Bo‘sh: $((avail / 1024)) MB."
  else
    counter_reset mem
  fi
}

check_cpu() {
  local load cpus over n
  read -r load _ <"$PROC_DIR/loadavg"
  cpus=$(grep -c '^processor' "$PROC_DIR/cpuinfo" 2>/dev/null || echo 1)
  [ "$cpus" -gt 0 ] || cpus=1
  over=$(awk -v l="$load" -v c="$cpus" -v t="$LOAD_PER_CPU" 'BEGIN { print (l / c > t) ? 1 : 0 }')
  if [ "$over" = 1 ]; then
    n=$(counter load)
    [ "$n" -ge "$LOAD_RUNS" ] && bad cpu warning "Protsessor (CPU) haddan tashqari band: load $load, ${cpus} yadro, ${LOAD_RUNS}+ daqiqa."
  else
    counter_reset load
  fi
}

check_cert() {
  local stamp="$STATE_DIR/cert.checked" last=0
  [ -f "$stamp" ] && read -r last <"$stamp"
  # Only every CERT_EVERY_MIN; between checks a failing result stays reported.
  if [ $((NOW - last)) -lt $((CERT_EVERY_MIN * 60)) ]; then
    [ -f "$STATE_DIR/alert.cert" ] && SEEN+=("cert")
    [ -f "$STATE_DIR/alert.cert_turn" ] && SEEN+=("cert_turn")
    return
  fi
  echo "$NOW" >"$stamp"
  cert_of cert "$PUBLIC_HOST" "HTTPS sertifikati" "sayt ochilmayotgan bo‘lishi mumkin"
  # Caddy renews it by itself, but LiveKit reads it only when it starts (davrabox-livekit-restart.timer, monthly).
  [ -n "$TURN_HOST" ] && cert_of cert_turn "$TURN_HOST" "TURN sertifikati" "yopiq tarmoqdagi ishtirokchilar uchrashuvga ulana olmasligi mumkin"
  return 0
}

# cert_of KEY HOST NAME CONSEQUENCE: reports a certificate that cannot be read or ends soon.
cert_of() {
  local end endts days
  end=$(echo | timeout 15 openssl s_client -connect "$2:443" -servername "$2" 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
  if [ -z "$end" ]; then
    bad "$1" warning "$3 o‘qilmadi: $2:443 ($4)."
    return
  fi
  endts=$(date -d "$end" +%s 2>/dev/null || echo 0)
  days=$(( (endts - NOW) / 86400 ))
  if [ "$days" -lt "$CERT_DAYS" ]; then
    bad "$1" warning "$3 ${days} kundan keyin tugaydi ($2)."
  fi
}

prom_value() { awk -v m="$1" '$1 == m { print $2; exit }' "$BACKUP_METRICS_FILE" 2>/dev/null | cut -d. -f1; }

check_backup() {
  local newest age status last_ok
  if [ -r "$BACKUP_METRICS_FILE" ]; then
    status=$(prom_value davrabox_backup_last_status)
    last_ok=$(prom_value davrabox_backup_last_success_timestamp_seconds)
    [ "$status" = "0" ] && bad backup_failed critical "Oxirgi zaxira nusxa (backup) xato bilan tugadi. Batafsil: /opt/davrabox/backups/last-run.json"
    if [ -n "$last_ok" ]; then
      if [ "$last_ok" = "0" ]; then
        bad backup_never warning "Hali bitta ham muvaffaqiyatli zaxira nusxa (backup) olinmagan."
      else
        age=$(( (NOW - last_ok) / 3600 ))
        [ "$age" -ge "$BACKUP_MAX_AGE_H" ] && bad backup_stale warning "Oxirgi muvaffaqiyatli zaxira nusxa (backup) ${age} soat oldin olingan (chegara ${BACKUP_MAX_AGE_H} soat)."
      fi
    fi
    return
  fi
  [ -d "$BACKUP_DIR" ] || return
  newest=$(find "$BACKUP_DIR" -mindepth 1 -maxdepth 2 -printf '%T@\n' 2>/dev/null | sort -n | tail -n1 | cut -d. -f1)
  if [ -z "$newest" ]; then
    bad backup_empty warning "Zaxira nusxa (backup) papkasi bo‘sh: $BACKUP_DIR."
    return
  fi
  age=$(( (NOW - newest) / 3600 ))
  if [ "$age" -ge "$BACKUP_MAX_AGE_H" ]; then
    bad backup_stale warning "Oxirgi zaxira nusxa (backup) ${age} soat oldin olingan (chegara ${BACKUP_MAX_AGE_H} soat)."
  fi
}

# The antivirus downloads new definitions every day; without them it still answers "clean", so nobody would notice.
check_antivirus() {
  local name newest age
  name=$(docker ps --filter "label=com.docker.compose.project=${COMPOSE_PROJECT}" --filter 'label=com.docker.compose.service=clamav' --format '{{.Names}}' 2>/dev/null | head -n1)
  [ -n "$name" ] || return # a missing container is reported by check_containers
  newest=$(docker exec "$name" sh -c 'stat -c %Y /var/lib/clamav/daily.* 2>/dev/null' 2>/dev/null | sort -n | tail -n1)
  [[ "$newest" =~ ^[0-9]+$ ]] || return
  age=$(( (NOW - newest) / 86400 ))
  [ "$age" -ge "$VIRUS_DB_DAYS" ] && bad antivirus_old warning "Antivirus bazasi ${age} kundan beri yangilanmagan (chegara ${VIRUS_DB_DAYS} kun)."
  return 0
}

check_units() {
  local u st
  for u in $SYSTEMD_UNITS; do
    st=$(systemctl is-active "$u" 2>/dev/null)
    [ -n "$st" ] || st="unknown"
    [ "$st" = "active" ] || bad "unit_$u" critical "Tizim xizmati \"$u\" ishlamayapti (holati: $st). Sayt tashqaridan ochilmasligi mumkin."
  done
}

check_site() {
  local url code failed="" n
  for url in $SITE_URLS; do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 "$url" 2>/dev/null)
    [ "$code" = "200" ] && continue
    [ "${code:-000}" = "000" ] && code="javob yo‘q" || code="HTTP $code"
    failed+=" ${url} (${code})"
  done
  if [ -z "$failed" ]; then counter_reset site; return; fi
  n=$(counter site)
  # Several minutes in a row: a deploy restarts a service for a few seconds and must not page anybody.
  [ "$n" -ge "$SITE_RUNS" ] && bad site critical "Sayt internet orqali ochilmayapti, ${SITE_RUNS}+ daqiqa:${failed}."
  return 0
}

# --- main ---------------------------------------------------------------------------------------------------------------
case "${1:-run}" in
  notify)
    shift
    msg="$*"
    [ -n "$msg" ] || msg="(matn berilmagan)"
    send "$(printf '%s — server\n\n%s' "$SITE" "$msg")"
    ;;
  backup-failed)
    # The backup's ALERT_COMMAND: it sets BACKUP_STATUS, BACKUP_STAGE and BACKUP_MESSAGE.
    send "$(printf '%s — server\n\n🔴 Zaxira nusxa (backup) xato bilan tugadi. Bosqich: %s. %s' "$SITE" "${BACKUP_STAGE:-?}" "$(printf '%s' "${BACKUP_MESSAGE:-}" | head -c 300)")"
    ;;
  test)
    send "$(printf '%s — server\n\n✅ Sinov xabari: monitoring ishlayapti (%s).' "$SITE" "$(hostname 2>/dev/null || echo host)")"
    ;;
  run)
    SEEN=()
    exec 9>"$STATE_DIR/.lock"
    if command -v flock >/dev/null 2>&1; then flock -n 9 || exit 0; fi # one run at a time
    for c in ${CHECKS:-containers units site disk memory cpu cert backup antivirus}; do "check_$c"; done
    resolve_rest
    flush
    # No ping while a message is stuck: the outside service then reports by its own route (it also covers a revoked bot token).
    if [ -n "$HEARTBEAT_URL" ] && [ "$DRY_RUN" != "1" ] && [ ! -s "$STATE_DIR/outbox" ]; then
      printf 'url = "%s"\n' "$HEARTBEAT_URL" | curl -fsS -o /dev/null --max-time 10 -K - || true
    fi
    ;;
  *)
    echo "usage: $0 [run|notify TEXT|backup-failed|test]" >&2
    exit 2
    ;;
esac
