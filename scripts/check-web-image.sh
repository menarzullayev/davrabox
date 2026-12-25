#!/usr/bin/env bash
# Scripted proof that the real web image (nginx) serves what apps/web/nginx.conf promises. Run in CI (job web-image);
# locally only where Docker is allowed:
#
#   docker build -f apps/web/Dockerfile -t davra-web:check .
#   scripts/check-web-image.sh davra-web:check
#
# Checks: `nginx -t`; Brotli and gzip copies chosen by Accept-Encoding (and the right Content-Type with them); the
# decoded body equals the plain file; hashed assets are `immutable`; HTML is never cached; the security headers are on
# every kind of answer; a missing asset is a 404, an app path is the page.
set -euo pipefail
export MSYS_NO_PATHCONV=1

IMAGE="${1:?usage: check-web-image.sh <image>}"
NAME="davra-web-check-$$"
PORT="${CHECK_PORT:-13180}"
TMP="$(mktemp -d)"
cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; rm -rf "$TMP"; }
trap cleanup EXIT

fail=0
ok() { printf 'ok   %s\n' "$1"; }
bad() { printf 'FAIL %s\n' "$1"; fail=1; }

docker run --rm "$IMAGE" nginx -t
docker run -d --name "$NAME" -p "127.0.0.1:$PORT:8080" "$IMAGE" >/dev/null
for _ in $(seq 1 30); do curl -fsS -o /dev/null "http://127.0.0.1:$PORT/" 2>/dev/null && break; sleep 1; done

BASE="http://127.0.0.1:$PORT"
# head <path> <accept-encoding>: response headers, lower-cased names
head_of() { curl -sS -o /dev/null -D - -H "Accept-Encoding: $2" "$BASE$1" | tr -d '\r' | sed -E 's/^([^:]+):/\L\1:/'; }
# expect <label> <headers> <grep -E pattern>
expect() { if printf '%s\n' "$2" | grep -qiE "$3"; then ok "$1"; else bad "$1 (no /$3/)"; printf '%s\n' "$2" | sed 's/^/     /'; fi; }
refuse() { if printf '%s\n' "$2" | grep -qiE "$3"; then bad "$1 (has /$3/)"; printf '%s\n' "$2" | sed 's/^/     /'; else ok "$1"; fi; }
secure() { expect "$1: CSP" "$2" '^content-security-policy: default-src'; expect "$1: nosniff" "$2" '^x-content-type-options: nosniff'; expect "$1: frame deny" "$2" '^x-frame-options: DENY'; }

ENTRY="$(docker exec "$NAME" sh -c 'ls /usr/share/nginx/html/assets/index-*.js | head -1' | xargs basename)"
CSS="$(docker exec "$NAME" sh -c 'ls /usr/share/nginx/html/assets/index-*.css | head -1' | xargs basename)"
echo "entry $ENTRY, css $CSS"

h="$(head_of / 'gzip, deflate, br')"
expect 'page: 200' "$h" '^HTTP/[0-9.]+ 200'
expect 'page: brotli' "$h" '^content-encoding: br$'
expect 'page: text/html' "$h" '^content-type: text/html'
expect 'page: no-cache' "$h" '^cache-control: no-cache'
expect 'page: vary' "$h" '^vary: Accept-Encoding'
secure page "$h"
h="$(head_of / 'gzip')"
expect 'page: gzip without br' "$h" '^content-encoding: gzip$'
h="$(head_of / 'identity')"
refuse 'page: plain for identity' "$h" '^content-encoding:'
h="$(head_of /app/attendance 'br')"
expect 'app path: page, brotli' "$h" '^content-encoding: br$'
expect 'app path: text/html' "$h" '^content-type: text/html'

h="$(head_of "/assets/$ENTRY" 'gzip, deflate, br')"
expect 'entry js: brotli' "$h" '^content-encoding: br$'
expect 'entry js: javascript type' "$h" '^content-type: application/javascript'
expect 'entry js: immutable' "$h" '^cache-control: public, max-age=31536000, immutable'
if [ "$(printf '%s\n' "$h" | grep -ic '^cache-control:')" = 1 ]; then ok 'entry js: one cache-control'; else bad 'entry js: cache-control sent more than once'; fi
expect 'entry js: vary' "$h" '^vary: Accept-Encoding'
secure 'entry js' "$h"
h="$(head_of "/assets/$CSS" 'br')"
expect 'css: brotli' "$h" '^content-encoding: br$'
expect 'css: text/css' "$h" '^content-type: text/css'
h="$(head_of "/assets/$ENTRY" 'gzip')"
expect 'entry js: gzip without br' "$h" '^content-encoding: gzip$'
expect 'entry js (gzip): javascript type' "$h" '^content-type: application/javascript'

curl -sS -H 'Accept-Encoding: identity' "$BASE/assets/$ENTRY" > "$TMP/plain"
curl -sS -H 'Accept-Encoding: br' "$BASE/assets/$ENTRY" | node -e "process.stdin.pipe(require('zlib').createBrotliDecompress()).pipe(process.stdout)" > "$TMP/br"
curl -sS -H 'Accept-Encoding: gzip' "$BASE/assets/$ENTRY" | gzip -d > "$TMP/gz"
if cmp -s "$TMP/plain" "$TMP/br" && cmp -s "$TMP/plain" "$TMP/gz" && [ -s "$TMP/plain" ]; then ok 'entry js: br and gzip decode to the plain file'; else bad 'entry js: decoded bodies differ'; fi

h="$(head_of /assets/missing-0000.js 'br')"
expect 'missing asset: 404' "$h" '^HTTP/[0-9.]+ 404'
refuse 'missing asset: not cached' "$h" 'immutable'
h="$(head_of /no-such-page 'br')"
expect 'unknown address: 404' "$h" '^HTTP/[0-9.]+ 404'
expect 'unknown address: the page' "$h" '^content-type: text/html'
h="$(head_of /m/12345678901 'br')"
expect 'meeting address: 200' "$h" '^HTTP/[0-9.]+ 200'
for page in help privacy terms; do
  h="$(head_of "/$page" 'br')"
  expect "$page: 200" "$h" '^HTTP/[0-9.]+ 200'
  expect "$page: brotli" "$h" '^content-encoding: br$'
  expect "$page: text/html" "$h" '^content-type: text/html'
  secure "$page" "$h"
  if curl -sS -H 'Accept-Encoding: identity' "$BASE/$page" | grep -q '<noscript>.*<h2>'; then ok "$page: text without JavaScript"; else bad "$page: no text without JavaScript"; fi
done
for page in '' help privacy terms; do
  if curl -sS -H 'Accept-Encoding: identity' "$BASE/$page?lang=ru" | grep -q '<html lang="ru"'; then ok "/$page?lang=ru: the Russian page"; else bad "/$page?lang=ru: not the Russian page"; fi
done
expect 'CSP: this host only' "$h" "connect-src 'self' wss://127\.0\.0\.1:$PORT https://nominatim"
h="$(head_of /.well-known/security.txt 'br')"
expect 'security.txt: 200' "$h" '^HTTP/[0-9.]+ 200'
expect 'security.txt: text' "$h" '^content-type: text/plain'
h="$(head_of /sitemap.xml 'br')"
expect 'sitemap: 200' "$h" '^HTTP/[0-9.]+ 200'
expect 'sitemap: xml' "$h" '^content-type: (text|application)/xml'
h="$(head_of /missing-0000.js 'br')"
expect 'missing script: 404' "$h" '^HTTP/[0-9.]+ 404'

h="$(head_of /mediapipe/wasm/vision_wasm_internal.wasm 'gzip, br')"
expect 'wasm: brotli' "$h" '^content-encoding: br$'
expect 'wasm: application/wasm' "$h" '^content-type: application/wasm'
expect 'wasm: a week' "$h" '^cache-control: max-age=604800'
secure wasm "$h"

h="$(head_of /fonts/onest-latin.woff2 'gzip, br')"
expect 'font: 200' "$h" '^HTTP/[0-9.]+ 200'
expect 'font: a day' "$h" '^cache-control: max-age=86400'
refuse 'font: not re-encoded' "$h" '^content-encoding:'
secure font "$h"

h="$(head_of /runtime-config.json 'br')"
expect 'runtime config: json' "$h" '^content-type: application/json'
refuse 'runtime config: plain' "$h" '^content-encoding:'

exit "$fail"
