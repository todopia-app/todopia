# ADR 0086 — The app shell's budget for more calendar providers

- **Status:** Accepted (the approved [more calendars spec](../specs/2026-12-20-more-calendars-design.md) §6 provides for a
  raise with its measured cost). Amends [ADR 0083](0083-budgets-landing-redesign.md) (the app shell, 209.25 KB) and §12.1 of
  the [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** [ADR 0084](0084-more-calendar-providers.md) adds Outlook, iCloud and calendar links to the app.

## Context

The forms, their texts, the server calls and the names of the services are lazy chunks. What has to be in the shell are
the commands (every user action is one, invariant 2): three new ones, `calendars.connect` with a variant per service, and
the note that tells the Calendars window which form to open on.

Measured with `size-limit` after `pnpm build` (gz): 209.43 KB, about 0.66 KB of it these commands (`main`'s lazy menu chunk
gave some room back).

## Decision

The limit is the measured size rounded up to the next 0.25 KB: **the app shell 209.5 KB** gz.

## Consequences

- About 0.07 KB of headroom: the next feature in the shell needs a cut or its own ADR.
- The other budgets are unchanged and pass.
