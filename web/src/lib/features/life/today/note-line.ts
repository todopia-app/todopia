import { beginning, readMarkdown } from '../pages/notes/markdown';

/** A note in one line: its lines between commas, without their marks. */
export const noteLine = (text: string, comma = ', '): string =>
  readMarkdown(beginning(text))
    .flatMap((block) => ('items' in block ? block.items : [block.pieces]))
    .map((pieces) => pieces.map((piece) => piece.text).join('').trim())
    .filter(Boolean)
    .join(comma);
