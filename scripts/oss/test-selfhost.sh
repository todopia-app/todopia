#!/usr/bin/env bash
# End-to-end test of the self-host (open-source release spec §5.8): builds the two images from this checkout, starts
# selfhost/compose.yaml as a throwaway project from empty volumes, and checks what a new self-hoster does first:
#   1. the stack comes up healthy and / opens the app;
#   2. sign-up works with the code from the server's log (no SMTP: TP_MAIL_LOG);
#   3. attachments work through the web front on the app's origin (worker blob-check: presign, CORS, PUT, HEAD, GET);
#   4. after a restart the account still signs in (data and generated secrets survive).
# Minutes of building: run it before the public push and before pushing images, not in make check (battery rule).
#
#   scripts/oss/test-selfhost.sh            # TP_SELFHOST_TEST_PORT (default 8097) on localhost
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
port="${TP_SELFHOST_TEST_PORT:-8097}"
project="tp-selfhost-test-$$"
origin="http://localhost:$port"
export TP_HTTP_PORT="$port" TP_HTTPS_PORT=$((port + 1)) TP_PUBLIC_ORIGIN="$origin"
export TP_IMAGE=todopia-selfhost-test TP_WEB_IMAGE=todopia-web-selfhost-test TP_VERSION=test
compose() { docker compose -p "$project" -f "$root/selfhost/compose.yaml" "$@"; }
jar="$(mktemp)"
cleanup() {
	status=$?
	if [ "$status" != 0 ]; then compose logs --tail 40 server web s3 >&2 || true; fi
	compose down -v --remove-orphans >/dev/null 2>&1 || true
	rm -f "$jar"
	exit "$status"
}
trap cleanup EXIT
step() { printf '\n== %s\n' "$*"; }
wait_healthy() {
	for _ in $(seq 1 90); do
		if curl -fsS "$origin/healthz" 2>/dev/null | grep -q '"status":"ok"'; then return 0; fi
		sleep 2
	done
	echo "test-selfhost: $origin/healthz never answered ok" >&2
	return 1
}
post() { # path json → body; fails on a non-2xx answer
	curl -fsS -b "$jar" -c "$jar" -H 'Content-Type: application/json' -H "Origin: $origin" -X POST --data "$2" "$origin$1"
}

step "build and start"
compose build --quiet
compose up -d --quiet-pull
wait_healthy
curl -fsS -o /dev/null -w '%{redirect_url}\n' "$origin/" | grep -q "/app/" || { echo "/ does not open the app" >&2; exit 1; }
curl -fsS "$origin/app/" | grep -q '<div id="app">' || { echo "/app/ does not serve the app" >&2; exit 1; }
# The build's robots.txt and sitemap.xml are todopia.app's: an instance answers its own robots.txt (no crawler, no sitemap) and has no sitemap.
robots="$(curl -fsS "$origin/robots.txt")"
grep -q '^Disallow: /$' <<<"$robots" || { echo "robots.txt does not block every crawler" >&2; exit 1; }
if grep -qi 'sitemap\|todopia\.app' <<<"$robots"; then echo "robots.txt advertises todopia.app" >&2; exit 1; fi
[ "$(curl -s -o /dev/null -w '%{http_code}' "$origin/sitemap.xml")" = 404 ] || { echo "/sitemap.xml should be a 404 on a self-host" >&2; exit 1; }
# User uploads share the app's origin: the bucket path answers as a sandboxed document, the app is never framed.
curl -sS -o /dev/null -D - "$origin/todopia-files/x" | grep -qi '^content-security-policy: sandbox' || { echo "the bucket path is not sandboxed" >&2; exit 1; }
curl -sS -o /dev/null -D - "$origin/app/" | grep -i '^content-security-policy:' | grep -q "frame-ancestors 'none'" || { echo "the app may be framed" >&2; exit 1; }
curl -sS -o /dev/null -D - "$origin/app/demo" | grep -i '^content-security-policy:' | grep -q "frame-ancestors 'self'" || { echo "the welcome tour cannot frame the demo" >&2; exit 1; }
curl -sS -o /dev/null -D - "$origin/app/manifest.webmanifest" | grep -qi '^content-type: application/manifest+json' \
	|| { echo "the web app manifest is not served as application/manifest+json" >&2; exit 1; }

step "sign up with the code from the log"
email="selfhost-test@example.com"
password="selfhost-test-$(date +%s)"
post /api/auth/signup "{\"email\":\"$email\",\"password\":\"$password\"}" >/dev/null
code=""
for _ in $(seq 1 20); do
	code="$(compose logs server 2>/dev/null | grep -o 'Your todopia code is [0-9 ]*' | tail -1 | tr -cd '0-9')" || true
	[ -n "$code" ] && break
	sleep 1
done
[ -n "$code" ] || { echo "no sign-up code in the server log" >&2; exit 1; }
post /api/auth/signup/verify "{\"email\":\"$email\",\"code\":\"$code\"}" >/dev/null
curl -fsS -b "$jar" "$origin/api/auth/me" | grep -q "$email"

step "attachments through the web front (presigned on its origin)"
# The browser's origin is localhost:$port, unreachable from inside the network, so the check presigns for the web
# service's own name: the same Caddy route and Host-preserving proxy to SeaweedFS that the browser uses.
compose run --rm --no-deps -e TP_BLOB_PUBLIC_ENDPOINT=http://web server worker blob-check --origin "$origin"

step "restart: data and secrets survive"
compose down
compose up -d
wait_healthy
: >"$jar"
post /api/auth/signin "{\"email\":\"$email\",\"password\":\"$password\"}" >/dev/null
curl -fsS -b "$jar" "$origin/api/auth/me" | grep -q "$email"

step "ok"
