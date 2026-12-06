// Generates ui/src/main/kotlin/com/todopia/ui/theme/ThemeData.kt from the web's theme CSS
// (web/src/lib/ui/tokens.css and web/src/lib/ui/themes/*.css): the CSS wins, the Kotlin file is its image.
// Run from the repository root:  node apps/android/ui/tools/gen-themes.mjs
// OKLCH values become sRGB hex with the CSS Color 4 gamut mapping (chroma reduction until within a JND of the clipped colour).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const uiDir = join(root, "web/src/lib/ui");
const out = join(root, "apps/android/ui/src/main/kotlin/com/todopia/ui/theme/ThemeData.kt");

// ThemeId constant -> [css block selector, sheet file]
const THEMES = [
  ["Light", ":root {", "tokens.css"],
  ["Dark", ':root[data-theme="dark"] {', "tokens.css"],
  ["Paper", ':root[data-theme="paper"] {', "themes/paper.css"],
  ["Blossom", ':root[data-theme="blossom"] {', "themes/blossom.css"],
  ["Mint", ':root[data-theme="mint"] {', "themes/mint.css"],
  ["Lavender", ':root[data-theme="lavender"] {', "themes/lavender.css"],
  ["Nordic", ':root[data-theme="nordic"] {', "themes/nordic.css"],
  ["Ann", ':root[data-theme="ann"] {', "themes/ann.css"],
  ["Espresso", ':root[data-theme="espresso"] {', "themes/espresso.css"],
  ["Christmas", ':root[data-theme="christmas"] {', "themes/christmas.css"],
  ["Halloween", ':root[data-theme="halloween"] {', "themes/halloween.css"],
  ["Olive", ':root[data-theme="olive"] {', "themes/olive.css"],
  ["Forest", ':root[data-theme="forest"] {', "themes/forest.css"],
  ["Oled", ':root[data-theme="oled"] {', "themes/oled.css"],
  ["Neon", ':root[data-theme="neon"] {', "themes/neon.css"],
  ["Midnight", ':root[data-theme="midnight"] {', "themes/midnight.css"],
];

// --- colour maths (Björn Ottosson's OKLab, CSS Color 4 gamut mapping) ---
const toLinear = (L, C, h) => {
  const a = C * Math.cos((h * Math.PI) / 180), b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
};
const inGamut = (rgb) => rgb.every((v) => v >= -1e-6 && v <= 1 + 1e-6);
const clip = (rgb) => rgb.map((v) => Math.min(1, Math.max(0, v)));
const toOklab = ([r, g, b]) => {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
const deltaE = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
function gamutMap(L, C, h) {
  if (L >= 1) return [1, 1, 1];
  if (L <= 0) return [0, 0, 0];
  const origin = toLinear(L, C, h);
  if (inGamut(origin)) return clip(origin);
  const JND = 0.02, EPS = 0.0001;
  let lo = 0, hi = C, loInGamut = true;
  let clipped = clip(origin);
  let E = deltaE(toOklab(clipped), toOklab(origin));
  if (E < JND) return clipped;
  while (hi - lo > EPS) {
    const chroma = (lo + hi) / 2;
    const cur = toLinear(L, chroma, h);
    if (loInGamut && inGamut(cur)) { lo = chroma; continue; }
    clipped = clip(cur);
    E = deltaE(toOklab(clipped), toOklab(cur));
    if (E < JND) {
      if (JND - E < EPS) return clipped;
      loInGamut = false;
      lo = chroma;
    } else hi = chroma;
  }
  return clipped;
}
const gamma = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const byte = (v) => Math.round(Math.min(1, Math.max(0, gamma(v))) * 255);
const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, "0");

/** A CSS colour -> Kotlin `Color(0xAARRGGBB)`. */
function colour(css) {
  css = css.trim();
  if (css === "transparent") return "Color(0x00000000)";
  let m = css.match(/^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+)\s*)?\)$/);
  if (m) {
    const rgb = gamutMap(+m[1], +m[2], +m[3]);
    const a = m[4] === undefined ? 255 : Math.round(+m[4] * 255);
    return `Color(0x${hex2(a)}${rgb.map(byte).map(hex2).join("")})`;
  }
  m = css.match(/^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*(?:\/\s*([\d.]+)\s*)?\)$/);
  if (m) {
    const a = m[4] === undefined ? 255 : Math.round(+m[4] * 255);
    return `Color(0x${hex2(a)}${[m[1], m[2], m[3]].map((n) => hex2(+n)).join("")})`;
  }
  throw new Error(`unsupported colour: ${css}`);
}

// --- CSS block reading ---
function block(file, selector) {
  const css = readFileSync(join(uiDir, file), "utf8");
  const at = css.indexOf(`\n${selector}`);
  if (at < 0) throw new Error(`${file}: no ${selector}`);
  const start = css.indexOf("{", at) + 1;
  const end = css.indexOf("\n}", start);
  return css.slice(start, end);
}
function token(body, name) {
  const m = body.match(new RegExp(`^\\s*--${name}:\\s*([^;]+);`, "m"));
  if (!m) throw new Error(`token --${name} missing`);
  return m[1].trim();
}
/** Splits a CSS list at its top-level commas (not those inside parentheses). */
function topLevel(list) {
  const parts = [];
  let depth = 0, start = 0;
  for (let i = 0; i < list.length; i++) {
    if (list[i] === "(") depth++;
    else if (list[i] === ")") depth--;
    else if (list[i] === "," && depth === 0) { parts.push(list.slice(start, i).trim()); start = i + 1; }
  }
  parts.push(list.slice(start).trim());
  return parts;
}
/** A CSS length (rem / px, `var(--x)`, `calc(a - b)`, `calc(a / n)`) in px; `lookup` resolves a variable. */
const px = (v, lookup = () => { throw new Error(`no variable in ${v}`); }) => {
  v = v.trim();
  let m = v.match(/^([\d.]+)(rem|px)?$/);
  if (m) return m[2] === "rem" ? +m[1] * 16 : +m[1];
  m = v.match(/^var\(--([a-z-]+)\)$/);
  if (m) return px(lookup(m[1]), lookup);
  m = v.match(/^calc\((.+?)\s+([-\/])\s+(.+)\)$/);
  if (m) return m[2] === "-" ? px(m[1], lookup) - px(m[3], lookup) : px(m[1], lookup) / px(m[3], lookup);
  throw new Error(`unsupported length: ${v}`);
};
const dp = (n) => `${Number.isInteger(n) ? n : n}.dp`;
/** A CSS shadow `0 <y> <blur> <colour>` -> its Kotlin constructor [kind] (offsetY, blur, color), or null for an empty one. */
function shadowOf(css, kind) {
  const m = css.match(/^([\d.]+(?:rem|px)?)\s+([\d.]+(?:rem|px)?)\s+([\d.]+(?:rem|px)?)\s+(oklch\(.+\))$/);
  if (!m) return null;
  const l = (v) => (v === "0" ? 0 : px(v));
  return `${kind}(offsetY = ${dp(l(m[2]))}, blur = ${dp(l(m[3]))}, color = ${colour(m[4])})`;
}
/**
 * `--cover-vignette` (`radial-gradient(ellipse <w>% <h> at 0 0, <colour> <stop>%, …)`) -> `CoverVignette`: an ellipse
 * centred on the card's top-left corner, its x radius a share of the card's width, its y radius a length.
 */
function vignetteOf(css) {
  const m = css.match(/^radial-gradient\((.+)\)$/);
  if (!m) throw new Error(`unsupported vignette: ${css}`);
  const [shape, ...stops] = topLevel(m[1]);
  const sm = shape.match(/^ellipse\s+([\d.]+)%\s+(\S+)\s+at\s+0\s+0$/);
  if (!sm) throw new Error(`unsupported vignette shape: ${shape}`);
  const kStops = stops.map((st) => {
    const sp = st.match(/^(.+?)\s+([\d.]+)%$/);
    if (!sp) throw new Error(`unsupported vignette stop: ${st}`);
    return `${+sp[2] / 100}f to ${colour(sp[1])}`;
  });
  return `CoverVignette(widthShare = ${+sm[1] / 100}f, height = ${dp(px(sm[2]))}, stops = listOf(${kStops.join(", ")}))`;
}


const COLOURS = [
  ["background", "background"], ["foreground", "foreground"], ["card", "card"], ["cardForeground", "card-foreground"],
  ["popover", "popover"], ["popoverForeground", "popover-foreground"], ["primary", "primary"], ["primaryForeground", "primary-foreground"],
  ["secondary", "secondary"], ["secondaryForeground", "secondary-foreground"], ["muted", "muted"], ["mutedForeground", "muted-foreground"],
  ["accent", "accent"], ["accentForeground", "accent-foreground"], ["destructive", "destructive"], ["destructiveForeground", "destructive-foreground"],
  ["border", "border"], ["input", "input"], ["ring", "ring"], ["selectionRing", "selection-ring"],
  ["sidebar", "sidebar"], ["sidebarForeground", "sidebar-foreground"], ["sidebarAccent", "sidebar-accent"], ["sidebarBorder", "sidebar-border"],
  ["brand", "brand"], ["brandForeground", "brand-foreground"], ["brandLine", "brand-line"], ["scrim", "scrim"],
];
const CARD_COLOURS = [
  ["cardText", "card-text"], ["cardTextMuted", "card-text-muted"], ["cardCheck", "card-check"],
  ["cardCheckForeground", "card-check-foreground"], ["cardRing", "card-ring"], ["cardSelection", "card-selection"],
];
// The cover inks the phone draws (`--cover-ring` is the web's keyboard ring, which a phone's card has not).
const COVER_INKS = [
  ["text", "cover-text"], ["time", "cover-time"], ["input", "cover-input"], ["tone", "cover-tone"],
  ["primary", "cover-primary"], ["primaryForeground", "cover-primary-foreground"],
];
const HUES = ["blue", "green", "red", "orange", "purple", "pink", "amber", "neutral"];

const tokensCss = block("tokens.css", ":root {");
let src = `// GENERATED by apps/android/ui/tools/gen-themes.mjs from web/src/lib/ui/tokens.css and web/src/lib/ui/themes/*.css.
// Do not edit: change the CSS (the web wins) and run the script again. A theme is data; components read tokens only.
@file:Suppress("LongMethod", "MagicNumber")

package com.todopia.ui.theme

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

internal fun themeTokens(id: ThemeId): ThemeTokens =
    when (id) {
${THEMES.map(([n]) => `        ThemeId.${n} -> ${n[0].toLowerCase() + n.slice(1)}()`).join("\n")}
    }
`;

for (const [name, selector, file] of THEMES) {
  const body = block(file, selector);
  // The default light block holds the base values; every sheet sets its own full set (the dark default inherits the shapes).
  const get = (n) => { try { return token(body, n); } catch { return token(tokensCss, n); } };
  // A colour token, its `var(--x)` resolved in this theme (`--pop-blue-card: var(--pop-blue-surface)` by default).
  const col = (n) => {
    const v = get(n);
    const ref = v.match(/^var\(--([a-z0-9-]+)\)$/);
    return ref ? col(ref[1]) : colour(v);
  };
  // An optional token (no default in tokens.css): its value in this sheet, or null.
  const opt = (n) => { try { return token(body, n); } catch { return null; } };
  const optCol = (n) => {
    const v = opt(n);
    if (v === null) return "null";
    const ref = v.match(/^var\(--([a-z0-9-]+)\)$/);
    return ref ? col(ref[1]) : colour(v);
  };
  const len = (n) => px(get(n), (x) => get(x));
  const control = len("radius-control"), lg = len("radius-lg");
  const menu = Math.min(lg, Math.min(control, 16) + 8);
  const shadow = get("card-shadow");
  const cardShadow = shadowOf(shadow, "CardShadow") ?? "null";
  const lines = [];
  lines.push(`private fun ${name[0].toLowerCase() + name.slice(1)}() =`);
  lines.push("    ThemeTokens(");
  lines.push("        colors =");
  lines.push("            DopeColors(");
  lines.push(`                isDark = ${/color-scheme:\s*dark/.test(body)},`);
  for (const [k, css] of COLOURS) lines.push(`                ${k} = ${col(css)},`);
  lines.push("                hues =");
  lines.push("                    ListHues(");
  for (const h of HUES) {
    lines.push(`                        ${h} =`);
    lines.push("                            HuePalette(");
    for (const part of ["surface", "border", "ink", "card"]) lines.push(`                                ${part} = ${col(`pop-${h}-${part}`)},`);
    lines.push("                            ),");
  }
  lines.push("                    ),");
  // The calendar's inks on its card fills (cards, bars, the ghost; Neon lights its cards) and a won't-do card's fill.
  for (const [k, css] of CARD_COLOURS) lines.push(`                ${k} = ${col(css)},`);
  lines.push(`                cardAccent = ${optCol("card-accent")},`);
  lines.push(`                wontDoTint = ${col("wont-do-tint")},`);
  // A covered card's optional inks (unset: the photo's white inks every theme uses, the calendar's defaults).
  const textShadow = opt("cover-text-shadow");
  lines.push("                coverInks =");
  lines.push("                    CoverInks(");
  for (const [k, css] of COVER_INKS) lines.push(`                        ${k} = ${optCol(css)},`);
  lines.push(`                        textShadow = ${textShadow === null ? "null" : shadowOf(textShadow, "TextShadow")},`);
  lines.push("                    ),");
  lines.push("            ),");
  lines.push("        shapes =");
  lines.push("            DopeShapes(");
  lines.push(`                radiusControl = ${dp(control)},`);
  lines.push(`                radiusCard = ${dp(len("radius-card"))},`);
  lines.push(`                radiusPanel = ${dp(len("radius-panel"))},`);
  lines.push(`                radiusSm = ${dp(len("radius-sm"))},`);
  lines.push(`                radiusMd = ${dp(len("radius-md"))},`);
  lines.push(`                radiusLg = ${dp(lg)},`);
  lines.push(`                radiusXl = ${dp(len("radius-xl"))},`);
  lines.push(`                radiusCheck = ${dp(len("radius-check"))},`);
  lines.push(`                radiusMenu = ${dp(menu)},`);
  lines.push(`                cardEdge = ${dp(px(get("card-edge")))},`);
  lines.push(`                cardShadow = ${cardShadow},`);
  lines.push(`                coverMount = ${get("cover-mount") === "1"},`);
  lines.push(`                coverDim = ${+get("cover-dim")}f,`);
  lines.push(`                coverLit = ${get("cover-lit") === "1"},`);
  const vignette = opt("cover-vignette");
  lines.push(`                coverVignette = ${vignette === null ? "null" : vignetteOf(vignette)},`);
  lines.push("            ),");
  // --weight-title: a task's title on the calendar's cards and bars (the theme font's own weight, web 2026-11-24).
  lines.push(`        titleWeight = ${+get("weight-title")},`);
  lines.push("    )");
  src += `\n${lines.join("\n")}\n`;
}
writeFileSync(out, src);
console.log(`wrote ${out}`);
