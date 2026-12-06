# ADR 0009 — Budget tests measure the production runtime

- **Status:** accepted 2026-11-14 (owner, during M2c Task 8)
- **Context:** [foundation design](../specs/2026-11-11-foundation-design.md) §12.1 (performance
  budgets, enforced by `make check`); [M2c spec](../specs/2026-11-14-m2c-task-details-design.md)
  §10.2; [M2b plan](../plans/2026-11-13-m2b-lists-sidebar.md) ruling R11 (the cold build is a
  start-up cost, ≤ 25 ms p95).

## Context

The Vitest budget project (`*.budget.test.ts`: sidebar rows, the runner, the sync engine) ran
under Vitest's default `NODE_ENV=test`. Vite derives `isProduction` from `NODE_ENV`, so the
Svelte compiler emitted development code and the Svelte runtime took its `DEV` branch: ownership
and reactivity-loss checks, labels, tracing. Users never run that code; the shipped bundle is
the production build.

M2c Task 8 found the gap while adding the first reactive build of the sidebar to the budgets
(seed: 200 lists, 10 000 tasks incl. 2 000 subtasks, 50 tags, ~7 000 links). First reactive
build, p95:

| mode | development runtime | production runtime | budget |
|---|---|---|---|
| List | 21.3 ms | 16.5 ms | 25 ms |
| Priority | 21.6 ms | 16.6 ms | 25 ms |
| Tag | 26.3 ms | 21.5 ms | 25 ms |

The development runtime adds 25–40 % to the reactive paths. Optimising the code against that
overhead would buy nothing users can feel.

## Decision

- Budget tests run with `NODE_ENV=production`: `pnpm test:budget` sets it, and the budget
  project's first setup file (`web/test/require-production.ts`) throws under any other
  `NODE_ENV`, so a direct `vitest --project budget` cannot report development-runtime numbers.
- The budget targets of foundation §12.1 and the milestone specs are unchanged; they now hold
  for the code users run.
- Correctness tests (`pnpm test`, `pnpm test:browser`) keep the development runtime: its checks
  catch bugs.
- Playwright budgets (`e2e-auth/dnd-budget.spec.ts`) already drive the production `dist/`
  build; nothing changes there.

## Consequences

- Every Vitest budget number reported before 2026-11-14 is a development-runtime number and is
  not comparable with later ones.
- A budget that fails only in development (as Tag mode's first build did) is not a regression.
  Still investigate a large gap between the two runtimes: it usually means a hot path that
  creates many reactive nodes.
