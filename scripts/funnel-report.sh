#!/usr/bin/env bash
# The weekly funnel per channel (funnel analytics spec §6), the numbers of docs/growth/funnel.md's table:
#
#   scripts/funnel-report.sh 2026-12-07 2026-12-13            # production's Umami, over ssh (PROD_SSH_* from .env; or PROD_PSQL, a
#                                                             # command that takes psql's database and arguments)
#   scripts/funnel-report.sh 2026-12-07 2026-12-13 --local    # the dev stand's (make stats-up), website domain localhost
#
# Both dates are inclusive, UTC. Read-only: it runs deploy/funnel-report.sql through psql on Umami's database, then,
# when .env has DISCORD_BOT_TOKEN, the week's Discord numbers (scripts/discord.mjs report: members, the onboarding's
# roles, open forum posts).
set -euo pipefail

cd "$(dirname "$0")/.."

from="${1:-}"
to="${2:-}"
mode="${3:-}"
date_re='^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
if ! [[ "$from" =~ $date_re && "$to" =~ $date_re ]] || { [ -n "$mode" ] && [ "$mode" != --local ]; }; then
  echo "usage: scripts/funnel-report.sh <from YYYY-MM-DD> <to YYYY-MM-DD> [--local]" >&2
  exit 2
fi

if [ "$mode" = --local ]; then
  exec docker compose exec -T postgres psql -U todopia -d umami -v ON_ERROR_STOP=1 \
    -v domain=localhost -v from="$from" -v to="$to" -f - <deploy/funnel-report.sql
fi

env_file=.env
[ -f "$env_file" ] || env_file="$(git rev-parse --path-format=absolute --git-common-dir)/../.env"
[ -f "$env_file" ] || { echo "funnel-report: no .env with PROD_SSH_* (see .env.example)" >&2; exit 1; }
# Only the three PROD_* keys and the Discord bot's two leave the subshell that reads .env (as scripts/deploy.sh does).
# shellcheck disable=SC1090
vars="$(. "$env_file" >/dev/null; printf 'PROD_PSQL=%q\nPROD_SSH_HOST=%q\nPROD_SSH_USER=%q\nPROD_SSH_KEY=%q\nDISCORD_BOT_TOKEN=%q\nDISCORD_GUILD_ID=%q\n' \
  "${PROD_PSQL:-}" "${PROD_SSH_HOST:-}" "${PROD_SSH_USER:-}" "${PROD_SSH_KEY:-}" "${DISCORD_BOT_TOKEN:-}" "${DISCORD_GUILD_ID:-}")"
eval "$vars"
if [ -n "$PROD_PSQL" ]; then
  bash -c "$PROD_PSQL \"\$@\"" psql umami -v ON_ERROR_STOP=1 -v domain=todopia.app -v from="$from" -v to="$to" <deploy/funnel-report.sql
else
  : "${PROD_SSH_HOST:?PROD_SSH_HOST is not set in $env_file}"
  : "${PROD_SSH_USER:?PROD_SSH_USER is not set in $env_file}"
  : "${PROD_SSH_KEY:?PROD_SSH_KEY is not set in $env_file}"
  key="${PROD_SSH_KEY/#\~/$HOME}"

  # shellcheck disable=SC2029  # the dates are checked above and expanded locally on purpose
  ssh -i "$key" -o BatchMode=yes "$PROD_SSH_USER@$PROD_SSH_HOST" \
    "sudo -u postgres psql -d umami -v ON_ERROR_STOP=1 -v domain=todopia.app -v from=$from -v to=$to -f -" <deploy/funnel-report.sql
fi

if [ -n "$DISCORD_BOT_TOKEN" ]; then
  echo
  DISCORD_BOT_TOKEN="$DISCORD_BOT_TOKEN" DISCORD_GUILD_ID="$DISCORD_GUILD_ID" node scripts/discord.mjs report "$from" "$to"
fi
