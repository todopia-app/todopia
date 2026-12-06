#!/usr/bin/env bash
# Restore drill: fetch the newest dump from R2, restore it into a scratch database, print the counts that
# prove it is real, drop the scratch database. Touches no production data. Run as root on the host:
#   sudo /usr/local/lib/todopia/restore-drill.sh
set -euo pipefail
umask 077
cd /

if [ -z "${BACKUP_BUCKET:-}" ] && [ -r /etc/todopia/backup.env ]; then
  set -a
  # shellcheck disable=SC1091
  . /etc/todopia/backup.env
  set +a
fi
: "${BACKUP_BUCKET:?BACKUP_BUCKET is not set (see /etc/todopia/backup.env)}"

db=todopia_restore_check
workdir="$(mktemp -d /var/tmp/todopia-restore.XXXXXX)"
tmp="$workdir/dump"
cleanup() {
  rm -rf "$workdir"
  sudo -u postgres dropdb --if-exists "$db"
}
trap cleanup EXIT

latest="$(rclone lsf --files-only "r2:$BACKUP_BUCKET/db/" | sort | tail -n 1)"
[ -n "$latest" ] || { echo "restore-drill: no dump in r2:$BACKUP_BUCKET/db/" >&2; exit 1; }
echo "restore-drill: newest dump is $latest"
rclone copyto "r2:$BACKUP_BUCKET/db/$latest" "$tmp"
[ -s "$tmp" ] || { echo "restore-drill: downloaded dump is empty" >&2; exit 1; }

sudo -u postgres dropdb --if-exists "$db"
sudo -u postgres createdb "$db"
# The dump is fed on stdin: the postgres user cannot read root's 0600 temp file.
# shellcheck disable=SC2024
sudo -u postgres pg_restore --no-owner --exit-on-error -d "$db" < "$tmp"

echo "restore-drill: app_user rows:"
sudo -u postgres psql -v ON_ERROR_STOP=1 -qtA -d "$db" -c 'SELECT count(*) FROM app_user'
echo "restore-drill: newest workspace.last_sync_id:"
sudo -u postgres psql -v ON_ERROR_STOP=1 -qtA -d "$db" -c 'SELECT max(last_sync_id) FROM workspace'
echo "restore-drill: ok, dropping $db"
