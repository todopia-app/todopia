import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { contrastRatio, parseOklch, readTheme } from "./contrast";
import { THEMES } from "./themes/catalog";
import { TILES } from "./themes/tiles";

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "tokens.css"), "utf8");
const light = readTheme(css, "light");
const dark = readTheme(css, "dark");
const themes = { light, dark } as const;
// Every theme of the catalog as the browser sees it (themes spec): the two defaults live in tokens.css. A later theme's
// round appends its sheet to the CSS read here (`readTheme` reads its block over `:root`).
const sheetOf = (id: string) => readFileSync(join(here, "themes", `${id}.css`), "utf8");
const catalog: Record<string, Record<string, string>> = Object.fromEntries(
  THEMES.map((t) => [t.id, readTheme(t.load ? css + sheetOf(t.id) : css, t.id)]),
);

const HUES = ["pink", "blue", "green", "amber", "orange", "purple", "red", "neutral"];

describe("token sheet", () => {
  it("has the three theme selectors, verbatim", () => {
    expect(css).toContain(":root {");
    // The OS's dark applies only without an explicit `data-theme` (themes spec): any explicit theme wins.
    expect(css).toMatch(/@media \(prefers-color-scheme: dark\) \{\n  :root:not\(\[data-theme\]\) \{/);
    expect(css).toContain(':root[data-theme="dark"] {');
  });

  it("makes no request to another host", () => {
    expect(css).not.toMatch(/@import|https?:/);
  });

  it("sets color-scheme per theme", () => {
    expect(css.match(/color-scheme: light;/g)).toHaveLength(1);
    expect(css.match(/color-scheme: dark;/g)).toHaveLength(2);
  });

  it("defines the same dark values in the media block and the explicit selector", () => {
    const mediaBlock = css.slice(css.indexOf(":root:not([data-theme]) {"), css.indexOf(':root[data-theme="dark"] {'));
    const explicitBlock = css.slice(css.indexOf(':root[data-theme="dark"] {'));
    const decls = (block: string) =>
      block
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.startsWith("--") || l.startsWith("color-scheme"));
    expect(decls(mediaBlock)).toEqual(decls(explicitBlock));
  });

  const required = [
    "--background",
    "--foreground",
    "--primary",
    "--muted-foreground",
    "--ring",
    "--selection-ring",
    "--brand-line",
    "--popover",
    "--card",
    "--destructive",
    ...HUES.flatMap((h) => [`--pop-${h}-surface`, `--pop-${h}-ink`, `--pop-${h}-border`]),
  ];
  // What a theme's sheet sets itself (themes spec, A theme's sheet): every colour and shadow of the light block,
  // the corners (the controls' too), the font, the cover dim and mount. Sizes, spacing, type sizes and layers are never a theme's.
  const rootBody = css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {")));
  const themed = [...rootBody.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)]
    .filter(([, , v]) => /oklch\(|rgb\(/.test(v!))
    .map(([, n]) => n!)
    .concat(["--radius-control", "--radius-card", "--radius-panel", "--radius-sm", "--radius-md", "--radius-lg", "--radius-xl", "--font-sans", "--tracking-figures", "--weight-title", "--cover-dim", "--cover-mount", "--radius-check", "--card-edge", "--card-shadow", "--ring-cap", "--ring-check", "--ring-done", "--moment", "--spark-flake", "--cursor-arrow", "--cursor-hand", "--cursor-copy"]);
  for (const t of THEMES.filter((t) => t.load)) {
    it(`${t.id}: its sheet sets every themed token, its color-scheme, and only its own block and fonts`, () => {
      const sheet = sheetOf(t.id);
      const start = sheet.indexOf(`:root[data-theme="${t.id}"] {`);
      expect(start).toBeGreaterThan(-1);
      const body = sheet.slice(start, sheet.indexOf("}", start));
      const own = new Set([...body.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
      for (const name of themed) expect(own.has(name), `${t.id} sets ${name}`).toBe(true);
      expect(body).toContain(`color-scheme: ${t.scheme};`);
      expect(sheet).not.toMatch(/@import|https?:/);
      const selectors = [...sheet.matchAll(/^([^\s/*@}][^{]*)\{/gm)].map((m) => m[1]!.trim());
      expect(selectors).toEqual([`:root[data-theme="${t.id}"]`]);
    });
  }

  // A drag's copy arrow (owner 2026-12-22) is the theme's own arrow with a plus, so the pointer never turns into the system's.
  for (const { id } of THEMES) {
    it(`${id}: the copy cursor is the theme's arrow, its click point kept, with one mark more`, () => {
      const [arrow, copy] = ["--cursor-arrow", "--cursor-copy"].map((n) => /^url\("(.*)%3C\/svg%3E"\) ([\d. ]+), ([a-z]+)$/.exec(catalog[id]![n]!)!);
      expect(copy![1]!.startsWith(arrow![1]!)).toBe(true);
      expect(copy![1]!.length).toBeGreaterThan(arrow![1]!.length);
      expect([copy![2], copy![3]]).toEqual([arrow![2], "copy"]);
    });
  }

  for (const { id } of THEMES) {
    it(`defines the core tokens in ${id}`, () => {
      for (const name of required) expect(catalog[id]![name], `${id} ${name}`).toBeTruthy();
    });
  }

  // The catalog's own colours are the sheet's: the boot paints `background` before any sheet loads, and the
  // picker's tile draws the theme from `tile`.
  for (const t of THEMES) {
    it(`${t.id}: the catalog's background and the picker's tile are the sheet's tokens`, () => {
      const v = catalog[t.id]!;
      expect(t.background).toBe(v["--background"]);
      expect(TILES[t.id]).toEqual({
        page: v["--background"],
        card: v["--card"],
        accent: v["--brand"],
        onAccent: v["--brand-foreground"],
        font: v["--font-sans"]!.split(",")[0]!.trim(),
        control: v["--radius-control"],
        ink: v["--foreground"],
        radius: v["--radius-card"],
        check: v["--radius-check"],
        edge: v["--card-edge"],
        list: v["--pop-blue-ink"],
      });
    });
  }

  // The won't-do look (Won't do 2026-11-22, spec §5.4): a calendar card's and bar's opacity, fainter than a done card's
  // 0.55, and the grey that takes the list colour's place; every theme resolves both (its own or the default's).
  for (const { id } of THEMES) {
    it(`${id}: the won't-do tokens resolve, the opacity below a done card's 0.55`, () => {
      const opacity = catalog[id]!["--wont-do-opacity"];
      expect(opacity, `${id} --wont-do-opacity`).toBeTruthy();
      expect(Number(opacity)).toBeGreaterThan(0);
      expect(Number(opacity)).toBeLessThan(0.55);
      const tint = catalog[id]!["--wont-do-tint"];
      expect(tint, `${id} --wont-do-tint`).toBeTruthy();
      expect(() => parseOklch(tint!), `${id} --wont-do-tint is a colour`).not.toThrow();
    });
  }

  // The green of what sells Pro (the trial chip, the Lifetime buttons; owner 2026-12-23) is the same in every theme, so one
  // reading of its text over both ends of its gradient holds for all of them.
  it("--pro is no theme's to set, and its text passes AA from end to end", () => {
    for (const t of THEMES) if (t.load) expect(sheetOf(t.id), t.id).not.toContain("--pro");
    expect(css.match(/--pro:/g)).toHaveLength(1);
    const ends = /--pro: linear-gradient\((oklch\([^)]+\)), (oklch\([^)]+\))\);/.exec(css)!.slice(1);
    const text = parseOklch(/--pro-foreground: ([^;]+);/.exec(css)![1]!);
    for (const end of ends) expect(contrastRatio(text, parseOklch(end))).toBeGreaterThanOrEqual(4.5);
  });

  it("stacks popover < dialog < menu < toast", () => {
    const z = (name: string) => Number(light[name]);
    expect(z("--z-popover")).toBeLessThan(z("--z-dialog"));
    expect(z("--z-dialog")).toBeLessThan(z("--z-menu"));
    expect(z("--z-menu")).toBeLessThan(z("--z-toast"));
  });

  it("has a dark background that differs from the light one", () => {
    expect(dark["--background"]).not.toBe(light["--background"]);
  });

  // The night's look (Hide the night, spec 2026-11-30 §9): every theme has the tokens, the default's derived from its
  // own `--muted` / `--border` / `--foreground` unless its sheet sets its own.
  const NIGHT_LOOK = ["--night-strip-bg", "--night-strip-line", "--night-wash", "--night-chip-bg", "--night-chip-fg"];
  it("the night look's defaults are transparent or derived from the theme's own tokens", () => {
    for (const name of NIGHT_LOOK) expect(rootBody, `default ${name}`).toMatch(new RegExp(`${name}:[^;]*(transparent|var\\(--(muted|border|foreground)\\))`));
  });
  // The hold's fill and edge (owner 2026-11-30): from the theme's highlight, so the drag's progress reads on every theme.
  const NIGHT_HOLD = ["--night-hold-fill", "--night-hold-line"];
  it("the night hold's look is derived from the theme's highlight", () => {
    for (const name of NIGHT_HOLD) expect(rootBody, `default ${name}`).toMatch(new RegExp(`${name}:[^;]*var\\(--brand\\)`));
  });
  for (const { id } of THEMES) {
    it(`${id}: the night tokens resolve`, () => {
      for (const name of ["--night-strip", ...NIGHT_LOOK, ...NIGHT_HOLD]) expect(catalog[id]![name], `${id} ${name}`).toBeTruthy();
      // The open night's hours (owner 2026-11-30): fainter than the day's, never gone.
      const dim = Number(catalog[id]!["--night-hour-opacity"]);
      expect(dim, `${id} --night-hour-opacity`).toBeGreaterThan(0);
      expect(dim, `${id} --night-hour-opacity`).toBeLessThan(1);
    });
  }

  it("keeps our own spacing, type, layer and scrim tokens in every theme", () => {
    for (const { id } of THEMES) {
      for (const name of ["--space-1", "--space-6", "--text-15", "--text-18", "--z-popover", "--z-dialog", "--z-menu", "--z-toast", "--scrim"]) {
        expect(catalog[id]![name], `${id} ${name}`).toBeTruthy();
      }
    }
  });
});


const TEXT = 4.5;
const NON_TEXT = 3;

// Loam colour pairs that fail WCAG with Loam's own values. Controller ruling R2: the values are
// not changed; a failing pair stays in the test, listed here with its measured ratio, so the guard
// still protects every other pair and a change of these values is noticed. A theme's pair the owner
// chose below AA is listed the same way. No Loam pair today: white on
// --destructive (3.8 light / 3.07 dark) is not rendered anywhere (ruling R3: the danger Button and
// CodeStep's danger submit use Loam's soft danger, --pop-red-*), so that pair is not listed at all
// and --destructive is only ever a border or fill without text (the error toast's border).
const KNOWN_LOAM_FAILURES: { theme: string; fg: string; bg: string; min: number; measured: number }[] = [
  // Ann's today pill: white on the owner's #F55DE0, chosen by the owner knowing it is below AA (themes, Ann round 3).
  { theme: "ann", fg: "brand-foreground", bg: "brand", min: TEXT, measured: 2.79 },
];
const pairs: { fg: string; bg: string; min: number }[] = [
  { fg: "foreground", bg: "background", min: TEXT },
  { fg: "card-foreground", bg: "card", min: TEXT },
  { fg: "popover-foreground", bg: "popover", min: TEXT },
  { fg: "muted-foreground", bg: "background", min: TEXT },
  { fg: "muted-foreground", bg: "card", min: TEXT },
  { fg: "muted-foreground", bg: "popover", min: TEXT },
  { fg: "primary-foreground", bg: "primary", min: TEXT },
  // Today's date pill in the calendar's date row: the highlight (`--brand`) with its ink.
  { fg: "brand-foreground", bg: "brand", min: TEXT },
  // Controls: the secondary Button, a hovered ghost Button / IconButton / focused menu row (--accent),
  // and the input surface (text, placeholder).
  { fg: "secondary-foreground", bg: "secondary", min: TEXT },
  { fg: "accent-foreground", bg: "accent", min: TEXT },
  { fg: "popover-foreground", bg: "accent", min: TEXT },
  { fg: "foreground", bg: "input", min: TEXT },
  { fg: "muted-foreground", bg: "input", min: TEXT },
  ...HUES.map((h) => ({ fg: `pop-${h}-ink`, bg: `pop-${h}-surface`, min: TEXT })),
  // Error and danger text: --destructive itself is too light for text on the page (3.45 light), so
  // text uses the red pop ink; --destructive stays for fills and borders.
  { fg: "pop-red-ink", bg: "background", min: TEXT },
  { fg: "pop-red-ink", bg: "card", min: TEXT },
  { fg: "pop-red-ink", bg: "popover", min: TEXT },
  { fg: "pop-red-ink", bg: "accent", min: TEXT },
  { fg: "ring", bg: "background", min: NON_TEXT },
  // The focus ring is offset outside the control (outline-offset >= 2px), so it sits on the page,
  // card or popover background, never on a primary fill: ring/primary is not a rendered pair.
  { fg: "ring", bg: "card", min: NON_TEXT },
  { fg: "ring", bg: "popover", min: NON_TEXT },
  // A focused input takes --ring as its border (on --input); a keyboard-focused menu row draws it inset (on --accent).
  { fg: "ring", bg: "input", min: NON_TEXT },
  { fg: "ring", bg: "accent", min: NON_TEXT },
  // The unchecked Checkbox border (--muted-foreground) on the page, a card, a hovered row and an input.
  { fg: "muted-foreground", bg: "accent", min: NON_TEXT },
  // The error toast's border: --destructive is a border/fill only, never behind text.
  { fg: "destructive", bg: "popover", min: NON_TEXT },
  // Secondary text on the hovered or focused (--accent) row: --muted-foreground is 4.47 in light, so
  // those states use --secondary-foreground (the first Loam token that passes in both themes).
  { fg: "secondary-foreground", bg: "accent", min: TEXT },
  // The Inbox sidebar panel: its text, task rows (--foreground, done titles muted), the count and the
  // "Completed" toggle (hovered: --sidebar-accent), the focus ring; a hovered row is --accent.
  { fg: "sidebar-foreground", bg: "sidebar", min: TEXT },
  { fg: "foreground", bg: "sidebar", min: TEXT },
  { fg: "muted-foreground", bg: "sidebar", min: TEXT },
  { fg: "sidebar-accent-foreground", bg: "sidebar-accent", min: TEXT },
  { fg: "foreground", bg: "accent", min: TEXT },
  { fg: "ring", bg: "sidebar", min: NON_TEXT },
  // The sign-in card's text and outline provider links (--foreground on --card).
  { fg: "foreground", bg: "card", min: TEXT },
  // The search field's `⌘F` key hint (Loam's kbd: --foreground on --muted).
  { fg: "foreground", bg: "muted", min: TEXT },
  // The checked checkbox fill against the sidebar and a hovered row (non-text).
  { fg: "primary", bg: "sidebar", min: NON_TEXT },
  { fg: "primary", bg: "accent", min: NON_TEXT },
  // The Checkbox `tone` border (a priority: red, amber, blue) unchecked, on the sidebar, a hovered row
  // and an input; and a menu row's colour dot on the menu surface and a focused row.
  ...["red", "amber", "blue"].flatMap((h) =>
    ["sidebar", "accent", "input", "popover"].map((bg) => ({ fg: `pop-${h}-ink`, bg, min: NON_TEXT })),
  ),
  ...HUES.flatMap((h) => ["popover", "accent"].map((bg) => ({ fg: `pop-${h}-ink`, bg, min: NON_TEXT }))),
  // MonthGrid: today's ring and the range ends are --primary, on the surface behind the grid and on
  // the page, card and popover surfaces (primary on --accent is listed above). Its other pairs are
  // listed above too: a day of a neighbouring month is --muted-foreground on the surface and --secondary-foreground on the band and on hover (--accent),
  // the range band is --foreground on --accent, the ends --primary-foreground on --primary.
  ...["background", "card", "popover"].map((bg) => ({ fg: "primary", bg, min: NON_TEXT })),
  // TimeField: the invalid input's border is --pop-red-ink on --input (its message is --pop-red-ink
  // on the surface, above); the options are --popover-foreground on --popover, the active one --accent.
  { fg: "pop-red-ink", bg: "input", min: NON_TEXT },
  // The calendar (M3a §6.3): a card or header bar is the list's --pop-<hue>-surface (neutral for a
  // list without a colour) with the title in --foreground and the time in the hue's ink (listed
  // above), and a checkbox (its --muted-foreground border, its --primary fill when checked). The date
  // row and hour labels are --muted-foreground on the page; today's date cell is tinted
  // --accent (its text --accent-foreground, listed above); the now line's dots are --brand-line on the page
  // (UX polish 4; the line itself is half of it, over the hour lines and today's cards). --secondary-foreground on the page was
  // M3a's "+N" (gone, owner 2026-11-17); the pair stays, as secondary text on the page.
  // The calendar's fill (`--pop-<hue>-card`, the surface unless a theme lights its cards, Neon) under the card's text,
  // its time and a checked box.
  ...HUES.flatMap((h) => [
    { fg: "card-text", bg: `pop-${h}-card`, min: TEXT },
    { fg: "card-text-muted", bg: `pop-${h}-card`, min: NON_TEXT },
    { fg: "card-check", bg: `pop-${h}-card`, min: NON_TEXT },
    { fg: "card-check-foreground", bg: "card-check", min: NON_TEXT },
    { fg: "card-ring", bg: `pop-${h}-card`, min: NON_TEXT },
    { fg: "card-selection", bg: `pop-${h}-card`, min: NON_TEXT },
  ]),
  ...HUES.flatMap((h) => [
    { fg: "foreground", bg: `pop-${h}-surface`, min: TEXT },
    { fg: "muted-foreground", bg: `pop-${h}-surface`, min: NON_TEXT },
    { fg: "primary", bg: `pop-${h}-surface`, min: NON_TEXT },
    // A focused card or bar draws its ring inside (outline-offset -2px), on its surface; the now
    // line runs over today's cards.
    { fg: "ring", bg: `pop-${h}-surface`, min: NON_TEXT },
    // A selected set's outline (multi-selection spec §4.4): 2 px on every selected card or bar, on its surface.
    { fg: "selection-ring", bg: `pop-${h}-surface`, min: NON_TEXT },
    { fg: "brand-line", bg: `pop-${h}-surface`, min: NON_TEXT },
  ]),
  { fg: "brand-line", bg: "background", min: NON_TEXT },
  { fg: "secondary-foreground", bg: "background", min: TEXT },
];

describe("contrast of the token pairs (WCAG AA)", () => {
  for (const theme of THEMES.map((t) => t.id)) {
    for (const { fg, bg, min } of pairs) {
      const known = KNOWN_LOAM_FAILURES.find((k) => k.theme === theme && k.fg === fg && k.bg === bg);
      it(`${theme}: ${fg} on ${bg} >= ${min}${known ? " (known failure)" : ""}`, () => {
        const ratio = contrastRatio(parseOklch(catalog[theme]![`--${fg}`]!), parseOklch(catalog[theme]![`--${bg}`]!));
        if (known) {
          expect(ratio).toBeLessThan(min);
          expect(ratio).toBeCloseTo(known.measured, 1);
        } else {
          expect(ratio).toBeGreaterThanOrEqual(min);
        }
      });
    }
  }
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return /\.(svelte|css)$/.test(e.name) ? [p] : [];
  });
}

describe("token renames (spec M2a 3.1)", () => {
  const files = sourceFiles(join(here, "../.."));
  const banned = [
    /var\(--bg\)/,
    /var\(--bg-raised\)/,
    /var\(--fg\)/,
    /var\(--accent-fg\)/,
    /var\(--danger\)/,
    /var\(--hover\)/,
    /var\(--shadow-pop\)/,
    /var\(--font\)/,
    // Loam's --muted is a surface: text uses --muted-foreground.
    /color:\s*var\(--muted\)/,
  ];
  // Loam tokens only: no Tailwind palette colour classes (text-red-600 and the like).
  const palette =
    "red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone";
  const paletteClass = new RegExp(
    `(?<![\\w-])(?:text|bg|border|ring|outline|fill|stroke|from|to|via|divide|decoration|accent|caret|shadow)-(?:(?:${palette})-\\d{2,3}|black|white)(?![\\w-])`,
  );
  it("uses no Tailwind palette colour classes", () => {
    const hits = files.filter((f) => paletteClass.test(readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });
  it("scans the app sources", () => {
    expect(files.length).toBeGreaterThan(10);
  });
  for (const re of banned) {
    it(`no source uses ${re.source}`, () => {
      const hits = files.filter((f) => re.test(readFileSync(f, "utf8")));
      expect(hits).toEqual([]);
    });
  }
});

// Shape tokens (themes spec; Paper round 2): every control takes the theme's corner (--radius-control), and
// --radius-full is round in every theme, so only a true circle uses it. A new pill on --radius-full would stay round
// under a square theme: the owner's first Paper note.
describe("corners: controls follow the theme, circles stay round", () => {
  const files = sourceFiles(join(here, "../..")).filter((f) => !f.endsWith("tokens.css") && !f.includes("/themes/"));
  const CIRCLES = [/\.dot\b/, /^\.avatar\b/, /^\.line\b/, /^\.edge\b/, /^\.att-bar-i\b/, /\.day-num\b/, /^\.num\b/, /\.cell\.(start|end)\b/, /\.step-num\b/, /\.progress-ring\b/, /\.switch\b/, /\.handle::after\b/];
  it("--radius-full is its own round value, not the control corner, and no theme sets it", () => {
    const rootBody = css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {")));
    expect(rootBody.match(/--radius-full:\s*([^;]+);/)?.[1]).toBe("624.9375rem");
    expect(rootBody.match(/--radius-control:\s*([^;]+);/)?.[1]).toBe("0.625rem");
    for (const t of THEMES.filter((t) => t.load)) expect(sheetOf(t.id), t.id).not.toMatch(/--radius-full\s*:/);
  });
  it("var(--radius-full) only rounds a true circle (a list's dot, the avatar, the now line, a wave bar)", () => {
    const misuse: string[] = [];
    for (const f of files) {
      let selector = "";
      for (const line of readFileSync(f, "utf8").split("\n")) {
        if (line.trimEnd().endsWith("{")) selector = line.trim().slice(0, -1).trim();
        if (line.includes("var(--radius-full)") && !CIRCLES.some((c) => c.test(selector))) misuse.push(`${f.slice(f.indexOf("src/"))}: ${selector}`);
      }
    }
    expect(misuse).toEqual([]);
  });
});

// The landing defaults to dark (`#08090c` ground with OLED's neutral white ink, matching the OLED hero demo), while
// `:root[data-theme="light"]` keeps Default Light's copy from `tokens.css`.
describe("landing token copy", () => {
  // Drop the @import statement: readTheme parses rule blocks only.
  const landingCss = readFileSync(join(here, "../../landing/landing.css"), "utf8").replace(/@import[^;]*;/g, "");

  it("light: :root[data-theme=\"light\"] tokens equal tokens.css light", () => {
    const lightBlock = landingCss.match(/:root\[data-theme="light"\]\s*\{([^}]*)\}/)?.[1] ?? "";
    const landing: Record<string, string> = {};
    for (const [, name, value] of lightBlock.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) landing[name!] = value!.replace(/\s+/g, " ").trim();
    const names = Object.keys(landing).filter((n) => n in themes.light);
    expect(names.length).toBeGreaterThanOrEqual(5);
    for (const n of names) expect(landing[n], n).toBe(themes.light[n]);
  });

  it("dark: :root and :root[data-theme=\"dark\"] match #08090c + neutral white ink", () => {
    const rootDark = readTheme(landingCss, "light"); // readTheme("light") reads bare :root
    const explicitDark = readTheme(landingCss, "dark");
    for (const [label, tokens] of [
      [":root", rootDark],
      [':root[data-theme="dark"]', explicitDark],
    ] as const) {
      expect(tokens["--background"], `${label} --background`).toBe("#08090c");
      expect(tokens["--primary-foreground"], `${label} --primary-foreground`).toBe("#000000");
      expect(tokens["--foreground"], `${label} --foreground`).toBe(catalog.oled!["--foreground"]);
      expect(tokens["--muted-foreground"], `${label} --muted-foreground`).toBe("oklch(0.66 0 0)"); // a shade quieter than OLED's
      expect(tokens["--primary"], `${label} --primary`).toBe("#ffffff");
      expect(tokens["--destructive"], `${label} --destructive`).toBe(themes.dark["--destructive"]);
    }
  });
});

// The landing's theme swatches (the live demo, ADR 0042): one per catalog theme, its ground and highlight equal to the
// picker's tile (`page`, `accent`).
describe("landing theme swatches", () => {
  const landingCss = readFileSync(join(here, "../../landing/landing.css"), "utf8");
  it("cover every theme with its tile's page and accent", () => {
    for (const t of THEMES) {
      const block = landingCss.match(new RegExp(`\\.sw-${t.id} \\{([^}]*)\\}`))?.[1] ?? "";
      expect(block, t.id).toContain(`--sw-page: ${TILES[t.id]!.page};`);
      expect(block, t.id).toContain(`--sw-accent: ${TILES[t.id]!.accent};`);
    }
  });
});
