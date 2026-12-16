# ADR 0073 — The app shell budget is 206.5 KB gz (the AI assistants on top of goals)

- **Status:** Proposed (AI assistants, Task 17, measured again at the merge with `main` in Task 21; for the owner's yes
  at the merge). Amends [ADR 0070](0070-shell-budget-goals.md) (the shell's 206 KB, goals),
  [ADR 0065](0065-shell-budget-billing.md) (the dialog hosts' 3 KB) and §12.1 of the
  [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** the AI assistants ([spec](../specs/2026-12-13-ai-assistants-design.md)), above all the consent page
  (§1.2): `/oauth/authorize` sends the browser to `/app/connect/<request>`, and a person who is signed out signs in or
  signs up there first and must come back to it (Review Focus 1). The branch alone asked for 201.5 KB over `main`'s
  201 KB; `main` meanwhile took goals to 206 KB (ADR 0070), so the limit is set on the merged tree.

## Context

Settings → AI assistants, its commands' run bodies and the consent page are lazy chunks (`.size-limit.json` "settings
assistants" and "connect": `consent` is `app/ConnectHost.svelte` with `features/assistants/ConsentPage.svelte`, its
sheet and the shared `assistants-words` and `assistants-client` chunks), never in the shell nor in the dialog hosts'
chunk that every session preloads. What cannot be lazy:

- **The commands' registry entries** (`assistants.open`, `assistants.disconnect`, `assistants.undo`: ids, titles,
  keywords, as every command's, so `⌘K` finds them before anything loads) and the settings section's name.
- **The route's parse** (`router.svelte.ts`): every start reads its path, and `/app/connect/<uuid>` is a route.
- **The remembered request** (`app/connect-intent.ts`): the auth screens keep no return-to (sign-up pushes
  `/app/signup`, an OAuth sign-in comes back to `/app`), so `App` writes the request to the tab's sessionStorage when
  the status becomes signed out, before the auth chunk pushes a path, and `Shell` takes it at its start, before the
  welcome tour's rule first runs.
- **The host's loader** in `Shell`: a `$state`, an `$effect` with its `import()` (and the preload list of the chunk's
  files) and the markup that renders it on the route.

Measured with `size-limit` after `pnpm build` ("app shell", gz), on the branch:

| Step | App shell |
|---|---|
| Branch point (`main` at `b5892583`) | 200.65 KB |
| `feat/ai-assistants` before the route (`e5ec2aa9`: the commands' entries, the section's name) | 200.91 KB (+0.26) |
| the route's parse and print (`Route` `connect`, `parseRoute`, `routePath`, `same`) | 201.00 KB (+0.09) |
| `App` remembers the request (with the intent's write) | 201.07 KB (+0.08) |
| `Shell` takes it and navigates (with the intent's read) | 201.16 KB (+0.09) |
| the host's lazy loader, its failure notice of its own | 201.33 KB (+0.17) |
| the dialogs' failure notice shared with `ensureHosts` (`cantOpen`) | 201.28 KB (−0.05) |
| the shared marks' chunk named `assistants-words` | 201.30 KB |
| **Branch final** (a remembered request read as the route's path reads it, `parseRoute`) | **201.33 KB (+0.68)** |

Tried and dropped: an `{#await import(…)}` block in the markup instead of the `$state` and `$effect` (+0.09 KB more);
the marks and words in the client's chunk, one preload entry fewer (no gain beyond the ±0.08 KB that the hashed chunk
names move a build). The remaining bytes are the feature's floor.

At the merge (Task 21), the same build:

| Tree | App shell | Dialog hosts |
|---|---|---|
| Branch point (`b5892583`) | 200.65 KB | 2.87 KB |
| `main` with goals (`f691b078`, limit 206 KB) | 205.63 KB | 2.84 KB |
| `feat/ai-assistants` before the merge (`fd7f13d4`) | 201.33 KB | 3.00 KB |
| **Merged** | **206.36 KB (+0.73 over `main`)** | **3.01 KB** |

The two features add up (+4.98 and +0.68 over the branch point; +0.73 merged, within the names' jitter), so the merged
shell is 0.36 KB over `main`'s 206 KB. The dialog hosts' chunk holds `SettingsHost`, which hands Settings → AI
assistants' lazy section to the settings screen (+0.13 KB on the branch, at its 3 KB limit), and goes 6 B over.

## Decision

1. **The app shell budget is 206.5 KB gz** (`web/.size-limit.json` "app shell", 206 KB before): the merged 206.36 KB
   plus the ±0.08 KB jitter of the chunk names, rounded up to the next 0.25 KB.
2. **Lazy budgets:** `connect` (the consent chunk with its sheet, the marks' and the client's chunks) 4.5 KB (4.08 KB; 5 KB since [ADR 0078](0078-connect-chunk-budget.md));
   `dialog hosts` 3 KB → 3.25 KB (3.01 KB merged).
3. **The lazy-chunk discipline stays:** the assistants' section, steps and consent page never enter the shell
   (`scripts/check-entry.mjs` `assistantsSources`, `connectSources`).

## Consequences

- About 0.14 KB of shell headroom on the merged tree; the next shell feature needs a cut or its own ADR.
- Without the owner's yes the branch cuts 0.36 KB from the shell before it merges.
