# ADR 0003 — Identity: 6-digit email codes, no user_settings at sign-up, local-first sign-out

- **Status:** accepted 2026-11-13
- **Context:** [foundation design](../specs/2026-11-11-foundation-design.md) §5.1, §10.2;
  [M1b spec](../specs/2026-11-12-m1b-identity-design.md) §2, §3, §6.

## Decision 1 — email proof is a 6-digit code, not a link

Foundation §10.2 says email verification and password reset use an "emailed one-time link".
M1b uses a **6-digit code** entered in the same tab, for sign-up, reset and account deletion.
The account row is created only after the code is confirmed, so no unproven address ever has
a session.

- **Why:** no tab switching, no deep links (native apps reuse the same flow), and nothing
  sensitive in URLs or mail-client link scanners.
- **Cost:** a code is guessable where a link token is not. Mitigations: 5 wrong attempts burn a
  code, attempts are committed outside the caller's transaction, at most 3 burned codes per
  email and purpose per day on average (one ages out every 8 h), code emails limited to 1/min and 5/h per address, and the
  verify response never reveals whether an account exists.

## Decision 2 — first sign-in does not create `user_settings`

Foundation §10.2 says the first sign-in creates the personal workspace, its Inbox and
`user_settings`. M1b creates the workspace and Inbox only: `user_settings` is a synced entity
that no milestone has defined yet. It is created by the milestone that introduces it (with
defaults applied on the client until it exists).

## Decision 3 — sign-out tears down locally first

A sign-out stops the sync engine, deletes IndexedDB and clears the cached account **before**
the server answers, then waits for the API at most 5 s. A sign-in started meanwhile waits for
the pending sign-out, so its late response cannot delete the new session cookie. A sign-out
that never reached the server is remembered on the device and retried at the next start
(before any cached state is shown) and before the next sign-in. If the server stays
unreachable for that retry, the old server session can outlive the device's sign-out until it
expires.

- **Why:** local-first data must not stay on a shared device because the network stalled.
- **Cost:** for up to 5 s (or until the retry) the server session may outlive the local
  sign-out.
