#!/usr/bin/env bash
# Release (or provision) production from the keys in the gitignored .env:
#
#   scripts/deploy.sh            # deploy/release.sh: build, upload, migrate, switch (must be on a clean main)
#   NOTE="…" scripts/deploy.sh   # the same, then the note posted to Discord's #announcements (make deploy NOTE="…");
#                                # without NOTE nothing is posted, so routine deploys stay quiet
#   scripts/deploy.sh bootstrap  # deploy/bootstrap.sh: one-time, idempotent host setup
#
# PROD_DEPLOY in .env (a command) replaces deploy/release.sh, for a production that is not the systemd host of deploy/:
# it is run as it is, with NOTE and TP_RELEASE_REF in its environment.
#
# `make deploy` / `make bootstrap` with no HOST call it. Reads PROD_SSH_HOST, PROD_SSH_USER and
# PROD_SSH_KEY from .env in the repository root; from a git worktree, from the main checkout's
# (see .env.example and deploy/AGENTS.md, Access).
set -euo pipefail

cd "$(dirname "$0")/.."

env_file=.env
[ -f "$env_file" ] || env_file="$(git rev-parse --path-format=absolute --git-common-dir)/../.env"
if [ ! -f "$env_file" ]; then
  echo "deploy: no .env with PROD_SSH_* (see .env.example)" >&2
  exit 1
fi
# shellcheck disable=SC1090
own="$(. "$env_file" >/dev/null; printf '%s' "${PROD_DEPLOY:-}")"
if [ -n "$own" ] && [ "${1:-}" != bootstrap ]; then exec bash -c "$own"; fi
# Read only the three PROD_* keys and the three LEGAL_* values: a subshell sources the file and prints just those,
# so no other secret in .env (or a stray TP_* setting) reaches release.sh, go build or pnpm.
# shellcheck disable=SC1090
vars="$(. "$env_file" >/dev/null; printf 'PROD_SSH_HOST=%q\nPROD_SSH_USER=%q\nPROD_SSH_KEY=%q\nLEGAL_NAME=%q\nLEGAL_IDNO=%q\nLEGAL_ADDRESS=%q\nDISCORD_RELEASES_WEBHOOK=%q\n' \
  "${PROD_SSH_HOST:-}" "${PROD_SSH_USER:-}" "${PROD_SSH_KEY:-}" "${LEGAL_NAME:-}" "${LEGAL_IDNO:-}" "${LEGAL_ADDRESS:-}" "${DISCORD_RELEASES_WEBHOOK:-}")"
eval "$vars"
: "${PROD_SSH_HOST:?PROD_SSH_HOST is not set in $env_file}"
: "${PROD_SSH_USER:?PROD_SSH_USER is not set in $env_file}"
: "${PROD_SSH_KEY:?PROD_SSH_KEY is not set in $env_file}"

TP_SSH_KEY="${PROD_SSH_KEY/#\~/$HOME}"
if [ ! -r "$TP_SSH_KEY" ]; then
  echo "deploy: ssh key $TP_SSH_KEY (PROD_SSH_KEY) is not readable" >&2
  exit 1
fi
export TP_SSH_KEY
# The legal pages' operator details (deploy/fill-legal.sh); release.sh refuses to ship without them.
export TP_LEGAL_NAME="$LEGAL_NAME" TP_LEGAL_IDNO="$LEGAL_IDNO" TP_LEGAL_ADDRESS="$LEGAL_ADDRESS"
target="$PROD_SSH_USER@$PROD_SSH_HOST"

# A release note (NOTE, or TP_RELEASE_NOTE) is checked before the release, so a missing webhook or a note Discord would
# refuse never leaves a release unannounced half-way.
note="${NOTE:-${TP_RELEASE_NOTE:-}}"
if [ -n "$note" ]; then
  [ -n "$DISCORD_RELEASES_WEBHOOK" ] || { echo "deploy: NOTE given but DISCORD_RELEASES_WEBHOOK is not set in $env_file" >&2; exit 1; }
  TP_RELEASE_NOTE="$note" node -e 'import("./scripts/discord.mjs").then((d) => d.releaseMessage(process.env.TP_RELEASE_NOTE, "check"))' ||
    { echo "deploy: the release note would be refused (see above)" >&2; exit 1; }
fi

case "${1:-release}" in
  release)
    deploy/release.sh "$target"
    if [ -n "$note" ]; then
      DISCORD_RELEASES_WEBHOOK="$DISCORD_RELEASES_WEBHOOK" TP_RELEASE_NOTE="$note" \
        node scripts/discord.mjs release "$(git rev-parse --short=12 "${TP_RELEASE_REF:-main}")" ||
        echo "deploy: released, but the Discord post failed (post it by hand)" >&2
    fi
    ;;
  bootstrap) exec deploy/bootstrap.sh "$target" ;;
  *) echo "usage: scripts/deploy.sh [bootstrap]" >&2; exit 2 ;;
esac
