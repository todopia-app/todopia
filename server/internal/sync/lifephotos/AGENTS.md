# sync/lifephotos

- **What:** the rows of the life pages' pictures (ADR 0096 §6, table `life_photo`), for `api/lifeapi` and `cmd/worker attachment-gc`.
  `New(pool, quota, now)`: `Workspace(user)` (the personal workspace a photo goes to), `Find(user, id)` (a member's photo, else
  `ErrNotFound`, missing and foreign alike), `Keep(ws, id)`, `Reserve(user, Photo)`; `GC(ctx, pool, now)`; `Sniff(bytes)`; `Key(ws, id)`;
  `MaxSize` (5 MB). `fetch.go`: `Fetch(ctx, client, address, limit)`, the picture behind a link (`FetchClient`: public addresses only), for
  `api/lifeapi`'s route; `Links.Add`, the same kept as a photo, for the assistants' tools (ADR 0101), which have no device to shrink it.
  The same table holds the files of the person's own books (ADR 0114): `IsBook(mime)`, at most `MaxBook` (200 MB); a picture never takes a book's id.
- **Layer:** 4 (block `sync`).
- **May import:** `platform/db/q`, `platform/safehttp`, `sync/entity` (`Quota`, `Storage`), the standard library, pgx. Not `platform/blob`: the caller holds the store.
- **Must not import:** `notify`, `api`; `identity` is not needed.
- **Invariants:**
  - A photo is **not** a synced entity: no change row. A record names it by its id inside `data`; the device asks for it over HTTP.
  - The object is `ws/<ws>/life/<id>/o`, under the workspace's prefix, so an account's deletion removes it with the prefix
    (`EnqueueWorkspaceBlobDeletion`; `TestAccountDeletionTakesThePhotos` in `api/lifeapi`). `DeleteUnusedLifePhotos` builds the same
    `ws/<ws>/life/<id>/` prefix in SQL: change both together (`TestGC` compares them).
  - **The row is written before the object** (`Reserve`), so no object is without a row. A row without its object is an upload that failed: its
    retry fills it, or the GC takes it. `Reserve` locks the workspace row as a push does: two uploads cannot both take the last free bytes.
  - **One quota** with the attachments: `StorageUsage` adds the photos with `unused_since IS NULL`.
  - `Sniff` decides the type from the bytes: webp, jpeg, png, gif, avif; never SVG or HTML. The migration's CHECK holds the same five.
- **GC**, once a day, two set-based statements in one transaction. `MarkLifePhotos` reads every UUID out of the records' `data` with one
  regular expression (linear in their size, lower-case ids, as clients write them) and joins it to the photos of the same workspace: it sets
  `unused_since` where the mention is gone and clears it where it is back. `DeleteUnusedLifePhotos` deletes the rows unused for more than 30
  days and puts their prefixes in the `blob_deletion` outbox once (the server writes the objects itself: there is no late PUT to catch), then
  `NOTIFY`. A workspace without access at `now` loses nothing, as in the attachments' GC.
- **Non-obvious:**
  - No error of `Fetch` names the address or tells why it was not reached. `Links.Add` refuses a picture under 24 px a side: catalogues
    answer a missing cover with one empty pixel.
  - A photo uploaded again after its deletion (an undo weeks later): `Reserve` removes the pending outbox row of its prefix, which would take
    the new object. `Keep` clears `unused_since` of one that still stands.
  - A photo is counted against the quota until the first daily run after its record is gone.
