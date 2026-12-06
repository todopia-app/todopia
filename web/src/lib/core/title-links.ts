// Pure markdown link scanner and URL scheme validator for task titles and descriptions
// (spec 2026-12-02-task-links-design.md). Lives in `core/` (rank 1, zero dependencies).
// Only `plainTitle` and `safeLinkHref` live here so the app shell never pays for full segment / bare-URL parsing
// (which lives in `title-links-parse.ts` for the lazy `task-editor` chunk).

export type TitleSegment =
  | { kind: "text"; text: string }
  | { kind: "link"; text: string; href: string };

// CommonMark ASCII punctuation backslash escapes (used inside markdown link labels, e.g. TickTick's `\.`).
const MD_ESCAPE = /\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g;
const HTTP_START = /^https?:\/\//i;

function hasBadUrlChar(s: string): boolean {
  if (/\s/.test(s)) return true;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c <= 0x1f || c === 0x7f) return true;
  }
  return false;
}

/**
 * Validates a link target against the allowed external schemes (`http:`, `https:`, `mailto:`).
 * Rejects control characters, whitespace, relative paths, `att:`, and scriptable schemes.
 */
export function safeLinkHref(raw: string): string | null {
  if (!raw || hasBadUrlChar(raw)) return null;
  if (/^mailto:/i.test(raw)) return raw.length > 7 ? raw : null;
  if (!HTTP_START.test(raw)) return null;
  try {
    const u = new URL(raw);
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname !== "" ? raw : null;
  } catch {
    return null;
  }
}

function unescapeLabel(label: string): string {
  return label.includes("\\") ? label.replace(MD_ESCAPE, "$1") : label;
}

/**
 * Tries to parse `[label](dest ["title"])` starting at `start` (`raw[start] === "["`).
 * Returns `null` when `start` does not form a complete `[...](...)` construct; returns `{ end, segment }`
 * when it does (with `segment: null` if the construct must stay literal text, e.g. image, empty label, or unsafe URL).
 */
export function scanMarkdownLink(raw: string, start: number): { end: number; segment: TitleSegment | null } | null {
  const n = raw.length;
  // Find the matching unescaped `]`, allowing balanced nested `[...]` inside labels (e.g. `[Video [2026]](url)`).
  let j = start + 1;
  let brackets = 0;
  while (j < n) {
    const ch = raw[j]!;
    if (ch === "\\") {
      j += 2;
      continue;
    }
    if (ch === "[") {
      brackets++;
    } else if (ch === "]") {
      if (brackets === 0) break;
      brackets--;
    }
    j++;
  }
  if (j >= n || raw[j + 1] !== "(") return null;

  const label = raw.slice(start + 1, j);
  let k = j + 2;
  while (k < n && (raw[k] === " " || raw[k] === "\t")) k++;

  let dest = "";
  let malformed = false;
  if (k < n && raw[k] === "<") {
    const closeAngle = raw.indexOf(">", k + 1);
    if (closeAngle < 0) return null;
    dest = raw.slice(k + 1, closeAngle);
    k = closeAngle + 1;
  } else {
    const destStart = k;
    let depth = 0;
    while (k < n) {
      const ch = raw[k]!;
      if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") break;
      if (ch === "(") {
        depth++;
      } else if (ch === ")") {
        if (depth === 0) break;
        depth--;
      }
      k++;
    }
    dest = raw.slice(destStart, k);
  }

  while (k < n && (raw[k] === " " || raw[k] === "\t")) k++;
  // Optional CommonMark quoted title: `"..."` or `'...'`.
  if (k < n && (raw[k] === '"' || raw[k] === "'")) {
    const quote = raw[k]!;
    k++;
    while (k < n && raw[k] !== quote) {
      if (raw[k] === "\\") k++;
      k++;
    }
    if (k >= n) return null;
    k++; // closing quote
    while (k < n && (raw[k] === " " || raw[k] === "\t")) k++;
  } else if (k < n && raw[k] !== ")") {
    // Unquoted garbage (e.g. whitespace inside URL): consume to `)` and keep literal.
    malformed = true;
    const close = raw.indexOf(")", k);
    if (close < 0) return null;
    k = close;
  }

  if (k >= n || raw[k] !== ")") return null;
  const end = k + 1;

  // Skip image syntax `![alt](url)`, empty/whitespace labels, malformed destinations, and unsafe schemes.
  if (malformed || (start > 0 && raw[start - 1] === "!") || label.trim() === "") {
    return { end, segment: null };
  }
  const href = safeLinkHref(dest);
  if (!href) return { end, segment: null };
  return { end, segment: { kind: "link", text: unescapeLabel(label), href } };
}

/** Clean display text of a task title: markdown links become their unescaped labels; plain titles return `raw` unchanged. */
export function plainTitle(raw: string): string {
  if (!raw.includes("](")) return raw;
  let out = "";
  let i = 0;
  let textStart = 0;
  while (i < raw.length) {
    if (raw[i] === "[") {
      const md = scanMarkdownLink(raw, i);
      if (md) {
        if (md.segment) {
          out += raw.slice(textStart, i) + md.segment.text;
          textStart = md.end;
        }
        i = md.end;
        continue;
      }
    }
    i++;
  }
  return textStart === 0 ? raw : out + raw.slice(textStart);
}
