.PHONY: android-smoke bench-android check-android check-raycast play-upload test-android-sync check-ios gen-ios test-ios-sync test-sync dev dev-server blob-setup dev-web check check-full check-webkit check-go check-web check-repo test-go test-go-integration db-up db-down migrate test-web test-e2e gen check-gen proto-lint proto-breaking gitleaks deploy bootstrap test-deploy test-scripts test-selfhost stats-up

DB_URL := postgres://todopia:todopia@127.0.0.1:$${TP_PG_PORT:-5433}/todopia?sslmode=disable

# The attachment bucket's TP_BLOB_* for dev-server and blob-setup (run in server/). Like air: a
# variable exported in the shell wins over server/.env.local's TP_BLOB_* lines (plain KEY=value,
# optionally quoted). Only when none of the five is set in either does it export, all together, the
# S3 stand-in's bucket and dev identity (docker compose; fixed, non-secret values, spec A31); a
# partial set is left as is, so config refuses it ("set all five or none").
BLOB_ENV := \
	if [ -f .env.local ]; then \
		for kv in $$(sed -nE "s/^(TP_BLOB_[A-Z_]+)=[\"']?([^\"']*)[\"']?[[:space:]]*$$/\1=\2/p" .env.local); do \
			printenv "$${kv%%=*}" >/dev/null || export "$$kv"; \
		done; \
	fi; \
	if [ -z "$${TP_BLOB_ENDPOINT}$${TP_BLOB_REGION}$${TP_BLOB_BUCKET}$${TP_BLOB_ACCESS_KEY_ID}$${TP_BLOB_SECRET_ACCESS_KEY}" ]; then \
		echo "TP_BLOB_*: the S3 stand-in (docker compose)"; \
		export TP_BLOB_ENDPOINT="http://127.0.0.1:$${TP_S3_PORT:-8333}" TP_BLOB_REGION=us-east-1 TP_BLOB_BUCKET=todopia \
			TP_BLOB_ACCESS_KEY_ID=tpdev TP_BLOB_SECRET_ACCESS_KEY=tpdev-secret; \
	else \
		echo "TP_BLOB_*: from the shell / server/.env.local ($${TP_BLOB_ENDPOINT:-no endpoint})"; \
	fi

# Postgres + the S3 stand-in + Go server (live reload via air) + Vite. Ctrl-C stops both.
dev: db-up migrate blob-setup
	$(MAKE) -j2 dev-server dev-web

dev-server:
	cd server && export DATABASE_URL="$(DB_URL)" && $(BLOB_ENV) && go tool -modfile=tools.mod air

dev-web:
	cd web && pnpm dev

# What the change touches, in phases with parallel jobs (scripts/check.sh, ADR 0089); check-full: every functional job.
# check-go, check-web and check-repo run the same checks one block at a time.
check:
	scripts/check.sh

check-full:
	scripts/check.sh full

# Safari's engine: the component tests and end-to-end scenarios that depend on it (CI runs them on GitHub's Mac).
check-webkit:
	TP_CHECK_ONLY=go-bins,web-build,web-browser-webkit,e2e-webkit scripts/check.sh

check-go:
	@test -z "$$(cd server && gofmt -l .)" || { echo "gofmt needed:"; cd server && gofmt -l .; exit 1; }
	cd server && go vet -tags=integration ./...
	cd server && golangci-lint run ./...
	$(MAKE) test-go-integration

# The Android gate (apps/android, ADR 0043): ktlint, Android Lint, every unit and Robolectric test, the R8 release
# build. Not part of `make check` (minutes of every core); run it when apps/android changed and before a merge.
ANDROID_JAVA_HOME ?= /opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
check-android:
	cd apps/android && JAVA_HOME="$${JAVA_HOME:-$(ANDROID_JAVA_HOME)}" ./gradlew check :app:assembleRelease

# The Android macrobenchmarks and the baseline profile against the dev server on port 8190, on the AVD tp-lowend
# (scripts/android-bench.sh; on power only, before a release): seeds 500 tasks, regenerates
# apps/android/app/src/main/generated/baselineProfiles, prints the table against the spec's budgets (§12.1).
bench-android:
	scripts/android-bench.sh

# The Android device smoke suite (scripts/android-smoke.sh, docs/specs/2026-11-23-android-reliability-design.md §A):
# the R8 `smoke` build beside the owner's app, every scenario on the connected device (TP_DEVICE=… to pick one) or the
# AVD tp-lowend, against a smoke server and account it sets up; a pass/fail table with retraced crashes. Run it before
# every install on the owner's phone.
android-smoke:
	scripts/android-smoke.sh

# The Android release bundle to a Google Play testing track (scripts/android-play-upload.sh; apps/android/AGENTS.md,
# "Publishing to Google Play"): prints the plan, checks the keys, runs the four release gates above, then uploads.
# TRACK is required (internal | alpha | beta; never production); DRY_RUN=1 stops after the plan and the checks.
play-upload:
	@test -n "$(TRACK)" || { echo "play-upload: TRACK is required: make play-upload TRACK=alpha" >&2; exit 2; }
	scripts/android-play-upload.sh "$(TRACK)"

# The Android engine against the real server + Postgres (scripts/android-sync-it.sh; the dev Postgres by default).
test-android-sync:
	scripts/android-sync-it.sh

# The Raycast extension's gate (integrations/raycast, ADR 0080): its unit tests, `ray build` and `ray lint` (which
# checks the author against raycast.com, so it needs the network). Not part of `make check`; run it when
# integrations/raycast changed and before a merge.
check-raycast:
	cd integrations/raycast && npm ci && npm test && npm run build && npm run lint

# The iOS gate (apps/ios, ADR 0047): layering, the pure modules on the host, the iOS modules and the UI smoke tests on
# the simulator, the app + widgets build. Not part of `make check`; run it when apps/ios changed and before a merge.
check-ios:
	scripts/ios-check.sh

# Swift wire types for apps/ios (ADR 0047): builds protoc-gen-swift from the pinned apps/ios/Tools package, then
# buf generate with proto/buf.gen.swift.yaml into apps/ios/TodopiaKit/Sources/TPProto/Generated (committed).
gen-ios:
	cd apps/ios/Tools && DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer swift build -c release --product protoc-gen-swift
	cd server && go tool -modfile=tools.mod buf generate ../proto --template ../proto/buf.gen.swift.yaml

# The iOS engine against the real server + Postgres (scripts/ios-sync-it.sh; skipped without TP_SYNC_SERVER).
test-ios-sync:
	scripts/ios-sync-it.sh

check-repo: check-gen proto-lint proto-breaking gitleaks test-deploy

# The whole history, or the commits since GITLEAKS_FROM (a change's own: scripts/check.sh).
gitleaks:
	gitleaks git --no-banner $(if $(GITLEAKS_FROM),--log-opts="$(GITLEAKS_FROM)..HEAD")

test-go:
	cd server && go test ./...

# The integration build includes every unit test (they carry no build tag).
test-go-integration:
	cd server && go test -tags=integration ./...

db-up:
	docker compose up -d --wait postgres s3

db-down:
	docker compose stop

# Umami on the dev stand (funnel analytics spec §5.8): its database in the dev Postgres, then the official image
# (docker compose profile `stats`, port TP_UMAMI_PORT, default 3300). `node scripts/umami-dev-setup.mjs` then prints
# the website id for TP_UMAMI_WEBSITE_ID.
stats-up:
	docker compose up -d --wait postgres
	for i in $$(seq 60); do docker compose exec -T postgres pg_isready -U todopia -q && break; sleep 0.5; done
	docker compose exec -T postgres psql -U todopia -d todopia -tAc "SELECT 1 FROM pg_database WHERE datname='umami'" | grep -q 1 \
		|| docker compose exec -T postgres createdb -U todopia umami
	docker compose --profile stats up -d --wait umami

migrate:
	cd server && DATABASE_URL="$(DB_URL)" go run ./cmd/worker migrate

# Create the stand-in's bucket and apply its CORS rule (after make db-up).
blob-setup:
	cd server && export DATABASE_URL="$(DB_URL)" && $(BLOB_ENV) && go run ./cmd/worker blob-setup

test-web:
	cd web && pnpm test

# Playwright: mocked-API smoke specs + sign-in flows against the real server + Postgres (needs Docker, or TESTDB_URL and psql),
# then the budget specs alone (one worker). One build serves both runs.
test-e2e:
	cd web && pnpm build && TP_E2E_PREBUILT=1 pnpm test:e2e && TP_E2E_PREBUILT=1 pnpm test:e2e:budget

# Real engines against the real server + Postgres (needs Docker, or TESTDB_URL and psql).
test-sync:
	cd web && pnpm test:sync

# The budgets (vitest's and Playwright's) run last, after the other suites.
check-web:
	cd web && pnpm check && pnpm lint && pnpm layers && pnpm test && pnpm test:browser && pnpm build && pnpm size
	$(MAKE) test-sync
	cd web && TP_E2E_PREBUILT=1 pnpm test:e2e && pnpm test:budget && TP_E2E_PREBUILT=1 pnpm test:e2e:budget

GEN_DIRS := server/internal/platform/pb server/internal/platform/db/q web/src/lib/core/pb

gen:
	@test -x web/node_modules/.bin/protoc-gen-es || { echo "run: cd web && pnpm install"; exit 1; }
	cd server && go tool -modfile=tools.mod buf generate ../proto --template ../proto/buf.gen.yaml && go tool -modfile=tools.mod sqlc generate

check-gen:
	$(MAKE) gen
	git diff --exit-code -- $(GEN_DIRS)
	@test -z "$$(git ls-files --others --exclude-standard -- $(GEN_DIRS))" || { echo "check-gen: untracked generated files:"; git ls-files --others --exclude-standard -- $(GEN_DIRS); exit 1; }

proto-lint:
	cd server && go tool -modfile=tools.mod buf lint ../proto

# Against the local branch PROTO_BASE (default main; hosted CI names a branch at the pull request's base or the
# push's previous commit). Skips with a message while that branch is unborn or has no proto/ directory.
PROTO_BASE ?= main
proto-breaking:
	@if git rev-parse --verify --quiet '$(PROTO_BASE):proto' >/dev/null; then \
		cd server && go tool -modfile=tools.mod buf breaking ../proto --against '../.git#branch=$(PROTO_BASE),subdir=proto'; \
	else \
		echo "proto-breaking: skipped ($(PROTO_BASE) has no proto/ yet)"; \
	fi

# Usage: make deploy [HOST=<ssh-host>] [NOTE="…"]; with no HOST the keys in .env are used (scripts/deploy.sh), and a
# NOTE is posted to Discord's #announcements after the release (DISCORD_RELEASES_WEBHOOK in .env)
deploy:
	@if [ -n "$(HOST)" ]; then deploy/release.sh $(HOST); else scripts/deploy.sh; fi

# Usage: make bootstrap [HOST=<ssh-host>]: one-time, idempotent host setup
bootstrap:
	@if [ -n "$(HOST)" ]; then deploy/bootstrap.sh $(HOST); else scripts/deploy.sh bootstrap; fi

SHELL_SCRIPTS := deploy/*.sh scripts/*.sh scripts/oss/*.sh
SH_SCRIPTS := selfhost/bin/todopia-init selfhost/bin/todopia-run

# shellcheck: an installed one, else this pinned image (a newer shellcheck adds warnings). SHELLCHECK_DOCKER=1 always
# takes the image (hosted CI: the runner's preinstalled shellcheck is another version).
SHELLCHECK_IMAGE := koalaman/shellcheck:v0.11.0
SHELLCHECK_DOCKER ?=

test-scripts:
	for f in $(SHELL_SCRIPTS); do bash -n "$$f" || exit 1; done
	for f in $(SH_SCRIPTS); do sh -n "$$f" || exit 1; done
	node --test scripts/*.test.mjs
	@if [ "$(SHELLCHECK_DOCKER)" != 1 ] && command -v shellcheck >/dev/null; then shellcheck $(SHELL_SCRIPTS) && shellcheck -s sh $(SH_SCRIPTS); \
	elif command -v docker >/dev/null; then docker run --rm -v "$$PWD:/mnt:ro" -w /mnt $(SHELLCHECK_IMAGE) $(SHELL_SCRIPTS) && docker run --rm -v "$$PWD:/mnt:ro" -w /mnt $(SHELLCHECK_IMAGE) -s sh $(SH_SCRIPTS); \
	else echo "shellcheck: not installed, skipped"; fi

test-deploy: test-scripts
	deploy/test-caddy.sh
	deploy/test-install-caddyfile.sh

# The self-host end to end (open-source release spec §5.8): builds both images and runs selfhost/compose.yaml from
# empty volumes. Minutes of building, so not part of make check: before the public push and before pushing images.
test-selfhost:
	scripts/oss/test-selfhost.sh
