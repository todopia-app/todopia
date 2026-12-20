// What the cover picker searches when it opens on a task (task cover spec §5.1, A31): the task's title,
// made fit for the proxy's query. Pure. Split from `cover.ts` for the reason `cover-credit.ts` is: only
// the lazy cover picker reads it, so the shell does not carry it.

/** The proxy's longest query in runes (`coverapi.maxQuery`, spec §7.1). */
export const MAX_QUERY_RUNES = 100;

/** A link: a title may hold one, and a search for an address finds nothing. */
const LINK = /\b(?:https?:\/\/|www\.)\S+/giu;
/** White space, control characters (the proxy refuses them) and lone surrogates (invalid UTF-8). */
const NOISE = /[\s\p{Cc}\p{Cs}]+/gu;

/**
 * The text to search for a title: links dropped, white space (a newline too) collapsed to single spaces,
 * trimmed, and cut to `MAX_QUERY_RUNES` whole code points (never half a surrogate pair). A title of fewer than two
 * characters gives "" (the client never searches one character: the editorial grid shows).
 */
export function coverQuery(title: string): string {
  const text = title.replace(LINK, " ").replace(NOISE, " ").trim();
  const runes = Array.from(text);
  if (runes.length < 2) return "";
  return runes.slice(0, MAX_QUERY_RUNES).join("").trimEnd();
}
