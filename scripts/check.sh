#!/usr/bin/env bash
# make check: every check of the repository, in phases. The jobs of a phase run in parallel, each
# into its own log; a phase starts when the previous one passed. Timing tests (the budgets) run
# last, one after another, on an otherwise idle machine, so parallel load cannot distort them.
#
# Shared ephemeral containers avoid spinning up ~28 Docker containers per run:
#   - One tmpfs Postgres (`fsync=off`) + one tmpfs SeaweedFS serve phases 1–3 (functional tests)
#     and phase 4c (browser timing budgets, where Postgres is only used for setup/sync).
#   - One standard Postgres (default durability, matching dbtest's testcontainer) serves phase 4a
#     (Go DB timing budgets), then is stopped before phase 4b.
#   - `cmd/server` and `cmd/worker` are built once in phase 1 and reused by phases 2, 3 and 4c.
#
# One run at a time on this machine: a run waits while another one (from any worktree) holds the lock,
# and removes the containers that killed runs left behind.
#
#   0  generated code is current (it rewrites the generated files the later phases read)
#   1  static checks, Go binaries, Go tests, web unit tests, the build, the repository checks
#   2  Caddy test (against the build of phase 1), browser component tests, sync end-to-end tests
#   3  Playwright end-to-end (against the build of phase 1)
#   4  budgets, one phase each: Go, vitest (Node, then browser), Playwright; a failed one does not stop
#      the next (each measures alone), the run fails at the end
#
# Usage: scripts/check.sh   (from the repository root; `make check` runs it)
#        TP_CHECK_KEEP_GOING=1 scripts/check.sh   every phase runs whatever failed before it, so one run
#        reports every failure (the daily check, scripts/check-daily.sh); the run still fails at the end
#        TP_CHECK_ONLY=go-lint,go-test scripts/check.sh   only the named jobs, each in its own phase (a job that
#        needs an earlier one's output names it too: e2e needs go-bins and web-build); a phase with none of them is
#        skipped, so are the budgets unless named. Hosted CI runs its jobs so (.github/workflows/ci.yml, ADR 0066)
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1

# Two runs at once (sessions in different worktrees) double the load (a laptop's battery and heat), clash
# on the fixed e2e ports and fail each other's budgets. So a run first takes a lock that every worktree of
# the repository shares, waiting while another run holds it. It is a kernel lock (flock, through the perl
# macOS ships) on descriptor 9: it goes with its holder, so a killed run never leaves it behind. Jobs run
# with descriptor 9 closed: whatever they leave running does not hold it.
lock_file="$(git rev-parse --path-format=absolute --git-common-dir)/tp-check.lock" || exit 1
exec 9>>"$lock_file"
wait_from=$(date +%s)
perl -MFcntl=:flock -e '
	open(my $fh, ">&=", 9) or die "make check: lock: $!\n";
	exit 0 if flock($fh, LOCK_EX | LOCK_NB);
	if (open(my $holder, "<", $ARGV[0])) { print "make check: waiting for the run in ", <$holder>; }
	flock($fh, LOCK_EX) or die "make check: lock: $!\n";
' "$lock_file" || exit 1
if [ $(($(date +%s) - wait_from)) -gt 1 ]; then
	echo "make check: waited $(($(date +%s) - wait_from))s"
fi
printf '%s (pid %s, since %s)\n' "$PWD" "$$" "$(date +%H:%M)" >"$lock_file"

# Containers of killed runs (a SIGKILL skips the EXIT trap). Under the lock no other run of this script is
# alive, so each container labelled `todopia-check=locked` is left over; one of an older script
# (no label value) is left over once it is an hour old. So is one labelled `todopia-e2e`: the e2e harness's own
# Postgres and S3 stand-in (web/test/server-harness.ts), which outlive a test process that dies before its cleanup
# (2026-12-07: two on the home server after a daily run). An e2e run outside this script (another worktree) may own
# a younger one, so only the hour rule applies to those.
stale=$({
	docker ps -a --filter label=todopia-check --format '{{.ID}} {{.Label "todopia-check"}} {{.Status}}'
	docker ps -a --filter label=todopia-e2e --format '{{.ID}} - {{.Status}}'
} 2>/dev/null |
	awk '$2 == "locked" || / (hour|day|week|month|year)s?( |$)/ {print $1}')
if [ -n "$stale" ]; then
	echo "make check: removing $(echo "$stale" | wc -l | tr -d ' ') container(s) left by killed runs"
	echo "$stale" | xargs docker rm -f -v >/dev/null 2>&1 || true
fi

logs=$(mktemp -d "${TMPDIR:-/tmp}/tp-check.XXXXXX")
bins=$(mktemp -d "${TMPDIR:-/tmp}/tp-bins.XXXXXX")
started=$(date +%s)

pg_fast_id=""
pg_budget_id=""
s3_id=""

cleanup() {
	local id
	for id in "$pg_fast_id" "$pg_budget_id" "$s3_id"; do
		if [ -n "$id" ]; then
			docker rm -f -v "$id" >/dev/null 2>&1 || true
		fi
	done
	rm -rf "$bins"
}
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
trap cleanup EXIT

# Docker port mapping for 127.0.0.1 (ignoring any IPv6 line).
mapped_addr() {
	local addr
	addr=$(docker port "$1" "$2" | tr -d '\r' | grep '^127\.0\.0\.1:' | head -n1)
	if [ -z "$addr" ]; then
		echo "make check: no 127.0.0.1 mapping for $1 ($2)" >&2
		return 1
	fi
	printf '%s\n' "$addr"
}

# Start a throwaway postgres:17 container. $1 is "fast" (tmpfs, fsync=off for functional tests)
# or "budget" (default Postgres durability for Go timing budgets).
start_pg() {
	local mode=$1
	local args=(
		run --rm -d --label todopia-check=locked
		-p 127.0.0.1::5432
		-e POSTGRES_USER=todopia
		-e POSTGRES_PASSWORD=todopia
		-e POSTGRES_DB=todopia
	)
	if [ "$mode" = "fast" ]; then
		args+=(--tmpfs /var/lib/postgresql/data postgres:17 -c fsync=off -c synchronous_commit=off -c full_page_writes=off -c max_connections=500)
	else
		args+=(postgres:17 -c max_connections=150)
	fi
	docker "${args[@]}"
}

# Wait until Postgres accepts TCP connections twice (the image starts a temporary unix-socket server first).
wait_pg() {
	local id=$1 ok=0 i
	for i in $(seq 1 120); do
		if docker exec "$id" pg_isready -h 127.0.0.1 -U todopia >/dev/null 2>&1; then
			ok=$((ok + 1))
			if [ "$ok" -ge 2 ]; then
				return 0
			fi
		else
			ok=0
		fi
		sleep 0.25
	done
	echo "make check: postgres container $id did not become ready" >&2
	exit 1
}

# Start a throwaway SeaweedFS S3 stand-in (pinned like docker-compose.yml / blobtest / server-harness).
start_s3() {
	docker run --rm -d --label todopia-check=locked \
		-p 127.0.0.1::8333 \
		--tmpfs /data \
		-v "$PWD/deploy/seaweedfs/s3.json:/etc/s3.json:ro" \
		chrislusf/seaweedfs:4.53 \
		server -s3 -s3.config=/etc/s3.json -dir=/data -master.volumeSizeLimitMB=16
}

# Each job is a name and a shell command run from the repository root.
names=()
cmds=()

# TP_CHECK_ONLY's names, and the ones a job() matched (an unknown name fails the run at the end).
only=",${TP_CHECK_ONLY:-},"
matched=","

# wanted NAME: the job runs in this run.
wanted() {
	[ -z "${TP_CHECK_ONLY:-}" ] || [[ $only == *",$1,"* ]]
}

job() {
	wanted "$1" || return 0
	matched+="$1,"
	names+=("$1")
	cmds+=("$2")
}

# Jobs that failed in a --keep-going phase, reported at the end.
deferred=()

# phase TITLE [--keep-going]: runs the queued jobs in parallel, prints one line per job and the failed
# jobs' logs, and exits on a failure; with --keep-going (or TP_CHECK_KEEP_GOING=1) it records the failure
# and goes on.
phase() {
	local title=$1 keep=${2:-} t0 i pid status failed=()
	[ "${TP_CHECK_KEEP_GOING:-}" = 1 ] && keep=--keep-going
	# No job queued (TP_CHECK_ONLY selected none of this phase's).
	[ "${#names[@]}" -eq 0 ] && return
	local pids=()
	t0=$(date +%s)
	echo "== $title"
	for i in "${!names[@]}"; do
		(
			s=$(date +%s)
			bash -c "${cmds[$i]}" >"$logs/${names[$i]}.log" 2>&1 9>&-
			rc=$?
			echo "$(($(date +%s) - s))" >"$logs/${names[$i]}.time"
			exit "$rc"
		) &
		pids+=("$!")
	done
	for i in "${!pids[@]}"; do
		pid=${pids[$i]}
		wait "$pid"
		status=$?
		if [ "$status" -eq 0 ]; then
			echo "   ok    ${names[$i]} ($(cat "$logs/${names[$i]}.time")s)"
		else
			echo "   FAIL  ${names[$i]} ($(cat "$logs/${names[$i]}.time" 2>/dev/null || echo ?)s)"
			failed+=("${names[$i]}")
		fi
	done
	echo "   $title: $(($(date +%s) - t0))s"
	names=()
	cmds=()
	if [ "${#failed[@]}" -gt 0 ]; then
		for n in "${failed[@]}"; do
			echo
			echo "---- $n ($logs/$n.log, last 80 lines)"
			tail -n 80 "$logs/$n.log"
		done
		if [ "$keep" = "--keep-going" ]; then
			deferred+=("${failed[@]}")
			return
		fi
		echo
		echo "make check: FAILED (${failed[*]}) after $(($(date +%s) - started))s; logs in $logs"
		exit 1
	fi
}

# Boot shared throwaway Postgres and SeaweedFS right away so they warm up during phase 0.
user_testdb="${TESTDB_URL:-}"
pg_fast_url=""
if [ -z "$user_testdb" ]; then
	pg_fast_id=$(start_pg fast) || { echo "make check: failed to start postgres container" >&2; exit 1; }
	pg_fast_addr=$(mapped_addr "$pg_fast_id" 5432/tcp) || exit 1
	pg_fast_url="postgres://todopia:todopia@${pg_fast_addr}/todopia?sslmode=disable"
fi
if [ -z "${TESTS3_ENDPOINT:-}" ]; then
	s3_id=$(start_s3) || { echo "make check: failed to start SeaweedFS container" >&2; exit 1; }
	s3_addr=$(mapped_addr "$s3_id" 8333/tcp) || exit 1
	export TESTS3_ENDPOINT="http://${s3_addr}"
fi

job gen "make check-gen"
phase "phase 0: generated code"

if [ -n "$pg_fast_id" ]; then
	wait_pg "$pg_fast_id"
	export TESTDB_URL="$pg_fast_url"
	export TESTDB_CONTAINER="$pg_fast_id"
fi

# shellcheck disable=SC2016 # expanded by the job's own shell
job go-lint 'test -z "$(cd server && gofmt -l .)" || { echo "gofmt needed:"; cd server && gofmt -l .; exit 1; }
cd server && go vet -tags=integration ./... && golangci-lint run ./...'
job go-bins "cd server && go build -o \"$bins/server\" ./cmd/server && go build -o \"$bins/worker\" ./cmd/worker"
# The integration build includes every unit test (they carry no build tag); the timing tests (every
# test named with `Budget`) wait for phase 4.
job go-test "cd server && go test -tags=integration -skip Budget ./..."
# The import packages keep every statement covered (spec 2026-11-22-ticktick-import-design.md §12).
# shellcheck disable=SC2016 # awk's own $3
cover_awk='/^total:/ { if ($3 != "100.0%") { print "imports coverage " $3 ", want 100.0%"; exit 1 } }'
job go-cover-imports "cd server && go test -tags=integration -skip Budget -coverprofile=\"$logs/imports.cov\" ./internal/imports/... ./internal/api/importapi/... && go tool cover -func=\"$logs/imports.cov\" | awk '$cover_awk'"
job web-check "cd web && pnpm check"
job web-lint "cd web && pnpm lint && pnpm layers"
job web-unit "cd web && pnpm test"
# The import's web files keep every line, branch and function covered (spec 2026-11-22-ticktick-import-design.md §12).
job web-cover-imports "cd web && pnpm test:coverage"
job web-build "cd web && pnpm build && pnpm size"
job repo "make proto-lint proto-breaking gitleaks test-scripts"
phase "phase 1: static checks, unit and integration tests, build"

export TP_SERVER_BIN="$bins/server"
export TP_WORKER_BIN="$bins/worker"

job test-caddy "TP_CADDY_PREBUILT=1 deploy/test-caddy.sh && deploy/test-install-caddyfile.sh"
job web-browser "cd web && pnpm test:browser"
job web-sync "cd web && pnpm test:sync"
phase "phase 2: Caddy, browser component tests, sync end-to-end"

job e2e "cd web && TP_E2E_PREBUILT=1 pnpm test:e2e"
phase "phase 3: Playwright end-to-end"

# Phase 4a runs Go DB timing budgets against a standard (non-tmpfs, fsync=on) Postgres container so
# durability overhead matches production and standalone `go test`.
if [ -z "$user_testdb" ] && wanted go-budget; then
	pg_budget_id=$(start_pg budget) || { echo "make check: failed to start budget postgres container" >&2; exit 1; }
	pg_budget_addr=$(mapped_addr "$pg_budget_id" 5432/tcp) || exit 1
	wait_pg "$pg_budget_id"
	export TESTDB_URL="postgres://todopia:todopia@${pg_budget_addr}/todopia?sslmode=disable"
	unset TESTDB_CONTAINER
fi

# Only the packages that have one: -p 1 also serializes the builds of every other package.
# shellcheck disable=SC2016 # expanded by the job's own shell
job go-budget 'cd server && go test -tags=integration -p 1 -run Budget $(grep -rlE "^func Test[A-Za-z0-9_]*Budget\(" --include="*_test.go" . | xargs -n1 dirname | sort -u)'
phase "phase 4a: Go budgets (one package at a time)" --keep-going

if [ -n "$pg_budget_id" ]; then
	docker rm -f -v "$pg_budget_id" >/dev/null 2>&1 || true
	pg_budget_id=""
fi

job web-budget "cd web && pnpm test:budget"
phase "phase 4b: vitest budgets (Node, then browser)" --keep-going

if [ -n "$pg_fast_id" ]; then
	export TESTDB_URL="$pg_fast_url"
	export TESTDB_CONTAINER="$pg_fast_id"
fi
job e2e-budget "cd web && TP_E2E_PREBUILT=1 pnpm test:e2e:budget"
phase "phase 4c: Playwright budgets (one worker)" --keep-going

if [ -n "${TP_CHECK_ONLY:-}" ]; then
	for n in ${TP_CHECK_ONLY//,/ }; do
		[[ $matched == *",$n,"* ]] || deferred+=("unknown job: $n")
	done
fi

echo
if [ "${#deferred[@]}" -gt 0 ]; then
	echo "make check: FAILED (${deferred[*]}) after $(($(date +%s) - started))s; logs in $logs"
	exit 1
fi
echo "make check: ok in $(($(date +%s) - started))s; logs in $logs"
