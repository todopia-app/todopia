# ADR 0041 — The project is todopia

- **Status:** Accepted (owner 2026-11-23: "a new domain todopia.app; rename absolutely everything from dopeplanner to
  todopia", the abbreviation included).
- **Context:** branch `chore/rename-todopia`; the private GitHub repository is already named `todopia`.

## Decision

1. **The name is todopia, the domain todopia.app.** Every tracked file and path says so: the Go module
   (`todopia/server`), the Protobuf package (`todopia.sync.v1`, `proto/todopia/…`, the generated `pb/todopia/…`), the
   systemd units (`todopia-*.service` / `.timer`), the dev database, role and bucket, the IndexedDB database, the
   launchd agent (`com.todopia.check-daily`), the docs — the history in `docs/` included, so a search finds one name.
2. **The abbreviation is tp.** `DP_*` environment variables are `TP_*`, the `X-DP-Protocol` header `X-TP-Protocol`,
   `localStorage` keys `tp.*`, cookies `tp_session` / `tp_oauth_*`, CSS names `tp-*`, `pg_notify('tp_reminders')`,
   the test databases `tp_test_*`, the S3 stand-in's identity `tpdev` / `tpdev-secret`.
3. **One repeatable script**, `scripts/rename-to-todopia.sh`, made the change. A branch cut before the rename runs it,
   commits, then merges `main`: both sides carry the same rewrite, so only the lines the branch itself changed conflict.
   The script goes once no such branch is left.

## Consequences

- **Not a wire break in bytes, a break for `buf breaking` once.** Protobuf's binary encoding carries field numbers, not
  the package name, and nothing in the schema uses `Any`; but `buf breaking` against `main` reports the package and the
  files as deleted. That is expected on this branch only: once merged, `main` is the baseline. Invariant 9 (fields are
  never reused, renumbered or retyped) is untouched.
- **Every device starts over locally.** The renamed IndexedDB database, `localStorage` keys and session cookie mean a
  browser signs in again and bootstraps from the server; nothing is lost on the server. Uploads still queued in the old
  IndexedDB database are not carried over (development only: there is no production yet).
- **Local environments are renamed by hand once:** `server/.env.local` (`DP_` → `TP_`), the dev Postgres (a `todopia`
  role and a `todopia` database copied from `dopeplanner`, so a branch on the old name keeps working), the S3
  stand-in restarted to read the new identity, the daily check reinstalled under its new label. `docs/HANDOFF.md` §6
  lists the commands.
- **Not renamed here:** the checkout folder (`dopeplanner`) and the worktrees beside it — the owner renames
  them; the docker compose project follows the folder's name, so renaming the folder starts with empty compose volumes
  unless `COMPOSE_PROJECT_NAME=dopeplanner` is kept or the data is copied.

## Amendment — the name under the app icon (owner 2026-12-02)

The brand is written todopia everywhere it is drawn (the logo, the site, the Play listing, text inside the apps), but
the name the system shows under the icon is **Todopia**: Android's `app_name`, iOS's `CFBundleDisplayName` of the app
and of the widget extension. Among the other apps' capitalised names a lowercase label reads as a typo (the Airbnb and
Facebook pattern: a lowercase logo, a capitalised home-screen name).
