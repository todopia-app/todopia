# web/perf — how performance is judged

**What:** the ceilings of the counted work (`ceilings.json`, read by `test/work.ts`) and `make perf`, which says whether
the change is slower or faster than its base. No test asserts milliseconds
([ADR 0091](../../docs/adr/0091-fast-tests.md)). Not part of the app: nothing in `src/` imports it.

**`make perf [BASE=main] [ONLY=zoom]`**, by hand, on power, before merging a change to a hot path (the calendar, the store,
the sync engine, the sidebar's tree). It prints a Markdown table for the commit or the pull request. `BASE` is any ref;
the base is where the change left it (`git merge-base`), the change is the working tree. `ONLY` picks the scenarios whose
name contains it. About four minutes for all, one for one. `TP_PERF_RAW=1` prints the samples too.

- `run.mjs` refuses on battery (exit 3) and while `make check` runs, whose lock it takes. It builds the base in a detached
  worktree under the temporary directory (its own `node_modules` only when the lockfile differs), the change beside it and
  the server from the change, starts a Postgres and runs Playwright with `playwright.config.ts`. It takes everything away
  again, on Ctrl-C too (`children.mjs`: the processes first, with all they started, then the container and the worktree; a
  second Ctrl-C kills at once); what a killed run left, the next one removes (`tp-perf-*`, the label `todopia-perf`).
- `setup.ts`, `serve.mjs`: one origin for both builds, because the server's origin check allows one; the cookie
  `tp-perf=base|change` picks the build, `/api` and `/sync` go to the one server.
- `scenarios.ts`: three pages stay open, the base twice and the change, each with an account of its own seeded alike. The
  measure is `ThreadTime`, the main thread's processor time: what waits, and what other programs do, is not in it. Rounds
  go there and back over the pages and start with another page each time.
- `verdict.mjs` (pure, `verdict.test.ts`): each round is brought to the pace of the whole run, then medians are compared.
  The noise is the larger of the difference between the two bases and four standard errors of the samples. "slower" and
  "faster" need more than the noise and more than 10 %, and two sets of rounds that lean the same way.

**Reading it:** the noise column says how far to trust a row. Above 10 % the machine was busy or the scenario is uneven: a
"same" there means "not seen", so close what is running and repeat with `ONLY`. A planted 12 % in the zoom was reported
five times out of five on a quiet machine, and missed once in five while something else ran. A missed §12.1 target is
information, not a failure.

**A new scenario** does a thing and its undo, returns milliseconds per unit, and waits in the page (`frames`, `still`), not
by polling from Playwright: a poll's own work lands in the measure. Make one sample long enough (a second or so) that its
noise stays under 5 %. The gestures are shared with the counts (`e2e-auth/loaded-week.ts`).
