#!/usr/bin/env bash
# Postgres and SeaweedFS as plain processes, for a runner without Docker (GitHub's Mac, .github/workflows/webkit.yml).
# The versions are those of docker-compose.yml. Prints TESTDB_URL and TESTS3_ENDPOINT as NAME=value lines, which the
# workflow appends to GITHUB_ENV; everything else goes to stderr. $1: an empty directory for the data and the logs.
set -euo pipefail

dir="$1"
seaweed_version=4.53
seaweed_sha256=152a89d83e66372cc50c25d67e67a51ab295efbf85b88c139ca9965adc369b6f # darwin_arm64.tar.gz
mkdir -p "$dir"

HOMEBREW_NO_AUTO_UPDATE=1 brew install postgresql@17 >&2
pg="$(brew --prefix postgresql@17)/bin"
"$pg/initdb" -D "$dir/pg" -U todopia --auth=trust --encoding=UTF8 --locale=C >&2
"$pg/pg_ctl" -D "$dir/pg" -l "$dir/pg.log" -w \
	-o "-p 55433 -c listen_addresses=127.0.0.1 -c unix_socket_directories= -c fsync=off -c synchronous_commit=off -c full_page_writes=off -c max_connections=500" \
	start >&2
"$pg/createdb" -h 127.0.0.1 -p 55433 -U todopia todopia

curl -fsSL -o "$dir/weed.tgz" "https://github.com/seaweedfs/seaweedfs/releases/download/${seaweed_version}/darwin_arm64.tar.gz"
echo "$seaweed_sha256  $dir/weed.tgz" | shasum -a 256 -c - >&2
mkdir -p "$dir/bin" "$dir/s3"
tar -xzf "$dir/weed.tgz" -C "$dir/bin"
nohup "$dir/bin/weed" server -ip=127.0.0.1 -s3 -s3.port=55434 -s3.config="$PWD/deploy/seaweedfs/s3.json" \
	-dir="$dir/s3" -master.volumeSizeLimitMB=16 >"$dir/s3.log" 2>&1 &
for _ in $(seq 60); do
	curl -s -o /dev/null http://127.0.0.1:55434/ && break
	sleep 1
done
curl -s -o /dev/null http://127.0.0.1:55434/ || { echo "SeaweedFS did not start" >&2; tail -20 "$dir/s3.log" >&2; exit 1; }

[ -z "${GITHUB_PATH:-}" ] || echo "$pg" >>"$GITHUB_PATH" # psql, for the test harness
echo "TESTDB_URL=postgres://todopia:todopia@127.0.0.1:55433/todopia?sslmode=disable"
echo "TESTS3_ENDPOINT=http://127.0.0.1:55434"
