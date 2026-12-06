// The client of the server's Unsplash proxy (task cover spec §7, R6): search for the cover picker and
// the download trigger sent once a photo is chosen. The key never leaves the server. Not user data: a
// search is allowed to fail and the picker shows why; the UI never waits on either call to change a
// task. Same pattern as `auth/client.ts` (`sync` may not import `auth`): never throws, every failure
// is a `PhotoResult`; same origin, cookies only.

export type PhotoError = "not_configured" | "unavailable" | "rate_limited" | "upstream" | "unauthenticated" | "network" | "bad_request";

export type PhotoResult<T> = { ok: true; value: T } | { ok: false; error: PhotoError; retryAfter?: number };

/** One search result: `raw` is the photo's `urls.raw` (what a cover stores as `ref`). */
export interface Photo {
  id: string;
  raw: string;
  /** "#rrggbb", the cover's colour before the photo paints. */
  color: string;
  width: number;
  height: number;
  alt: string;
  authorName: string;
  authorUsername: string;
  downloadLocation: string;
}

export interface PhotosClient {
  /** `signal` aborts the request (the result is then `network`). */
  search(q: string, page: number, signal?: AbortSignal): Promise<PhotoResult<{ photos: Photo[]; totalPages: number }>>;
  /** The download trigger (A22); the server answers 202 and calls Unsplash with its key. */
  use(photo: Pick<Photo, "id" | "downloadLocation">): Promise<PhotoResult<void>>;
}

export interface PhotosClientOptions {
  /** Origin (and optional path prefix) of the server; empty = the page's origin. Same origin only. */
  baseUrl?: string;
  fetch?: typeof fetch;
}

interface WirePhoto {
  id: string;
  raw: string;
  color: string;
  width: number;
  height: number;
  alt: string;
  author_name: string;
  author_username: string;
  download_location: string;
}

function fail<T>(error: PhotoError, retryAfter?: number): PhotoResult<T> {
  return retryAfter === undefined ? { ok: false, error } : { ok: false, error, retryAfter };
}

/** Whole seconds from `Retry-After` (429, 503). */
function retryAfterSeconds(res: Response): number | undefined {
  const h = res.headers.get("Retry-After");
  return h !== null && /^\d+$/.test(h.trim()) ? Number(h) : undefined;
}

async function failure<T>(res: Response): Promise<PhotoResult<T>> {
  switch (res.status) {
    case 400:
    case 403:
      return fail("bad_request");
    case 401:
      return fail("unauthenticated");
    case 429:
      return fail("rate_limited", retryAfterSeconds(res));
    case 502:
      return fail("upstream");
    case 503: {
      let code: unknown;
      try {
        code = ((await res.json()) as { error?: unknown } | null)?.error;
      } catch {
        // not JSON (a proxy's page): unavailable
      }
      return code === "not_configured" ? fail("not_configured") : fail("unavailable", retryAfterSeconds(res));
    }
    default:
      return fail("unavailable");
  }
}

const asPhoto = (p: WirePhoto): Photo => {
  if (typeof p.id !== "string" || typeof p.raw !== "string") throw new Error("bad photo");
  return {
    id: p.id,
    raw: p.raw,
    color: p.color,
    width: p.width,
    height: p.height,
    alt: p.alt,
    authorName: p.author_name,
    authorUsername: p.author_username,
    downloadLocation: p.download_location,
  };
};

/** A typed `fetch` client for the cover proxy. Never throws: every failure is a `PhotoResult`. */
export function createPhotosClient(o: PhotosClientOptions = {}): PhotosClient {
  const base = (o.baseUrl ?? "").replace(/\/+$/, "") + "/api/covers/unsplash";
  const doFetch = o.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));

  async function call(path: string, init: RequestInit): Promise<Response | undefined> {
    try {
      return await doFetch(`${base}${path}`, { ...init, credentials: "same-origin" });
    } catch {
      return undefined;
    }
  }

  return {
    async search(q, page, signal) {
      const res = await call(`/search?q=${encodeURIComponent(q)}&page=${page}`, signal ? { signal } : {});
      if (res === undefined) return fail("network");
      if (!res.ok) return failure(res);
      try {
        const body = (await res.json()) as { photos: WirePhoto[]; total_pages: number };
        if (!Array.isArray(body.photos) || typeof body.total_pages !== "number") throw new Error("bad body");
        return { ok: true, value: { photos: body.photos.map(asPhoto), totalPages: body.total_pages } };
      } catch {
        return fail("upstream"); // a 2xx the client cannot read is not a success
      }
    },
    async use(photo) {
      const res = await call("/use", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ photo_id: photo.id, download_location: photo.downloadLocation }),
      });
      if (res === undefined) return fail("network");
      return res.ok ? { ok: true, value: undefined } : failure(res);
    },
  };
}
