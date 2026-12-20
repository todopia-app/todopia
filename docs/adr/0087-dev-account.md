# ADR 0087 — One dev account, and one session, on every dev stand

- **Status:** Accepted (owner, 2026-12-20).
- **Context:** many branches run at once, each a dev stand on its own localhost port with its own database. Every stand
  needed an account of its own, and signing in on one signed the person out of the others: browsers share cookies
  between the ports of a host, and a `tp_session` token is known only to the database that minted it.

## Decision

1. **Three variables, all or none:** `TP_DEV_ACCOUNT_EMAIL`, `TP_DEV_ACCOUNT_PASSWORD`, `TP_DEV_ACCOUNT_TOKEN`. Empty
   means unset. The repository holds their names only; the values live in the gitignored `server/.env.local`.
2. **At start the server makes sure of the account** (`cmd/server/dev_account.go`): created as a sign-up creates it, or
   given its configured password back; with billing on, a comp Lifetime. An account this start created also gets the
   welcome tour skipped and an example plan around today, as system mutations through the sync engine, so `sync_id` and
   the change log hold. An account that exists is never seeded.
3. **One session, the same token in every database** (`session.Store.Share`): only its hash is stored, as for any; each
   start renews it and deletes the account's other sessions, so a replaced token stops working. Every sign-in of the
   account returns it.
4. **Signing out keeps the row.** It clears the browser's cookie, which every port shares, so the browser is signed out
   of all stands, and one sign-in on any stand brings them all back. "Sign out everywhere" does delete it on its
   stand, until the next sign-in there or the server's next start.
5. **It cannot exist on a real install.** `config.Load` refuses any of the variables, so the server and every worker
   command that reads the configuration refuse to run, when `TP_ENV=prod` or when `TP_PUBLIC_ORIGIN` is not on
   `localhost`, `127.0.0.1`, `[::1]` or `*.localhost`. A release runs `worker migrate` with the host's settings before
   it switches, so it stops there with the old version still up; the self-host pins `TP_ENV=prod` and passes a fixed
   list of variables. A test fails if anything under `deploy/` or `selfhost/`, the `Dockerfile` or `scripts/deploy.sh`
   names them.
6. **The secrets are strong:** the token is 32 bytes in base64url (a short, malformed or patterned one is refused), the
   password at least 16 characters. Errors, logs and the formatted config never show them.

## Consequences

- A stand that listens on the LAN for a phone (`TP_HTTP_ADDR=0.0.0.0:…`, a loopback public origin) keeps the account:
  its credentials are as hard to guess as any account's, and sign-in attempts are limited as always. What is new is
  that a token read off the plain-HTTP network opens every stand reachable there, not one: use a LAN stand on a network
  you trust, and replace the token (then restart the stands) if it leaks.
- A stand whose public origin is a LAN name (`http://mac.local:…`) must set the three variables empty.
- Unsetting the variables leaves the account and its session in that database as ordinary ones, until the session expires.
- A start that fails between creating the account and writing the example plan leaves the account without it.
