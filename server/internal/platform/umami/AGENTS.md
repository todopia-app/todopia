# platform/umami

- **What:** the sender of funnel analytics events to the self-hosted Umami (spec 2026-12-04-funnel-analytics-design.md
  §5.2): `New(Config, log)` starts one worker over a bounded queue (1 024), `Send(Event)` queues without blocking,
  `Close(timeout)` drains for at most `timeout`. Each event is one `POST {URL}/api/send` with
  `{"type":"event","payload":{website, hostname, url, referrer, title, screen, language, name, data}}`, the visitor's
  `User-Agent` (else `ServerUserAgent`) and their address in `X-TP-Client-IP` (Umami's `CLIENT_IP_HEADER`).
- **Layer:** 1 (platform).
- **May import:** the standard library only.
- **Must not import:** anything of ours.
- **Invariants:** a caller is never blocked or failed by analytics: a full queue, a closed sender, a timeout (5 s) or
  a non-2xx answer drops the event, logged at most once a minute with the count. No retries, so no duplicates. A nil
  `*Sender` (`New` with an empty URL: Umami not configured, the self-host default) is a no-op.
- **Non-obvious:** Umami ignores a request without a browser-like `User-Agent` (bot check), hence `ServerUserAgent`.
  Accounts, channels and goal names are growth/funnel's business, not this package's.
