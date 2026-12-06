# ADR 0058 — The app shell budget is 193.5 KB gz (onboarding)

- **Status:** Accepted (builder's call, onboarding spec §7 and §9: "a small shell budget raise by ADR"; the owner can
  revert; the limit in `web/.size-limit.json` is 193.5 KB). Amends [ADR 0057](0057-shell-budget-weather.md) (193 KB)
  and §12.1 of the [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** the [onboarding spec](../specs/2026-11-30-onboarding-design.md), `feature/onboarding`.

## Context

The welcome tour opens by itself once after a new account's first sign-in, so the shell must know, at the first
frame, whether the account has seen it, and must register the command that reopens it. Measured with `size-limit`
after `pnpm build`:

| Step | App shell |
|---|---|
| `main` (weather, ADR 0057) | 192.64 KB |
| `feature/onboarding` | **193.37 KB** (+0.73 KB; 0.37 KB over 193 KB) |

What is in the shell: the generated proto field (`UserSettings.onboarding_pending`), the preference and its builder
(`model/settings`), the two commands (`onboarding.open` with its keywords, the internal `onboarding.done`), the overlay
kind, the open rule (`app/tour-rule.ts`) and the effect and chunk seam in `Shell`.

What is not: the tour itself — the twelve cards' texts, the modal and its styles — is the lazy chunk `onboarding`
(3.4 KB gz), loaded only when the tour opens; the clips are files under `/landing/`, loaded one card at a time.

## Decision

1. **The app shell budget is 193.5 KB gz** (`web/.size-limit.json` "app shell"), enforced by `make check` as before.
2. **The lazy-chunk discipline stays** (ADRs 0019 to 0057, unchanged); `scripts/check-entry.mjs` keeps
   `features/onboarding` out of the entry chunk.

## Consequences

- About 0.13 KB of shell headroom: the next feature that touches the shell will need cuts or its own ADR.
