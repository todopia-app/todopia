/** One thing per line, or separated by commas: `Reply to Ana, book the dentist` → two tasks. */
export const linesOf = (text: string): string[] =>
  text
    .split(/\n|,\s+/)
    .map((line) => line.trim())
    .filter(Boolean);
