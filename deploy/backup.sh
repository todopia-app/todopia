#!/usr/bin/env bash
# Nightly database backup: pg_dump -Fc -> R2 (rclone), 30 days of retention, then a Better Stack heartbeat.
# Run by todopia-backup.service as root with /etc/todopia/backup.env in the environment. The heartbeat is
# sent only after the dump, the upload and the retention step all succeeded, so a missing ping means a failure.
# Umami's database (the visit statistics, funnel analytics spec 5.7) is dumped the same way to umami/, when it exists.
set -euo pipefail
umask 077

: "${BACKUP_BUCKET:?BACKUP_BUCKET is not set (see /etc/todopia/backup.env)}"

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
name="todopia-$stamp.dump"
workdir="$(mktemp -d /var/tmp/todopia-backup.XXXXXX)"
tmp="$workdir/$name"
trap 'rm -rf "$workdir"' EXIT

echo "backup: dumping todopia to $name"
# The redirect runs as root on purpose: the temp file belongs to root.
# shellcheck disable=SC2024
sudo -u postgres pg_dump -Fc todopia > "$tmp"
[ -s "$tmp" ] || { echo "backup: pg_dump produced an empty file" >&2; exit 1; }

echo "backup: uploading to r2:$BACKUP_BUCKET/db/"
rclone copyto "$tmp" "r2:$BACKUP_BUCKET/db/$name"

echo "backup: deleting dumps older than 30 days"
rclone delete --min-age 30d "r2:$BACKUP_BUCKET/db/"

if sudo -u postgres psql -qtAc "SELECT 1 FROM pg_database WHERE datname='umami'" | grep -q 1; then
  umami_name="umami-$stamp.dump"
  echo "backup: dumping umami to $umami_name"
  # shellcheck disable=SC2024
  sudo -u postgres pg_dump -Fc umami > "$workdir/$umami_name"
  [ -s "$workdir/$umami_name" ] || { echo "backup: pg_dump of umami produced an empty file" >&2; exit 1; }
  rclone copyto "$workdir/$umami_name" "r2:$BACKUP_BUCKET/umami/$umami_name"
  rclone delete --min-age 30d "r2:$BACKUP_BUCKET/umami/"
fi

if [ -n "${BETTERSTACK_HEARTBEAT_URL:-}" ]; then
  curl -fsS -m 10 "$BETTERSTACK_HEARTBEAT_URL" >/dev/null
  echo "backup: heartbeat sent"
else
  echo "backup: BETTERSTACK_HEARTBEAT_URL is empty, heartbeat skipped"
fi
echo "backup: done ($name${umami_name:+, $umami_name})"
