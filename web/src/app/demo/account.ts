import { createAuthClient, type AuthClient, type Result } from "../../lib/auth";
import type { Account } from "../../lib/model/account.svelte";
import type { SyncEngine } from "../../lib/sync";
import { DEMO_USER_ID, DEMO_WORKSPACE_ID } from "./seed";

// The demo's account (ADR 0042): signed in from the first frame, no session behind it. Every account action is
// unreachable (its commands are `server: true`); they answer "network" rather than pretend to work.

const unavailable = async <T>(): Promise<Result<T>> => ({ ok: false, error: { code: "network" } });

export function createDemoAccount(engine: SyncEngine, attachments = false): Account {
  const account = { userId: DEMO_USER_ID, workspaceId: DEMO_WORKSPACE_ID, email: "", attachments, storageQuota: attachments ? 1e9 : 0 };
  return {
    status: "signedIn",
    account,
    engine,
    offline: false,
    upgradeRequired: false, // a local engine never connects
    reload: () => {},
    start: async () => {},
    signedIn: async () => {},
    signOut: async () => {},
    signOutAll: async () => {},
    authLost: () => {},
    settled: async () => {},
    beforeSignIn: async () => {},
    pendingChanges: () => 0,
    refreshMe: unavailable,
    deleteAccount: unavailable,
  };
}

/** The demo's auth client: the real one over a fetch that refuses every request, so every call answers `network`. */
export function createDemoAuth(): AuthClient {
  return createAuthClient({
    fetch: async () => {
      throw new TypeError("the live demo has no network");
    },
  });
}
