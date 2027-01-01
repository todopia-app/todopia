# platform/unsplash

- **What:** the Unsplash API client for task covers (spec task cover §7.3, A19-A23, B6-B7): `New(Config{AccessKey, APIBase, HTTP, Now})`, `Configured`, `Search(ctx, q, page) (Page, error)`, `Photo(ctx, id) (Photo, error)` (one photo, checked as a search's; `ErrNoPhoto`), `Track(ctx, downloadLocation)` (the download trigger), `CheckDownloadLocation(photoID, loc)`. Errors: `ErrNotConfigured` (no key), `ErrUpstream` (unreachable, non-2xx, undecodable), `*QuotaError{RetryAfter}`.
- **Layer:** 1 (platform).
- **May import:** standard library only.
- **Must not import:** any other `todopia/server/internal/...` block (the planner's cover rule is applied above, in `api/coverapi`).
- **Invariants:**
  - **The key** (from `platform/config`, `TP_UNSPLASH_ACCESS_KEY`) is sent only as `Authorization: Client-ID …` to the configured API origin; never logged (`Config` and `*Client` implement `fmt.Formatter`, so `%v`, `%+v`, `%#v` and `%s` show "AccessKey:set" / "unset", tested), never in an error (errors carry no URL, since its query holds the user's search or the `ixid`, and no response body). `Track` re-checks the location's origin and path, so it never sends the key anywhere else; the default HTTP client follows no redirect.
  - Every call: `Accept-Version: v1`, a 5 s timeout on top of the caller's context, bodies read up to 4 MiB.
  - `Search` asks `GET {base}/search/photos?query=&page=&per_page=30&orientation=landscape&content_filter=high` and drops a row whose `urls.raw` is not `https://images.unsplash.com/…` (exact host, no userinfo or fragment, a path), whose `id` or `user.username` is not `^[A-Za-z0-9_-]{1,64}$`, or whose `links.download_location` fails `CheckDownloadLocation`. `Alt` is `alt_description`; null strings map to "".
  - **Quota:** a `403` or `429` with `X-Ratelimit-Remaining: 0` sets the quota state until the next full UTC hour; until then every `Search` and `Track` returns `*QuotaError` without calling Unsplash. Any other non-2xx is `ErrUpstream` and sets nothing.
  - **`CheckDownloadLocation` (B7):** scheme, host and port equal the base's exactly (`:443` spelled out is refused), path exactly `/photos/<photoID>/download` (no escapes, so no `%2F` or traversal), no userinfo, no fragment (`#` anywhere), at most 2048 bytes; the query is free and `Track` sends it unchanged.
- **Non-obvious:**
  - An empty `APIBase` is `https://api.unsplash.com`; `config` already refuses a base with a path, query, fragment or userinfo (and `http` in prod), so the fake Unsplash of tests has its own origin and no exception is needed.
  - **Tests never reach Unsplash:** `unsplash_test.go` runs against `httptest` fakes with a dummy key; `testdata/search.json` is a response in Unsplash's shape with two good rows and six that must be dropped (the fake rewrites its `https://api.unsplash.com` to its own origin).
  - **Trying it locally:** put `TP_UNSPLASH_ACCESS_KEY=<access key>` in `server/.env.local` (gitignored) and restart `make dev`; a demo-mode key allows 50 requests an hour for the whole app. Never commit, print or log a real key.
