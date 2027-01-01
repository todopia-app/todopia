// Markdown reduced to plain text for the search index (spec M4a §7.2): a small own function, no
// markdown library. Not a parser: it drops the markup that would otherwise become search terms
// (markers, link targets) and keeps every word the user wrote.

const FENCE = /^\s*(```|~~~)/;
const RULE = /^\s*([-*_=])(\s*\1){2,}\s*$/;
const BLOCK_MARKER = /^\s*(?:(?:>\s*)+|#{1,6}\s+|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)+/;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

// The editor stores & < > as named entities and a leading space or tab as a numeric one
// (`widgets/editor/escape.ts`); left alone they would index as the terms `amp`, `lt`, `32`.
// One pass, so `&amp;lt;` decodes to `&lt;` and not further. Unknown names and invalid code
// points stay as written.
function decodeEntities(s: string): string {
  return s.replace(/&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|(amp|lt|gt|quot|apos));/g, (whole, dec?: string, hex?: string, name?: string) => {
    if (name) return ENTITIES[name]!;
    const cp = dec !== undefined ? Number(dec) : parseInt(hex!, 16);
    return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : whole;
  });
}

/** One line without its inline markers, links as their words. What nothing below may touch goes through `keep`. */
function unmarked(s: string, keep: (s: string) => string): string {
  // protected first, so nothing below touches them: backslash escapes and code spans
  s = s.replace(/\\([\\`*_{}[\]()#+\-.!|>~<=])/g, (_, c: string) => keep(c));
  s = s.replace(/`+([^`]+?)`+/g, (_, c: string) => keep(c));
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/!\[([^\]]*)\]\[[^\]]*\]/g, "$1");
  s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1");
  // Highlight markers (`==text==`, TickTick `=={#rrggbb}text==`, legacy imported `**{#rrggbb}text**`).
  s = s.replace(/\*\*\{#[0-9a-fA-F]{6}\}([^\n]+?)(?<=\S)\*\*/g, "$1");
  s = s.replace(/(?<!=)==(?:\{#[0-9a-fA-F]{6}\})?(?=[^\s=])([^=\n]+?)(?<=[^\s=])==(?!=)/g, "$1");
  // Word characters in any script: `привет_мир_тест` is one word, not emphasis.
  s = s.replace(/(?<![\p{L}\p{N}_*])\*{1,3}(?=\S)([^*]+?)(?<=\S)\*{1,3}(?![\p{L}\p{N}_*])/gu, "$1");
  s = s.replace(/(?<![\p{L}\p{N}_])_{1,3}(?=\S)([^_]+?)(?<=\S)_{1,3}(?![\p{L}\p{N}_])/gu, "$1");
  s = s.replace(/~~(?=\S)(.+?)(?<=\S)~~/g, "$1");
  return s;
}

const restored = (s: string, stash: readonly string[]): string => decodeEntities(s.replace(/\uE000(\d+)\uE001/g, (_, i: string) => stash[Number(i)]!));

/** One line of a description as it is read, its spaces kept: pictures go, the rest as `plainText` does it. */
export function inlineText(line: string): string {
  const stash: string[] = [];
  return restored(unmarked(line.replace(/!\[[^\]]*\]\([^)]*\)/g, ""), (s) => `\uE000${stash.push(s) - 1}\uE001`), stash);
}

/** Plain text of a markdown description: heading, list and quote markers dropped, link and image
 *  text kept without the URL, emphasis and code markers dropped, code text kept, whitespace
 *  collapsed, the entities the editor writes decoded. Text that merely looks like HTML stays as it is. */
export function plainText(md: string): string {
  const stash: string[] = [];
  const keep = (s: string) => `\uE000${stash.push(s) - 1}\uE001`;
  const lines: string[] = [];
  let fenced = false;
  for (const raw of md.split(/\r?\n/)) {
    if (FENCE.test(raw)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) {
      lines.push(keep(raw));
      continue;
    }
    if (RULE.test(raw)) continue;
    lines.push(unmarked(raw.replace(BLOCK_MARKER, ""), keep));
  }
  return restored(lines.join(" "), stash)
    .replace(/\s+/g, " ")
    .trim();
}
