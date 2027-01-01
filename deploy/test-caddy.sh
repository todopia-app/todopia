#!/usr/bin/env bash
# Serves web/dist through the repo's Caddyfile in Docker and asserts routing and cache headers.
set -euo pipefail

# seen PATTERN…: grep -q at the end of a pipe that reads to the end: under pipefail a writer whose reader left early fails the line
# now and then ("Broken pipe"). Not `>/dev/null`: GNU grep leaves early for that, too.
seen() { grep "$@" | cat >/dev/null; }

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
port="${TP_CADDY_TEST_PORT:-8088}"
name="tp-caddy-test-$$"
base="http://localhost:${port}"
blob_origin="https://acct.eu.r2.cloudflarestorage.com" # a sample for the CSP placeholder `{$TP_BLOB_ORIGIN}`
# `{$TP_PADDLE_SANDBOX_ORIGINS}` is unset, as in production: the CSP carries Paddle's live hosts and no sandbox host.

cleanup() { docker rm -f -v "$name" >/dev/null 2>&1 || true; } # -v: the image's /data, /config volumes
trap cleanup EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }

[ -f "$root/deploy/Caddyfile" ] || fail "deploy/Caddyfile does not exist"

if [ "${TP_CADDY_PREBUILT:-}" = "1" ]; then
  [ -f "$root/web/dist/app/index.html" ] || fail "web/dist/app/index.html missing (TP_CADDY_PREBUILT=1)"
else
  (cd "$root/web" && pnpm build >/dev/null)
fi

docker run -d --rm --name "$name" \
  -p "127.0.0.1:${port}:${port}" \
  -e "TP_SITE=http://localhost:${port}" \
  -e "TP_WWW_SITE=http://www.localhost:${port}" \
  -e "TP_UMAMI_SITE=http://umami.localhost:${port}" \
  -e "TP_BLOB_ORIGIN=${blob_origin}" \
  -v "$root/deploy/Caddyfile:/etc/caddy/Caddyfile:ro" \
  -v "$root/web/dist:/srv/todopia/current/web:ro" \
  caddy:2 >/dev/null

docker exec "$name" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 \
  || fail "caddy validate rejected the Caddyfile"

for _ in $(seq 1 50); do
  curl -s -o /dev/null "$base/" && break
  sleep 0.2
done

status() { curl -s -o /dev/null -w '%{http_code}' "$base$1"; }
header() { curl -s -D - -o /dev/null "$base$1" | tr -d '\r' | grep -i "^$2:" || true; }
# A page's whole body, read before it is searched: `curl | grep -q` let grep exit at the first match, and with a body
# over the pipe buffer (the landing is 67 KB) curl's SIGPIPE failed the pipeline under pipefail, now and then.
has() { local body; body=$(curl -s "$base$1"); grep -q -- "$2" <<<"$body"; }

[ "$(status /)" = 200 ] || fail "/ expected 200"
has / todopia || fail "/ body lacks 'todopia'"

[ "$(status /app/)" = 200 ] || fail "/app/ expected 200"
has /app/ 'id="app"' || fail '/app/ body lacks id="app"'

[ "$(status /app/calendar)" = 200 ] || fail "/app/calendar expected 200"
[ "$(curl -s "$base/app/calendar")" = "$(curl -s "$base/app/")" ] || fail "/app/calendar body differs from /app/ (deep link)"

asset="$(find "$root/web/dist/assets" -name 'app-*.js' | head -n1)"
asset="/assets/$(basename "$asset")"
header "$asset" cache-control | seen -i immutable || fail "$asset Cache-Control lacks immutable"
header /app/calendar cache-control | seen -i no-cache || fail "/app/calendar Cache-Control lacks no-cache"

# The build's Brotli copy (web/scripts/precompress.mjs) goes out as it is, with the script's own type and headers; a client
# without Brotli still gets the same script.
packed() { curl -s -D - -o /dev/null -H "Accept-Encoding: $1" "$base$asset" | tr -d '\r'; }
with_br="$(packed 'gzip, deflate, br, zstd')"
grep -qi '^content-encoding: br$' <<<"$with_br" || fail "$asset is not sent as its Brotli copy"
grep -qi "^content-length: $(wc -c <"$root/web/dist$asset.br" | tr -d ' ')$" <<<"$with_br" || fail "$asset's Brotli is not the build's copy"
grep -qi '^content-type: text/javascript' <<<"$with_br" || fail "$asset's Brotli copy is not text/javascript"
grep -qi '^cache-control: .*immutable' <<<"$with_br" || fail "$asset's Brotli copy lacks immutable"
grep -qi '^vary: .*accept-encoding' <<<"$with_br" || fail "$asset does not vary by Accept-Encoding"
grep -qi '^content-encoding: gzip$' <<<"$(packed gzip)" || fail "$asset is not gzipped for a client without Brotli"
curl -s --compressed "$base$asset" | cmp -s - "$root/web/dist$asset" || fail "$asset does not unpack to the build's file"

[ "$(status /assets/nope-123.js)" = 404 ] || fail "missing asset expected 404"
if header /assets/nope-123.js cache-control | seen -i immutable; then fail "404 asset response must not be immutable"; fi

header / content-security-policy | seen "frame-ancestors 'none'" || fail "CSP header lacks frame-ancestors 'none'"
header /app/ content-security-policy | seen "frame-ancestors 'none'" || fail "/app/ CSP lacks frame-ancestors 'none'"
# The live demo (ADR 0042): the landing frames /app/demo, and only it; one CSP header there, the app's otherwise.
[ "$(status /app/demo)" = 200 ] || fail "/app/demo expected 200"
header /app/demo content-security-policy | seen "frame-ancestors 'self'" || fail "/app/demo CSP lacks frame-ancestors 'self'"
[ "$(header /app/demo content-security-policy | wc -l | tr -d ' ')" = 1 ] || fail "/app/demo must send one CSP header"
header /app/demo content-security-policy | seen "connect-src 'self' wss://todopia.app ${blob_origin} https://api.paddle.com *;" \
  || fail "/app/demo CSP lacks the app's connect-src"
header /app/demox content-security-policy | seen "frame-ancestors 'none'" || fail "/app/demox CSP lacks frame-ancestors 'none'"
# Task covers hotlink Unsplash's renditions (spec task cover F5, F8); blob: and data: for local previews.
header /app/ content-security-policy | seen "img-src 'self' https://images.unsplash.com blob: data: ${blob_origin} https://cdn.paddle.com *;" \
  || fail "CSP header lacks img-src 'self' https://images.unsplash.com blob: data: ${blob_origin}"
# Attachments (M5d spec §13): the R2 origin takes the uploads (connect-src) and the voice notes (media-src).
header /app/ content-security-policy | seen "media-src 'self' blob: ${blob_origin};" \
  || fail "CSP header lacks media-src 'self' blob: ${blob_origin}"
header /app/ content-security-policy | seen "connect-src 'self' wss://todopia.app ${blob_origin} https://api.paddle.com *;" \
  || fail "CSP header lacks connect-src 'self' wss://todopia.app ${blob_origin} https://api.paddle.com"
# Paddle (billing spec §5.5): Paddle.js from its CDN, the checkout overlay's frame, their styles and images.
csp_app="$(header /app/ content-security-policy)"
# The app's one inline script by its hash, the theme boot.
grep -q "script-src 'self' 'sha256-[^']*' https://cdn.paddle.com *;" <<<"$csp_app" || fail "CSP script-src lacks https://cdn.paddle.com"
grep -q "style-src 'self' https://cdn.paddle.com *;" <<<"$csp_app" || fail "CSP lacks style-src 'self' https://cdn.paddle.com"
grep -q "img-src 'self' https://images.unsplash.com blob: data: ${blob_origin} https://cdn.paddle.com *;" <<<"$csp_app" \
  || fail "CSP img-src lacks https://cdn.paddle.com"
grep -q "frame-src 'self' https://buy.paddle.com https://cdn.paddle.com *;" <<<"$csp_app" || fail "CSP lacks frame-src for Paddle's checkout"
if grep -q "sandbox" <<<"$csp_app"; then fail "the production CSP must name no Paddle sandbox host"; fi
# The demo's policy is the app's but for frame-ancestors.
csp_demo="$(header /app/demo content-security-policy)"
[ "${csp_demo/frame-ancestors \'self\'/}" = "${csp_app/frame-ancestors \'none\'/}" ] \
  || fail "/app/demo's CSP differs from /app/'s beyond frame-ancestors"

# The web app manifest (ADR 0079): served with its type, revalidated, under a CSP whose `default-src 'self'` lets the
# page load it (no `manifest-src` narrows it); the same file for the demo, whose start_url is the app's.
[ "$(status /app/manifest.webmanifest)" = 200 ] || fail "/app/manifest.webmanifest expected 200"
header /app/manifest.webmanifest content-type | seen -i 'application/manifest+json' \
  || fail "/app/manifest.webmanifest is not application/manifest+json"
header /app/manifest.webmanifest cache-control | seen -i no-cache || fail "/app/manifest.webmanifest Cache-Control lacks no-cache"
has /app/manifest.webmanifest '"start_url": "/app/"' || fail "/app/manifest.webmanifest lacks start_url /app/"
has /app/ '<link rel="manifest" href="/app/manifest.webmanifest"' || fail "/app/ does not link the manifest"
grep -q "default-src 'self';" <<<"$(header /app/ content-security-policy)" || fail "/app/ CSP lacks default-src 'self'"
if grep -q "manifest-src" <<<"$(header /app/ content-security-policy)"; then fail "/app/ CSP narrows manifest-src"; fi
# One manifest per app icon (ADR 0079): the same type and revalidation; a name that does not exist is a 404, never the SPA.
[ "$(status /app/manifest-plastic-sakura.webmanifest)" = 200 ] || fail "/app/manifest-plastic-sakura.webmanifest expected 200"
header /app/manifest-plastic-sakura.webmanifest content-type | seen -i 'application/manifest+json' \
  || fail "/app/manifest-plastic-sakura.webmanifest is not application/manifest+json"
header /app/manifest-plastic-sakura.webmanifest cache-control | seen -i no-cache || fail "a per-icon manifest lacks no-cache"
has /app/manifest-plastic-sakura.webmanifest '"id": "/app/"' || fail "a per-icon manifest is not the same app"
[ "$(status /app/manifest-nope.webmanifest)" = 404 ] || fail "/app/manifest-nope.webmanifest expected 404"
sakura_icon="$(curl -s "$base/app/manifest-plastic-sakura.webmanifest" | grep -o '/app-icons/plastic-sakura-pwa-maskable-512.png?v=[0-9a-f]*')"
[ -n "$sakura_icon" ] || fail "the Sakura manifest lacks its versioned maskable icon"
header "$sakura_icon" content-type | seen -i 'image/png' || fail "$sakura_icon is not image/png"
for icon in standard-192 standard-512 standard-maskable-192 standard-maskable-512; do
  header "/app-icons/$icon.png" content-type | seen -i 'image/png' || fail "/app-icons/$icon.png is not image/png"
done

# The legal pages (Paddle, Google's OAuth review and the Play listing link to them): 200 at once, with and without the
# slash, as HTML under the CSP.
for page in /privacy /privacy/ /terms /terms/ /refund /refund/; do
  [ "$(status "$page")" = 200 ] || fail "$page expected 200 (no redirect)"
  header "$page" content-type | seen -i 'text/html' || fail "$page is not text/html"
  header "$page" content-security-policy | seen "frame-ancestors 'none'" || fail "$page lacks the CSP header"
done
has /privacy 'Privacy Policy' || fail "/privacy body lacks its title"

# The help pages (the Calendars window's "Can't connect a work account?"): static, revalidated, no slash redirect.
for page in /help/google-workspace /help/google-workspace/ /help/calendars /help/calendars/; do
  [ "$(status "$page")" = 200 ] || fail "$page expected 200 (no redirect)"
  header "$page" content-type | seen -i 'text/html' || fail "$page is not text/html"
  header "$page" cache-control | seen -i 'no-cache' || fail "$page Cache-Control lacks no-cache"
done
has /help/calendars 'Connect Outlook or another calendar' || fail "/help/calendars body lacks its title"
has /help/google-workspace 'Connect a work Google Calendar' || fail "/help/google-workspace body lacks its title"

# The compare pages (spec 2026-12-05-compare-pages-design.md): static like the legal pages, revalidated on every visit
# (their facts change with the competitors' prices), and an unknown comparison is a 404, never the landing.
for page in /alternatives /alternatives/ /ai /ai/ /vs/ticktick /vs/ticktick/ /vs/todoist /vs/microsoft-to-do /vs/sunsama /vs/akiflow /vs/motion /vs/morgen /guides/ticktick-pricing /guides/ticktick-pricing/ /guides/planner-apps-without-subscription; do
  [ "$(status "$page")" = 200 ] || fail "$page expected 200 (no redirect)"
  header "$page" content-type | seen -i 'text/html' || fail "$page is not text/html"
  header "$page" cache-control | seen -i 'no-cache' || fail "$page Cache-Control lacks no-cache"
  header "$page" content-security-policy | seen "frame-ancestors 'none'" || fail "$page lacks the CSP header"
done
has /vs/ticktick 'TickTick alternative' || fail "/vs/ticktick body lacks its title"
[ "$(status /vs/nothing)" = 404 ] || fail "/vs/nothing expected 404"
[ "$(status /guides/nothing)" = 404 ] || fail "/guides/nothing expected 404"

# Indexing (compare pages spec, "Indexing"): robots.txt points at the sitemap, the sitemap is XML, both are revalidated on
# every visit, and every address the sitemap lists answers 200 here (the build's own files, so a page written but not built,
# or listed but not written, fails). The live demo is a frame of the landing: crawlable, but noindex; no page carries it.
[ "$(status /robots.txt)" = 200 ] || fail "/robots.txt expected 200"
header /robots.txt content-type | seen -i 'text/plain' || fail "/robots.txt is not text/plain"
header /robots.txt cache-control | seen -i 'no-cache' || fail "/robots.txt Cache-Control lacks no-cache"
has /robots.txt '^Sitemap: https://todopia.app/sitemap.xml$' || fail "/robots.txt does not point at the sitemap"
[ "$(status /sitemap.xml)" = 200 ] || fail "/sitemap.xml expected 200"
header /sitemap.xml content-type | seen -i 'xml' || fail "/sitemap.xml is not XML"
header /sitemap.xml cache-control | seen -i 'no-cache' || fail "/sitemap.xml Cache-Control lacks no-cache"
sitemap_urls="$(curl -s "$base/sitemap.xml" | grep -o '<loc>[^<]*</loc>' | sed -e 's#<loc>https://todopia.app##' -e 's#</loc>##')"
[ "$(wc -l <<<"$sitemap_urls" | tr -d ' ')" -ge 9 ] || fail "/sitemap.xml lists fewer than the landing and the compare pages"
while read -r path; do
  [ "$(status "$path")" = 200 ] || fail "the sitemap lists $path, which answers $(status "$path")"
  [ -z "$(header "$path" x-robots-tag)" ] || fail "$path is in the sitemap but sends X-Robots-Tag"
done <<<"$sitemap_urls"
header /app/demo x-robots-tag | seen -i 'noindex' || fail "/app/demo lacks X-Robots-Tag: noindex"

[ "$(status /healthz)" = 502 ] || fail "/healthz expected 502 (proxy, no upstream)"
# release.sh's billing health check asks the server for the offer (billing spec §5.10): proxied, never the SPA.
[ "$(status /api/billing/offer)" = 502 ] || fail "/api/billing/offer expected 502 (proxy, no upstream)"
# The Android App Link statement and the native OAuth landing page come from the server (ADR 0044).
[ "$(status /.well-known/assetlinks.json)" = 502 ] || fail "/.well-known/assetlinks.json expected 502 (proxy, no upstream)"
# The iOS twin (ADR 0047): Apple's CDN fetches it without following redirects, so it must be proxied, never redirected.
[ "$(status /.well-known/apple-app-site-association)" = 502 ] \
  || fail "/.well-known/apple-app-site-association expected 502 (proxy, no upstream)"
[ "$(status /api/auth/oauth/native)" = 502 ] || fail "/api/auth/oauth/native expected 502 (proxy, no upstream)"
# The social posts' short links (funnel analytics spec 5.9): the server parses every code, so the whole prefix is
# proxied, never the SPA or a static 404.
for p in /try /try/ /try/li-1215 /try/fb-x /go /go/ /go/ig-bio /lifetime /lifetime/ /lifetime/li-1215; do
  [ "$(status "$p")" = 502 ] || fail "$p expected 502 (proxy, no upstream)"
done
# The AI assistants (spec 2026-12-13-ai-assistants-design.md §3.1): the endpoint, the authorization server and its
# discovery documents come from the server; the consent page is the SPA's.
for p in /mcp /oauth/authorize /oauth/token /oauth/register /.well-known/oauth-authorization-server \
  /.well-known/oauth-protected-resource /.well-known/oauth-protected-resource/mcp; do
  [ "$(status "$p")" = 502 ] || fail "$p expected 502 (proxy, no upstream)"
done
[ "$(curl -s "$base/app/connect/0193b7a2-5c3e-4f4e-9f3a-2b1c0d9e8f7a")" = "$(curl -s "$base/app/")" ] \
  || fail "/app/connect/<request> is not the SPA"

# Umami's dashboard (funnel analytics spec 5.7): proxied (502, no upstream) except every collection path, a 404, so
# nothing reaches Umami from the internet except a signed-in dashboard.
stats() { curl -s -o /dev/null -w '%{http_code}' -H "Host: umami.localhost:${port}" "$@"; }
[ "$(stats "$base/")" = 502 ] || fail "stats / expected 502 (proxy, no upstream)"
[ "$(stats "$base/api/websites")" = 502 ] || fail "stats /api/websites expected 502 (proxy, no upstream)"
for p in /api/send /api/batch /api/record /script.js /recorder.js /p/abc /q/abc; do
  [ "$(stats -X POST "$base$p")" = 404 ] || fail "stats $p expected 404 (no collection through the dashboard)"
done
stats_hdr="$(curl -s -D - -o /dev/null -H "Host: umami.localhost:${port}" "$base/" | tr -d '\r')"
grep -qi '^x-frame-options: DENY' <<<"$stats_hdr" || fail "stats site lacks X-Frame-Options DENY"

# The client's address reaches the server as the one X-Forwarded-For entry (authapi.ClientIP reads the last one): a
# stub upstream on 127.0.0.1:8080 in Caddy's network namespace echoes what it got.
stub() { # $1 = the container whose network namespace the stub joins
  docker run -d --rm --name "$1-stub" --network "container:$1" caddy:2 sh -c \
    'printf "{\n admin off\n}\nhttp://:8080 {\n respond \"xff=[{header.X-Forwarded-For}]\"\n}\n" >/tmp/Caddyfile && exec caddy run --config /tmp/Caddyfile --adapter caddyfile' >/dev/null
  for _ in $(seq 1 50); do
    curl -s "$base/api/x" | seen '^xff=' && return 0
    sleep 0.2
  done
  fail "the stub upstream did not answer"
}
trap 'cleanup; docker rm -f "$name-stub" "$name-tunnel" "$name-tunnel-stub" >/dev/null 2>&1 || true' EXIT
# Production's defaults trust no proxy: the server gets the TCP peer, never a client-sent X-Forwarded-For.
stub "$name"
xff="$(curl -s -H 'X-Forwarded-For: 203.0.113.9' "$base/api/x")"
grep -q '^xff=\[[0-9a-f.:]*\]$' <<<"$xff" || fail "X-Forwarded-For to the server is not one address: $xff"
if grep -q '203.0.113.9' <<<"$xff"; then fail "a client-sent X-Forwarded-For reached the server: $xff"; fi
docker rm -f "$name-stub" "$name" >/dev/null 2>&1

# Behind a tunnel (TP_TRUSTED_PROXIES, TP_CLIENT_IP_HEADER): the tunnel's CF-Connecting-IP, not a forged X-Forwarded-For.
docker run -d --rm --name "$name-tunnel" \
  -p "127.0.0.1:${port}:${port}" \
  -e "TP_SITE=http://localhost:${port}" \
  -e "TP_WWW_SITE=http://www.localhost:${port}" \
  -e "TP_UMAMI_SITE=http://umami.localhost:${port}" \
  -e "TP_TRUSTED_PROXIES=private_ranges" \
  -e "TP_CLIENT_IP_HEADER=CF-Connecting-IP" \
  -v "$root/deploy/Caddyfile:/etc/caddy/Caddyfile:ro" \
  -v "$root/web/dist:/srv/todopia/current/web:ro" \
  caddy:2 >/dev/null
stub "$name-tunnel"
xff="$(curl -s -H 'CF-Connecting-IP: 203.0.113.7' -H 'X-Forwarded-For: 198.51.100.1' "$base/api/x")"
[ "$xff" = "xff=[203.0.113.7]" ] || fail "behind a tunnel the server must get CF-Connecting-IP, got: $xff"

docker rm -f "$name-stub" "$name-tunnel" >/dev/null 2>&1

# The second site (ADR 0111): off above (nothing but the switch names it), on with TP_SECOND_SITE=chill.
trap 'cleanup; docker rm -f "$name-two" "$name-two-stub" >/dev/null 2>&1 || true' EXIT
chill="http://chill.localhost:${port}"
docker run -d --rm --name "$name-two" \
  -p "127.0.0.1:${port}:${port}" \
  -e "TP_SITE=http://localhost:${port}" \
  -e "TP_WWW_SITE=http://www.localhost:${port}" \
  -e "TP_UMAMI_SITE=http://umami.localhost:${port}" \
  -e "TP_SECOND_SITE=chill" \
  -e "TP_CHILL_SITE=${chill}" \
  -e "TP_CHILL_WWW_SITE=http://www.chill.localhost:${port}" \
  -v "$root/deploy/Caddyfile:/etc/caddy/Caddyfile:ro" \
  -v "$root/web/dist:/srv/todopia/current/web:ro" \
  caddy:2 >/dev/null
stub "$name-two"
at() { curl -s --resolve "chill.localhost:${port}:127.0.0.1" "$@"; }
for _ in $(seq 1 50); do at -o /dev/null "$chill/" && break; sleep 0.2; done # it starts in its own time
grep -q '<title>Chill Planner' <<<"$(at "$chill/")" || fail "Chill Planner's / is not its own page"
has / '<title>todopia' || fail "todopia's / changed beside a second site"
for path in / /de /chill/first-visit.js; do
  at -D - -o /dev/null "$chill$path" | tr -d '\r' | seen -i '^cache-control: no-cache$' || fail "Chill Planner's $path must be asked for anew on every visit"
done
[ "$(at "$chill/app/today")" = "$(curl -s "$base/app/")" ] || fail "the app at Chill Planner is not the same build"
[ "$(at -o /dev/null -w '%{http_code} %{redirect_url}' "$chill/vs/ticktick")" = "302 https://todopia.app/vs/ticktick" ] || fail "todopia's pages must lead to todopia"
[ "$(at -o /dev/null -w '%{http_code} %{redirect_url}' "$chill/ig/halloween")" = "302 $chill/?utm_source=instagram&utm_medium=bio&utm_content=halloween&theme=halloween" ] \
  || fail "a reel's short link must lead to its theme and say where it came from"
[ "$(at -o /dev/null -w '%{redirect_url}' "$chill/tt")" = "$chill/?utm_source=tiktok&utm_medium=bio&utm_content=&theme=" ] || fail "/tt must lead to the page"
grep -q 'chillplanner' <<<"$(at "$chill/robots.txt")" || fail "Chill Planner's robots.txt is todopia's"
grep -q 'registration.unregister' <<<"$(at "$chill/service-worker.js")" || fail "the earlier site's worker has no file that removes it"
[ "$(at -o /dev/null -w '%{http_code} %{content_type}' "$chill/.well-known/apple-developer-merchantid-domain-association")" = "200 application/octet-stream" ] \
  || fail "Apple finds no file for Apple Pay at Chill Planner's address"
[ "$(at -o /dev/null -w '%{redirect_url}' "$chill/signin")" = "$chill/app/" ] || fail "the earlier site's /signin does not lead to the planner"
grep -q "connect-src 'self' wss://chillplanner.com " <<<"$(at -D - -o /dev/null "$chill/app/" | tr -d '\r' | grep -i '^content-security-policy:')" \
  || fail "Chill Planner's CSP does not name its own WebSocket"
# The site decides the till (ADR 0113): Chill Planner's CSP has Dodo's hosts and none of Paddle's, todopia's the reverse.
csp_chill="$(at -D - -o /dev/null "$chill/app/" | tr -d '\r' | grep -i '^content-security-policy:')"
for want in "script-src 'self' 'sha256-[^']*' https://\*.dodopayments.com https://pay.google.com https://applepay.cdn-apple.com;" \
  "connect-src 'self' wss://chillplanner.com .*https://\*.dodopayments.com https://pay.google.com https://google.com/pay;" \
  "frame-src 'self' https://\*.dodopayments.com https://pay.google.com;" "frame-ancestors 'none'"; do
  grep -q "$want" <<<"$csp_chill" || fail "Chill Planner's CSP lacks $want"
done
if grep -q "paddle" <<<"$csp_chill"; then fail "Chill Planner's CSP names Paddle"; fi
if grep -q "dodopayments" <<<"$csp_app"; then fail "todopia's CSP names Dodo"; fi
[ "$(at -o /dev/null -w '%{content_type}' "$chill/app/manifest-chill.webmanifest")" = "application/manifest+json" ] || fail "Chill Planner's manifest has another type"
grep -q '^xff=' <<<"$(at "$chill/api/x")" || fail "Chill Planner's /api does not reach the server"

echo "test-caddy: OK"
