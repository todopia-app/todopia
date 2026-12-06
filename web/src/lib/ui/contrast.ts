// WCAG contrast over the oklch tokens of tokens.css. Pure; used by tokens.test.ts, never shipped
// in the app bundle.

/** sRGB (gamma-encoded) channels and alpha, all in 0..1. */
export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const OKLCH = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+)\s*)?\)$/;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const encode = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const decode = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** Parses `oklch(L C H)` or `oklch(L C H / A)` (plain numbers, hue in degrees); out-of-gamut colours are clamped. */
export function parseOklch(value: string): Rgba {
  const m = OKLCH.exec(value.trim());
  if (!m) throw new Error(`not an oklch() colour: ${value}`);
  const L = Number(m[1]);
  const C = Number(m[2]);
  const h = (Number(m[3]) * Math.PI) / 180;
  const alpha = m[4] === undefined ? 1 : Number(m[4]);
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return {
    r: encode(clamp01(4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s)),
    g: encode(clamp01(-1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s)),
    b: encode(clamp01(-0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s)),
    a: alpha,
  };
}

/** `fg` painted over the opaque `bg` (alpha blending in sRGB, as browsers do). */
export function composite(fg: Rgba, bg: Rgba): Rgba {
  const mix = (f: number, b: number) => f * fg.a + b * (1 - fg.a);
  return { r: mix(fg.r, bg.r), g: mix(fg.g, bg.g), b: mix(fg.b, bg.b), a: 1 };
}

const luminance = (c: Rgba) => 0.2126 * decode(c.r) + 0.7152 * decode(c.g) + 0.0722 * decode(c.b);

/** WCAG 2.x contrast ratio, `fg` composited over the opaque `bg` first. */
export function contrastRatio(fg: Rgba, bg: Rgba): number {
  const l1 = luminance(composite(fg, bg));
  const l2 = luminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/** The top-level rule blocks of a stylesheet: [selector, body], descending into at-rules. */
function blocks(css: string): [string, string][] {
  const out: [string, string][] = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const walk = (src: string) => {
    let i = 0;
    while (i < src.length) {
      const open = src.indexOf("{", i);
      if (open < 0) return;
      let depth = 1;
      let j = open + 1;
      while (depth > 0 && j < src.length) {
        if (src[j] === "{") depth++;
        else if (src[j] === "}") depth--;
        j++;
      }
      const selector = src.slice(i, open).trim();
      const body = src.slice(open + 1, j - 1);
      if (selector.startsWith("@")) walk(body);
      else out.push([selector.replace(/\s+/g, " "), body]);
      i = j;
    }
  };
  walk(text);
  return out;
}

function declarations(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [, name, value] of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[name!] = value!.replace(/\s+/g, " ").trim();
  return out;
}

/**
 * The custom properties as one theme sees them: `:root` for `light`; for any other id (dark, a catalog theme's
 * sheet appended to `css`) its `:root[data-theme="<id>"]` block over the light values. `var(--x)` references
 * are resolved.
 */
export function readTheme(css: string, theme: string): Record<string, string> {
  const all = blocks(css);
  const pick = (selector: string) => all.filter(([s]) => s === selector).map(([, body]) => declarations(body));
  const merged: Record<string, string> = Object.assign({}, ...pick(":root"));
  if (theme !== "light") Object.assign(merged, ...pick(`:root[data-theme="${theme}"]`));
  const resolve = (value: string, depth = 0): string => {
    if (depth > 10) throw new Error(`var() cycle at ${value}`);
    return value.replace(/var\((--[\w-]+)\)/g, (_, name: string) => {
      const target = merged[name];
      if (target === undefined) throw new Error(`unknown token ${name}`);
      return resolve(target, depth + 1);
    });
  };
  return Object.fromEntries(Object.entries(merged).map(([k, v]) => [k, resolve(v)]));
}
