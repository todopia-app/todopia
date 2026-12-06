// GFM pipe tables in the description's markdown (the polish amendment of spec M2c §6.5, 2026-11-17):
// the canonical text a table is written as. Pure helpers, part of the lazy table chunk (`tables.ts`),
// unit-tested in `table-markdown.test.ts`.
//
// The canonical form is compact: `| a | b |`, a delimiter row of `---` per column (`:---`, `:---:`,
// `---:` for an alignment), every row as wide as the widest, no padding to column widths (a change
// to one cell changes one line of the stored text). The first row is always the header row (GFM has
// no table without one).

export type Align = "left" | "center" | "right" | null;

/** One cell: its inline markdown (as the editor's inline renderers wrote it) and its alignment. */
export interface Cell {
  md: string;
  align: Align;
}

const DELIMITER: Record<string, string> = { left: ":---", center: ":---:", right: "---:" };

/**
 * A cell's inline markdown as one table-cell text: a line break (a hard break, written as two spaces
 * and a newline) becomes `<br>`, which reads back as a hard break; a `|` not already escaped becomes
 * `\|`. A backslash pair (`\\`, `\*` …) is kept as is, so an escape the inline renderer wrote is never
 * split.
 */
export function cellMarkdown(md: string): string {
  return md
    .trim()
    .replace(/[ \t]*\n[ \t]*/g, "<br>")
    .replace(/\\.|\|/g, (m) => (m === "|" ? "\\|" : m));
}

/** The table as canonical GFM; `rows[0]` is the header row. Empty for a table without cells. */
export function tableMarkdown(rows: readonly (readonly Cell[])[]): string {
  const width = Math.max(0, ...rows.map((r) => r.length));
  if (width === 0) return "";
  const columns = Array.from({ length: width }, (_, i) => i);
  // A column's alignment is its header cell's, else the first aligned cell's below it.
  const align = columns.map((i) => rows.find((r) => r[i]?.align)?.[i]?.align ?? null);
  const line = (texts: string[]) => `|${texts.map((t) => (t === "" ? " " : ` ${t} `)).join("|")}|`;
  const row = (r: readonly Cell[]) => line(columns.map((i) => cellMarkdown(r[i]?.md ?? "")));
  return [row(rows[0]!), line(align.map((a) => (a ? DELIMITER[a]! : "---"))), ...rows.slice(1).map(row)].join("\n");
}
