import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { AUTH_ORIGIN } from "./stack";

// A fake AI assistant on this computer for the auth suite (AI assistants spec §1.2, §3.1, §7): it does what Claude Code
// or Codex does. It registers itself (dynamic registration, a loopback redirect `http://127.0.0.1:<port>/callback` of a
// tiny HTTP server on a free port), makes a PKCE S256 pair and a state, and builds the authorization address the test
// opens in the browser. The browser arrives at its callback with the code, `state` and `iss` (or `error`); the fake
// trades the code for tokens and calls the tools with JSON-RPC over HTTP, as the go-sdk's stateless JSON transport
// answers. Everything goes through the preview's origin (`AUTH_ORIGIN`, which proxies `/oauth` and `/mcp`), the issuer.

/** What the browser brought to the callback. */
export interface Callback {
  code: string | null;
  state: string | null;
  iss: string | null;
  error: string | null;
}

export interface Tokens {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  scope: string;
}

/** A JSON-RPC answer from `/mcp`: the HTTP status and the body (undefined when it is not JSON, a 401's). */
export interface RpcAnswer {
  status: number;
  body: { result?: { isError?: boolean; structuredContent?: unknown; content?: Array<{ type: string; text?: string }> }; error?: unknown } | undefined;
}

export interface FakeAssistant {
  clientId: string;
  redirectUri: string;
  state: string;
  /** `/oauth/authorize` with this client, its redirect, the S256 challenge, the state, the resource and both scopes. */
  authorizeUrl: string;
  /** Resolves with the callback's query once the browser arrives there. */
  callback: Promise<Callback>;
  /** Trades `code` for tokens at `/oauth/token` (the verifier and the redirect repeated); throws on a refusal. */
  exchange(code: string): Promise<Tokens>;
  /** `initialize`, then `tools/call` of `name` with `args` at `/mcp` with `token`. */
  callTool(token: string, name: string, args: Record<string, unknown>): Promise<RpcAnswer>;
  stop(): Promise<void>;
}

/** The protocol version the fake asks for; the server's `initialize` answer names the one it speaks. */
const PROTOCOL = "2025-11-25";

export async function startFakeAssistant(name: string): Promise<FakeAssistant> {
  let arrived!: (c: Callback) => void;
  const callback = new Promise<Callback>((r) => (arrived = r));
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/callback") {
      res.writeHead(404);
      return void res.end();
    }
    const q = url.searchParams;
    arrived({ code: q.get("code"), state: q.get("state"), iss: q.get("iss"), error: q.get("error") });
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<!doctype html><title>Signed in</title><p>You can close this window.</p>");
  });
  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", ok);
  });
  const redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`;
  const stop = () => new Promise<void>((done) => server.close(() => done()));

  try {
    const reg = await fetch(`${AUTH_ORIGIN}/oauth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_name: name, redirect_uris: [redirectUri] }),
    });
    if (reg.status !== 201) throw new Error(`register: ${reg.status} ${await reg.text()}`);
    const clientId = ((await reg.json()) as { client_id: string }).client_id;

    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const state = randomBytes(16).toString("base64url");
    const authorize = new URL(`${AUTH_ORIGIN}/oauth/authorize`);
    for (const [k, v] of Object.entries({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      code_challenge: challenge,
      code_challenge_method: "S256",
      state,
      resource: `${AUTH_ORIGIN}/mcp`,
      scope: "tasks:read tasks:write",
    }))
      authorize.searchParams.set(k, v);

    const rpc = async (token: string, version: string, method: string, params: unknown, id: number): Promise<RpcAnswer> => {
      const res = await fetch(`${AUTH_ORIGIN}/mcp`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "MCP-Protocol-Version": version,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      });
      const text = await res.text();
      let body: RpcAnswer["body"];
      try {
        body = JSON.parse(text) as RpcAnswer["body"];
      } catch {
        body = undefined;
      }
      return { status: res.status, body };
    };

    return {
      clientId,
      redirectUri,
      state,
      authorizeUrl: authorize.toString(),
      callback,
      async exchange(code) {
        const res = await fetch(`${AUTH_ORIGIN}/oauth/token`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: redirectUri }),
        });
        if (!res.ok) throw new Error(`token: ${res.status} ${await res.text()}`);
        return (await res.json()) as Tokens;
      },
      async callTool(token, tool, args) {
        const init = await rpc(token, PROTOCOL, "initialize", { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name, version: "1.0.0" } }, 1);
        if (init.status !== 200) return init;
        const version = (init.body?.result as { protocolVersion?: string } | undefined)?.protocolVersion ?? PROTOCOL;
        return rpc(token, version, "tools/call", { name: tool, arguments: args }, 2);
      },
      stop,
    };
  } catch (e) {
    await stop();
    throw e;
  }
}
