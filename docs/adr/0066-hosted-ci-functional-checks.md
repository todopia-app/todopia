# ADR 0066 — Hosted CI runs the functional checks; the budgets stay on the maintainer's machine

- **Status:** Proposed 2026-12-06 (the owner decides with the first push of `.github/workflows/ci.yml`).
- **Context:** [foundation design](../specs/2026-11-11-foundation-design.md) §11 ("No hosted CI") and §12.1 (the
  performance budgets, enforced by `make check`); [ADR 0009](0009-budgets-measure-production-runtime.md) (budgets
  measure the production runtime). Amends foundation §11.

## Context

The foundation spec chose no hosted CI: `make check` runs every check on the maintainer's machine, about ten minutes
of every core. That held while one person wrote every change. Since 2026-12-06 the repository is public
(`todopia-app/todopia`), and outside contributors' pull requests are coming. A contributor's `make check` cannot be
seen, and a maintainer running it for every pull request spends the machine's time on someone else's branch.

GitHub's hosted runners are free for public repositories. They are shared, virtualised 4-core machines: correct for
functional tests, wrong for timing tests. A budget (§12.1: frame times, apply latency, search time) measured on a
noisy neighbour reports the neighbour; ADR 0009 already binds the budgets to the runtime users run, and the same
reasoning binds them to stable hardware.

## Decision

- **`.github/workflows/ci.yml` runs the functional part of `make check`** on every pull request and every push to
  `main`, on `ubuntu-latest`, in five parallel jobs: Go (gofmt, vet, golangci-lint, unit + integration tests), web
  (svelte-check, lint, layers, unit tests, build, size budget, the Caddy tests), browser (the component tests in
  Chromium, the import coverage, the sync end-to-end tests), Playwright end-to-end in Chromium in three shards, and
  repository (generated code, `buf lint`, `buf breaking` against the pull request's base, gitleaks, the scripts).
- **CI runs `scripts/check.sh`'s own jobs**, selected by name (`TP_CHECK_ONLY=go-lint,go-test scripts/check.sh`),
  never a copy of their commands: one definition of every check, and a CI failure reproduces with the same line.
  `make proto-breaking` takes the base branch as `PROTO_BASE` (default `main`); Playwright takes a shard as
  `TP_E2E_SHARD`.
- **The workflow needs no secret and holds no write permission:** `permissions: contents: read`, `pull_request`
  (never `pull_request_target`), third-party actions pinned by commit, toolchains pinned to AGENTS.md
  "Prerequisites".
- **WebKit and the GPU-drawn specs run on the maintainer's Mac only** (owner, 2026-12-06, after the first run). The
  runners' WebKit is WebKitGTK, not the Safari users run: its fonts, layout and encoders differ, so its failures say
  nothing about Safari. CI sets `TP_TEST_NO_WEBKIT=1` (the `browser-webkit` and `auth-webkit` projects select nothing)
  and installs Chromium only. A runner has no GPU: on a software WebGL `e2e/landing.spec.ts` skips, as
  `e2e-auth/mascot.spec.ts` already did (`web/test/webgl.ts`). Headless Chromium on Linux scrolls nothing on CDP's
  synthetic touch swipe (`Input.synthesizeScrollGesture`): the three Chromium specs that swipe with it skip on Linux
  (`SYNTHETIC_TOUCH_SCROLL`, `web/e2e-auth/session.ts`). Chromium on Linux also never comes back from
  touch emulation: turned off, it leaves the page at `hover: none`, `pointer: none`, so the one browser file that
  turns it on (`Sidebar.browser.test.ts`) is its own Vitest project, `browser-touch`, with its own page.
- **The performance budgets stay off hosted runners**, as do the Android and iOS gates (`make check-android`,
  `make check-ios`: an emulator, a simulator, Xcode) and the nightly fixer. The maintainer's home server, a
  MacBook Pro, runs the whole `make check` (budgets included) every day; a budget that regresses is found there,
  within a day.
- **`make check` stays the gate before a merge** for the maintainer's own branches; for a contributor's pull request
  the gate is a green CI plus the maintainer's review. Size budgets (`pnpm size`) count bytes, not time, so they run
  in CI.

## Consequences

- A pull request shows whether it passes before anyone reviews it; contributors need no Docker-heavy local run to
  learn that.
- A budget regression in a merged pull request surfaces at the next daily `make check`, not before the merge. The
  maintainer runs `make check` before merging a change that touches a hot path.
- The tests run on Linux as well as macOS. A test that assumes the maintainer's machine (a font, a path, a timing
  margin) fails in CI and is fixed, not skipped.
- `scripts/check.sh` keeps the single list of checks: a new job there runs in CI once a workflow job names it.
