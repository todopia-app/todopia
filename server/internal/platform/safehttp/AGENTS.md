# platform/safehttp

- **What:** the HTTP client for addresses people give us: an assistant's metadata document (`identity/grant`), a calendar
  link (`calendars/link`) and a book cover's link (`api/lifeapi`). `Client(Options{Timeout, Redirects, Allow})`; its parts (`Dialer`, `Transport`, `Redirects`) for a
  caller that shapes its own.
- **Layer:** platform (1). Imports the standard library only.
- **Invariants:** every connection's address is checked after DNS resolution, at dial time (`Public`: no loopback, private,
  link-local, CGNAT, reserved, nor an IPv6 form that embeds an IPv4), redirects included, so a name that rebinds never
  reaches our network; no proxy; a redirect stays on https. `Allow` is for tests (the loopback). An error of `http.Client`
  names the address: callers do not show or log it where the address is a secret.
- **`FakeHost(base)`** (a transport that sends every request to `base`) is for the dev stand and tests only: configuration
  refuses its settings in production.
- **Tests:** `safehttp_test.go`; the address classes and DNS rebinding in `identity/grant/fetch_test.go`.
