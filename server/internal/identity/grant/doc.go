// Package grant is the AI assistants' OAuth 2.1 grant store (ADR 0069, spec 2026-12-13-ai-assistants-design.md
// §3): the clients (a Client ID Metadata Document fetched behind an SSRF guard and cached, or an RFC 7591
// registration), pending authorization requests, single-use codes bound to a PKCE S256 challenge, grants (what a
// person allowed one assistant) and their rotating access and refresh tokens. Tokens are a credential of their own, separate
// from sessions: opaque, prefixed (access tpa_, refresh tpr_, code tpc_), stored as the sha256 of the whole string
// only, valid only at /mcp, and revoked with the person's sessions. The HTTP endpoints live in api/mcpapi.
package grant
