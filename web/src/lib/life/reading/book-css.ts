import { BOOK_CLASS } from "./clean";

// Of a book's stylesheets only what tells the words apart is kept: italics, capitals, centred lines, the steps of sizes.
// The page's look (colours, typefaces, the size of the text, the margins) is the reader's own, and no address is ever followed.

/** The text's own element: every rule of a book stands under it. */
export const BOOK_ROOT = ".book-text";

const AS_IT_IS = new Set(["font-style", "font-variant-caps", "text-transform", "text-decoration-line", "vertical-align", "list-style-type"]);
const SAFE = /^[\w\s%.,+-]+$/;

/** A length as a share of the text's size; null when it has no meaning without the book's own page. */
function em(value: string): number | null {
  const [, number = "", unit = ""] = /^(-?[\d.]+)(em|rem|px|pt|%)?$/.exec(value.trim()) ?? [];
  const size = Number(number);
  if (!number || !Number.isFinite(size)) return null;
  if (!unit) return size === 0 ? 0 : null;
  return unit === "px" ? size / 16 : unit === "pt" ? size / 12 : unit === "%" ? size / 100 : size;
}
const within = (low: number, value: number, high: number): number => Math.min(high, Math.max(low, value));

/** The declarations of a rule that may stay. `plain`: it is about every paragraph, where the reader's settings rule. */
export function keptDeclarations(style: CSSStyleDeclaration, plain = false): string {
  const kept: string[] = [];
  const add = (name: string, value: string | number) => kept.push(`${name}:${value}`);
  for (const name of AS_IT_IS) {
    const value = style.getPropertyValue(name);
    if (value && SAFE.test(value)) add(name, value);
  }
  const weight = style.getPropertyValue("font-weight");
  if (/^(bold|bolder|[6-9]00)$/.test(weight)) add("font-weight", 700);
  else if (/^(normal|lighter|[1-5]00)$/.test(weight)) add("font-weight", "var(--book-weight)");
  const align = style.getPropertyValue("text-align");
  if (align === "center" || align === "right" || align === "end") add("text-align", `${align};text-indent:0`);
  if (style.getPropertyValue("display") === "none") add("display", "none");
  const size = style.getPropertyValue("font-size");
  const step = { smaller: 0.85, larger: 1.2, small: 0.85, "x-small": 0.75, large: 1.2, "x-large": 1.5, "xx-large": 1.8 }[size] ?? (/(em|%)$/.test(size) ? em(size) : null);
  if (step && !plain) add("font-size", `${within(0.7, step, 2)}em`);
  if (/^-?0/.test(style.getPropertyValue("text-indent")) && em(style.getPropertyValue("text-indent")) === 0 && !plain) add("text-indent", 0);
  if (plain) return kept.join(";");
  for (const side of ["margin-left", "margin-right", "padding-left"]) {
    const value = em(style.getPropertyValue(side));
    if (value && value > 0) add(side, `${within(0, value, 4)}em`);
  }
  for (const side of ["margin-top", "margin-bottom"]) {
    const value = em(style.getPropertyValue(side));
    // A paragraph's own spacing is the reader's setting; only a real gap says something.
    if (value && value >= 0.8) add(side, `${within(0, value, 4)}em`);
  }
  return kept.join(";");
}

/** Every rule of a stylesheet that may stay, as text for a sheet of ours. */
export function keptCss(text: string): string {
  const sheet = new CSSStyleSheet();
  try {
    sheet.replaceSync(text.replace(/@import[^;]*;/gi, ""));
  } catch {
    return ""; // the book is read without its looks
  }
  const out: string[] = [];
  for (const rule of sheet.cssRules) {
    if (!(rule instanceof CSSStyleRule)) continue;
    const selectors = rule.selectorText.split(",").map(ours).filter((one): one is string => one !== null);
    if (!selectors.length) continue;
    const plain = selectors.every((one) => /(^| )(p|div|span|li|td)$/.test(one) && !one.includes("."));
    const kept = keptDeclarations(rule.style, plain);
    if (kept) out.push(`${selectors.map((one) => `${BOOK_ROOT} ${one}`).join()}{${kept}}`);
  }
  return out.join("\n");
}

/** A selector over our markup; null when it asks for something we do not keep. */
function ours(selector: string): string | null {
  const own = selector.trim().replace(/^(html|body|:root)(\.[\w-]+)?(\s*>\s*|\s+|$)/, "").replace(/^body(\.[\w-]+)?(\s*>\s*|\s+|$)/, "");
  if (!own || !/^[\w\s.>+~*-]+$/.test(own)) return null;
  return own.replace(/\.(?=[\w-])/g, `.${BOOK_CLASS}`);
}
