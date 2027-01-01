import { inlineText } from '../../../../search/markdown';

export interface Piece {
  text: string;
  bold: boolean;
}
interface List {
  kind: 'bullets' | 'numbers';
  items: Piece[][];
}
export type Block = { kind: 'heading' | 'paragraph'; pieces: Piece[] } | List;

/** The stars hug the words, so `2 ** 3 ** 4` stays as it is. */
const BOLD = /(\*\*(?!\s)[^*]+(?<!\s)\*\*)/;
/** Of a list in a list too, and of things to tick. */
const LIST_ITEM = /^\s*(?:([-*+])|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)/;
/** Lines that are only drawn: a rule, a code block's fence, the line under a table's head. */
const DRAWN = /^\s*(?:([-*_])(?:\s*\1){2,}|(?:```|~~~).*|\|?(?:\s*:?-+:?\s*\|)+\s*(?::?-+:?)?)\s*$/;

/**
 * A note as its card shows it: headings, lists and bold words of its Markdown, everything else as plain words.
 * It returns data and the page draws it as text, so nothing a person types can become HTML.
 */
export function readMarkdown(text: string): Block[] {
  const blocks: Block[] = [];
  /** The list the last line belonged to. */
  let list: List | undefined;

  for (const line of text.split('\n')) {
    if (DRAWN.test(line)) continue;
    const item = line.match(LIST_ITEM);
    if (item) {
      const kind = item[1] ? 'bullets' : 'numbers';
      if (list?.kind !== kind) {
        list = { kind, items: [] };
        blocks.push(list);
      }
      list.items.push(piecesOf(item[2]!));
      continue;
    }
    list = undefined;
    const heading = line.match(/^#{1,6}\s+(.*)/);
    const pieces = piecesOf(heading ? heading[1]! : wordsOf(line));
    if (pieces.some((piece) => piece.text.trim())) blocks.push({ kind: heading ? 'heading' : 'paragraph', pieces });
  }
  return blocks;
}

/** A quote without its mark, a table's row as its cells. */
const wordsOf = (line: string): string =>
  line
    .replace(/^\s*(?:>\s*)+/, '')
    .replace(/^\s*\|(.*)\|\s*$/, (_, cells: string) => cells.split('|').map((cell) => cell.trim()).filter(Boolean).join(' · '));

/** Splitting by a captured group puts what matched at the odd places. */
const piecesOf = (line: string): Piece[] =>
  line
    .split(BOLD)
    .map((part, i) => (i % 2 ? { text: inlineText(part.slice(2, -2).replace(/^\{#[0-9a-fA-F]{6}\}/, '')), bold: true } : { text: inlineText(part), bold: false }))
    .filter((piece) => piece.text !== '');

/** How much of a note stands on its card: a hundred of them scroll, and the rest is a click away. */
const LINES = 18;
const LETTERS = 700;

export function beginning(text: string): string {
  const whole = text.trimEnd();
  let start = whole.slice(0, LETTERS);
  if (start.length < whole.length) start = start.replace(/\S*$/, '').replace(/!?\[[^\]\n]*(?:\]\([^)\n]*)?$/, '');
  start = start.split('\n').slice(0, LINES).join('\n').trimEnd();
  // One word of seven hundred letters has no end to cut at.
  return start.length === whole.length ? whole : `${start || whole.slice(0, LETTERS)}…`;
}
