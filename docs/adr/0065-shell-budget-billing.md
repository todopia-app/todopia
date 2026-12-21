# ADR 0065 — App shell 199 KB gz and dialog hosts 3 KB gz (billing)

- **Status:** Accepted (the controller's ruling for billing plan Task 11, 2026-12-04; the owner may overrule it; the
  limits in `web/.size-limit.json`). Amends [ADR 0063](0063-budgets-task-links.md) (`app shell`: 195.5 KB) and the
  lazy `dialog hosts` budget (2.75 KB).
- **Context:** billing ([spec](../specs/2026-12-04-billing-design.md), [ADR 0064](0064-access-and-billing.md)): the
  14-day trial, the read-only expired account, Paddle checkout. Billing plan Tasks 9–11 (web).

## Context

Billing needs three things on the first frame of every signed-in start, whatever the plan:

1. **The entitlement in the store and the held outbox** (`lib/sync`, Task 9): `PAYMENT_REQUIRED` is held, never rolled
   back, and resent when access returns. It is the sync engine; it cannot load late.
2. **The access signal** (`lib/sync/access.ts`, `model/access.svelte.ts`, Task 9): `canEdit`, re-evaluated by a timer
   at the trial's last second.
3. **The runner's refusal** (`commands/runner.svelte.ts`, Task 10): one check before every command, the held UI ports
   of a refused step, the `input` flag, the `billing.*` / `data.export` definitions (ids, titles, keywords: `⌘K`
   finds them before anything loads), and the read-only entry points (the editors, the calendar's press, drafts).

Everything else is lazy, and the shell carries only its loaders:

| Chunk | What | Loaded when |
|---|---|---|
| `billing-bar` (2.43 KB) | the trial chip, the expired banner, the paywall's host, their words (`plan-text.ts`) | the account's access says billing is on |
| `billing` + `billing-api` (5.6 KB) | the paywall with the rules that position Paddle's overlay under our CSP (the only caller of `openCheckout`), Settings → Plan, the billing client, Paddle.js's loader | the paywall opens or Settings → Plan shows |
| `billing-step` (4.47 KB) | the export (`buildExport`, protobuf → JSON) and the portal step | `data.export` / `billing.manage` run |
| `messages` (unchanged) | the `PAYMENT_REQUIRED` reject text | already lazy |

Self-host (billing off, `UNLIMITED`) and the demo fetch none of the billing chunks. What Task 11 tried before raising:

- The bar (chip, banner) and the paywall overlay's loader and host moved out of `Shell` into the `billing-bar` chunk;
  the landing's `?plan=` parser too (the shell keeps the raw string until the bar has loaded).
- Settings → Plan's loader lives in the hosts chunk (`app/plan-chunk.ts`), not the shell: one dynamic import (and one
  preload-map entry) for billing in the shell instead of two.
- The paywall's copy, the held line, the export and the Paddle code are in lazy chunks; the reject text was already.
- Left in the shell after trying: the three mount points (`{#if}` + props: ~0.18 KB gz), the access derived and the bar's
  loader, the `openPaywall` port, `oauthStartUrl`'s `plan`, the `Plan` section's nav entry and `⌘K` words.

Measured with `size-limit` after `pnpm build`:

| Step | App shell |
|---|---|
| Before billing (ADR 0063) | 195.20 KB |
| After Tasks 9–10 (the entitlement, held outbox, access signal, runner refusal, read-only entry points) | 197.72 KB (+2.52 KB) |
| Task 11 as first written (chip, banner and paywall loader in `Shell`) | 198.73 KB (+1.01 KB) |
| Task 11 after the cuts above | 198.58 KB (+0.86 KB; 3.08 KB over 195.5 KB) |
| Task 11 fix round 1 (the paywall remounts on every open; the tour waits for a `?plan=` mount) | 198.63 KB |
| Task 16 (a notice when the bar's chunk cannot load for the paywall) | 198.64 KB |
| `main` merged in (funnel analytics' lazy tracker, 2026-12-05) | 198.71 KB |
| Final review fixes (`runSaved`; the status counts only sendable entries while held) | **198.77 KB** |

The `dialog hosts` chunk (`app/hosts.ts`, lazy, preloaded at idle) grows by Settings → Plan's snippet (the `{#await}`
of the billing chunk with its loading and failure lines): 2.84 KB, 0.09 KB over its 2.75 KB.

## Decision

1. **The app shell budget is 199 KB gz** (`web/.size-limit.json` "app shell"), enforced by `make check` as before.
2. **The lazy `dialog hosts` budget is 3 KB gz.**
3. **New lazy budgets:** `billing` (the paywall, Settings → Plan, the billing client) 6 KB, `billing export` (the
   export step) 5 KB, `billing bar` (chip, banner, the paywall's host) 2.5 KB. The rules that position Paddle's overlay
   live in the paywall's sheet (the `billing` chunk), not the bar's: a trial account's every start does not fetch them.
4. **The lazy-chunk discipline stays** (ADRs 0019 to 0063): billing UI never enters the shell; a new billing screen is
   a lazy chunk behind `access.current.billing`.

## Consequences

- About 0.36 KB of shell headroom.
- A trial account fetches `billing-bar` (2.43 KB) once per start; a paid or self-host account with billing off fetches
  nothing more. The paywall's chunks load on its first open (no idle preload: a rare, deliberate action that starts
  with a server call of its own).

## Amendment 2026-12-05 — billing UI polish

[The billing UI polish](../specs/2026-12-05-billing-ui-polish.md) (the owner's feedback after the first live purchase)
makes Settings → Plan a subscription page (cancel, resume, the switch with its confirm), redesigns the paywall (two
cards, a Yearly / Monthly switch, the perks as a checklist, a welcome with the theme's completion moment) and moves
Paddle's checkout inline into our own dialog (an order summary from Paddle's events beside its form). All of it is in
the lazy `billing` chunk; the shell gets only the account menu's plan row passthrough (`CommandMenu`'s `label` /
`hint` / `pill`, `Menu`'s pill style, `AccountMenu`'s entry, `Shell`'s prop), `billing.manage`'s new tab and the
nested dialog's Tab fix.

Measured with `size-limit` after `pnpm build`:

| Chunk | Before | After | Budget |
|---|---|---|---|
| `app shell` | 198.75 KB | 198.97 KB | 199 KB (unchanged) |
| `billing` (paywall, checkout view, Settings → Plan, the client, Paddle.js's loader) | 5.80 KB | 10.53 KB | **11 KB** (was 6 KB) |
| `billing bar` (the account menu's words moved in, `planLine` moved out) | 2.42 KB | 2.34 KB | 2.5 KB (unchanged) |
| `billing export` | 4.48 KB | 4.52 KB | 5 KB (unchanged) |

Fix round (the review): the checkout view moved to its own chunk, `billing-checkout`, loaded beside Paddle.js when a
checkout opens; the scheduled-cancel resume, the switch's confirm in the paywall, the checkout's retry, scrim and
keyboard work and `Dialog`'s `scrimCloses` / `focus-trap`'s `iframe`:

| Chunk | After the fix round | Budget |
|---|---|---|
| `app shell` | 198.97 KB | 199 KB (unchanged) |
| `billing` | 9.20 KB | **9.5 KB** |
| `billing checkout` (new: `CheckoutView` and its frame rules) | 2.77 KB | **3 KB** |
| `billing bar` | 2.36 KB | 2.5 KB (unchanged) |

**Decision:** the lazy `billing` budget is 9.5 KB gz (11 KB before the fix round) and `billing checkout` 3 KB. It loads only when the paywall opens or Settings → Plan shows,
never at start (`billing-checkout` when a checkout opens); a trial account's start still fetches only `billing-bar`.
The shell keeps about 0.03 KB of headroom:
the next shell feature needs a cut or its own ADR.

## Amended 2026-12-21 (pay once, ADR 0088)

The paywall became one choice and one button with the landing's live 3D mascot (its engine stays in `mascot-core`,
loaded when the paywall opens), the card layout kept for a renewing subscriber and a Lifetime account, and the trial
chip reads "Keep Pro · Nd":

| Chunk | Measured | Budget |
|---|---|---|
| `billing` | 12.34 KB | **12.5 KB** (owner, 2026-12-21) |
| `billing bar` | 2.53 KB | **2.6 KB** |

Both stay lazy: a trial account's start still fetches only `billing-bar`, and the paywall's chunk only when it opens.
