#!/bin/sh
# Tests deploy/install-caddyfile.sh (release.sh's Caddyfile step) in the caddy:2 image, without the host: a temp dir
# stands in for /etc/caddy and a stub systemctl logs its calls. Run on the machine, it starts itself in Docker.
set -eu

fail() { echo "FAIL: $*" >&2; exit 1; }

if [ "${TP_IN_CADDY_CONTAINER:-}" != 1 ]; then
  root="$(cd "$(dirname "$0")/.." && pwd)"
  # perl's alarm, not timeout(1): macOS has none.
  perl -e 'alarm shift; exec @ARGV' 10 docker info >/dev/null 2>&1 || fail "Docker is not running"
  exec docker run --rm -e TP_IN_CADDY_CONTAINER=1 -v "$root/deploy:/deploy:ro" caddy:2 sh /deploy/test-install-caddyfile.sh
fi

script=/deploy/install-caddyfile.sh
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
export TP_CADDY_DIR="$work/etc"
log="$work/systemctl.log"
mkdir -p "$TP_CADDY_DIR" "$work/bin"
cat >"$work/bin/systemctl" <<EOF
#!/bin/sh
echo "\$*" >>"$log"
[ ! -f "$work/reload-fails" ]
EOF
chmod +x "$work/bin/systemctl"
export PATH="$work/bin:$PATH"
# Caddy, which also writes what it validates as JSON (caddy adapt, in the same environment) for the quote checks.
cat >"$work/bin/caddy" <<EOF
#!/bin/sh
/usr/bin/caddy adapt --adapter caddyfile --config "\$5" >"$work/adapted.json" 2>/dev/null || true
exec /usr/bin/caddy "\$@"
EOF
chmod +x "$work/bin/caddy"
export TP_CADDY_BIN="$work/bin/caddy"

cur="$TP_CADDY_DIR/Caddyfile"
prev="$TP_CADDY_DIR/Caddyfile.prev"
# Valid only with the service's environment: without TP_T_SITE the block is a global options block that refuses respond.
for v in old new; do
  cat >"$work/$v" <<'EOF'
{$TP_T_SITE} {
	respond VERSION
}
EOF
  sed -i "s/VERSION/$v/" "$work/$v"
done
printf 'http://localhost:9 {\n\trespond {\n' >"$work/broken"
# The values land in response bodies: single quotes are literal in a Caddyfile and a backtick keeps double quotes, so an
# unstripped quote would show in the adapted JSON.
cat >"$work/quotes" <<'EOF'
{$TP_T_SITE} {
	respond /sq {$TP_T_SQ}
	respond /dq `{$TP_T_DQ}`
}
EOF
cat >"$TP_CADDY_DIR/environment" <<'EOF'
# a comment
TP_T_SITE="http://localhost:9"
  TP_T_SQ='sq-value'
TP_T_DQ="dq value"
TP_T_SUBST=$(touch /tmp/env-was-executed)
_ic_caddy=/bin/false
EOF

reset() { cp "$work/old" "$cur"; rm -f "$prev" "$log" "$work/reload-fails"; touch "$log"; }
reloads() { grep -c '^reload caddy$' "$log" || true; }

# --check: valid with the environment, invalid without it, changes nothing.
reset
sh "$script" --check "$work/new" >/dev/null || fail "--check refused a valid Caddyfile"
[ ! -e /tmp/env-was-executed ] || fail "the environment file was executed"
cmp -s "$cur" "$work/old" || fail "--check changed the Caddyfile"
[ "$(reloads)" = 0 ] || fail "--check reloaded Caddy"
if sh "$script" --check "$work/broken" 2>/dev/null; then fail "--check accepted a broken Caddyfile"; fi
mv "$TP_CADDY_DIR/environment" "$work/environment"
if sh "$script" --check "$work/new" 2>/dev/null; then fail "--check validated without the service's environment"; fi
mv "$work/environment" "$TP_CADDY_DIR/environment"

# The environment as systemd reads it: quotes stripped, a key's leading whitespace skipped.
sh "$script" --check "$work/quotes" >/dev/null || fail "--check refused the quotes Caddyfile"
grep -q '"body":"sq-value"' "$work/adapted.json" || fail "a single-quoted value kept its quotes or was not loaded"
grep -q '"body":"dq value"' "$work/adapted.json" || fail "a double-quoted value kept its quotes or was not loaded"

# A valid changed file: backed up, installed 0644, reloaded once.
reset
sh "$script" "$work/new" >/dev/null || fail "install of a valid Caddyfile failed"
cmp -s "$cur" "$work/new" || fail "the new Caddyfile is not installed"
cmp -s "$prev" "$work/old" || fail "the old Caddyfile is not backed up"
[ "$(stat -c %a "$cur")" = 644 ] || fail "the installed Caddyfile is not 0644"
[ "$(reloads)" = 1 ] || fail "a changed Caddyfile reloads Caddy once (got $(reloads))"
grep -q restart "$log" && fail "Caddy must be reloaded, not restarted"

# Rollback after it: the old file back, reloaded.
sh "$script" --rollback >/dev/null || fail "rollback failed"
cmp -s "$cur" "$work/old" || fail "rollback did not restore the backup"
[ "$(reloads)" = 2 ] || fail "rollback did not reload Caddy"

# An identical file: no reload; the backup is the running file, so a rollback is a no-op without a reload.
reset
sh "$script" "$work/old" >/dev/null || fail "install of an identical Caddyfile failed"
cmp -s "$cur" "$work/old" || fail "an identical install changed the Caddyfile"
cmp -s "$prev" "$work/old" || fail "an identical install did not back up the running Caddyfile"
[ "$(reloads)" = 0 ] || fail "an identical Caddyfile reloaded Caddy"
sh "$script" --rollback >/dev/null || fail "rollback after an identical install failed"
[ "$(reloads)" = 0 ] || fail "a rollback to an identical Caddyfile reloaded Caddy"

# An invalid file: non-zero, the running file and the backup untouched, no reload.
reset
cp "$work/new" "$prev"
if sh "$script" "$work/broken" 2>/dev/null; then fail "install accepted a broken Caddyfile"; fi
cmp -s "$cur" "$work/old" || fail "a broken Caddyfile replaced the running one"
cmp -s "$prev" "$work/new" || fail "a broken Caddyfile touched the backup"
[ "$(reloads)" = 0 ] || fail "a broken Caddyfile reloaded Caddy"

# A refused reload: non-zero, the previous file back on disk.
reset
touch "$work/reload-fails"
if sh "$script" "$work/new" 2>/dev/null; then fail "install succeeded although the reload failed"; fi
cmp -s "$cur" "$work/old" || fail "a refused reload left the new Caddyfile on disk"

# No Caddyfile yet: installed and reloaded, no backup, so a rollback refuses.
reset
rm -f "$cur"
sh "$script" "$work/new" >/dev/null || fail "install without a running Caddyfile failed"
cmp -s "$cur" "$work/new" || fail "the new Caddyfile is not installed where none was"
[ ! -e "$prev" ] || fail "a backup appeared without a running Caddyfile"
[ "$(reloads)" = 1 ] || fail "a first Caddyfile did not reload Caddy"
if sh "$script" --rollback 2>/dev/null; then fail "rollback succeeded without a backup"; fi

# Rollback without a backup: non-zero, nothing changed.
reset
if sh "$script" --rollback 2>/dev/null; then fail "rollback without a backup succeeded"; fi
cmp -s "$cur" "$work/old" || fail "rollback without a backup changed the Caddyfile"

# The repository's Caddyfile validates with production's environment shape (an empty TP_BLOB_ORIGIN).
reset
echo 'TP_BLOB_ORIGIN=' >"$TP_CADDY_DIR/environment"
sh "$script" --check /deploy/Caddyfile >/dev/null || fail "deploy/Caddyfile does not validate"

echo "test-install-caddyfile: OK"
