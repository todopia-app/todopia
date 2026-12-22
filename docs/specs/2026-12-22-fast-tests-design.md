# Fast tests: a 90-second local check, the full suite on GitHub, performance measured by comparison

- **Status:** approved by the owner (2026-12-22).
- **Amends:** the foundation spec §11 and §12.1, [ADR 0009](../adr/0009-budgets-measure-production-runtime.md) (what a
  budget asserts; the production runtime stays), [ADR 0066](../adr/0066-hosted-ci-functional-checks.md) (WebKit moves
  to GitHub), `AGENTS.md` → Workflow and Commands. A new ADR (0089; two branches already claim 0088) records it.
- **Place in the larger work:** the first of four projects of the web performance work: **tests → calendar → instant
  open → light start**. Each of the other three gets its own spec. This one comes first because they need tests that
  can be trusted.

## 1. Why

The owner: the tests take very long, heat a fanless MacBook Air, many are probably unnecessary or made wrong, and the
performance tests often fail. The logs of the local runs and of hosted CI say (2026-12-20 to 2026-12-22):

| Finding | Evidence |
|---|---|
| A full `make check` takes 14–17 minutes | three full runs: 860, 974 and 1032 s |
| Half of it is the timing budgets | 466–473 s: Go 51–58, vitest 171–177, Playwright 240–244 |
| The browser is the rest | e2e 209–253 s, component tests 133–293 s, the static and unit phase 51–99 s |
| The unit tests are not the problem | 8 200 tests in about 10 s when nothing else runs |
| e2e time is concentrated | 1149 test-seconds: landing 221, demo 95, the WebKit repeat 308 |
| Work is done twice | the import tests run in the ordinary jobs and again for coverage (16 s Go, 26 s web, medians) |
| Go DB packages run one test at a time | `t.Parallel()` appears in no test file |
| `main` is red | 11 CI runs in a row since 2026-12-16; six of the last seven fail on the same mascot test |

**The performance tests mostly fail for a real reason, not for heat.**

- In all seven runs on record, after a full suite or without one, a calendar zoom over 500 tasks had 82–83 slow frames
  of 89, median 50 ms, against a limit of 20.
- A separate measurement on 2026-12-22 with the GPU on (500 cloned cards) gave a median of 33 ms, 19 ms of it style
  recalculation. The zoom is slow for users. The calendar project fixes it.
- Some budgets are made wrong. One failed on 16.80000000000291 against 16.8, one on 100.04 against 100. They run in
  the headless shell, which draws in software (SwiftShader), not on the GPU as users' browsers do.
- The "idle frames" check printed after a failure cannot rule heat out: a throttled CPU still keeps an idle page at
  60 Hz.

## 2. Goals, non-goals, anti-goals

**Goals**

| | Now | Goal |
|---|---|---|
| `make check` on the laptop | 14–17 min | ≤ 90 s for a typical change (p75 of the last 40 commits, replayed) |
| The full functional suite on GitHub | 5–6 min, red | ≤ 4 min, green 20 pushes in a row |
| Checks that fail because the laptop is hot | the timing budgets | none: nothing that blocks asserts wall-clock time |
| `make perf`, run by hand | does not exist | ≤ 4 min, a verdict that heat does not change |

**Non-goals**
- Making the calendar faster (the next project), or reaching any budget it misses today.
- Rewriting or thinning the unit tests: they are cheap.
- The Android, iOS and Raycast gates.

**Anti-goals**
- Hiding a flaky test behind a retry, or a slow page behind a raised limit.
- Losing the only test that would catch a given break.
- Weakening the check of the sync engine or of a user's data in order to save time.

## 3. Approaches

1. **Tune the current run** (more parallelism, fewer waits). Cheapest, but the laptop still does all the work: perhaps
   2×, as hot as before.
2. **Move everything to GitHub.** No heat, but a typo is found after five minutes and only after a push.
3. **Split by purpose** (chosen by the owner, 2026-12-22): the laptop runs what the change touches, GitHub runs
   everything, performance is measured apart by counting and by comparing versions.

## 4. Design

### 4.1 `main` goes green first

- The mascot test (`mascot/engine.browser.test.ts`, "mounts compact with idleStopMs…") sleeps 1200 ms and expects no
  frame in the next 300. It must wait until the loop has stopped. First find out whether the loop stops at all on a
  slow machine: if it does not, that is a defect of the mascot, and the fix goes there.
- The e2e failures of the red runs (`calendar-links`, `calendar-drop`, and those of run 49865835309) are each
  reproduced and fixed at the cause. No automatic retries are added.
- `web-build` was red in several of the red runs and is green in the latest ones. The reason is read from the logs and
  recorded in the plan.

### 4.2 Every job reports its slowest tests

Vitest, Playwright and `go test -json` write a machine-readable report into the run's log directory, and one script
prints the 20 slowest files and tests. Today the component tests print no time for a file that passes, so the 133
browser files cannot be ranked. Section 4.6 needs this ranking for them.

### 4.3 `make check` runs what the change touches

The change is the diff against the merge base with `origin/main`, plus uncommitted files.

| Part | What runs |
|---|---|
| Static checks | the tools of the touched side only (web, Go, proto, scripts) |
| Web unit | every test that reaches a changed file through imports |
| Web components | the same, Chromium only, nearest first, at most 15 files (25 until the replay of 2026-12-22 showed 95 s for a calendar change) |
| Go | every package that depends on a changed one, with its integration tests |
| e2e | a smoke set of about 12 scenarios, plus the scenarios mapped to the touched directories, at most 25 in all |
| Never | WebKit, budgets, coverage, the Caddy test unless `deploy/` changed |

- **Why a cap.** Replaying the last 60 web commits over the import graph: the median commit reaches 8 of the 133
  component files, but every fourth reaches 104 or more, because of shared modules. "Nearest" is the number of import
  steps from the changed file. What the cap leaves out is printed by name and runs on GitHub.
- **Own import graph.** `vitest list --changed` printed no files at all here, so the selection is a small script of
  ours with unit tests. It follows static imports, `import()` and worker URLs. A changed file it cannot place (a
  config, a lockfile, a fixture) selects the smoke set and says so.
- **e2e map.** One file maps source directories to specs. A test fails when a spec or a feature directory is missing
  from it.
- **Go's own cache works again.** `check.sh` gives Postgres a random port on every run, and tests read its address
  from the environment, so Go never reuses their results. A fixed address fixes that. The Go tests of a package also
  get `t.Parallel()` where they own their database; the helper already copies a template per test.
- **Heat.** Workers are capped at half the cores, and heavy phases do not overlap.
- **Battery.** On battery `make check` prints what it would run and stops, following the owner's rule. `TP_ON_BATTERY=1`
  overrides it.
- `make check-full` keeps today's functional run for rare use. The lock (one run per machine) stays for both.

### 4.4 GitHub runs everything

Standard runners are free and unlimited for public repositories, macOS included: 4 cores on Linux, 3 on macOS, at most
20 jobs at once and 5 of them macOS (GitHub's documentation, 2026-12-22).

- Component tests are split into 3 shards (one job of 5:48 now), e2e into 4. Go lint and Go tests become two jobs.
- The import tests run once, in the coverage job; the ordinary jobs leave those files out.
- **WebKit component tests** and **WebKit e2e** run on `macos-latest` nightly and on demand before a release. *(The
  components ran with every push at first; GitHub had no Mac for them, ADR 0091.)* macOS runners have no nested virtualization, so
  Docker is not expected to work: Postgres and SeaweedFS run natively, given by `TESTDB_URL` and `TESTS3_ENDPOINT`;
  the test harness already uses a local `psql` when there is one.
- If the native stack does not hold, WebKit e2e stays a local command, `make check-webkit`, run before a release. The
  spec's other goals do not depend on it.
- The scenarios that need a GPU are tried on the macOS runner. If WebGL there is software too, they stay in
  `make check-full`.
- A red `main` is fixed before anything else is pushed. This is already the owner's rule and becomes part of
  `AGENTS.md`.

### 4.5 Performance: count the work, compare the time

**Counts, on GitHub and in `make check`.** A count does not depend on heat. Checked on 2026-12-22: 30 zoom steps over
500 cards gave the same numbers every time (174 elements restyled in 29 passes, 348 dirty layout objects) in the
headless shell, in full Chromium, and with the CPU slowed 4× (3.9 s instead of 1.0 s).

- Browser scenarios count cards re-rendered, store writes, DOM nodes, elements restyled and layout objects.
- Node and Go budgets count what the code does: rows visited, index builds, SQL statements, allocations.
- Ceilings live in one file. Lowering one is free, raising one needs an ADR, as the size limits do.

**Counts alone are not enough.** The slow zoom restyles only 6 elements per pass by this count and still costs 19 ms
a frame. A count would have passed it. Time therefore stays, measured differently:

**`make perf`, by hand, on power.** It builds two versions (the base and the change), opens both in full Chromium with
the GPU, and runs them alternately on the same machine: A B B A, repeated. Heat slows both alike. Both talk to one server, built
from the change, with the same seeded account.

| Scenario | Data |
|---|---|
| First calendar paint | 500 tasks and 50 series in the week |
| Zoom 1 → 4 → floor | the same |
| Scroll 30 days and jump back | the same |
| Drop and edit a card | the same |
| Search and type | 10,000 tasks |

- It compares main-thread milliseconds per frame, not frames per second: a frame count moves in steps of 16.7 ms and
  hides changes.
- Each run starts with the base against itself. The difference it finds is the noise, and a verdict is given only for
  a difference above both the noise and 10%.
- It prints the absolute times next to the §12.1 targets. A missed target is information, not a failure.
- It does not start on battery or while another check runs.
- It is required before merging a change to a hot path (the calendar, the store, the sync engine, the sidebar tree),
  and its result goes into the commit or the pull request.

**The present budgets** (32 web files, 16 Go tests) each become a count, join one of the five scenarios, or are
removed. The plan carries the full table, and no budget disappears without a line in it.

### 4.6 Fewer and faster browser tests

The rule for removing a test: name the other test that fails for the same break, and prove it by breaking the code
once. Without such a test it stays, or is moved to a cheaper level.

The first candidates, with their time in the run of 2026-12-20:

| Candidate | Time | Proposal |
|---|---|---|
| Nine demo scenes "play to the end" (`demo.spec.ts`) | 89 s | keep all nine, run on a controlled clock |
| The landing demo's tabs, AI block and scroll scenarios | about 100 s | the same clock instead of waiting |
| Theme mascots on the landing, each with its own tricks (Olive, Ann, Paper, Sakura, OLED) | 5–13 s each | one scenario proves a mascot loads and reacts; the tricks move to component tests |
| The WebKit repeat, 147 scenarios | 308 s | keep what depends on the engine (gestures, focus, clipboard, media, themes), in CI |
| Fixed waits, about 54 s in the code | 54 s | wait for a condition; a lint rule forbids new ones |

**The owner approves the list of removals before any test is deleted.** It is shown with what each test checked and
which test replaces it.

## 5. Order of work

Each step lands on its own, with the times before and after.

1. `main` green (4.1).
2. The time report (4.2), so that the later steps are chosen by data.
3. `make check` for the touched part (4.3): the largest win for the laptop.
4. CI shards and WebKit on macOS (4.4). The budgets leave `make check` in step 3; the old ones can still be run by
   name until step 5 replaces them.
5. Counts and `make perf` (4.5). The calendar project starts after this step, with a baseline of today's zoom.
6. The removal list, the owner's approval, the removals (4.6).

## 6. How we know it works

- **Selection:** unit tests of the graph script, and a replay over the last 40 commits that prints the selected files
  and the time. For every red CI run since 2026-12-01, note whether the local selection would have caught it.
- **`make perf` tells a real change from heat:** the base against itself gives "no difference" ten times out of ten,
  half of them right after a heavy load; a deliberate 15% slowdown of the zoom is reported every time.
- **Counts:** the same numbers on the laptop and on a GitHub runner, or the scenario is not used as a blocking check.
- **Removals:** each has its proof by breakage in the plan.

## 7. Risks

- **The local check misses a break.** Intended: GitHub catches it minutes later. The selection prints what it left
  out, and a branch merges only with a green CI.
- **Counts may differ between Chromium versions.** The version is pinned by Playwright; an update refreshes the
  ceilings in a commit of its own.
- **macOS runners queue at busy times** (GitHub says so). WebKit jobs therefore do not hold the 4-minute goal.
- **Pushing needs the owner's yes,** so CI results depend on pushes. CI starts on a pull request, on a push to
  `main`, or by hand (`workflow_dispatch`); a work branch is pushed for it after one approval per branch.

## 8. Left to the builder

File names and the scripts' language, the exact smoke set (it must include sign-in, creating a task, a drag on the
calendar, an offline edit that syncs, and undo), the counts chosen per scenario, the number of repeats in `make perf`.
