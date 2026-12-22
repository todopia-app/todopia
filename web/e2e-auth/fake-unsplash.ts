import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { BrowserContext } from "@playwright/test";
import { FAKE_UNSPLASH_KEY, FAKE_UNSPLASH_ORIGIN, FAKE_UNSPLASH_PORT } from "./stack";

// The fake Unsplash of the auth suite (task cover spec B9, R9): the API the Go server's proxy calls
// (`TP_UNSPLASH_API_BASE` = FAKE_UNSPLASH_ORIGIN, key FAKE_UNSPLASH_KEY), with the six fixture photos of
// `e2e/fixtures/covers/` (`scripts/make-cover-fixtures.mjs`) whose `urls.raw` are
// `https://images.unsplash.com/fixture-<n>?ixid=test`, and `routeUnsplashImages`, which serves those URLs from
// the JPEGs inside a browser context. No test reaches api.unsplash.com or images.unsplash.com.
//
// Endpoints: GET /search/photos (`query`, `page`; "nature", the proxy's editorial query, and the empty query
// answer every photo, any other the photos whose description holds the query), GET /photos/<id>/download (the
// trigger), GET /__fake/log (every request so far, as JSON). The log is shared by every worker of the run, so
// a test reads it by photo id, never as "the" count of the run.

const photosFile = resolve(dirname(fileURLToPath(import.meta.url)), "../e2e/fixtures/covers/photos.json");

export interface FixturePhoto {
  n: number;
  id: string;
  alt: string;
  /** The stored colour (the photo's mean). */
  color: string;
  width: number;
  height: number;
  focusX: number;
  focusY: number;
  authorName: string;
  authorUsername: string;
}

export const fixturePhotos = (): FixturePhoto[] => JSON.parse(readFileSync(photosFile, "utf8")) as FixturePhoto[];

/** `urls.raw` of fixture `n`; `ixid` tells copies apart (`WORK_COVER`'s 20 distinct photos share six images). */
export const fixtureRaw = (n: number, ixid = "test") => `https://images.unsplash.com/fixture-${n}?ixid=${ixid}`;

export interface FakeRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  authorization: string;
}

export interface FakeUnsplash {
  stop(): Promise<void>;
}

export async function startFakeUnsplash(): Promise<FakeUnsplash> {
  const photos = fixturePhotos();
  const log: FakeRequest[] = [];
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", FAKE_UNSPLASH_ORIGIN);
    const query = Object.fromEntries(url.searchParams);
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === "/__fake/log") return json(200, log);
    const authorization = String(req.headers.authorization ?? "");
    log.push({ method: req.method ?? "GET", path: url.pathname, query, authorization });
    if (authorization !== `Client-ID ${FAKE_UNSPLASH_KEY}`) return json(401, { errors: ["OAuth error: The access token is invalid"] });

    if (url.pathname === "/search/photos") {
      const q = (query.query ?? "").trim().toLowerCase();
      const hits = q === "" || q === "nature" ? photos : photos.filter((p) => p.alt.toLowerCase().includes(q));
      return json(200, {
        total: hits.length,
        total_pages: 1,
        results: hits.map((p) => ({
          id: p.id,
          width: p.width,
          height: p.height,
          color: p.color,
          alt_description: p.alt,
          urls: { raw: fixtureRaw(p.n) },
          links: { download_location: `${FAKE_UNSPLASH_ORIGIN}/photos/${p.id}/download?ixid=test` },
          user: { name: p.authorName, username: p.authorUsername },
        })),
      });
    }
    const download = /^\/photos\/([A-Za-z0-9_-]+)\/download$/.exec(url.pathname);
    if (download) return json(200, { url: fixtureRaw(Number(/\d+$/.exec(download[1]!)?.[0] ?? 1)) });
    return json(404, { errors: ["not found"] });
  });
  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(FAKE_UNSPLASH_PORT, "127.0.0.1", ok);
  });
  return { stop: () => new Promise<void>((done) => server.close(() => done())) };
}

/** Every request the fake has seen so far (all workers of the run). */
export async function fakeLog(): Promise<FakeRequest[]> {
  return (await (await fetch(`${FAKE_UNSPLASH_ORIGIN}/__fake/log`)).json()) as FakeRequest[];
}

/** The download triggers the fake has seen for `photoId`. */
export async function downloadsOf(photoId: string): Promise<FakeRequest[]> {
  return (await fakeLog()).filter((r) => r.path === `/photos/${photoId}/download`);
}

const imageDir = resolve(dirname(fileURLToPath(import.meta.url)), "../e2e/fixtures/covers");

export interface ImageRoutes {
  /** The URLs the context asked for on images.unsplash.com (the served ones), in order. */
  served: string[];
  /** Requests that went to a host that is neither this machine nor images.unsplash.com (all aborted): there must be none. */
  stray: string[];
  /** While true, every image request fails like a lost connection (the offline specs). */
  offline: boolean;
}

/**
 * Routes every request of `context` that is not for this machine: `https://images.unsplash.com/fixture-<n>…`
 * is answered from `fixture-<n>.jpg` (a year of cache, as Unsplash sends), anything else is recorded as stray
 * and aborted. A spec asserts `stray` is empty, so a real Unsplash host is never reached from a test (`only` leaves the
 * other hosts alone, so `stray` stays empty by construction).
 */
export async function routeUnsplashImages(context: BrowserContext, o: { only?: boolean } = {}): Promise<ImageRoutes> {
  const state: ImageRoutes = { served: [], stray: [], offline: false };
  await context.route(
    // `only`: just the fixture host, so no stray host is caught: a spec that also loads attachments needs this, because in
    // WebKit a catch-all route keeps the attachments' pictures from loading.
    (url) => (o.only ? url.hostname === "images.unsplash.com" : !["127.0.0.1", "localhost"].includes(url.hostname)),
    async (route) => {
      const url = new URL(route.request().url());
      const n = url.hostname === "images.unsplash.com" ? /^\/fixture-(\d+)$/.exec(url.pathname)?.[1] : undefined;
      if (n === undefined) {
        state.stray.push(route.request().url());
        return route.abort("blockedbyclient");
      }
      state.served.push(url.toString());
      if (state.offline) return route.abort("internetdisconnected");
      return route.fulfill({
        status: 200,
        contentType: "image/jpeg",
        headers: { "Cache-Control": "public, max-age=31536000" },
        body: readFileSync(join(imageDir, `fixture-${Number(n)}.jpg`)),
      });
    },
  );
  return state;
}
