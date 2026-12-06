#!/usr/bin/env bash
# Build, upload and atomically switch to a new release: ./release.sh <ssh-host>
# The ssh user is a non-root admin with passwordless sudo. Release files end up root-owned.
# shellcheck disable=SC2029 # ssh commands are expanded client-side on purpose
set -euo pipefail

host="${1:?usage: release.sh <ssh-host>}"

# TP_SSH_KEY (set by scripts/deploy.sh from .env) selects the key and forbids password prompts.
ssh_opts=()
rsync_ssh=ssh
if [ -n "${TP_SSH_KEY:-}" ]; then
  ssh_opts=(-i "$TP_SSH_KEY" -o BatchMode=yes)
  rsync_ssh="ssh -i $TP_SSH_KEY -o BatchMode=yes"
fi
site="${TP_SITE_HOST:-todopia.app}"
# The legal pages' operator details (deploy/fill-legal.sh), checked before the build rather than after it.
: "${TP_LEGAL_NAME:?TP_LEGAL_NAME is not set (LEGAL_NAME in .env; scripts/deploy.sh passes it)}"
: "${TP_LEGAL_IDNO:?TP_LEGAL_IDNO is not set (LEGAL_IDNO in .env)}"
: "${TP_LEGAL_ADDRESS:?TP_LEGAL_ADDRESS is not set (LEGAL_ADDRESS in .env)}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

# A release is a commit of main, built from a clean copy of it: uncommitted files, other branches and a dirty
# main checkout (other sessions edit it) never reach production. TP_RELEASE_REF picks another commit of main
# (a rollback by sha); it must be on main.
ref="${TP_RELEASE_REF:-main}"
full="$(git rev-parse --verify "$ref^{commit}")"
git merge-base --is-ancestor "$full" main || { echo "release: $ref is not on main" >&2; exit 1; }
sha="$(git rev-parse --short=12 "$full")"
echo "release: $(git log -1 --format='%h %s' "$full")"

out="$(mktemp -d)"
src="$(mktemp -d)"
trap 'rm -rf "$out" "$src"' EXIT
chmod 0755 "$out"
mkdir -p "$out/bin"
git archive "$full" | tar -x -C "$src"

ldflags="-s -w -X main.version=$sha"
(cd "$src/server" && GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "$ldflags" -o "$out/bin/server" ./cmd/server)
(cd "$src/server" && GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "$ldflags" -o "$out/bin/worker" ./cmd/worker)
(cd "$src/web" && pnpm install --frozen-lockfile --prefer-offline --silent && pnpm build)
cp -R "$src/web/dist" "$out/web"
# the legal pages carry {{LEGAL_*}} placeholders in the public source; the operator's details come from .env
"$src/deploy/fill-legal.sh" "$out/web"
# the hidden sourcemaps exist only for web/scripts/check-entry.mjs; they are not served
find "$out/web" -name '*.map' -delete
# The released commit's Caddyfile ships with it (validated, backed up and rolled back with the app). The installer,
# run as root, is deploy tooling: main's committed copy, never the working tree, and the same for any TP_RELEASE_REF.
cp "$src/deploy/Caddyfile" "$out/Caddyfile"
git show main:deploy/install-caddyfile.sh >"$out/install-caddyfile.sh" 2>/dev/null \
  || { echo "release: main has no deploy/install-caddyfile.sh; merge it before releasing" >&2; exit 1; }
# normalize modes locally: macOS openrsync ignores --chmod, and -p preserves what is here
chmod -R u+rwX,go+rX,go-w "$out"

base=/srv/todopia
rel="$base/releases/$sha"
ssh ${ssh_opts[@]+"${ssh_opts[@]}"} "$host" "sudo mkdir -p '$rel'"
rsync -e "$rsync_ssh" -rlptz --delete --no-owner --no-group --chmod=Dgo+rx,Fgo+r --rsync-path="sudo rsync" "$out/" "$host:$rel/"
ssh ${ssh_opts[@]+"${ssh_opts[@]}"} "$host" "sudo chown -R root:root '$rel'"

previous="$(ssh ${ssh_opts[@]+"${ssh_opts[@]}"} "$host" "readlink $base/current || true")"

# deploy/install-caddyfile.sh on the host, as root: --check <file> | <file> | --rollback
caddyfile() {
  ssh ${ssh_opts[@]+"${ssh_opts[@]}"} "$host" "sudo sh '$rel/install-caddyfile.sh' $*"
}

# Caddy refusing the new Caddyfile stops the release before anything changes on the host.
caddyfile --check "$rel/Caddyfile" \
  || { echo "release: Caddy refused the Caddyfile of $sha; nothing migrated or switched, Caddy untouched" >&2; exit 1; }

switch() { # $1 = release dir

  ssh ${ssh_opts[@]+"${ssh_opts[@]}"} "$host" "sudo ln -sfn '$1' $base/current.new && sudo mv -T $base/current.new $base/current && sudo systemctl restart todopia-server"
}

ssh ${ssh_opts[@]+"${ssh_opts[@]}"} "$host" "sudo -u todopia bash -c 'set -euo pipefail; set -a; . /etc/todopia/prod.env; set +a; $rel/bin/worker migrate'"

# Installed after the migrations and right before the switch, so the app and Caddy change together and the rollback
# below restores both; an unchanged Caddyfile reloads nothing.
caddyfile "$rel/Caddyfile" \
  || { echo "release: installing the Caddyfile failed; not switched (the migrations ran), Caddy on its previous Caddyfile" >&2; exit 1; }

switch_failed=0
switch "$rel" || switch_failed=1

# GET https://$site$1 through Caddy and TLS on the host itself, so a stale DNS cache on this machine cannot fail a good
# release; prints the body, fails on any HTTP error.
fetch() {
  ssh ${ssh_opts[@]+"${ssh_opts[@]}"} "$host" "curl -fsS --max-time 3 --resolve '$site:443:127.0.0.1' 'https://$site$1'"
}

healthy=0
if [ "$switch_failed" = 0 ]; then
  for _ in $(seq 1 20); do
    if fetch /healthz | grep -q '"status":"ok"'; then healthy=1; break; fi
    sleep 1
  done
fi
# Production must not silently run free (billing spec §5.10): the offer answers only with billing on (404 when off),
# and its JSON carries the Founding Lifetime ladder.
if [ "$healthy" = 1 ]; then
  billing=0
  for _ in $(seq 1 5); do
    if fetch /api/billing/offer | grep -q '"lifetime"'; then billing=1; break; fi
    sleep 1
  done
  if [ "$billing" != 1 ]; then
    echo "release: /api/billing/offer did not answer with \"lifetime\" (billing off or broken; see deploy/AGENTS.md)" >&2
    healthy=0
  fi
fi

# The Caddyfile took (it once stayed behind and production served an old CSP): /app/'s policy names Paddle's CDN.
if [ "$healthy" = 1 ]; then
  csp=""
  for _ in $(seq 1 3); do
    csp="$(ssh ${ssh_opts[@]+"${ssh_opts[@]}"} "$host" "curl -fsS --max-time 3 -o /dev/null -D - --resolve '$site:443:127.0.0.1' 'https://$site/app/'" \
      | tr -d '\r' | grep -i '^content-security-policy:' || true)"
    [ -z "$csp" ] || break
    sleep 1
  done
  if ! grep -q 'https://cdn.paddle.com' <<<"$csp"; then
    echo "release: /app/'s Content-Security-Policy lacks https://cdn.paddle.com (the Caddyfile did not take; see deploy/AGENTS.md)" >&2
    healthy=0
  fi
fi

if [ "$healthy" != 1 ]; then
  echo "release: switch or health check failed" >&2
  if [ -n "$previous" ]; then
    if switch "$previous"; then
      echo "release: rolled back to $previous" >&2
    else
      echo "rollback FAILED: current may point at $rel; fix manually (see deploy/AGENTS.md)" >&2
    fi
    if caddyfile --rollback; then
      echo "release: Caddyfile rolled back to /etc/caddy/Caddyfile.prev" >&2
    else
      echo "Caddyfile rollback FAILED: /etc/caddy/Caddyfile may be $sha's; fix manually (see deploy/AGENTS.md)" >&2
    fi
  else
    echo "release: first release, nothing to roll back to" >&2
  fi
  exit 1
fi

# keep the last 5 releases
ssh ${ssh_opts[@]+"${ssh_opts[@]}"} "$host" "cd $base/releases && ls -1t | tail -n +6 | xargs -r sudo rm -rf --"
echo "release: $sha live"
