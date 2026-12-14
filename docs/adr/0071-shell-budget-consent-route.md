# ADR 0071 — The app shell budget is 201.5 KB gz (the AI assistants' consent route)

- **Status:** Proposed (AI assistants, Task 17; the limit in `web/.size-limit.json` is 201.5 KB on `feat/ai-assistants`,
  for the owner's yes at the merge). Amends [ADR 0067](0067-shell-budget-tour-catch-up.md) and the 201 KB that `main`
  set on 2026-12-11 without an ADR (`.size-limit.json` 199.5 → 200.25 → 200.5 → 201 KB), and §12.1 of the
  [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** the consent page of the AI assistants
  ([spec](../specs/2026-12-13-ai-assistants-design.md) §1.2): `/oauth/authorize` sends the browser to
  `/app/connect/<request>`, and a person who is signed out signs in or signs up there first and must come back to it
  (Review Focus 1). `main` also gained ADRs 0069 and 0070 (goals; 0070 sets the shell to 206 KB): this ADR and the
  branch's 0069 and 0070 are renumbered at the merge, and the shell's limit is measured again on the merged tree.

## Context

The page and its host are a lazy chunk (`consent`: `app/ConnectHost.svelte` with `features/assistants/ConsentPage.svelte`,
1.72 KB gz, its sheet and the shared `assistants-words` and `assistants-client` chunks; `.size-limit.json` "connect"),
never in the shell nor in the dialog hosts' chunk that every session preloads. Four small things cannot be lazy:

- **The route's parse** (`router.svelte.ts`): every start reads its path, and `/app/connect/<uuid>` is a route.
- **The remembered request** (`app/connect-intent.ts`): the auth screens keep no return-to (sign-up pushes
  `/app/signup`, an OAuth sign-in comes back to `/app`), so `App` writes the request to the tab's sessionStorage when
  the status becomes signed out, before the auth chunk pushes a path, and `Shell` takes it at its start, before the
  welcome tour's rule first runs.
- **The host's loader** in `Shell`: a `$state`, an `$effect` with its `import()` (and the preload list of the chunk's
  files) and the markup that renders it on the route.

Measured with `size-limit` after `pnpm build` ("app shell", gz):

| Step | App shell |
|---|---|
| `feat/ai-assistants` before the route (`e5ec2aa9`) | 200.91 KB |
| the route's parse and print (`Route` `connect`, `parseRoute`, `routePath`, `same`) | 201.00 KB (+0.09) |
| `App` remembers the request (with the intent's write) | 201.07 KB (+0.08) |
| `Shell` takes it and navigates (with the intent's read) | 201.16 KB (+0.09) |
| the host's lazy loader, its failure notice of its own | 201.33 KB (+0.17) |
| the dialogs' failure notice shared with `ensureHosts` (`cantOpen`) | 201.28 KB (−0.05) |
| the shared marks' chunk named `assistants-words` | 201.30 KB |
| **Final** (a remembered request read as the route's path reads it, `parseRoute`) | **201.33 KB (+0.42)** |

Tried and dropped: an `{#await import(…)}` block in the markup instead of the `$state` and `$effect` (+0.09 KB more);
the marks and words in the client's chunk, one preload entry fewer (no gain beyond the ±0.08 KB that the hashed chunk
names move a build). The remaining bytes are the feature's floor.

## Decision

1. **The app shell budget is 201.5 KB gz** (`web/.size-limit.json` "app shell"): the final 201.33 KB plus the ±0.08 KB
   jitter of the chunk names, rounded up to the next 0.25 KB.
2. **New lazy budget:** `connect` (the consent chunk with its sheet, the marks' and the client's chunks) 4.5 KB
   (4.07 KB).
3. **The lazy-chunk discipline stays:** the consent page and its host never enter the shell (`scripts/check-entry.mjs`
   `assistantsSources`, `connectSources`).

## Consequences

- About 0.2 KB of shell headroom on the branch. The merge with `main` (206 KB, ADR 0070 there) measures the merged shell
  and sets one limit with one ADR.
