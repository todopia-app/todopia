import { InputRule, Mark, PasteRule, mergeAttributes, type Range } from "@tiptap/core";
import { t } from "../../core/i18n";

// Inline text highlighting (spec 2026-12-02-text-highlight-design.md): TickTick-compatible
// `==text==` (default yellow, `#ffe500`) and `=={#rrggbb}text==` coloured highlights, plus read
// support for legacy `**{#rrggbb}text**` produced by earlier TickTick imports before highlights
// existed. Stored as a `<mark>` mark (`color: string | null`) with `--hl` CSS variable styling so
// light, dark and all catalog themes adapt automatically via `color-scheme` and `light-dark()`.

export interface HighlightColor {
  /** Canonical lowercase `#rrggbb` hex stored in markdown, or `null` for the default yellow (`==text==`). */
  readonly value: string | null;
  /** Swatch hex displayed in the palette. */
  readonly swatch: string;
  /** Accessible name. */
  readonly label: string;
}

/** TickTick's signature yellow highlight colour. */
export const DEFAULT_HIGHLIGHT_HEX = "#ffe500";

/** Curated highlight palette offered in the editor's selection toolbar. */
export const HIGHLIGHT_COLORS: readonly HighlightColor[] = [
  { value: null, swatch: DEFAULT_HIGHLIGHT_HEX, label: t("Yellow") },
  { value: "#ff9f43", swatch: "#ff9f43", label: t("Orange") },
  { value: "#ff6b81", swatch: "#ff6b81", label: t("Red") },
  { value: "#4cd964", swatch: "#4cd964", label: t("Green") },
  { value: "#4da6ff", swatch: "#4da6ff", label: t("Blue") },
  { value: "#b388ff", swatch: "#b388ff", label: t("Purple") },
];

const HEX6 = /^#[0-9a-f]{6}$/i;
const HEX3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i;
const RGB = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([0-9.]+))?\s*\)$/i;

/** Normalises a valid hex or rgb() colour to lowercase `#rrggbb`, or `null` when absent/invalid/transparent. */
export function parseHexColor(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (HEX6.test(s)) return s.toLowerCase();
  const m3 = HEX3.exec(s);
  if (m3) return `#${m3[1]}${m3[1]}${m3[2]}${m3[2]}${m3[3]}${m3[3]}`.toLowerCase();
  const mr = RGB.exec(s);
  if (!mr) return null;
  if (mr[4] !== undefined && Number(mr[4]) <= 0) return null;
  const [r, g, b] = [Number(mr[1]), Number(mr[2]), Number(mr[3])];
  if (r > 255 || g > 255 || b > 255) return null;
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

export interface HighlightMatch {
  /** Exact matched source slice. */
  raw: string;
  /** Inner inline markdown content (without delimiters or `{#rrggbb}`). */
  text: string;
  /** Lowercase `#rrggbb` colour, or `null` for default yellow (`==text==`). */
  color: string | null;
}

const COLOR_PREFIX = /^\{#([0-9a-fA-F]{6})\}/;
const WS = /\s/;

/**
 * Scans from `from` on the first line of `src` for a closing 2-char delimiter (`==` or `**`),
 * skipping backslash escapes and inline code spans. Returns the closing index, or `-1`.
 */
function findClose(src: string, from: number, delim: "==" | "**"): number {
  const ch = delim[0]!;
  let i = from;
  while (i < src.length) {
    const c = src[i]!;
    if (c === "\n") return -1;
    if (c === "\\") {
      i += 2;
      continue;
    }
    if (c === "`") {
      let ticks = 1;
      while (src[i + ticks] === "`") ticks++;
      const close = src.indexOf("`".repeat(ticks), i + ticks);
      if (close > 0 && !src.slice(i + ticks, close).includes("\n")) {
        i = close + ticks;
        continue;
      }
      i += ticks;
      continue;
    }
    if (c === ch && src[i + 1] === ch) {
      if (i > from) {
        const prev = src[i - 1]!;
        if (!WS.test(prev) && (ch !== "=" || prev !== "=")) return i;
      }
    }
    i++;
  }
  return -1;
}

/**
 * Reads a highlight token at the start of `src`, or `undefined`:
 * - `=={#rrggbb}content==` (TickTick coloured highlight)
 * - `==content==` (standard yellow highlight)
 * - `**{#rrggbb}content**` (legacy TickTick import converted to bold before highlights existed)
 */
export function readHighlightToken(src: string): HighlightMatch | undefined {
  if (src.startsWith("==") && src[2] !== "=") {
    const cm = COLOR_PREFIX.exec(src.slice(2));
    const color = cm ? `#${cm[1]!.toLowerCase()}` : null;
    const bodyStart = cm ? 2 + cm[0].length : 2;
    const first = src[bodyStart];
    if (!first || first === "\n" || first === "=" || (!cm && WS.test(first))) return undefined;
    const end = findClose(src, bodyStart, "==");
    if (end < 0) return undefined;
    const text = src.slice(bodyStart, end);
    if (!text) return undefined;
    return { raw: src.slice(0, end + 2), text, color };
  }
  if (src.startsWith("**{#")) {
    const cm = COLOR_PREFIX.exec(src.slice(2));
    if (!cm) return undefined;
    const color = `#${cm[1]!.toLowerCase()}`;
    const bodyStart = 2 + cm[0].length;
    const first = src[bodyStart];
    if (!first || first === "\n") return undefined;
    const end = findClose(src, bodyStart, "**");
    if (end < 0) return undefined;
    const text = src.slice(bodyStart, end);
    if (!text) return undefined;
    return { raw: src.slice(0, end + 2), text, color };
  }
  return undefined;
}

/** Earliest index in `src` where a highlight token may start, or `-1`. */
export function findHighlightStart(src: string): number {
  const eq = src.indexOf("==");
  const legacy = src.search(/\*\*\{#[0-9a-fA-F]{6}\}/);
  if (eq < 0) return legacy;
  if (legacy < 0) return eq;
  return Math.min(eq, legacy);
}

// Input / paste regexes: match `=={#rrggbb}text==` or `==text==` on one line without whitespace
// touching plain `==` delimiters.
const INPUT_RE = /(?:^|\s)(==(?:\{#([0-9a-fA-F]{6})\})?([^\s=\n](?:[^=\n]*[^\s=\n])?)==)$/;
const PASTE_RE = /(?:^|\s)(==(?:\{#([0-9a-fA-F]{6})\})?([^\s=\n](?:[^=\n]*[^\s=\n])?)==)/g;

interface HighlightRuleParts {
  token: string;
  hex: string | undefined;
  text: string;
}

/** Replaces `[range.from, range.to)` with the inner text marked with `highlight` (exact offsets, no `indexOf` ambiguity). */
function applyHighlightRule(
  state: Parameters<InputRule["handler"]>[0]["state"],
  range: Range,
  fullLen: number,
  parts: HighlightRuleParts,
  type: import("@tiptap/pm/model").MarkType,
): void {
  const { token, hex, text } = parts;
  const lead = fullLen - token.length;
  const openLen = 2 + (hex ? 9 : 0); // `==` + optional `{#rrggbb}`
  const from = range.from + lead;
  const textStart = from + openLen;
  const textEnd = textStart + text.length;
  // Do not apply inside a mark that excludes highlight (e.g. inline code).
  const code = state.schema.marks.code;
  if (code && state.doc.rangeHasMark(from, Math.min(range.to, state.doc.content.size), code)) return;
  const attrs = hex ? { color: `#${hex.toLowerCase()}` } : { color: null };
  const { tr } = state;
  // In an InputRule the final `=` is not in the doc yet (`range.to === textEnd + 1`); in a PasteRule both are (`textEnd + 2`).
  if (textEnd < range.to) tr.delete(textEnd, range.to);
  tr.delete(from, textStart);
  tr.addMark(from, from + text.length, type.create(attrs));
  tr.removeStoredMark(type);
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    highlight: {
      setHighlight: (attributes?: { color?: string | null }) => ReturnType;
      toggleHighlight: (attributes?: { color?: string | null }) => ReturnType;
      unsetHighlight: () => ReturnType;
    };
  }
}

interface HighlightToken {
  type: "highlight";
  raw: string;
  color: string | null;
  tokens: unknown[];
}

export const Highlight = Mark.create({
  name: "highlight",
  inclusive: false,

  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (el) => {
          const raw = el.getAttribute("data-color") || el.style.getPropertyValue("--hl") || el.style.backgroundColor;
          return parseHexColor(raw);
        },
        renderHTML: (attrs) => {
          const color = parseHexColor(attrs.color);
          return color ? { "data-color": color, style: `--hl:${color}` } : {};
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: "mark" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["mark", mergeAttributes(HTMLAttributes), 0];
  },

  markdownTokenName: "highlight",
  markdownTokenizer: {
    name: "highlight",
    level: "inline",
    start: findHighlightStart,
    tokenize(src, _tokens, lexer) {
      const m = readHighlightToken(src);
      if (!m) return undefined;
      return {
        type: "highlight",
        raw: m.raw,
        color: m.color,
        tokens: lexer.inlineTokens(m.text),
      };
    },
  },
  parseMarkdown(token, helpers) {
    const color = parseHexColor((token as unknown as HighlightToken).color);
    return helpers.applyMark("highlight", helpers.parseInline(token.tokens || []), color ? { color } : undefined);
  },
  renderMarkdown(node, h) {
    const color = parseHexColor(node.attrs?.color);
    return color ? `=={${color}}${h.renderChildren(node)}==` : `==${h.renderChildren(node)}==`;
  },

  addCommands() {
    return {
      setHighlight:
        (attributes) =>
        ({ commands }) =>
          commands.setMark(this.name, { color: parseHexColor(attributes?.color) }),
      toggleHighlight:
        (attributes) =>
        ({ commands, editor }) => {
          if (attributes === undefined) {
            return editor.isActive(this.name) ? commands.unsetMark(this.name) : commands.setMark(this.name, { color: null });
          }
          const color = parseHexColor(attributes.color);
          const current = editor.isActive(this.name) ? parseHexColor(editor.getAttributes(this.name).color) : undefined;
          if (current !== undefined && current === color) return commands.unsetMark(this.name);
          return commands.setMark(this.name, { color });
        },
      unsetHighlight:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    };
  },

  addKeyboardShortcuts() {
    return {
      "Mod-Shift-h": () => this.editor.commands.toggleHighlight(),
      "Mod-Shift-H": () => this.editor.commands.toggleHighlight(),
    };
  },

  addInputRules() {
    return [
      new InputRule({
        // Fast O(1) suffix guard: skip the regex completely on every keystroke that does not end with `==`.
        find: (text) => {
          if (!text.endsWith("==")) return null;
          const m = INPUT_RE.exec(text);
          return m ? { index: m.index, text: m[0], data: { token: m[1]!, hex: m[2], text: m[3]! } } : null;
        },
        handler: ({ state, range, match }) => {
          const parts = match.data as HighlightRuleParts | undefined;
          if (parts) applyHighlightRule(state, range, match[0].length, parts, this.type);
        },
      }),
    ];
  },

  addPasteRules() {
    return [
      new PasteRule({
        find: PASTE_RE,
        handler: ({ state, range, match }) =>
          applyHighlightRule(state, range, match[0].length, { token: match[1]!, hex: match[2], text: match[3]! }, this.type),
      }),
    ];
  },
});
