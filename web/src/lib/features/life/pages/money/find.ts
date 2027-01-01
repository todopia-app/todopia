/** What a line of the list can be found by. */
export interface Findable {
  /** Its name, category and account. */
  said: string;
  /** In the main currency and in the account's. */
  sums: readonly number[];
}

const plain = (text: string): string => text.toLowerCase().replaceAll('ё', 'е');

/** Every word is somewhere in what the line says, or its sum begins with it: `coffee cash`, `3,20`. */
export function findLines<T extends Findable>(lines: readonly T[], query: string): T[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return lines.filter(({ said, sums }) => {
    const text = plain(said);
    return words.every((word) => {
      const sum = /^\d+(?:[.,]\d*)?$/.test(word) ? word.replace(',', '.') : null;
      return text.includes(word) || (sum !== null && sums.some((one) => one.toFixed(2).startsWith(sum)));
    });
  });
}
