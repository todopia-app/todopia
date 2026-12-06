// Block-level escaping for the serialised markdown (spec M2c §6.5; owner's ruling E1 and the Task 1
// review). @tiptap/markdown escapes only inline syntax (`\ ` * _ [ ] ~`), so text that looks like a
// block marker would come back as a heading, a list, a rule, a table or code: the description would
// change when merely opened and saved. The paragraph rules follow prosemirror-markdown's
// start-of-line escapes. Every line of a paragraph's markdown is a line start (the first line, and
// every line after a hard break or a soft line break); a list item or a quote only prefixes it. A
// backslash before ASCII punctuation always reads back as the literal character, so an escape is
// never lossy; the patterns are tight only to keep the text readable.

const RULES: readonly [RegExp, string][] = [
  // ATX heading: one to six `#` followed by a space or the end of the line.
  [/^(#{1,6})(?=[ \t]|$)/, "\\$1"],
  // Bullet list item: `-`, `+` or `*` followed by a space or the end of the line.
  [/^([-+*])(?=[ \t]|$)/, "\\$1"],
  // Ordered list item: up to nine digits, `.` or `)`, then a space or the end of the line.
  [/^(\d{1,9})([.)])(?=[ \t]|$)/, "$1\\$2"],
  // Block quote (text writes `>` as `&gt;`; kept for completeness).
  [/^>/, "\\>"],
  // Thematic break: three or more of the same `-`, `*` or `_`, spaces allowed between them.
  [/^([-*_])(?=(?:[ \t]*\1){2,}[ \t]*$)/, "\\$1"],
];

/** Rules for a line after the paragraph's first, which can end the paragraph's previous line. */
const AFTER_BREAK: readonly [RegExp, string][] = [
  // Setext underline (`=` → H1, `-` → H2): the line before would become a heading.
  [/^([=-])(?=[=-]*[ \t]*$)/, "\\$1"],
  // GFM table delimiter row (`--- | ---`, `| :-- |`): the line before would become a table header.
  [/^(\|?[ \t]*:?)-(?=-*:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$)/, "$1\\-"],
];

/** Markdown drops up to three leading spaces of a paragraph line and reads four as code: the first one is written as an entity. */
const LEADING_SPACE: Record<string, string> = { " ": "&#32;", "\t": "&#9;" };

/** Escapes the block markers at the start of every line of one paragraph's markdown. */
export function escapeLineStarts(md: string): string {
  return md
    .split("\n")
    .map((line, i) => {
      const lead = LEADING_SPACE[line[0] ?? ""];
      if (lead) return lead + line.slice(1);
      for (const [re, to] of i > 0 ? [...RULES, ...AFTER_BREAK] : RULES) {
        if (re.test(line)) return line.replace(re, to);
      }
      return line;
    })
    .join("\n");
}

/** Escapes what would read as an ATX closing sequence (` #`, ` ##` …) at the end of a heading's markdown. */
export function escapeHeadingEnd(md: string): string {
  return md.replace(/([ \t])(#+[ \t]*)$/, "$1\\$2");
}

/** A code fence of backticks one longer than any backtick run that starts a line of `code` (at least three). */
export function codeFence(code: string): string {
  let longest = 0;
  for (const m of code.matchAll(/^ {0,3}(`+)/gm)) longest = Math.max(longest, m[1]!.length);
  return "`".repeat(Math.max(3, longest + 1));
}
