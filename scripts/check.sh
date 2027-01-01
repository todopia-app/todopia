#!/usr/bin/env bash
# make check: what a change needs, in about 90 seconds (ADR 0091). It compares the tree with origin/main and runs the
# static checks and the tests the change reaches (web/scripts/affected/select.mjs prints the choice and what it leaves
# out); GitHub runs every functional test on the pull request (.github/workflows/ci.yml).
#
# Usage, from the repository root:
#   scripts/check.sh            make check: the change
#   scripts/check.sh full       make check-full: every functional job, WebKit too
#   TP_CHECK_ONLY=go-lint,go-test scripts/check.sh   only the named jobs, whole (a job that needs an earlier one's
#                               output names it too: e2e needs go-bins and web-build); hosted CI runs its jobs so
#
#   TP_CHECK_BASE=<commit>      compare with this instead of origin/main
#   TP_TEST_WORKERS=<n>         workers of each test runner (half the cores; on CI each runner's own default)
#   TP_CHECK_JOBS=<n>           jobs that run at a time (4; on CI all of them)
#   TP_ON_BATTERY=1             run although the laptop is on battery; without it the run prints its plan and exits 3
#   TP_CHECK_KEEP_GOING=1       every phase runs whatever failed before it, so one run reports every failure
#
# The jobs of a phase run in parallel, four at a time (ten at once take more memory than a laptop has, and then a test
# waits for its hang limit while the machine swaps), each into its own log; a phase starts when the previous one passed. The component
# and the end-to-end tests, the heavy ones, never share a phase:
#   0  generated code is current (it rewrites the generated files the later phases read)
#   1  static checks, Go binaries, Go tests, web unit tests, the build, the repository checks
#   2  Caddy test (against the build of phase 1), browser component tests, sync end-to-end tests
#   3  Playwright end-to-end (against the build of phase 1)
#
# One tmpfs Postgres and one tmpfs SeaweedFS, started when a job needs them, serve every test process. They listen on
# fixed ports: Go's test cache keys on the environment a test reads, so an address that changes per run defeats it.
# One run at a time on this machine: a run waits while another one (from any worktree) holds the lock, and removes the
# containers that killed runs left behind.
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1

mode=${1:-changed}
case "$mode" in
changed | full) ;;
*)
	echo "usage: scripts/check.sh [full]" >&2
	exit 2
	;;
esac
[ -n "${TP_CHECK_ONLY:-}" ] && mode=only

logs=$(mktemp -d "${TMPDIR:-/tmp}/tp-check.XXXXXX")

if [ "$mode" = changed ]; then
	node web/scripts/affected/select.mjs --out "$logs" ${TP_CHECK_BASE:+--base "$TP_CHECK_BASE"} || exit 2
	TP_CHECK_ONLY=$(tr '\n' ',' <"$logs/jobs") || exit 2 # no list is no choice, not an empty one
	TP_CHECK_ONLY=${TP_CHECK_ONLY%,}
fi

# The owner's rule: no test on battery. A run that did not happen is not a pass: exit code 3.
if [ "${TP_ON_BATTERY:-}" != 1 ] && command -v pmset >/dev/null && pmset -g batt | grep -q "'Battery Power'"; then
	echo "make check: on battery, nothing was run (${TP_CHECK_ONLY:-every functional job}); TP_ON_BATTERY=1 runs it"
	exit 3
fi
[ "$mode" = changed ] && [ -z "$TP_CHECK_ONLY" ] && exit 0

if [ -z "${TP_TEST_WORKERS:-}" ] && [ -z "${CI:-}" ]; then
	TP_TEST_WORKERS=$((($(getconf _NPROCESSORS_ONLN) + 1) / 2))
fi
if [ -z "${TP_CHECK_JOBS:-}" ]; then
	TP_CHECK_JOBS=${CI:+99}
	TP_CHECK_JOBS=${TP_CHECK_JOBS:-4}
fi
export TP_TEST_WORKERS=${TP_TEST_WORKERS:-}
go_p=${TP_TEST_WORKERS:+-p $TP_TEST_WORKERS}

# Two runs at once (sessions in different worktrees) double the load (a laptop's battery and heat), clash
# on the fixed e2e ports. So a run first takes a lock that every worktree of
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

bins=$(mktemp -d "${TMPDIR:-/tmp}/tp-bins.XXXXXX")
started=$(date +%s)

pg_fast_id=""
s3_id=""

cleanup() {
	local id
	for id in "$pg_fast_id" "$s3_id"; do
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

# Fixed addresses of the shared containers (see the top), free unless something else took them.
pg_port=55433
s3_port=55434
free_port() {
	local holder
	holder=$(lsof -nP -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | awk 'NR == 2 {print $1 " (pid " $2 ")"}')
	[ -z "$holder" ] || { echo "make check: port $1 is taken by $holder" >&2; exit 1; }
}

# Start a throwaway postgres:17 container in memory, for functional tests: nothing in it outlives the run.
start_pg() {
	docker run --rm -d --label todopia-check=locked \
		-p "127.0.0.1:$pg_port:5432" \
		-e POSTGRES_USER=todopia \
		-e POSTGRES_PASSWORD=todopia \
		-e POSTGRES_DB=todopia \
		--tmpfs /var/lib/postgresql/data postgres:17 \
		-c fsync=off -c synchronous_commit=off -c full_page_writes=off -c max_connections=500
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
		-p "127.0.0.1:$s3_port:8333" \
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

wanted_any() {
	local n
	for n in "$@"; do
		wanted "$n" && return 0
	done
	return 1
}

job() {
	wanted "$1" || return 0
	matched+="$1,"
	names+=("$1")
	cmds+=("$2")
}

# What TP_CHECK_KEEP_GOING=1 went on after, and unknown job names: reported at the end.
deferred=()

# ended: how many of the phase's jobs have ended.
ended() {
	local n=0 name
	for name in "${names[@]}"; do
		[ -e "$logs/$name.time" ] && n=$((n + 1))
	done
	echo "$n"
}

# phase TITLE: runs the queued jobs in parallel, prints one line per job and the failed jobs' logs, and exits on a
# failure; with TP_CHECK_KEEP_GOING=1 it records the failure and goes on.
phase() {
	local title=$1 t0 i pid status failed=()
	# No job queued (TP_CHECK_ONLY selected none of this phase's).
	[ "${#names[@]}" -eq 0 ] && return
	local pids=()
	t0=$(date +%s)
	echo "== $title"
	for i in "${!names[@]}"; do
		# A job that ended has left its time.
		while [ "$((i - $(ended)))" -ge "$TP_CHECK_JOBS" ]; do sleep 0.2; done
		(
			s=$(date +%s)
			TP_TIMES="$logs/${names[$i]}" bash -c "${cmds[$i]}" >"$logs/${names[$i]}.log" 2>&1 9>&-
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
		if [ "${TP_CHECK_KEEP_GOING:-}" = 1 ]; then
			deferred+=("${failed[@]}")
			return
		fi
		echo
		echo "make check: FAILED (${failed[*]}) after $(($(date +%s) - started))s; logs in $logs"
		exit 1
	fi
}

# Boot shared throwaway Postgres and SeaweedFS right away so they warm up during phase 0, if a job uses them.
user_testdb="${TESTDB_URL:-}"
pg_fast_url=""
containers=0
wanted_any go-test go-cover-imports web-sync e2e e2e-webkit && containers=1
if [ -z "$user_testdb" ] && [ "$containers" = 1 ]; then
	free_port "$pg_port"
	pg_fast_id=$(start_pg) || { echo "make check: failed to start postgres container" >&2; exit 1; }
	pg_fast_addr=$(mapped_addr "$pg_fast_id" 5432/tcp) || exit 1
	pg_fast_url="postgres://todopia:todopia@${pg_fast_addr}/todopia?sslmode=disable"
fi
if [ -z "${TESTS3_ENDPOINT:-}" ] && [ "$containers" = 1 ]; then
	free_port "$s3_port"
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

# The tests a job runs: the selection's list, one a line, or all of them. `xargs` keeps a name with a space whole.
# listed FILE COMMAND…: the command with the list's names behind it.
listed() {
	local list=$logs/$1
	shift
	printf '%s\n' "tr '\\n' '\\0' <\"$list\" | xargs -0 $*"
}

# shellcheck disable=SC2016 # expanded by the job's own shell
job go-lint 'test -z "$(cd server && gofmt -l .)" || { echo "gofmt needed:"; cd server && gofmt -l .; exit 1; }
cd server && go vet -tags=integration ./... && golangci-lint run ./...'
job go-bins "cd server && go build -o \"$bins/server\" ./cmd/server && go build -o \"$bins/worker\" ./cmd/worker"
# The integration build includes every unit test (they carry no build tag).
# With the coverage jobs in the same run, the import tests run there alone (vitest.config.ts reads the variable too).
[ "$mode" = full ] && export TP_IMPORTS_COVERED=1
cover_pkgs="./internal/imports/... ./internal/api/importapi/..."
go_test="go test -json $go_p -tags=integration"
# Every package means run, not remembered: the cache does not see the corpora of proto/testdata, outside the module.
if [ "$mode" = changed ]; then
	go_test=$(listed go "$go_test")
elif [ "${TP_IMPORTS_COVERED:-}" = 1 ]; then
	go_test+=" -count=1 \$(go list -tags=integration ./... | grep -vxF \"\$(go list -tags=integration $cover_pkgs)\")"
else
	go_test+=" -count=1 ./..."
fi
job go-test "set -o pipefail; cd server && $go_test | node ../web/scripts/test-times.mjs --go"
# The import packages keep every statement covered (spec 2026-11-22-ticktick-import-design.md §12).
# shellcheck disable=SC2016 # awk's own $3
cover_awk='/^total:/ { if ($3 != "100.0%") { print "imports coverage " $3 ", want 100.0%"; exit 1 } }'
job go-cover-imports "cd server && go test $go_p -tags=integration -coverprofile=\"$logs/imports.cov\" $cover_pkgs && go tool cover -func=\"$logs/imports.cov\" | awk '$cover_awk'"
job web-check "cd web && pnpm check"
job web-lint "cd web && pnpm lint && pnpm layers && pnpm i18n:extract --check && pnpm i18n:check && pnpm i18n:audit"
if [ "$mode" = changed ]; then
	job web-unit "cd web && $(listed unit pnpm exec vitest run --project scripts --project src)"
else
	job web-unit "cd web && pnpm test"
fi
# The import's web files keep every line, branch and function covered (spec 2026-11-22-ticktick-import-design.md §12).
job web-cover-imports "cd web && TP_IMPORTS_COVERED= pnpm test:coverage"
job web-build "cd web && pnpm build && pnpm size"
# A change scans its own commits for secrets; CI scans the history.
[ "$mode" = changed ] && GITLEAKS_FROM=$(cat "$logs/from") && export GITLEAKS_FROM
job gitleaks "make gitleaks"
job repo "make proto-lint proto-breaking test-scripts"
phase "phase 1: static checks, unit and integration tests, build"

export TP_SERVER_BIN="$bins/server"
export TP_WORKER_BIN="$bins/worker"

job test-caddy "TP_CADDY_PREBUILT=1 deploy/test-caddy.sh && deploy/test-install-caddyfile.sh"
if [ "$mode" = changed ]; then
	job web-browser "cd web && $(listed browser pnpm exec vitest run --project browser --project browser-touch --project browser-webgl)"
else
	job web-browser "cd web && pnpm test:browser ${TP_BROWSER_SHARD:+--shard=$TP_BROWSER_SHARD}"
fi
job web-sync "cd web && pnpm test:sync"
phase "phase 2: Caddy, browser component tests, sync end-to-end"

# WebKit in phases of its own: a second browser beside Chromium's would double the load. A change leaves it to the nightly run.
[ "$mode" = changed ] || job web-browser-webkit "cd web && pnpm test:browser:webkit"
phase "phase 2b: browser component tests in WebKit"

if [ "$mode" = changed ]; then
	# Without a scenario of the open pages (e2e/) their preview server is not needed.
	auth_only=1
	projects=--project=auth
	if grep -q '^e2e/' "$logs/e2e"; then
		auth_only=
		projects="--project=chromium --project=auth"
	fi
	job e2e "cd web && export TP_E2E_PREBUILT=1 TP_E2E_AUTH_ONLY=$auth_only && $(listed e2e pnpm exec playwright test "$projects")"
else
	job e2e "cd web && TP_E2E_PREBUILT=1 pnpm test:e2e"
fi
phase "phase 3: Playwright end-to-end"

[ "$mode" = changed ] || job e2e-webkit "cd web && TP_E2E_PREBUILT=1 pnpm test:e2e:webkit"
phase "phase 3b: Playwright end-to-end in WebKit"

if [ -n "${TP_CHECK_ONLY:-}" ]; then
	for n in ${TP_CHECK_ONLY//,/ }; do
		[[ $matched == *",$n,"* ]] || deferred+=("unknown job: $n")
	done
fi

# Where the time went (docs/specs/2026-12-22-fast-tests-design.md §4.2); the whole ranking stays in $logs.
echo
node web/scripts/test-times.mjs "$logs" 20 || true

echo
if [ "${#deferred[@]}" -gt 0 ]; then
	echo "make check: FAILED (${deferred[*]}) after $(($(date +%s) - started))s; logs in $logs"
	exit 1
fi
echo "make check: ok in $(($(date +%s) - started))s; logs in $logs"
