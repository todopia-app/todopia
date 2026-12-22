// The import's test files, which `pnpm test:coverage` runs. With `TP_IMPORTS_COVERED=1` that run is beside this one (CI,
// `make check-full`), and vitest.config.ts leaves them out of the others: each test runs once.
export const COVERED = ["src/lib/imports/**", "src/lib/commands/import*", "src/lib/features/account/ImportSection.browser.test.ts"];

export const coveredElsewhere = process.env.TP_IMPORTS_COVERED === "1" ? COVERED : [];
