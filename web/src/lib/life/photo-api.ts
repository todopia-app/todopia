// The pictures of the life pages on the server (`api/lifeapi`). No call throws: every failure is an answer.

export type PhotoError =
  /** The network or the server is away for now; ask again later. */
  | "unavailable"
  /** The storage is full. */
  | "full"
  /** The server will never take it, or has no such picture. */
  | "refused";

export type PhotoAnswer<T> = { ok: true; value: T } | { ok: false; error: PhotoError };

export interface PhotoApi {
  put(id: string, blob: Blob): Promise<PhotoAnswer<null>>;
  get(id: string): Promise<PhotoAnswer<Blob>>;
  /** The picture behind a link, fetched by the server: a page may not read other sites itself. */
  fetch(url: string): Promise<PhotoAnswer<Blob>>;
}

const failed = (error: PhotoError): { ok: false; error: PhotoError } => ({ ok: false, error });

export function errorOf(status: number): PhotoError {
  if (status === 409 || status === 507) return "full";
  // A session or the access can come back; so can a server that is busy.
  if (status >= 500 || [401, 402, 403, 408, 429].includes(status)) return "unavailable";
  return "refused";
}

export function photoApi(send: typeof fetch = (...a) => fetch(...a)): PhotoApi {
  async function ask<T>(path: string, init: RequestInit, read: (response: Response) => Promise<T>): Promise<PhotoAnswer<T>> {
    try {
      const response = await send(path, { credentials: "same-origin", ...init });
      return response.ok ? { ok: true, value: await read(response) } : failed(errorOf(response.status));
    } catch {
      return failed("unavailable");
    }
  }
  const address = (id: string) => `/api/life/photos/${id}`;
  return {
    put: (id, blob) => ask(address(id), { method: "PUT", body: blob, headers: { "Content-Type": blob.type } }, () => Promise.resolve(null)),
    get: (id) => ask(address(id), {}, (response) => response.blob()),
    fetch: (url) =>
      ask("/api/life/photos/fetch", { method: "POST", body: JSON.stringify({ url }), headers: { "Content-Type": "application/json" } }, (response) => response.blob()),
  };
}
