# api/mcpapi

- **What:** the HTTP surface of the AI assistants (spec `docs/specs/2026-12-13-ai-assistants-design.md` §3.1, §1.2,
  §2, ADR 0071): todopia as the OAuth 2.1 authorization server of its one protected resource, `{TP_PUBLIC_ORIGIN}/mcp`,
  the consent page's API, and the resource itself. `Register(mux, Deps{Grants, Origin, DB, Limits, Log, Now, Tools, Engine, Activation})`;
  `router.New` mounts it when `router.Deps.Assistants` is set (`cmd/server` always does, with the one `grant.Store` the
  account flows revoke through), and `/mcp` = `MCP(deps)` when `Deps.Tools` (`*mcp.Server`,
  `assistants/tools.NewServer`; `cmd/server` always sets it) is set, outside the session middleware. Routes:
  - `GET /.well-known/oauth-protected-resource` and `GET /.well-known/oauth-protected-resource/mcp` (RFC 9728: the
    root form and the path-inserted form of §3.1; clients try both): `resource` = `Origin + "/mcp"`,
    `authorization_servers` = `[Origin]`, `scopes_supported`, `bearer_methods_supported: ["header"]`.
  - `GET /.well-known/oauth-authorization-server` (RFC 8414): `issuer` = `Origin`, the three endpoints,
    `response_types_supported: ["code"]`, `grant_types_supported: ["authorization_code","refresh_token"]`,
    `code_challenge_methods_supported: ["S256"]`, `token_endpoint_auth_methods_supported: ["none"]` (every client is
    public), `client_id_metadata_document_supported: true`, `authorization_response_iss_parameter_supported: true`.
    Both documents are encoded once at `Register`.
  - `GET /oauth/authorize`: see the invariants. Success is `302` to `/app/connect/<request>` (the SPA's consent route).
  - `POST /oauth/token` (form-encoded): `authorization_code` (`client_id`, `code`, `code_verifier`, `redirect_uri`) →
    `grant.Exchange`; `refresh_token` (`client_id`, `refresh_token`) → `grant.Refresh`. Answers RFC 6749 §5.1
    `{"access_token","token_type":"Bearer","expires_in":3600,"refresh_token","scope":"tasks:read tasks:write"}`.
  - `POST /oauth/register` (RFC 7591, JSON `client_name`, `redirect_uris`, `logo_uri`; anything else ignored) →
    `grant.Register` → `201` with `client_id`, `client_id_issued_at` (`Deps.Now`), the stored metadata,
    `token_endpoint_auth_method: "none"`, our grant and response types, whatever the client asked.
  - `GET /api/assistants/requests/{id}` → `{"client":{"name","host","known","native","selfDeclared"},"scopes":[…],
    "sees":{"money","journal","shared"}}`: how the page's two checkboxes begin (`seesOf`, ADR 0103): both true for an account without a
    connected assistant; else the account's settings as they are, `shared` true.
  - `POST /api/assistants/requests/{id}` body `{"allow":bool,"write":bool,"sees":{"money":bool,"journal":bool},"zone":"Europe/Chisinau"}` →
    `{"redirect":"<redirect_uri>?code=tpc_…&iss=…&state=…"}` (Allow) or `…?error=access_denied&iss=…&state=…` (Cancel);
    the SPA sends the browser there.
    An Allow with `sees` writes the two settings and the code in one transaction (`approve`: `Engine.ApplyFn` around
    `grant.ApproveIn`, as the person; their devices hear of it); without `sees` (a page loaded before it had the two) it leaves them.
    Cancel, a refusal and the token endpoint never touch them (`sees_integration_test.go`).
  - **Settings → AI assistants** (`settings.go`; `session.Require`, `no-store`, the exact `Origin` on writes as the consent
    POST): `GET /api/assistants/grants` → `[{"id","name","known","native","write","createdAt","lastUsedAt"}]` (newest
    first; `native` = `!Grant.Hosted`; `name` and `known` are what the consent page showed, stored on the grant at approval
    (`Approval.Known`, ruling R41: never re-derived from the client's registered redirects); an action's `known` is the one
    stored with it, as the name is (R42: `Caller.Known` → `Meta.Known` → `assistant_action.known`, so it outlives
    Disconnect); `DELETE /api/assistants/grants/{id}` → `204` (`Grants.Revoke`; unknown or
    another account's → `404 not_found`); `GET /api/assistants/actions?cursor=` → `{"actions":[{"id","client","known",
    "tool","summary","titles","createdAt","undone"}],"next"}`, 20 a page, the last 30 days (`actions.Page`), `next` an
    opaque base64url cursor of the last entry's `(created_at µs, id)` (`""` at the end), a malformed one `400
    bad_cursor`; `POST /api/assistants/actions/{id}/undo` → `{"undone","kept","keptTitles","keptKind":"task|list|tag|"}`
    (`actions.Undo` with `Only{}` and `Deps.Engine`; mounted only when it is set) or `404 not_found`, `409
    already_undone`, `410 too_old`, `402 payment_required` (billingapi's body), `409 refused` with `"reasons":[{"title",
    "reason"}]` in plain words by reject code (the engine's message names ids: logged), `409 too_large`. Limit
    `assistants.undo`: 30 a minute per account (an undo is an engine push; a person clicks one at a time).
    `Deps.Activation` (`AssistantConnected(ctx, user)`, the funnel) is called after each successful
    `authorization_code` exchange (never a refresh); its failure is a Warn, the exchange still succeeds, and the
    funnel records the goal once per account (`app_user.assistant_connected_at`).
  - `/mcp` (`mcp.go`, every method): the tools (`assistants/tools`) over the go-sdk's streamable HTTP transport,
    `Stateless` and `JSONResponse` (a `POST` per message answered `application/json`; `GET` and `DELETE` are `405`
    with `Allow: POST`), behind `auth.RequireBearerToken` (see the invariants).
- **Layer:** 6 (api).
- **May import:** `identity/grant`, `identity/secret` (`DecodeChallenge`), `identity/session`, `api/authapi`
  (`ClientIP`, `LimitKey`), `sync/engine` (`Build`), `assistants/tools` (`Caller`, `CallerKey`), `assistants/actions` (Settings' list and undo), `planner` (`LoadZone`), `platform/pb` (reject codes, entity kinds), `platform/db/q`
  (`GetPersonalWorkspaceForUser`), `platform/ratelimit`, the go-sdk's `mcp` and `auth`. Tests also import `api/router`,
  `sync/engine`, `sync/entity` (a personal workspace) and `platform/db/*`.
- **Must not import:** nothing imports it except `api/router` and `cmd/server`. No SQL or OAuth rules of its own
  beyond the request checks: the grant store owns codes, tokens, expiry, redirect matching and the known assistants.
- **Invariants:**
  - **Authorize order (spec §3.1):** the per-address limit first (`assistants.authorize`, 30 a minute per
    address — see Rate limits: an unknown `https` client id costs an outbound fetch; over it → `429` page with `Retry-After`,
    no fetch), then `client_id` and `redirect_uri` (each exactly once) → `grant.Client` (an unknown, malformed or
    unfetchable client is `ErrNotFound`: its reason — which may name the URL and the address dialed — is logged at Warn,
    never shown) → `grant.MatchRedirect`. Until the redirect is verified nothing is ever sent to it: a missing,
    repeated or unknown client or redirect answers `400` with the plain page "This sign-in link is not valid. Start
    again from your assistant." (no `Location`; a client id or a redirect that is not text Postgres stores — invalid UTF-8, a NUL: `storable`; a loopback path's raw byte can match a registered escape — too, so bad input is never a `500`; a read failure is a `500` page). After it, every refusal is a `302` to
    the redirect with `error`, `error_description`, `state` (when given) and `iss` = `Origin` (RFC 9207): a repeated
    parameter, a missing `response_type`, `code_challenge_method` other than `S256`, a `code_challenge` that
    `secret.DecodeChallenge` refuses, a `state` over 2048 bytes or not `storable` (sent back without it) → `invalid_request`;
    `response_type` other than `code` → `unsupported_response_type`; a `resource` other than `Origin + "/mcp"` (or more
    than one) → `invalid_target` (none is that resource: RFC 8707 §2's default); a scope other than `tasks:read` /
    `tasks:write` → `invalid_scope`, except `offline_access`, accepted and ignored (a client's ask for a refresh token, which every grant has; never stored, not in `scopes_supported`) (no task scope asks for both: the consent switch decides `tasks:write`); a failing
    `CreateRequest` → `server_error`. The pending request stores the client id, the redirect as sent (a loopback port
    included: the token request must repeat it), the state, the resource and the decoded challenge.
  - **The pages** (authorize only) are plain semantic HTML, no style, no script, no inline anything (Caddy's CSP), no
    text from the request, in plain words without "OAuth", "token", "server" (Global Constraints' copy rule).
  - **Token:** `Content-Type` must be `application/x-www-form-urlencoded`; the parameters are read from the body only
    (`PostForm`; a query is ignored), 32 KB at most; any repeated parameter, a missing one or a missing `grant_type` →
    `invalid_request`, checked **before** the code or the refresh token is touched (so a malformed request never spends
    a code); a `resource`, when given, must be `Origin + "/mcp"` (`invalid_target`); another grant type →
    `unsupported_grant_type`; `grant.ErrInvalidGrant` and `grant.ErrExpired` → `400 invalid_grant` (the store already
    committed the spent code or the revoked grant); anything else → logged, `500 server_error`. Errors are RFC 6749 §5.2
    JSON `{"error","error_description"?}`; every answer carries `Pragma: no-cache` too. Limit `assistants.token`: see Rate limits.
  - **Register:** 64 KB at most; a body that is not a JSON object of the expected types → `invalid_client_metadata`;
    `grant.ErrInvalidRedirectURI` → `invalid_redirect_uri`, `grant.ErrInvalidMetadata` → `invalid_client_metadata`,
    each with the store's reason as `error_description` (it names only the client's own input). Limit
    `assistants.register`: see Rate limits.
  - **Consent API:** `session.Require` (`401`), and for the POST the exact `Origin == Deps.Origin` check
    (`403 forbidden_origin`, a missing Origin too: no bearer exemption, only the web app's consent page answers). An id
    that is not a UUID, an unknown or answered request → `404 not_found`; an expired one → `404 not_found` on GET,
    `410 expired` on POST (Allow and Cancel: the page says "This request has expired. Start again from your
    assistant."). A body that is not JSON or has no `allow` → `400 bad_request` (nothing answered). Allow reads the
    request and its client again (the name is the client view's `name`), the person's personal workspace
    (`GetPersonalWorkspaceForUser`), keeps `zone` only when `planner.LoadZone` loads it (as `user_settings.timezone`
    is validated; else `""`), and calls `grant.Approve` with `Hosted = !grant.IsNative(redirect)` (never from client
    metadata); Cancel calls `grant.Deny`. A failure → logged, `500 connect_failed`.
  - **The client view:** `name` is the known assistant's (`grant.KnownOf`) else the client's own — and when that own
    name claims a known assistant's (`grant.ClaimsKnownName`: compared by skeleton — NFKC, marks and invisible characters dropped, case-folded, look-alike letters mapped), "an app calling itself
    “{name}”" (ruling R52: a fork never passes for the assistant; the name Allow stores on the grant, so Settings agrees
    with the page); `host` is the
    redirect's host, lowercased, with a non-default port, `""` when `native`; `known` is the `KnownOf` key, omitted
    when none matched (the page then shows its caution line); `native` = `grant.IsNative(redirect)` ("an app on this
    computer"); `selfDeclared` = a dynamically registered client (`KindDCR`) that no known assistant matched.
  - **The code's redirect** appends `code` / `error`, `iss` and `state` to the redirect exactly as registered
    (`withQuery`: its own query kept, never re-encoded).
  - **Rate limits (R15),** per address = `authapi.LimitKey(authapi.ClientIP(r))` (`addressCheck`: an IPv4 address,
    an IPv6 address by its `/64`, as `authapi`'s own limits; per-address IPv6 buckets would give one subscriber
    unlimited requests and grow the limiter without bound). `Deps.Limits == nil` disables them. Over a limit:
    `429` with `Retry-After` in whole seconds (at least 1), `{"error":"rate_limited"}` (the authorize page for
    authorize).
    - `assistants.authorize` 30 a minute (browsers, spread out); every request spends, before the client is read.
    - `assistants.register` 60 a minute; every registration spends (hosted assistants register from a few shared
      addresses for all their users).
    - `assistants.token` 60 **refusals** a minute (R15b, in `token`): the request is handled first (`redeem`
      returns the answer), so a valid exchange or refresh is never answered `429`, even from an address whose
      refusals are spent (hosted assistants send every user's from a few shared addresses: retries of revoked grants
      must not block the others); only an answer that would be a refusal (any `4xx`: `invalid_request`,
      `invalid_grant`, `invalid_target`, `unsupported_grant_type`…) spends a token, and is answered `429` instead
      when the bucket is already empty. A `500` spends nothing: it is ours. A refused code is spent by the store
      before the `429` replaces its answer (it was refused anyway). `TestTokenRateLimited`: 61 refreshes pass, the
      61st refusal is `429`, a valid refresh and an exchange from that `/64` still succeed, a further refusal is
      `429`.
  - **Headers:** `Cache-Control: no-store` on every answer of every route (the `401` of `session.Require` included).
    `Access-Control-Allow-Origin: *`, never with credentials, on the two discovery documents, `/oauth/token` and
    `/oauth/register` (their errors and `429`s included), each with an `OPTIONS` preflight (`204`, its method,
    `Authorization, Content-Type, MCP-Protocol-Version`, a day's `Max-Age`); none on `/oauth/authorize` (a browser
    navigation) or the consent API (the app's own).
  - **Logs** carry no token, code, verifier or state; a client refusal is a Warn with the store's reason.
  - **`/mcp`** (spec §3.1, §3.2): `verify` calls `grant.Verify` on every request, so a revoked grant (Disconnect,
    reuse detection, Sign out everywhere…) stops at the next one (`TestRevokedGrantStopsAtOnce`).
    `grant.ErrInvalidToken` → `auth.ErrInvalidToken` → `401` with
    `WWW-Authenticate: Bearer resource_metadata="{Origin}/.well-known/oauth-protected-resource/mcp"` (RFC 9728 §5.1);
    any other error is logged and a `500` "temporarily unavailable" (the SDK writes the verifier's error as the body).
    The challenge names no `scope`: a client that follows it would ask for `tasks:read` alone, and the consent's write
    switch grants `tasks:write` only when asked. `AllowMissingExpiration`: `Verify` decides the access token's and the
    grant's expiry on the store's clock; the middleware's own check would be a second, wall clock. The token's info
    carries the grant's scopes, `UserID` = the account and `Extra[tools.CallerKey]` = the `tools.Caller` (grant,
    account, workspace, client id and name, `Write` = `tasks:write`, `Hosted`, zone). Every answer is `no-store`.
  - **A token is not a session** (spec §3.1): `/mcp` sits outside `session.Middleware` (an outer mux in `router.New`),
    so neither the person's session (bearer or cookie) nor anything but a live access token passes it, and a session
    route refuses an access token (`TestMCPRequiresToken`: no token, another scheme, a malformed token, the refresh
    token, a session token, a session cookie, an expired access token → each the `401` above).
  - **`DisableLocalhostProtection`:** the SDK's DNS-rebinding guard refuses (`403`) a request that reaches a loopback
    listener with a public `Host` — every request in production, where Caddy proxies to `127.0.0.1` with
    `todopia.app`. It guards local servers a web page can reach; `/mcp` answers only a bearer token, which a page never
    holds (`TestMCPServesTheGrantsAccount` connects through a loopback listener with the public host).
- **Non-obvious:**
  - Caddy proxies `/mcp`, `/oauth/*` and `/.well-known/oauth-*` (`deploy/Caddyfile`, `selfhost/Caddyfile`; asserted
    by `deploy/test-caddy.sh`); Vite proxies `/mcp`, `/oauth` and the two `/.well-known/oauth-*` documents in dev.
  - `/mcp` sends no CORS headers: the assistants call it from their servers or their apps, not from a web page.
  - `TestRaycastExtensionSignsInAndAdds` (`raycast_integration_test.go`) pins Raycast's Client ID Metadata Document
    as raycast.com served it on 2026-12-16 (`com.raycast:/oauth`; the Raycast extension's sign-in, ADR 0080) and the
    extension's own requests: a stateless `tools/call` with no `initialize`, `find_tasks` by title, a refresh with
    the document's URL as client id. A change here that refuses any of them breaks the extension.
  - `TestConsentShowsUnknownClient` completes Allow and the exchange for an app scheme (`someeditor://`): its grant
    is not hosted (`IsNative`, not `IsLoopback`), and a second approval keeps both grants.
  - `TestAuthorizeRateLimited` proves a limited authorize costs no fetch, and every limit test spends from two
    addresses of one `/64` and passes from another; `TestTokenEndpoint` sends a whole good
    exchange in the query of every malformed request (ignored) and then spends the code with a wrong verifier.
