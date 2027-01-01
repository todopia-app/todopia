/** A list with a fixed length: a translation with one line less does not compile. */
export const texts = <T extends string[]>(...lines: T): Readonly<{ [K in keyof T]: string }> => lines as Readonly<{ [K in keyof T]: string }>;

/**
 * Cuts `*3* of 8 glasses` into its pieces, `['', '3', ' of 8 glasses']`: what stands at the odd places is set apart, as
 * bold letters, a button or a picture.
 */
export const piecesOf = (text: string): string[] => text.split('*').map((piece) => piece.replaceAll(STAR, '*'));

const STAR = '\uE000';
/** Words of a person on their way into such a text: their own stars cut nothing. */
export const guarded = (words: string): string => words.replaceAll('*', STAR);
