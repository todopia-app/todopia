# ADR 0071 — Assistant access: OAuth grants, a credential separate from sessions

- **Status:** Accepted (owner approved the AI assistants spec 2026-12-13). What an Allow also answers and what a grant can reach:
  [ADR 0103](0103-assistants-do-everything.md).
- **Context:** [AI assistants spec](../specs/2026-12-13-ai-assistants-design.md) §3 and §1.2 ("One connection per
  what"). Sits beside [ADR 0044](0044-native-sessions.md) (native bearer sessions), which it leaves
  unchanged.

## Context

AI assistants (Claude, ChatGPT, Gemini, the coding agents) reach todopia's MCP endpoint `{origin}/mcp` with OAuth 2.1,
as the MCP authorization spec requires: the person signs in to todopia in a browser, presses Allow, and the assistant
receives tokens. todopia already has one credential, the session (a cookie, or a bearer for the native apps, ADR 0044).
An assistant's token could be a session, or a credential of its own.

A session is the whole account: every route, sign-in methods, billing, Delete forever. An assistant needs a narrow,
separately revocable right to one endpoint, shown to the person as a connection they can end.

## Decision

1. **A grant is a second credential, not a session.** `identity/grant` stores what a person allowed one assistant
   (`assistant_grant`: account, workspace, client, scopes, the browser's zone) and its tokens (`assistant_token`).
   A grant's access token authenticates only at `/mcp`: never at `/sync/*`, `/api/*` or any other route, and it can
   never mint a session or another token. `session.Middleware` never accepts it (its prefix makes it fail the session
   token's shape).
2. **Opaque, prefixed tokens, hashed.** Access `tpa_`, refresh `tpr_`, code `tpc_` (and the registered client id
   `tpcl_`): 32 random bytes base64url behind the prefix, so a leaked string says what it is; only the sha256 of the
   whole string is stored, as sessions. Sessions, handoff codes and grants share one implementation of the token and
   of PKCE (`identity/secret`). Not JWTs: each `/mcp` request reads the grant, so a revocation takes effect at
   once, and there are no signing keys to manage.
3. **Lifetimes.** Access 1 hour; the refresh token rotates on every use; a grant unused for 90 days expires (as a
   session); a code lives 60 seconds and a pending request 10 minutes. Presenting a rotated refresh token again
   revokes the whole grant (theft detection), except within 30 seconds of its rotation, a client's retry of a lost
   answer: it gets a new pair, and the pair that rotation minted is superseded (its access token deleted, its refresh
   token kept as a revoked marker). A genuine retry never presents the lost pair, so presenting a superseded refresh
   token, or a retry after that pair was already used, means two holders and revokes the grant: a thief who replays a
   stolen token within the 30 seconds is caught when the real client presents its pair.
4. **PKCE S256 only, public clients.** The code is bound to the client, the exact redirect and the challenge; the
   verifier must have RFC 7636's form and match in constant time. A code is tried once: every refused exchange
   deletes it.
5. **One connection per what.** A hosted assistant (a non-loopback redirect) has at most one grant per account and
   client (a partial unique index), replaced on reconnect — and a hosted grant also replaces the account's earlier
   hosted grant of the same known assistant (Claude, ChatGPT, Gemini), whatever its client id, since a hosted vendor
   may register a new client per connection; an assistant on a computer (a loopback redirect) gets a
   grant per approval. The code carries the approval itself and the exchange creates the grant (or replaces the hosted
   one) in one transaction, so no pending grant ever exists to collide with the index.
6. **Revoked with sessions.** Every path that revokes all of an account's sessions — Sign out everywhere, a password
   change, a reset — revokes its grants and unexchanged codes in the same transaction (`grant.RevokeAll` beside
   `session.RevokeAll`); account deletion removes them by cascade from `app_user` and `workspace`.
7. **Two scopes.** `tasks:read` (every grant) and `tasks:write` (the consent page's switch).

## Consequences

- One migration (`00050_assistants.sql`: clients, requests, codes, grants, tokens), server-only, never synced;
  `worker prune` deletes expired rows.
- Rotated refresh tokens are kept until they expire so their reuse is detected; their rows grow with refreshes until
  pruned.
- A stolen access token works for at most an hour; a stolen refresh token is caught the first time both holders use
  it.
- Settings → AI assistants lists the grants and disconnects any of them; the person never sees a token.
