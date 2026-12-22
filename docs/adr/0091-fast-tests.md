# ADR 0091 — `make check` checks the change, GitHub checks everything, performance is compared

- **Status:** Accepted 2026-12-22 (the owner approved the design).
- **Context:** [the fast tests design](../specs/2026-12-22-fast-tests-design.md); [foundation design](../specs/2026-11-11-foundation-design.md)
  §11 and §12.1; [ADR 0009](0009-budgets-measure-production-runtime.md) (timing budgets);
  [ADR 0066](0066-hosted-ci-functional-checks.md) (hosted CI). Amends all four.

## Context

`make check` ran every test and every timing budget on the maintainer's fanless laptop: 14 to 17 minutes of every core,
half of it the budgets. The heat slowed the machine, so the budgets failed for the weather: they compared milliseconds
with a fixed number. The same functional tests already ran on GitHub for every push.

## Decision

- **`make check` runs what the change touches** (against `origin/main`, uncommitted files included): the static checks of
  the touched side, the unit tests and Go packages that depend on a changed file, the nearest 15 component test files,
  and at most 25 end-to-end scenarios: a smoke set of about 12 (`@smoke`) plus those mapped to the changed directories.
  It prints what it leaves out by name. `make check-full` is every functional job.
- **On battery it runs nothing** and exits 3; `TP_ON_BATTERY=1` overrides. Four jobs run at a time, and each test runner takes half the cores.
- **Green CI on the pull request is the gate before a merge**, not a full local run. A red `main` is fixed before
  anything else is merged. A failed test is not retried automatically.
- **CI is split into shards**, and the import's tests run once, in the coverage jobs (`TP_IMPORTS_COVERED=1`).
- **WebKit runs on GitHub's Mac every night and by hand** (`webkit.yml`), components and scenarios, with Postgres and
  SeaweedFS as plain processes, since those runners have no Docker. Not with every push (owner, 2026-12-22): on the first
  one GitHub twice had no Mac for 15 minutes, and `main` was red without a failed test. So a release needs WebKit green
  on the commit that ships, there or with `make check-full`.
- **Performance is judged by comparison:** deterministic counts of work, and `make perf`, which measures two builds in
  turn on the same machine. No check compares milliseconds with a fixed number. The targets of §12.1 stay as targets.

## Consequences

- A local pass is a strong hint, not a proof: a change can break a test the selection left to GitHub.
- `web/scripts/affected/e2e-map.mjs` must know every feature directory and every spec; its test fails otherwise.
- Postgres and SeaweedFS of a run listen on fixed ports (55433, 55434), so Go's test cache works across runs.
  The cache does not look at files outside the Go module, so a change to `proto/testdata/`, a full run and GitHub run the
  tests afresh.
- Every change has its own commits scanned for secrets, GitHub scans the history.
