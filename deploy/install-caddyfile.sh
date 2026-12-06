#!/bin/sh
# Installs a release's Caddyfile on the host; release.sh runs it as root from the release directory (deploy/AGENTS.md).
#   install-caddyfile.sh --check <new>   validate <new> only; changes nothing
#   install-caddyfile.sh <new>           validate, back up the running Caddyfile to Caddyfile.prev, install <new>, and
#                                        reload Caddy only when <new> differs from the running one
#   install-caddyfile.sh --rollback      restore Caddyfile.prev, reloading Caddy only when it differs
# Caddy validates with its service's environment: /etc/caddy/environment, the optional EnvironmentFile=- of the
# drop-in bootstrap.sh writes, read the way systemd reads it (KEY=value lines, never executed); its values are not
# printed, except where Caddy's own error quotes a substituted token.
# POSIX sh, so deploy/test-install-caddyfile.sh runs it in the caddy:2 image (no bash there), with TP_CADDY_DIR
# standing in for /etc/caddy, TP_CADDY_BIN for /usr/bin/caddy and a stub systemctl. The script's own variables are
# prefixed _ic_, and the environment file may not set those, so no key of it can change what runs.
set -eu

_ic_dir="${TP_CADDY_DIR:-/etc/caddy}"
_ic_cur="$_ic_dir/Caddyfile"
_ic_prev="$_ic_dir/Caddyfile.prev"
_ic_envfile="$_ic_dir/environment"
_ic_caddy="${TP_CADDY_BIN:-/usr/bin/caddy}"
[ -x "$_ic_caddy" ] || _ic_caddy="$(command -v caddy)" || { echo "caddyfile: caddy is not installed" >&2; exit 1; }

say() { echo "caddyfile: $*"; }
die() { echo "caddyfile: $*" >&2; exit 1; }
usage() { die "usage: install-caddyfile.sh --check <new> | <new> | --rollback"; }

# Exports the service's environment into the current (sub)shell.
load_env() {
  [ -f "$_ic_envfile" ] || return 0
  while IFS= read -r _ic_line || [ -n "$_ic_line" ]; do
    _ic_line="${_ic_line#"${_ic_line%%[![:space:]]*}"}"
    case "$_ic_line" in '' | '#'* | ';'*) continue ;; esac
    _ic_key="${_ic_line%%=*}"
    [ "$_ic_key" != "$_ic_line" ] || continue
    _ic_key="${_ic_key%"${_ic_key##*[![:space:]]}"}"
    case "$_ic_key" in '' | [0-9]* | *[!A-Za-z0-9_]* | _ic_*) continue ;; esac
    _ic_val="${_ic_line#*=}"
    _ic_val="${_ic_val#"${_ic_val%%[![:space:]]*}"}"
    case "$_ic_val" in
      \"*\") _ic_val="${_ic_val#\"}"; _ic_val="${_ic_val%\"}" ;;
      \'*\') _ic_val="${_ic_val#\'}"; _ic_val="${_ic_val%\'}" ;;
    esac
    export "$_ic_key=$_ic_val"
  done <"$_ic_envfile"
}

# Fails, printing Caddy's reason, when Caddy refuses $1. Caddy's storage and autosave go to a scratch dir, so a
# validation run as root leaves nothing behind.
validate() {
  [ -f "$1" ] || die "$1 does not exist"
  _ic_scratch="$(mktemp -d)"
  if _ic_out="$( (load_env && XDG_DATA_HOME="$_ic_scratch/data" XDG_CONFIG_HOME="$_ic_scratch/config" \
    "$_ic_caddy" validate --adapter caddyfile --config "$1") </dev/null 2>&1)"; then
    rm -rf "$_ic_scratch"
    return 0
  fi
  rm -rf "$_ic_scratch"
  printf '%s\n' "$_ic_out" | tail -n 5 >&2
  die "Caddy refused $1; $_ic_cur is untouched"
}

# Puts $1 in place of the running Caddyfile atomically, root-owned 0644.
place() {
  cp "$1" "$_ic_cur.new"
  chmod 0644 "$_ic_cur.new"
  mv -f "$_ic_cur.new" "$_ic_cur"
}

install_new() {
  validate "$1"
  if [ -f "$_ic_cur" ]; then
    cp -p "$_ic_cur" "$_ic_prev.new"
    mv -f "$_ic_prev.new" "$_ic_prev"
  else
    rm -f "$_ic_prev"
  fi
  if [ -f "$_ic_cur" ] && cmp -s "$1" "$_ic_cur"; then
    say "unchanged, Caddy not reloaded"
    return 0
  fi
  place "$1"
  if systemctl reload caddy; then
    say "installed, Caddy reloaded"
    return 0
  fi
  # Caddy keeps running the configuration it had; put that one back on disk too.
  if [ -f "$_ic_prev" ]; then place "$_ic_prev"; else rm -f "$_ic_cur"; fi
  die "Caddy refused the reload; the previous Caddyfile is back in place (journalctl -u caddy)"
}

rollback() {
  [ -f "$_ic_prev" ] || die "no $_ic_prev to restore"
  if [ -f "$_ic_cur" ] && cmp -s "$_ic_prev" "$_ic_cur"; then
    say "the backup equals the running Caddyfile, Caddy not reloaded"
    return 0
  fi
  place "$_ic_prev"
  systemctl reload caddy || die "restored $_ic_cur from the backup, but Caddy refused the reload (journalctl -u caddy)"
  say "restored from the backup, Caddy reloaded"
}

case "${1:-}" in
  --check)
    [ $# = 2 ] || usage
    validate "$2"
    say "$2 is valid"
    ;;
  --rollback)
    [ $# = 1 ] || usage
    rollback
    ;;
  -* | '') usage ;;
  *)
    [ $# = 1 ] || usage
    install_new "$1"
    ;;
esac
