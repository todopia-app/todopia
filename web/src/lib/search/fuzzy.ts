import { normalize } from "./normalize";

/** A row the palette can match: a title and extra words that find it but are never shown. */
export interface Matchable {
  text: string;
  keywords?: readonly string[];
}

/** `ranges` are [start, end) UTF-16 indices into the ORIGINAL `text` (for bold highlighting),
 *  sorted and non-overlapping. A match found only through a keyword has none. */
export interface Match {
  score: number;
  ranges: ReadonlyArray<readonly [number, number]>;
}

// Scoring (spec M4a §5.3). A word's score is a tier plus a per-character alignment score; tiers
// are far apart so a better tier always wins, and every title match is above every keyword match.
const TIER_PREFIX = 3000; // the word is an exact prefix of a title word
const TIER_WORD_START = 2000; // a subsequence whose first character starts a word
const TIER_INNER = 1000; // any other subsequence
const TITLE_BAND = 100_000; // added to a title match; a keyword match stays below it
const FIRST_WORD = 30; // a prefix on the title's first word
const CHAR = 1;
const AT_WORD_START = 8;
const CONTIGUOUS = 5;
const PER_PREFIX_CHAR = 14;

/** A normalized string with the map back to the original one. */
interface Prepared {
  /** Normalized text. */
  t: string;
  /** `starts[i]` / `ends[i]`: the original [start, end) of the character that produced `t[i]`. */
  starts: number[];
  ends: number[];
  /** `wordStart[i]`: `t[i]` begins a word (the text start, or after a non-letter/digit). */
  wordStart: boolean[];
}

const ALNUM = /[\p{L}\p{N}]/u;
const MARK = /^\p{M}$/u;

function isAlnum(code: number, c: string): boolean {
  if (code < 0x80) return (code >= 48 && code <= 57) || (code >= 97 && code <= 122) || (code >= 65 && code <= 90);
  return ALNUM.test(c);
}

// Normalizing character by character keeps a 1:1 index mapping into the original: NFD plus mark
// stripping can change the length (`é` -> `e`, a decomposed `e` + mark -> `e`), so each original
// character (with the combining marks that follow it) maps to the normalized units it produces.
function prepare(original: string): Prepared {
  let t = "";
  const starts: number[] = [];
  const ends: number[] = [];
  let i = 0;
  while (i < original.length) {
    const start = i;
    const first = original.charCodeAt(i);
    if (first < 0x80) {
      // ASCII (the common case): one unit in, one unit out, no combining marks to follow
      const c = original[i]!;
      i++;
      if (i >= original.length || original.charCodeAt(i) < 0x300) {
        t += c.toLowerCase();
        starts.push(start);
        ends.push(i);
        continue;
      }
    } else {
      i += original.codePointAt(i)! > 0xffff ? 2 : 1;
    }
    while (i < original.length) {
      const cp = original.codePointAt(i)!;
      if (cp < 0x300 || !MARK.test(String.fromCodePoint(cp))) break;
      i += cp > 0xffff ? 2 : 1;
    }
    const part = normalize(original.slice(start, i));
    for (let k = 0; k < part.length; k++) {
      starts.push(start);
      ends.push(i);
    }
    t += part;
  }
  const wordStart: boolean[] = [];
  for (let k = 0; k < t.length; k++) wordStart.push(k === 0 || !isAlnum(t.charCodeAt(k - 1), t[k - 1]!));
  return { t, starts, ends, wordStart };
}

interface PreparedRow {
  title: Prepared;
  keywords: Prepared[];
}

// Rows are prepared once, not per keystroke: `prepareRows` does it up front (the palette calls it
// when it opens, with the open's fresh row objects), and a row matched without it is prepared on
// first use. The cache dies with the row.
const cache = new WeakMap<Matchable, PreparedRow>();

function preparedRow(row: Matchable): PreparedRow {
  let p = cache.get(row);
  if (!p) {
    p = { title: prepare(row.text), keywords: (row.keywords ?? []).map(prepare) };
    cache.set(row, p);
  }
  return p;
}

/** Normalize and cache every row now, so the first keystroke costs no more than later ones. */
export function prepareRows(rows: readonly Matchable[]): void {
  for (const row of rows) preparedRow(row);
}

function isSubsequence(w: string, t: string): boolean {
  let j = 0;
  for (let i = 0; i < t.length && j < w.length; i++) if (t[i] === w[j]) j++;
  return j === w.length;
}

interface Found {
  score: number;
  /** Normalized indices of the matched characters, ascending. */
  idx: number[];
}

/** The best subsequence alignment of `w` in `p.t`; `anchored` requires the first character to
 *  start a word. Characters at word starts and contiguous with the previous one score extra. */
function align(w: string, p: Prepared, anchored: boolean): Found | null {
  const { t, wordStart } = p;
  const n = t.length;
  const m = w.length;
  const score = new Int32Array(m * n).fill(-1);
  const from = new Int32Array(m * n).fill(-1);
  for (let j = 0; j < n; j++) {
    if (t[j] === w[0] && (!anchored || wordStart[j])) {
      score[j] = CHAR + (wordStart[j] ? AT_WORD_START : 0);
    }
  }
  for (let i = 1; i < m; i++) {
    const row = i * n;
    const prev = row - n;
    let bestK = -1; // best previous-row cell strictly before j - 1
    for (let j = 1; j < n; j++) {
      const k = j - 2;
      if (k >= 0 && score[prev + k]! >= 0 && (bestK < 0 || score[prev + k]! > score[prev + bestK]!)) bestK = k;
      if (t[j] !== w[i]) continue;
      const gain = CHAR + (wordStart[j] ? AT_WORD_START : 0);
      const contiguous = score[prev + j - 1]! >= 0 ? score[prev + j - 1]! + gain + CONTIGUOUS : -1;
      const gap = bestK >= 0 ? score[prev + bestK]! + gain : -1;
      if (contiguous < 0 && gap < 0) continue;
      if (contiguous >= gap) {
        score[row + j] = contiguous;
        from[row + j] = j - 1;
      } else {
        score[row + j] = gap;
        from[row + j] = bestK;
      }
    }
  }
  const last = (m - 1) * n;
  let end = -1;
  for (let j = 0; j < n; j++) if (score[last + j]! >= 0 && (end < 0 || score[last + j]! > score[last + end]!)) end = j;
  if (end < 0) return null;
  const idx = Array.from({ length: m }, () => 0);
  let j = end;
  for (let i = m - 1; i >= 0; i--) {
    idx[i] = j;
    j = from[i * n + j]!;
  }
  return { score: score[last + end]!, idx };
}

/** Best way `w` matches `p`, with the tier: prefix of a word, then word-anchored subsequence,
 *  then any subsequence. `null` when it is not even a subsequence. */
function matchWord(w: string, p: Prepared): Found | null {
  const { t, wordStart } = p;
  let first = true;
  for (let i = 0; i < t.length; i++) {
    if (!wordStart[i]) continue;
    if (t.startsWith(w, i)) {
      const idx = Array.from({ length: w.length }, (_, k) => i + k);
      return { score: TIER_PREFIX + PER_PREFIX_CHAR * w.length + (first ? FIRST_WORD : 0), idx };
    }
    first = false;
  }
  if (!isSubsequence(w, t)) return null;
  const anchored = align(w, p, true);
  if (anchored) return { score: TIER_WORD_START + anchored.score, idx: anchored.idx };
  const inner = align(w, p, false);
  return inner && { score: TIER_INNER + inner.score, idx: inner.idx };
}

/** Normalized indices of one match to original [start, end) ranges, one per contiguous run. */
function runs(idx: readonly number[], p: Prepared): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let a = 0;
  for (let k = 1; k <= idx.length; k++) {
    if (k < idx.length && idx[k] === idx[k - 1]! + 1) continue;
    out.push([p.starts[idx[a]!]!, p.ends[idx[k - 1]!]!]);
    a = k;
  }
  return out;
}

function merge(ranges: Array<[number, number]>): Array<[number, number]> {
  ranges.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out: Array<[number, number]> = [];
  for (const r of ranges) {
    const top = out[out.length - 1];
    if (top && r[0] <= top[1]) top[1] = Math.max(top[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

/** Match `query` against a row: the query is split on whitespace and every word must match, as
 *  a subsequence, the row's title or one of its keywords. `null` when a word matches neither.
 *  An exact prefix of a title word scores highest, then a subsequence starting at a word start,
 *  then an inner one; contiguous runs and word starts add; a keyword match scores below any title
 *  match. Equal scores are the caller's to order (stable sort keeps registry order). */
export function matchQuery(query: string, row: Matchable): Match | null {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return { score: 0, ranges: [] };
  const p = preparedRow(row);
  let total = 0;
  const ranges: Array<[number, number]> = [];
  for (const w of words) {
    const inTitle = matchWord(w, p.title);
    if (inTitle) {
      total += TITLE_BAND + inTitle.score;
      ranges.push(...runs(inTitle.idx, p.title));
      continue;
    }
    let best = -1;
    for (const k of p.keywords) {
      const found = matchWord(w, k);
      if (found && found.score > best) best = found.score;
    }
    if (best < 0) return null;
    total += best;
  }
  return { score: total, ranges: merge(ranges) };
}
