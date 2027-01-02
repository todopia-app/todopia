// The device store's name: the only part of `lib/blob` the shell holds. The account controller deletes
// the database with the main one (sign-out, a user switch, an account deletion; M5d A17) through
// `sync`'s `deleteLocalData(factory, BLOBS_DB)`; the rest of this directory stays in the lazy
// `attachments-effects` chunk (`scripts/check-entry.mjs`, `blobSources`); `db.ts` keeps its own copy of
// the literal (`db.test.ts` checks they agree).

/** The device store's IndexedDB database, separate from `todopia` (owned by `sync/persistence.ts`). */
export const BLOBS_DB = "todopia-blobs";

/** The device's database of the life pages' pictures (`life/photo-disk.ts`), wiped with the attachments' at sign-out. */
export const LIFE_PHOTOS_DB = "todopia-life-photos";

/** And the one of the person's own books (`life/book-files.ts`), wiped with them. */
export const LIFE_BOOKS_DB = "todopia-life-books";
