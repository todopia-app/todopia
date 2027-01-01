import { t } from "../core/i18n";
// The HTTP client of the assistants API (AI assistants spec §1.1, §1.2, §6): the consent page's request and decision,
// Settings' connections and recent changes, and Undo. Server operations like sign-in, not the person's data written
// locally, so the UI awaits them (invariant 1 is not touched). Never throws: every failure is an `AssistantResult`
// with a code, and `errorText` words it. Shaped as `lib/imports/client.ts`.

/** What the consent page shows of the asking client (`api/mcpapi`): `known` is the catalogue key of a known assistant. */
export interface ClientInfo {
  name: string;
  host: string;
  known?: string;
  /** A loopback redirect: an app on this computer. */
  native: boolean;
  /** The name was declared by the client itself, not matched against the known list. */
  selfDeclared: boolean;
}

/** The pages an assistant sees only when the person says so (ADR 0101, ADR 0103). The two are the account's. */
export interface Sees {
  money: boolean;
  journal: boolean;
}

export interface ConsentRequest {
  client: ClientInfo;
  scopes: string[];
  /** How Money and Journal begin. `shared`: an assistant is connected already, and they hold for it too. */
  sees: Sees & { shared: boolean };
}

export interface Decision {
  allow: boolean;
  write: boolean;
  sees: Sees;
  zone: string;
}

export interface Grant {
  id: string;
  name: string;
  known?: string;
  native: boolean;
  write: boolean;
  createdAt: string;
  lastUsedAt: string;
}

export interface Action {
  id: string;
  client: string;
  known?: string;
  tool: string;
  summary: string;
  titles: string[];
  createdAt: string;
  undone: boolean;
  /** It deleted for good: there is nothing to undo. */
  final?: boolean;
}

/** One page of the recent changes; `next` is the opaque cursor of the following page ("" at the end). */
export interface ActionPage {
  actions: Action[];
  next: string;
}

export interface UndoOutcome {
  undone: number;
  kept: number;
  keptTitles: string[];
  keptKind: "task" | "list" | "tag" | "goal" | "";
}

/** Why an undo was refused, in the server's plain words. */
export interface Reason {
  title: string;
  reason: string;
}

export type AssistantErrorCode =
  | "offline"
  | "unauthenticated"
  | "not_found"
  | "expired"
  | "already_undone"
  | "too_old"
  | "payment_required"
  | "full_version"
  | "rate_limited"
  | "refused"
  | "too_large"
  | "bad_cursor"
  | "failed";

/** `retryAfter`: seconds (`rate_limited`); `reasons`: what blocked an undo (`refused`). */
export type AssistantResult<T> = { ok: true; value: T } | { ok: false; code: AssistantErrorCode; retryAfter?: number; reasons?: Reason[] };

// A Record: a code added to the union without a sentence is a compile error. Its keys are also the codes the server's
// `error` field may carry that this client knows.
const TEXT: Record<AssistantErrorCode, string> = {
  offline: t("AI assistants need a connection — try again."),
  unauthenticated: t("Sign in to continue."),
  not_found: t("This no longer exists."),
  expired: t("This request has expired. Start again from your assistant."),
  already_undone: t("This change was already undone."),
  too_old: t("This change is too old to undo."),
  payment_required: t("Your plan does not allow changes right now."),
  full_version: t("This is in the full version. See Settings → Plan."),
  rate_limited: t("Too many requests — try again in a moment."),
  refused: t("Some of it could not be undone, so nothing was changed."),
  too_large: t("This change is too large to undo at once."),
  bad_cursor: t("The list could not be loaded — try again."),
  failed: t("Something went wrong and nothing was changed — try again."),
};

/** The sentence for a failure. */
export function errorText(code: AssistantErrorCode): string {
  return TEXT[code];
}

export interface AssistantsClient {
  request(id: string): Promise<AssistantResult<ConsentRequest>>;
  decide(id: string, decision: Decision): Promise<AssistantResult<{ redirect: string }>>;
  grants(): Promise<AssistantResult<Grant[]>>;
  disconnect(id: string): Promise<AssistantResult<void>>;
  actions(cursor?: string): Promise<AssistantResult<ActionPage>>;
  undo(id: string): Promise<AssistantResult<UndoOutcome>>;
}

const isCode = (v: unknown): v is AssistantErrorCode => typeof v === "string" && Object.hasOwn(TEXT, v);

const BY_STATUS: Record<number, AssistantErrorCode> = { 401: "unauthenticated", 402: "payment_required", 404: "not_found", 410: "expired", 429: "rate_limited" };

/** The code a failed answer means: the server's own when it names one this client knows, else by status, else the call's. */
function failure(res: Response, body: unknown): AssistantResult<never> {
  const b = (body ?? {}) as { error?: unknown; reasons?: unknown };
  const code = isCode(b.error) ? b.error : (BY_STATUS[res.status] ?? "failed");
  if (code === "rate_limited") {
    const s = Number(res.headers.get("Retry-After"));
    return Number.isFinite(s) && s > 0 ? { ok: false, code, retryAfter: s } : { ok: false, code };
  }
  if (code === "refused" && Array.isArray(b.reasons)) return { ok: false, code, reasons: b.reasons as Reason[] };
  return { ok: false, code };
}

/** `empty`: a success carries no body (a 204). */
async function call(f: typeof fetch, url: string, init: RequestInit, empty = false): Promise<AssistantResult<unknown>> {
  let res: Response;
  try {
    res = await f(url, { ...init, credentials: "same-origin" });
  } catch {
    return { ok: false, code: "offline" };
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    body = undefined;
  }
  if (!res.ok) return failure(res, body);
  if (empty) return { ok: true, value: undefined };
  return body === undefined ? { ok: false, code: "failed" } : { ok: true, value: body };
}

/** `fetch` is looked up at call time, so a stub installed after the client was made still counts (as `lib/push`). */
const defaultFetch: typeof fetch = (...a) => globalThis.fetch(...a);

export function createAssistantsClient(o: { fetch?: typeof fetch; origin?: string } = {}): AssistantsClient {
  const f = o.fetch ?? defaultFetch;
  const base = `${o.origin ?? ""}/api/assistants`;
  const enc = encodeURIComponent;
  return {
    request: (id) => call(f, `${base}/requests/${enc(id)}`, { method: "GET" }) as Promise<AssistantResult<ConsentRequest>>,
    decide: (id, decision) =>
      call(f, `${base}/requests/${enc(id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(decision),
      }) as Promise<AssistantResult<{ redirect: string }>>,
    async grants() {
      const r = await call(f, `${base}/grants`, { method: "GET" });
      if (!r.ok) return r;
      return Array.isArray(r.value) ? { ok: true, value: r.value as Grant[] } : { ok: false, code: "failed" };
    },
    disconnect: (id) => call(f, `${base}/grants/${enc(id)}`, { method: "DELETE" }, true) as Promise<AssistantResult<void>>,
    actions: (cursor) => call(f, `${base}/actions${cursor === undefined ? "" : `?cursor=${enc(cursor)}`}`, { method: "GET" }) as Promise<AssistantResult<ActionPage>>,
    undo: (id) => call(f, `${base}/actions/${enc(id)}/undo`, { method: "POST" }) as Promise<AssistantResult<UndoOutcome>>,
  };
}
