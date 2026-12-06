// The attachments HTTP client (M5d spec §5.8, §6.3, A11, A12, A36, A38): presign and complete
// (`blobClient`) and usage (`blobUsage`) under the session cookie (same origin), and the upload itself, a PUT to the presigned URL
// through XMLHttpRequest (the only way to see upload progress). Nothing here throws.

/**
 * Status → error: 404 `not_found` (purged; the server queues the prefix for deletion), 409
 * `conflict` (presign: already uploaded; complete: `not_uploaded`), 400 `invalid`, 401
 * `unauthenticated`, 429 `rate_limited` (with `retryAfter`), 503 `attachments_off` → `off`,
 * anything else `unavailable`; a thrown `fetch` `network`.
 */
export type BlobError = "not_found" | "conflict" | "invalid" | "unauthenticated" | "rate_limited" | "off" | "unavailable" | "network";
export type BlobResult<T> = { ok: true; value: T } | { ok: false; error: BlobError; retryAfter?: number };

/** A presigned PUT: send exactly these headers (only `Content-Type`; the browser sets the length). */
export interface Presigned {
  url: string;
  headers: Record<string, string>;
}

export interface BlobClient {
  /** `preview` null: the original only (a file, audio, or an image that is its own preview). */
  presign(id: string, preview: { mime: string; size: number } | null): Promise<BlobResult<{ original: Presigned; preview: Presigned | null }>>;
  /** `previewMime` `""` with zero dimensions for a file or audio; the original's mime when it is its own preview. */
  complete(id: string, c: { previewMime: string; width: number; height: number }): Promise<BlobResult<void>>;
}

const ERRORS: Readonly<Record<number, BlobError>> = { 400: "invalid", 401: "unauthenticated", 404: "not_found", 409: "conflict", 429: "rate_limited" };

const defaultFetch: typeof fetch = (...a) => fetch(...a);

/** One request under `/api/attachments/`; `read` throws on an answer it cannot use (`unavailable`). */
async function call<T>(f: typeof fetch, method: string, path: string, body: unknown, read: (j: unknown) => T): Promise<BlobResult<T>> {
  let res: Response;
  try {
    res = await f(`/api/attachments/${path}`, {
      method,
      credentials: "same-origin",
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch {
    return { ok: false, error: "network" };
  }
  if (!res.ok) {
    let error = ERRORS[res.status] ?? "unavailable";
    if (res.status === 503) error = ((await res.json().catch(() => null)) as { error?: unknown } | null)?.error === "attachments_off" ? "off" : "unavailable";
    const after = Number(res.headers.get("Retry-After") ?? NaN);
    return error === "rate_limited" && Number.isInteger(after) && after >= 0 ? { ok: false, error, retryAfter: after } : { ok: false, error };
  }
  try {
    return { ok: true, value: read(await res.json()) };
  } catch {
    return { ok: false, error: "unavailable" }; // a 2xx the client cannot read is not a success
  }
}

/** The upload calls (the queue's); `f` defaults to the global `fetch`. */
export function blobClient(f: typeof fetch = defaultFetch): BlobClient {
  return {
    presign: (id, preview) =>
      call(f, "POST", `${id}/presign`, { preview }, (j) => {
        const v = j as { original: Presigned; preview: Presigned | null };
        if (typeof v.original.url !== "string") throw new Error("bad presign");
        return { original: v.original, preview: v.preview ?? null };
      }),
    complete: (id, c) => call(f, "POST", `${id}/complete`, { preview_mime: c.previewMime, width: c.width, height: c.height }, () => undefined),
  };
}

/**
 * `GET /api/attachments/usage` → `{used, quota}` (the settings' storage line, A38): apart from
 * `blobClient` so the queue's chunk does not carry it.
 */
export function blobUsage(f: typeof fetch = defaultFetch): Promise<BlobResult<{ used: number; quota: number }>> {
  return call(f, "GET", "usage", undefined, (j) => {
    const v = j as { used: unknown; quota: unknown };
    if (typeof v.used !== "number" || typeof v.quota !== "number") throw new Error("bad usage");
    return { used: v.used, quota: v.quota };
  });
}

/** The part of XMLHttpRequest `putBlob` uses (a fake in tests). */
export interface XhrLike {
  status: number;
  upload: { onprogress: ((e: { loaded: number; lengthComputable: boolean }) => void) | null };
  onload: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
  open(method: string, url: string): void;
  setRequestHeader(k: string, v: string): void;
  send(body: Blob): void;
  abort(): void;
}

/**
 * PUTs `body` to a presigned URL with exactly `headers`; `progress(bytesSent)` as the upload goes.
 * Resolves the HTTP status, 0 for a network error or an abort (`signal`); never rejects.
 */
export function putBlob(
  url: string,
  headers: Record<string, string>,
  body: Blob,
  progress: (sent: number) => void,
  signal?: AbortSignal,
  X: new () => XhrLike = XMLHttpRequest as unknown as new () => XhrLike,
): Promise<number> {
  return new Promise((resolve) => {
    const x = new X();
    x.open("PUT", url);
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => {
      if (e.lengthComputable) progress(e.loaded);
    };
    x.onload = () => resolve(x.status);
    x.onerror = x.onabort = () => resolve(0);
    signal?.addEventListener("abort", () => x.abort(), { once: true });
    x.send(body);
  });
}
