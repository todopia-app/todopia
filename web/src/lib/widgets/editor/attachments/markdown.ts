import { parseRefTarget } from "../../../model/attachment";

// The markdown of a reference (M5d spec §4.2, A4, A39): `![name](att:<id>[?w=n])` or
// `[name](att:<id>)`. The nodes keep the exact source of their reference (`src`), so a description
// holding references reads and writes back byte for byte, whatever escaping or spelling another
// tool used for the name (Review Focus 4); only a size change rewrites the target's `?w=`.

/**
 * A reference at the start of `src`: marked's link label (balanced brackets, backslash escapes, code
 * spans), then an `att:` destination with a canonical id (anything after the id is still a
 * reference, `parseRefTarget`) and an optional title.
 */
const REF =
  /^(!?)\[((?:\[(?:\\[\s\S]|[^[\]\\])*\]|\\[\s\S]|`[^`]*`|[^[\]\\`])*?)\]\((att:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[^\s()]*)(?:[ \t]+(?:"[^"]*"|'[^']*'))?\)/;

export interface Ref {
  /** The reference's markdown, exactly as written. */
  src: string;
  image: boolean;
  id: string;
  /** `?w=` in per cent (20-100), null for the default size. */
  width: number | null;
  /** The label as text (escapes and entities resolved): the `alt` and the chip's name. */
  name: string;
}

/** The reference at the start of `src`, or undefined. */
export function readRef(src: string): Ref | undefined {
  const m = REF.exec(src);
  const t = m && parseRefTarget(m[3]!);
  return t ? { src: m![0], image: m![1] === "!", id: t.id, width: t.width ?? null, name: label(m![2]!) } : undefined;
}

let decoder: HTMLTextAreaElement | undefined;

/** Link text as text: a backslash before ASCII punctuation is dropped, an entity decoded (in one pass, as CommonMark reads it). */
function label(md: string): string {
  return md.replace(/\\([!-/:-@[-`{-~])|&(?:#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});/gi, (m, escaped?: string) => {
    if (escaped) return escaped;
    decoder ??= document.createElement("textarea");
    decoder.innerHTML = m;
    return decoder.value;
  });
}

/** `src` with its target's size set (`null`: the default, no `?w=`); anything else after the id goes. */
export function withWidth(src: string, width: number | null): string {
  return src.replace(/(\(att:[0-9a-f-]{36})[^\s)]*/, (_, target: string) => target + (width === null ? "" : `?w=${width}`));
}
