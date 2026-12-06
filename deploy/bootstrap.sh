#!/usr/bin/env bash
# One-time (idempotent) provisioning of the production host: ./bootstrap.sh <ssh-host>
# Re-run it to apply changes to the systemd units (release.sh ships the Caddyfile at every release; this installs it too).
set -euo pipefail

host="${1:?usage: bootstrap.sh <ssh-host>}"

# TP_SSH_KEY (set by scripts/deploy.sh from .env) selects the key and forbids password prompts.
ssh_opts=()
[ -z "${TP_SSH_KEY:-}" ] || ssh_opts=(-i "$TP_SSH_KEY" -o BatchMode=yes)
dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

stage="$(ssh ${ssh_opts[@]+"${ssh_opts[@]}"} "$host" 'mktemp -d')"
scp ${ssh_opts[@]+"${ssh_opts[@]}"} "$dir/todopia-server.service" "$dir/todopia-prune.service" "$dir/todopia-prune.timer" "$dir/todopia-trash-purge.service" "$dir/todopia-trash-purge.timer" "$dir/todopia-attachment-gc.service" "$dir/todopia-attachment-gc.timer" "$dir/todopia-backup.service" "$dir/todopia-backup.timer" "$dir/backup.sh" "$dir/restore-drill.sh" "$dir/backup.env.example" "$dir/Caddyfile" "$dir/install-caddyfile.sh" "$dir/prod.env.example" "$dir/umami.service" "$dir/umami.env.example" "$host:$stage/"

# The remote script ends by printing "bootstrap: done"; without that line it stopped early (a command that read its
# stdin, which is this script, ends bash with status 0), and the run fails here.
# shellcheck disable=SC2029  # $stage is intentionally expanded locally
ssh ${ssh_opts[@]+"${ssh_opts[@]}"} "$host" "sudo bash -s -- '$stage'" <<'REMOTE' | tee /dev/stderr | grep -x 'bootstrap: done' >/dev/null || { echo "bootstrap: the remote script stopped before its end" >&2; exit 1; }
set -euo pipefail
stage="$1"
trap 'rm -rf "$stage"' EXIT
export DEBIAN_FRONTEND=noninteractive
apt_install() { apt-get install -y -qq -o Dpkg::Options::=--force-confold "$@"; }

apt-get update -qq
apt_install debian-keyring debian-archive-keyring apt-transport-https curl gnupg ca-certificates ufw rsync rclone

# Caddy (official apt repo)
if [ ! -f /etc/apt/sources.list.d/caddy-stable.list ]; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -qq
fi
apt_install caddy

# PostgreSQL 17 (PGDG repo when the distro does not ship it)
if ! apt-cache show postgresql-17 >/dev/null 2>&1; then
  install -d /usr/share/postgresql-common/pgdg
  curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc
  echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $(. /etc/os-release && echo "$VERSION_CODENAME")-pgdg main" > /etc/apt/sources.list.d/pgdg.list
  apt-get update -qq
fi
apt_install postgresql-17

# Tuning (spec section 11)
sudo -u postgres psql -v ON_ERROR_STOP=1 -qc "ALTER SYSTEM SET shared_buffers = '1GB'"
sudo -u postgres psql -v ON_ERROR_STOP=1 -qc "ALTER SYSTEM SET effective_cache_size = '2.5GB'"
sudo -u postgres psql -v ON_ERROR_STOP=1 -qc "ALTER SYSTEM SET work_mem = '16MB'"
sudo -u postgres psql -v ON_ERROR_STOP=1 -qc "ALTER SYSTEM SET max_connections = 50"
sudo -u postgres psql -v ON_ERROR_STOP=1 -qc "SELECT pg_reload_conf()" >/dev/null
sleep 1
if [ "$(sudo -u postgres psql -v ON_ERROR_STOP=1 -qtAc "SELECT count(*) FROM pg_settings WHERE pending_restart")" -gt 0 ]; then
  systemctl restart postgresql
fi

# Role and database (peer auth over the unix socket; no password)
sudo -u postgres psql -v ON_ERROR_STOP=1 -qtc "SELECT 1 FROM pg_roles WHERE rolname='todopia'" | grep -q 1 \
  || sudo -u postgres psql -v ON_ERROR_STOP=1 -qc "CREATE ROLE todopia LOGIN"
sudo -u postgres psql -v ON_ERROR_STOP=1 -qtc "SELECT 1 FROM pg_database WHERE datname='todopia'" | grep -q 1 \
  || sudo -u postgres createdb -O todopia todopia

# Umami, the self-hosted visit statistics (funnel analytics spec 5.7): Node 22 (NodeSource apt repo), pnpm, its own
# system user, role and database, a build of the pinned tag once per tag, and the env file written once.
UMAMI_VERSION=v3.5.0
UMAMI_PNPM=12.3.4
if [ ! -f /etc/apt/sources.list.d/nodesource.list ]; then
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/nodesource.gpg
  echo "deb [signed-by=/usr/share/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
  apt-get update -qq
fi
apt_install nodejs git openssl
[ "$(pnpm --version 2>/dev/null || true)" = "$UMAMI_PNPM" ] || npm install -g --silent "pnpm@$UMAMI_PNPM" </dev/null
id umami >/dev/null 2>&1 || useradd --system --home-dir /srv/umami --shell /usr/sbin/nologin umami
install -d -o umami -g umami -m 0755 /srv/umami
sudo -u postgres psql -v ON_ERROR_STOP=1 -qtc "SELECT 1 FROM pg_roles WHERE rolname='umami'" | grep -q 1 \
  || sudo -u postgres psql -v ON_ERROR_STOP=1 -qc "CREATE ROLE umami LOGIN"
sudo -u postgres psql -v ON_ERROR_STOP=1 -qtc "SELECT 1 FROM pg_database WHERE datname='umami'" | grep -q 1 \
  || sudo -u postgres createdb -O umami umami
install -d -m 0750 -o root -g umami /etc/umami
if [ ! -f /etc/umami/umami.env ]; then
  sed "s|^APP_SECRET=.*|APP_SECRET=$(openssl rand -hex 32)|" "$stage/umami.env.example" | grep -v '^#' > /etc/umami/umami.env
  echo "bootstrap: created /etc/umami/umami.env with a generated APP_SECRET"
fi
chown root:umami /etc/umami/umami.env
chmod 0640 /etc/umami/umami.env
umami_dir="/srv/umami/$UMAMI_VERSION"
if [ ! -f "$umami_dir/.built" ]; then
  rm -rf "$umami_dir"
  # This script is bash's stdin (ssh … bash -s): every command that may read stdin gets /dev/null, or it eats the
  # rest of the script and bash ends there with status 0 (pnpm build did).
  sudo -u umami git clone -q --depth 1 --branch "$UMAMI_VERSION" https://github.com/umami-software/umami.git "$umami_dir" </dev/null
  # The build applies Umami's migrations (check:db) and fetches its GeoIP database; the heap cap keeps it beside
  # PostgreSQL and the server on the CX23.
  sudo -u umami env HOME=/srv/umami NODE_OPTIONS=--max-old-space-size=1536 bash -c \
    "set -euo pipefail; set -a; . /etc/umami/umami.env; set +a; cd '$umami_dir'; pnpm install --frozen-lockfile --silent; pnpm build" </dev/null
  sudo -u umami install -d "$umami_dir/.next/cache"
  touch "$umami_dir/.built"
fi
umami_new=0
[ "$(readlink /srv/umami/current 2>/dev/null || true)" = "$umami_dir" ] || umami_new=1
ln -sfn "$umami_dir" /srv/umami/current
install -m 0644 "$stage/umami.service" /etc/systemd/system/umami.service
systemctl daemon-reload
systemctl enable umami
if [ "$umami_new" = 1 ]; then systemctl restart umami; else systemctl start umami; fi

# System user and directories
id todopia >/dev/null 2>&1 || useradd --system --home-dir /srv/todopia --shell /usr/sbin/nologin todopia
install -d -o root -g root -m 0755 /srv/todopia /srv/todopia/releases
install -d -m 0750 -o root -g todopia /etc/todopia
if [ ! -f /etc/todopia/prod.env ]; then
  install -m 0640 -o root -g todopia "$stage/prod.env.example" /etc/todopia/prod.env
  echo "bootstrap: created /etc/todopia/prod.env from the example; fill in the values"
fi
chown root:todopia /etc/todopia/prod.env
chmod 0640 /etc/todopia/prod.env

# Nightly database backup to R2: scripts, then the env file (0600 root, created once, never overwritten)
install -d -m 0755 /usr/local/lib/todopia
install -m 0755 -o root -g root "$stage/backup.sh" /usr/local/lib/todopia/backup.sh
install -m 0755 -o root -g root "$stage/restore-drill.sh" /usr/local/lib/todopia/restore-drill.sh
if [ ! -f /etc/todopia/backup.env ]; then
  install -m 0600 -o root -g root "$stage/backup.env.example" /etc/todopia/backup.env
  echo "bootstrap: created /etc/todopia/backup.env from the example; fill in the values"
fi
chown root:root /etc/todopia/backup.env
chmod 0600 /etc/todopia/backup.env

# Units, prune, trash-purge and attachment-gc timers and Caddyfile
install -m 0644 "$stage/todopia-server.service" /etc/systemd/system/todopia-server.service
install -m 0644 "$stage/todopia-prune.service" /etc/systemd/system/todopia-prune.service
install -m 0644 "$stage/todopia-prune.timer" /etc/systemd/system/todopia-prune.timer
install -m 0644 "$stage/todopia-trash-purge.service" /etc/systemd/system/todopia-trash-purge.service
install -m 0644 "$stage/todopia-trash-purge.timer" /etc/systemd/system/todopia-trash-purge.timer
install -m 0644 "$stage/todopia-attachment-gc.service" /etc/systemd/system/todopia-attachment-gc.service
install -m 0644 "$stage/todopia-attachment-gc.timer" /etc/systemd/system/todopia-attachment-gc.timer
install -m 0644 "$stage/todopia-backup.service" /etc/systemd/system/todopia-backup.service
install -m 0644 "$stage/todopia-backup.timer" /etc/systemd/system/todopia-backup.timer
systemctl daemon-reload
systemctl enable todopia-server
systemctl enable --now todopia-prune.timer
systemctl enable --now todopia-trash-purge.timer
systemctl enable --now todopia-attachment-gc.timer
systemctl enable --now todopia-backup.timer
# Caddy's own environment (the CSP's R2 origin `TP_BLOB_ORIGIN`, e.g. https://<account id>.r2.cloudflarestorage.com):
# the packaged unit loads no environment file, so a drop-in adds one; it is created empty and never overwritten.
install -d -m 0755 /etc/systemd/system/caddy.service.d
printf '[Service]\nEnvironmentFile=-/etc/caddy/environment\n' > /etc/systemd/system/caddy.service.d/todopia.conf
if [ ! -f /etc/caddy/environment ]; then
  install -m 0644 /dev/null /etc/caddy/environment
  echo 'TP_BLOB_ORIGIN=' > /etc/caddy/environment
  echo "bootstrap: created /etc/caddy/environment; set TP_BLOB_ORIGIN to the origin of TP_BLOB_ENDPOINT and re-run"
fi
# The Caddyfile, validated with that environment as release.sh's step validates it (deploy/install-caddyfile.sh);
# release.sh installs the released commit's at every release.
sh "$stage/install-caddyfile.sh" --check "$stage/Caddyfile" </dev/null
install -m 0644 "$stage/Caddyfile" /etc/caddy/Caddyfile
systemctl daemon-reload
systemctl enable caddy
systemctl reload-or-restart caddy

# Firewall
ufw allow 22/tcp >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null
echo "bootstrap: done"
REMOTE
