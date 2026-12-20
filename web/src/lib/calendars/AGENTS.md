# calendars/

**What it is:** The browser side of external calendars' server calls (spec `docs/specs/2026-11-27-external-calendars-design.md` §6.6, ADR 0045): `createCalendarsClient({fetch?, origin?})` → `{refresh(ws, account), disconnect(ws, account), link(ws, url, account?), icloud(ws, email, password)}`, each answering `ok` / `rate_limited` / `not_found` / `failed` (offline too), `link` and `icloud` also the server's refusal (`LinkOutcome`; ADR 0084). Its one user is the lazy `commands/calendars-step.ts`. The switches are mutations through the sync engine, connect a full-page navigation: neither is here.
**Layer:** calendars/ — rank 2 in `scripts/layers.mjs` (`LAYERS`), beside `sync`, `auth`, `ui`, `push`, `blob` and `imports`.
**May import:** core (nothing today).
**Must not import:** sync, auth, ui, push, blob, imports, model, commands, widgets, features, app, `src/sw/` (rank-2 layers never import each other).
**Invariants:**
- Never throws and never touches the store: the devices see a Refresh's or a Disconnect's effect through sync.
- `credentials: "same-origin"`; the workspace in the query (`?ws=`), the account id in the path, both encoded.
- Never in the shell: only the lazy calendars step imports it.
