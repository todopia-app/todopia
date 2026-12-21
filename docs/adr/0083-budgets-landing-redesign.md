# ADR 0083 — Three web budgets for the landing redesign

- **Status:** Accepted (owner, 2026-12-20: "Поднять лимиты"). Amends
  [ADR 0082](0082-budgets-minimal-redesign.md) (the app shell, 208.75 KB) and §12.1 of the
  [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row), and raises the demo's and the
  goals chunk's limits in `web/.size-limit.json`.
- **Context:** the landing redesign ([spec](../specs/2026-12-17-landing-redesign-design.md)) and the app changes made
  with it turned the size check (`web-build`) red on three budgets.

## Context

- **App shell:** the changes the branch made in the app beside the landing: the theme pointer's size Off, the calendar's
  one-line date header, search keywords on the commands.
- **Demo:** `/app/demo` opens on a fuller workspace: three goals with their steps and history, and two connected calendar
  accounts. The landing's scenes are a separate chunk with a budget of its own ("demo scenes", 12 KB).
- **Goals:** the 3D mascot celebrates a milestone. The goals chunk holds the celebration; three.js and the figures stay
  in the mascot chunk.

Measured with `size-limit` after `pnpm build` (gz):

| Budget | Limit before | Landing redesign |
|---|---|---|
| app shell | 208.75 KB | 208.90 KB |
| demo | 6 KB | 6.93 KB |
| goals | 22.5 KB | 22.94 KB |

## Decision

Each limit is the measured size rounded up to the next 0.25 KB: **the app shell 209 KB**, **the demo 7 KB**, **goals
23 KB** gz.

## Consequences

- About 0.1 KB of shell headroom, 0.07 KB in the demo and 0.06 KB in goals: the next feature in any of them needs a cut
  or its own ADR.
- The demo and goals chunks stay lazy: neither is in the app shell.
- The other budgets are unchanged and pass.

## Amendment, 2026-12-20

The demo's picture of its mascot (`MascotSlot`'s `still`) takes the shell to 209.08 KB, and the redesigned
Settings → Import takes the import chunk to 8.33 KB. By the same rule: **the app shell 209.25 KB**, **import 8.5 KB**.

## Amended 2026-12-21

The landing's last redesign commits left two lazy chunks a little over (measured on `main` itself): `demo` **7.1 KB**
(7.01 KB) and `ai page` **1.2 KB** (1.11 KB). Raised with the owner's yes so `main` builds green again.
