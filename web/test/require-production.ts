// Budgets measure what users run: the production build of Svelte (ADR 0009). Vite derives
// `isProduction` (and with it the Svelte compiler's `dev` flag and the runtime's DEV branch) from
// NODE_ENV, so a budget run under any other NODE_ENV would time the development runtime's
// tracing and checks instead. `pnpm test:budget` sets it; a direct `vitest --project budget` fails
// here rather than reporting misleading numbers.
if (process.env.NODE_ENV !== "production") {
  throw new Error(
    `budget tests need NODE_ENV=production (got ${process.env.NODE_ENV ?? "unset"}); run \`pnpm test:budget\``,
  );
}
