# platform/arch/layering

- **What:** the mechanical form of the layering rule (spec §4.1): the `Layers`/`Blocks` tables, `Check`, `Load`, and the depguard rule generator.
- **Layer:** 1 (platform).
- **May import:** nothing of ours (stdlib and `golang.org/x/tools` only).
- **Must not import:** any other `internal/` package; it must stay loadable no matter how the rest of the tree is layered.
- **Invariants:** `Blocks` and `Layers` are the single source of truth. The depguard region of `server/.golangci.yml` is generated from them by `go run ./cmd/gen-depguard`, and `TestDepguardInSync` fails on drift. Membership is by exact package path relative to `internal/`, so adding a package means editing `Blocks`. A block's name must equal its directory under `internal/`, and every package listed under it must equal or start with `<block>/`. `check` returns an `invalid layering table:` violation for inconsistent tables.
- **Hand-written rules:** `.golangci.yml` may hold depguard rules outside the markers, which `gen-depguard` leaves alone: `webpush-only-in-platform-push` denies `github.com/SherClockHolmes/webpush-go` everywhere but `internal/platform/push` (M5c A30). `Blocks` lists packages before they exist (M5c listed all of its own at once, plan R2); an absent package is not a violation.
- **Non-obvious:** `Load` uses `Tests: true` and the `integration` build tag, so test-only and tagged imports are seen. `testdata/badmod` is a separate module used to prove that.
