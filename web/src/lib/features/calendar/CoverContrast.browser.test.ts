import { afterEach, describe, expect, it } from "vitest";
import "../../ui/tokens.css";
import { ScheduleKind } from "../../core/pb/todopia/sync/v1/entities_pb";
import { indexedEngine, isoOf, mountCalendar, reactiveView, timed, today } from "../../../../test/calendar-harness";
import { cover, task } from "../../../../test/sync-fixtures";
import photos from "../../../../e2e/fixtures/covers/photos.json";

// The title's contrast on a cover (task cover spec §3.1, §15): the prototype's method
// (docs/design/task-cover/prototype/index.html) on the e2e fixture photos, six of them with a near-white one
// (a plain near-white photo, not tuned to the scrim) and a photo of pure white, the worst case for the white title. A covered card or bar is mounted for real; the test then paints the
// treatment into a canvas the way the CSS layers it, from the element's own computed style (the stored colour,
// the photo `cover`-sized at its focal point, the scrim and the dim gradients parsed from `background-image`,
// so a retuned stop is measured, not a copy of it), reads the pixels under the title's glyph run and takes
// p5 (95 % of the pixels reach at least this contrast against the title's colour). WCAG AA for the 12 px
// text of a card is 4.5:1. Every photo, light and dark, on cards of 30, 60 and 120 minutes and on a header
// bar. The text shadow is not counted (it only helps). Runs in Chromium and WebKit.

const urls = import.meta.glob<string>("../../../../e2e/fixtures/covers/*.jpg", { query: "?url", import: "default", eager: true });
const urlOf = (n: number) => Object.entries(urls).find(([path]) => path.endsWith(`/fixture-${n}.jpg`))![1];

const AA = 4.5;
const DURATIONS = [30, 60, 120];

let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  unmount = undefined;
  document.documentElement.removeAttribute("data-theme");
});

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((ok, fail) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => fail(new Error(`could not load ${src}`));
    img.src = src;
  });

// sRGB luminance and the contrast ratio (WCAG 2).
const lin = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = (r: number, g: number, b: number) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** Resolves any CSS colour to sRGB through a canvas pixel. */
function rgbOf(css: string): [number, number, number] {
  const g = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  g.fillStyle = css;
  g.fillRect(0, 0, 1, 1);
  const d = g.getImageData(0, 0, 1, 1).data;
  return [d[0]!, d[1]!, d[2]!];
}

/** Splits `s` at its top-level commas (commas inside parentheses stay). */
function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")") depth--;
    else if (s[i] === "," && depth === 0) {
      out.push(s.slice(from, i).trim());
      from = i + 1;
    }
  }
  out.push(s.slice(from).trim());
  return out;
}

interface Stop {
  alpha: number;
  /** px from the top, or a fraction of the height when `pct`; undefined = not given. */
  pos?: number;
  pct?: boolean;
}

/** The black stops of a computed `linear-gradient(rgba(0, 0, 0, a) 20px, …)` (a vertical gradient: the scrim and the dim); a
    stop the scrim mixes (`--cover-lit`, a lit theme's fill at 0 %) serializes the same black as `color(srgb 0 0 0 / a)`. */
function stopsOf(layer: string): Stop[] {
  const inner = layer.slice(layer.indexOf("(") + 1, layer.lastIndexOf(")"));
  return splitTop(inner).map((part) => {
    const m = /^(?:rgba?\(\s*0,\s*0,\s*0(?:,\s*([\d.]+))?\s*\)|color\(srgb 0 0 0(?: \/ ([\d.]+))?\))\s*(?:([\d.]+)(px|%))?$/.exec(part);
    if (!m) throw new Error(`a gradient stop this test does not read: ${part}`);
    const [, rgbA, srgbA, pos, unit] = m;
    const a = rgbA ?? srgbA;
    return { alpha: a === undefined ? 1 : Number(a), ...(pos === undefined ? {} : { pos: unit === "%" ? Number(pos) / 100 : Number(pos), pct: unit === "%" }) };
  });
}

/** The alpha of a gradient at row `y` of a box `h` px tall: stops without a position spread evenly, as CSS does. */
function alphaAt(stops: Stop[], y: number, h: number): number {
  const at = stops.map((s) => (s.pos === undefined ? undefined : s.pct ? s.pos * h : s.pos));
  if (at[0] === undefined) at[0] = 0;
  if (at.at(-1) === undefined) at[at.length - 1] = h;
  for (let i = 1; i < at.length; i++) at[i] = Math.max(at[i]!, ...at.slice(0, i).filter((v): v is number => v !== undefined));
  for (let i = 0; i < at.length; i++) {
    if (at[i] !== undefined) continue;
    let j = i;
    while (at[j] === undefined) j++;
    const a = at[i - 1]!;
    for (let k = i; k < j; k++) at[k] = a + ((at[j]! - a) * (k - i + 1)) / (j - i + 1);
  }
  if (y <= at[0]!) return stops[0]!.alpha;
  for (let i = 0; i < at.length - 1; i++) {
    if (y <= at[i + 1]!) return at[i + 1]! === at[i]! ? stops[i + 1]!.alpha : stops[i]!.alpha + ((stops[i + 1]!.alpha - stops[i]!.alpha) * (y - at[i]!)) / (at[i + 1]! - at[i]!);
  }
  return stops.at(-1)!.alpha;
}

/**
 * p5 and the minimum of the title's contrast on `el` (a covered card or bar showing `photo`): the element's layers are
 * painted into a canvas of its padding box, then the pixels of the title's glyph run are read.
 */
function measure(el: HTMLElement, photo: HTMLImageElement): { p5: number; min: number } {
  const style = getComputedStyle(el);
  const bx = parseFloat(style.borderLeftWidth);
  const r = el.getBoundingClientRect();
  const w = Math.round(r.width - bx - parseFloat(style.borderRightWidth));
  const h = Math.round(r.height);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d", { willReadFrequently: true })!;
  // Bottom to top, as `background` stacks: the stored colour, the photo at its focal point, the scrim, the dim.
  g.fillStyle = el.style.getPropertyValue("--cover-color");
  g.fillRect(0, 0, w, h);
  const fx = parseFloat(el.style.getPropertyValue("--cover-x")) / 100;
  const fy = parseFloat(el.style.getPropertyValue("--cover-y")) / 100;
  const s = Math.max(w / photo.naturalWidth, h / photo.naturalHeight);
  const dw = photo.naturalWidth * s;
  const dh = photo.naturalHeight * s;
  g.drawImage(photo, (w - dw) * fx, (h - dh) * fy, dw, dh);
  const gradients = splitTop(style.backgroundImage).filter((l) => l.startsWith("linear-gradient"));
  expect(gradients, "the dim and the scrim").toHaveLength(2);
  const [dim, scrim] = gradients.map(stopsOf) as [Stop[], Stop[]];
  for (let y = 0; y < h; y++) {
    for (const stops of [scrim, dim]) {
      g.fillStyle = `rgba(0,0,0,${alphaAt(stops, y + 0.5, h)})`;
      g.fillRect(0, y, w, 1);
    }
  }
  // The glyphs' run (a Range) clipped to the title's box: not the flex-grown box.
  const title = el.querySelector<HTMLElement>(".title")!;
  const range = document.createRange();
  range.selectNodeContents(title);
  const glyphs = range.getBoundingClientRect();
  const box = title.getBoundingClientRect();
  const x0 = Math.max(0, Math.floor(Math.max(glyphs.left, box.left) - r.left - bx));
  const x1 = Math.min(w, Math.ceil(Math.min(glyphs.right, box.right) - r.left - bx));
  const y0 = Math.max(0, Math.floor(box.top - r.top + 2));
  const y1 = Math.min(h, Math.ceil(box.bottom - r.top - 2));
  expect(x1, "the title's run has a width").toBeGreaterThan(x0);
  expect(y1, "the title's box has a height").toBeGreaterThan(y0);
  const data = g.getImageData(x0, y0, x1 - x0, y1 - y0).data;
  const lf = lum(...rgbOf(getComputedStyle(title).color));
  const rs: number[] = [];
  for (let i = 0; i < data.length; i += 4) rs.push(ratio(lf, lum(data[i]!, data[i + 1]!, data[i + 2]!)));
  rs.sort((a, b) => a - b);
  return { p5: rs[Math.floor(rs.length * 0.05)]!, min: rs[0]! };
}

/** A week with one day per fixture: three cards (30, 60, 120 min) and a header bar on each, covered with that fixture. */
async function mountFixtures() {
  const now = today();
  const tasks = photos.flatMap((p, k) => {
    const c = cover({ ref: `${urlOf(p.n)}?ixid=contrast`, color: p.color, focusX: p.focusX, focusY: p.focusY, photoId: p.id });
    const day = now + k;
    return [
      ...DURATIONS.map((dur, i) => timed(`c${p.n}-${dur}`, day, 9 * 60 + i * 180, dur, { title: "Interview prep", cover: c })),
      task(`b${p.n}`, { title: "Interview prep", scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(day), endDate: isoOf(day), cover: c }),
    ];
  });
  const m = await mountCalendar(indexedEngine(tasks), reactiveView({ view: "week" }));
  unmount = m.unmount;
  await m.untilQuiet();
  return m;
}

describe.each(["light", "dark"] as const)("the title on a cover, %s theme", (theme) => {
  it(`has at least ${AA}:1 contrast (p5) on every fixture photo, on cards of ${DURATIONS.join(", ")} minutes and on a header bar`, async () => {
    const m = await mountFixtures();
    if (theme === "dark") document.documentElement.dataset.theme = "dark";
    await new Promise<void>((done) => requestAnimationFrame(() => done()));
    const failures: string[] = [];
    const report: string[] = [];
    for (const p of photos) {
      const img = await loadImage(urlOf(p.n));
      const worst = { p5: Infinity, min: Infinity };
      for (const key of [...DURATIONS.map((d) => `c${p.n}-${d}`), `b${p.n}`]) {
        const el = m.el.querySelector<HTMLElement>(`[data-key="${key}"].cover`);
        expect(el, `${key} is a covered card or bar`).not.toBeNull();
        const { p5, min } = measure(el!, img);
        worst.p5 = Math.min(worst.p5, p5);
        worst.min = Math.min(worst.min, min);
        if (p5 < AA) failures.push(`${key} (${theme}): p5 ${p5.toFixed(2)} < ${AA}`);
      }
      report.push(`${p.id} p5 ${worst.p5.toFixed(2)} min ${worst.min.toFixed(2)}`);
    }
    console.log(`[contrast] ${theme}: worst per photo — ${report.join(" · ")}`);
    expect(failures).toEqual([]);
  });

  // The limit of the A1 / A2 scrims: a photo of pure white (#fff) under the same cards and bar, the worst a bright
  // photo can be. Binding since the 2026-11-18 amendment (the first stops gave 4.1–4.3:1 here).
  it(`has at least ${AA}:1 contrast (p5) on a photo of pure white, on cards of ${DURATIONS.join(", ")} minutes and on a header bar`, async () => {
    const m = await mountFixtures();
    if (theme === "dark") document.documentElement.dataset.theme = "dark";
    await new Promise<void>((done) => requestAnimationFrame(() => done()));
    const white = document.createElement("canvas");
    white.width = 480;
    white.height = 320;
    const wg = white.getContext("2d")!;
    wg.fillStyle = "#fff";
    wg.fillRect(0, 0, 480, 320);
    const img = await loadImage(white.toDataURL());
    const keys = [...DURATIONS.map((d) => `c1-${d}`), "b1"];
    const figures = keys.map((key) => {
      const el = m.el.querySelector<HTMLElement>(`[data-key="${key}"].cover`);
      expect(el, `${key} is a covered card or bar`).not.toBeNull();
      return { key, ...measure(el!, img) };
    });
    console.log(`[contrast] ${theme}: pure white photo — ${figures.map((f) => `${f.key} p5 ${f.p5.toFixed(2)} min ${f.min.toFixed(2)}`).join(" · ")}`);
    expect(figures.filter((f) => f.p5 < AA).map((f) => `${f.key} (${theme}): p5 ${f.p5.toFixed(2)} < ${AA}`)).toEqual([]);
  });
});
