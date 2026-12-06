import { normalize } from "./normalize";

type Ranges = Array<readonly [number, number]>;

// The index's tokenizer (MiniSearch's default), so a term means the same word here as in the index.
const WORD = /[^\n\r\p{Z}\p{P}]+/gu;

/** The words of `text` whose normalized form is one of `wanted`, lazily, as [start, end) ranges;
 *  the scan ends at the first word that starts at or after `bound.end` (a caller may lower it
 *  while it consumes the matches). */
function* matched(
  text: string,
  wanted: ReadonlySet<string>,
  bound: { end: number } = { end: Infinity },
): Generator<readonly [number, number]> {
  for (const m of text.matchAll(WORD)) {
    if (m.index >= bound.end) return;
    if (wanted.has(normalize(m[0]))) yield [m.index, m.index + m[0].length];
  }
}

/** Whether `text` has at least one searchable word (a term the index would keep). */
export function hasTerms(text: string): boolean {
  for (const m of text.matchAll(WORD)) if (normalize(m[0]) !== "") return true;
  return false;
}

/**
 * The ranges of the words of `text` whose normalized form is one of `terms` (the index's matched
 * terms). Ranges index the ORIGINAL text, whole words: a decomposed character or `ё` never
 * splits one. Shared by the worker's snippets and the results' titles.
 */
export function markTerms(text: string, terms: readonly string[]): Ranges {
  if (terms.length === 0 || text === "") return [];
  return [...matched(text, new Set(terms))];
}

const ELLIPSIS = "…";
/** How far before the first match a snippet may start. */
const LEAD = 30;
const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c);
const MARK = /^\p{M}$/u;
/** `end` would cut a surrogate pair or part a combining mark from its base letter. */
const splits = (text: string, end: number) => {
  const code = text.charCodeAt(end);
  return (code >= 0xdc00 && code <= 0xdfff) || (code >= 0x300 && MARK.test(text[end]!));
};

/**
 * About `width` characters of `text` around the first matched word: starting at a word boundary at
 * most 30 characters before it, `…` where the text is cut (counted in the width), with the ranges
 * of the matched words inside it. Line breaks become spaces (one for one, so no range moves).
 * Scanning stops once the window is filled, so a long description costs no more than a short one.
 * `undefined` when no word matches. A match longer than the window gets no range.
 */
export function snippet(
  text: string,
  terms: readonly string[],
  width = 90,
): { text: string; ranges: Ranges } | undefined {
  if (terms.length === 0) return undefined;
  const bound = { end: Infinity };
  const scan = matched(text, new Set(terms), bound);
  const head = scan.next();
  if (head.done) return undefined;
  const first = head.value;

  let start = Math.max(0, first[0] - LEAD);
  // move forward to the start of a word (never past the match)
  while (start > 0 && start < first[0] && !(isSpace(text[start - 1]) && !isSpace(text[start]))) start++;
  const lead = start > 0 ? ELLIPSIS : "";

  let end = Math.min(text.length, start + width - lead.length);
  if (end < text.length) {
    end = Math.min(text.length, start + width - lead.length - ELLIPSIS.length);
    // back up to a word boundary, but keep the first match whole
    let cut = end;
    while (cut > first[1] && !isSpace(text[cut])) cut--;
    if (cut > first[1]) end = cut;
    while (end > first[1] && splits(text, end)) end--;
  }
  const trail = end < text.length ? ELLIPSIS : "";
  bound.end = end;

  const body = text.slice(start, end).replace(/\s/g, " ").trimEnd();
  const ranges: Ranges = [];
  for (let m: readonly [number, number] | undefined = first; m; m = scan.next().value) {
    if (m[0] >= start && m[1] <= start + body.length) ranges.push([m[0] - start + lead.length, m[1] - start + lead.length]);
  }
  return { text: lead + body + trail, ranges };
}
