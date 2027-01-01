# ADR 0111 — One server, two sites: a handler tree for each, chosen by the host

- **Status:** Accepted (owner approved the two sites 2027-01-01). Amended by [ADR 0113](0113-two-tills.md): each site has its own till.
- **Context:** [Spec](../specs/2027-01-01-two-levels-two-sites-design.md) §2 and §3. The server knew one address,
  `TP_PUBLIC_ORIGIN`, in about twenty places, each a check of who calls or a link somebody follows.

## Decision

1. **Two sites in code, not a table of tenants.** Their differences are a typed value (`platform/site`); the configuration
   gives only the second address and its sender (`TP_CHILL_ORIGIN`, `TP_CHILL_MAIL_FROM`). `TP_PUBLIC_ORIGIN` alone is
   enough, and then nothing changes.
2. **One handler tree per site**, each built with its own constant address. The alternative, a site in the request's
   context read in every check, leaves one forgotten check as a hole; here a package cannot see another site's address.
   The stores, the engine, the hub and the rate limits are shared.
3. **`Host` chooses a tree and nothing else.** An unknown one gets `421`. Forwarded headers are not read.
4. **The sites do not trust each other:** each is a foreign origin to the other, with its own host-only session.
5. **The app is one and the same on both sites: the life pages are on for everybody** (owner, 2027-01-01, in place of "off on
   todopia"). `user_settings.life_pages` has three states: on, off, and never chosen, which reads as on without writing to any
   account. Who wants the calendar alone hides the side menu in Settings.
6. **Pay first** keeps the purchase apart from the account until the address is proved by a code.

## Consequences

- A new address-dependent feature takes its address from its dependencies, as all do, and is right on both sites.
- The second site has no Google, GitHub or LinkedIn sign-in yet: their consent screens carry one name.
- Connecting Google Calendar or Microsoft To Do on the second site needs its callback address registered there.
- The installed apps are two apps to a browser: each origin has its own storage.
