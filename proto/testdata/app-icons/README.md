# App icon cases

`cases.json` (app icons spec 2026-11-29 §3): which icon a client shows for a style (`plastic`, `realistic`, `standard`,
`unspecified` = the proto's 0, read as plastic) and the three synced theme values. Each client's `appIconName` runs every
case: the web (`web/src/lib/model/app-icon.corpus.test.ts`), Android (`AppIconTest`), iOS (`AppIconTests`). The 29 names
are the files `scripts/app-icons/generate.py` writes.
