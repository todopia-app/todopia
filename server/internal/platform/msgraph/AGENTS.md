# platform/msgraph

- **What:** what a person allows at Microsoft (spec `docs/specs/2026-12-20-microsoft-todo-import-design.md` §2, §6): `Client{HTTP, ClientID, ClientSecret, AuthBase, GraphBase, Sleep}` (by pointer; empty bases are Microsoft's own, `/common` and Graph v1.0). `AuthURL(state, verifier, redirect, scopes...)` is the consent page (PKCE S256, `prompt=select_account`); `Exchange(ctx, code, verifier, redirect)` → `Token{Access, Scopes}` with `Allows(scope)`; `Get(ctx, token, target, prefer...)` one read: a path under the Graph base or an `@odata.nextLink`.
- **Layer:** 1 (platform). **May import:** the standard library and `golang.org/x/oauth2`.
- **Used by:** `imports/pull`. It knows nothing of To Do: the permissions, the return address, the state and where a token lives are the caller's. **The seam:** a refresh token (`offline_access`) and an ID token are not read, since the import keeps nothing; a connection that lasts would add both to `Token` and a refresh beside `Exchange`.
- **Invariants:**
  - A token goes to the Graph base's scheme and host only, also when an answer names another address.
  - No error or log carries a token, a code, an address, Microsoft's message or anything read: a status and Microsoft's short code, cleaned to letters, digits, `_` and `.`.
  - A 429, a 5xx and a broken connection are tried again, 6 times in all, after `Retry-After` (a minute at most) or 1, 2, 4… seconds; 401, 403, 404 and other 4xx are not.
  - Branch on OAuth's `error`, never on `AADSTS` numbers (Microsoft may change them). `invalid_grant` is `ErrExpired`, the person's; `invalid_client` (our secret is wrong or expired) is `ErrUnavailable`, ours.
- **Non-obvious:** Outlook's limit is 4 requests at a time for an app and a mailbox: read one at a time. A granted scope may come back with or without the resource's address. Redirect URIs take no query; for `http://localhost` Microsoft ignores the port, and `127.0.0.1` can be registered only through the manifest.
- **`msgraphtest`** (tests only): a stand-in Microsoft: `SignIn(t, authURL)` opens the consent page as a browser and returns the query that comes back; `AuthError`, `Scope`; lists, `/lists/delta` (`ChangedLists`) and tasks in pages of `PageSize`; `Broken` tasks (a 200 that stops in the middle); `Hold`; `Fail(suffix, status, code, retryAfter, n)`; `Token`, `Revoke`, `Requests`, `Prefer`.
