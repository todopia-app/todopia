# platform/blob

- **What:** the attachment object store (spec §5.7, A29, A32): an S3-compatible bucket — Cloudflare R2 in production, the
  SeaweedFS stand-in in dev (docker compose `s3`) and the integration tests (`blobtest`). `New(ctx, Config)` →
  `*Store` with `PresignPut` / `PresignGet` (the browser moves the bytes), `Put` (the server's own
  write: the life pages' photos), `Head`, `Get`, `DeletePrefix` (the server checks, reads and deletes) and `EnsureBucket` / `PutCORS` (`worker blob-setup`).
- **Layer:** 1 (platform).
- **May import:** the standard library, `aws-sdk-go-v2` (`aws`, `credentials`, `service/s3`) and, in `blobtest` only,
  `testcontainers-go`.
- **Must not import:** any other `todopia/server/internal/...` block. It has its own `Config`; `cmd/*` maps
  `config.Blob` to it. Nothing outside this package imports `aws-sdk-go-v2` (except `platform/mail`, which imports only `aws` and `aws/signer/v4` for SES) or `smithy-go` (the hand-written depguard rule
  `s3-only-in-platform-blob` in `server/.golangci.yml`).
- **Invariants:**
  - Path-style addressing (`endpoint/bucket/key`): R2 and the stand-in both accept it, and it needs no wildcard DNS.
  - `Config.PublicEndpoint` (`TP_BLOB_PUBLIC_ENDPOINT`, optional): `PresignPut` / `PresignGet` sign against it (`<public>/<bucket>/<key>?X-Amz-…`) while `Head` / `Get` / `DeletePrefix` / `EnsureBucket` / `PutCORS` keep using `Endpoint`. SigV4 signs the `host` header, so whatever sits between the browser and the bucket (the self-host's Caddy, on the app's own origin) must forward `Host` unchanged; the integration test sends a presigned PUT and GET through a Host-preserving `httputil.ReverseProxy`. Unset (production) = one endpoint for everything.
  - `PresignPut` signs `Content-Type` and `Content-Length` (`X-Amz-SignedHeaders=content-length;content-type;host`): a
    body of another length or another type is refused (403) by the store, so a client cannot upload more than it
    declared. `Presigned.Headers` holds only `Content-Type`; the browser sets `Content-Length` itself.
  - Request checksums only where S3 requires them (`RequestChecksumCalculationWhenRequired`), so a presigned URL carries
    no `x-amz-checksum-*` the browser would have to send; `DeleteObjects` / `PutBucketCors` still get theirs.
  - `PresignGet`'s non-empty `contentType` / `disposition` become `response-content-type` /
    `response-content-disposition`: the store answers with those headers (ranged GETs included).
  - `ErrNotFound` for any 404 answer (`Head`, `Get`, a missing bucket in `EnsureBucket`), wrapped with the operation.
  - `DeletePrefix` lists 1 000 keys a page and deletes each page with one `DeleteObjects`; it refuses an empty prefix and
    returns the count deleted (a per-key error stops it with that count).
  - `PutCORS` replaces the bucket's CORS configuration with one rule: the given origins, `PUT` / `GET` / `HEAD`, header
    `Content-Type`, max age 3600.
- **Non-obvious:**
  - The stand-in is `chrislusf/seaweedfs:4.53` (`weed server -s3 -s3.config=/etc/s3.json -dir=/data -master.volumeSizeLimitMB=16`: with the default 30 GB volume size
    a few buckets exhaust the writable volumes and a PUT answers 500 "No writable volumes"), pinned in
    `docker-compose.yml`, `blobtest.Image` and `web/test/server-harness.ts` (keep them in step). Its identity is `deploy/seaweedfs/s3.json`: access key
    `tpdev`, secret `tpdev-secret` (fixed, non-secret dev values, A31; real R2 keys live only in `server/.env.local` and the
    host's `prod.env`). It passes every M5d check (signed PUT headers, HEAD, ranged GET with a disposition, prefix delete,
    bucket CORS preflights and CORS headers on PUT / GET), so the MinIO fallback of A29 was not needed.
  - A fresh SeaweedFS answers on 8333 within seconds but takes ~9 s for its first write (the volume server joins the
    master); later writes take milliseconds. `blobtest.Start` retries the bucket creation for up to 30 s.
  - `blobtest.Start(t)` returns a fresh bucket (`tp-test-<random>`) with the dev identity: on `TESTS3_ENDPOINT` when set
    (e.g. `http://127.0.0.1:8333` after `make db-up`; the test buckets stay behind there), otherwise on a SeaweedFS
    testcontainer on a free port, started by the package's first `Start` and shared by its tests (a bucket each);
    the package's `TestMain` calls `blobtest.Stop()` after the run to terminate it.
