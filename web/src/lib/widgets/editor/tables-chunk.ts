import { lazy } from "./lazy";
import type * as TablesModule from "./tables";

// The loader of the lazy table chunk (`tables.ts`, the polish amendment of spec M2c §6.5), inside the
// editor chunk. The editor never parses markdown that contains a table without it: @tiptap/markdown
// drops a table it has no node for, so the text would lose it on the next save.

export type Tables = typeof TablesModule;

/**
 * A line that can be a GFM table's delimiter row, after any quote markers and indentation: only
 * `|`, `:`, `-` and blanks, with a `-` and a `|` or `:`. A superset of what marked reads as one (a
 * false positive only loads the chunk); the escaped rows `SafeParagraph` writes (`\---`) never match;
 * a CRLF line ending is allowed (text from other clients or imports).
 */
const DELIMITER_ROW = /^[ \t>]*(?=[^\n]*[|:])(?=[^\n]*-)[ \t|:-]+\r?$/m;

/** The markdown may contain a GFM table. */
export const hasTable = (md: string): boolean => DELIMITER_ROW.test(md);

const chunk = lazy(() => import("./tables"));

/** The table chunk once `loadTables()` has resolved, else `undefined`. */
export const loadedTables: () => Tables | undefined = chunk.loaded;

/** Loads the table chunk once (memoised; a failed import is not kept, so the next call retries). */
export const loadTables: () => Promise<Tables> = chunk.load;
