// Takes the pictures of chillplanner.com from today's app (`app.mjs`, `stage.ts`), so they follow it when its design changes.
// Each run writes into `src/landing-chill/media/`:
//
//   places   Today in every theme, as a laptop and as a phone show it, without its words (the app stands over it and has them):
//            places/<theme>-{wide,phone}.webp, its scene in a round window: places/<theme>-window.webp, and the colours of its edges: grounds.json
//   first    Today in the first place, with its words: first/<lang>-{wide,phone}.webp
//   stills   the calendar's week, and the money page on a phone: week-<lang>.webp, week-phone-<lang>.webp, money-<lang>.webp; what
//            is dragged into the week as it waits over its day and as it stands there: own-<chip|card>[-phone]-<lang>.webp, its places: own.json
//   og       the preview of a shared link, the first screen: public/chill/og-<lang>.jpg
//
//   node scripts/chill/media.mjs [places|first|stills|og ...] [--base http://localhost:5173] [--lang en,de] [--theme ann,light]
//
// Needs a running Vite and cwebp (`brew install webp`); no server, no account. Chromium does about half a minute for each language.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { WINDOW } from "../../src/landing-chill/app-window.ts";
import { FIRST, PLACES } from "../../src/landing-chill/places.ts";
import { openApp, wear } from "./app.mjs";
import { WEEK_WORDS } from "./week.mjs";
import { LANGUAGES } from "./words.mjs";

const OUT = join(dirname(dirname(dirname(fileURLToPath(import.meta.url)))), "src/landing-chill/media");
const { values: o, positionals } = parseArgs({ allowPositionals: true, options: { base: { type: "string", default: "http://localhost:5173" }, lang: { type: "string", default: LANGUAGES.join(",") }, theme: { type: "string", default: "" } } });
const jobs = positionals.length ? positionals : ["places", "first", "stills", "og"];
const languages = o.lang.split(",");
const wanted = o.theme ? o.theme.split(",") : PLACES.map(({ id }) => id);

/** A laptop's window and a phone's, and how many pixels of the picture stand for one of them. */
const WIDE = { size: [1440, 960], scale: 1.5 };
const PHONE = { size: [390, 844], scale: 2.5, phone: true };

const tmp = mkdtempSync(join(tmpdir(), "chill-media-"));
function webp(png, name, quality, ...more) {
  const file = join(OUT, `${name}.webp`);
  mkdirSync(dirname(file), { recursive: true });
  execFileSync("cwebp", ["-quiet", "-m", "6", "-q", String(quality), "-sharp_yuv", ...more, png, "-o", file]);
  console.log(`${name}.webp ${(statSync(file).size / 1024).toFixed(0)} KB`);
}
async function shot(page, options) {
  const png = join(tmp, "shot.png");
  await page.screenshot({ path: png, animations: "allow", ...options });
  return png;
}
/**
 * The colour of the app's ground at the picture's upper and lower edge: in the gap beside the cards, the middle one of several
 * points, for a garland or a star can lie on one of them.
 */
const edges = (page, png, sides) =>
  page.evaluate(
    async ([data, sides]) => {
      const image = Object.assign(new Image(), { src: `data:image/png;base64,${data}` });
      await image.decode();
      const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      const at = ([x, y]) => Array.from(context.getImageData(Math.floor(x * image.width), Math.floor(y * image.height), 1, 1).data.subarray(0, 3));
      const light = (colour) => colour.reduce((sum, part) => sum + part, 0);
      return sides.map((points) => {
        const middle = points.map(at).sort((a, b) => light(a) - light(b))[Math.floor(points.length / 2)];
        return `#${middle.map((part) => part.toString(16).padStart(2, "0")).join("")}`;
      });
    },
    [readFileSync(png).toString("base64"), sides],
  );

/** Today as the page's own frame shows it, standing in a place (`src/app/demo/day/still.ts`): a picture and the app over it are the same to the pixel. */
async function openStill(browser, lang, { size, scale, phone = false }) {
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: scale, isMobile: phone, hasTouch: phone, reducedMotion: "reduce" });
  // Each picture written here is a file that Vite watches: it would load the page again under the next one.
  await context.routeWebSocket(/./, () => {});
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error("page error:", error.message));
  await page.addInitScript(() => addEventListener("message", ({ data }) => data?.dressed && Object.assign(globalThis, { dressed: data.dressed })));
  return {
    page,
    async wear({ id, hour }) {
      const address = `${o.base}/chill/day/#lang=${lang}&theme=${id}&hour=${hour}&still`;
      // Another `#` alone loads nothing.
      await page.goto("about:blank");
      await page.goto(address);
      await page.waitForFunction((theme) => globalThis.dressed === theme, id, { timeout: 60_000 });
      await page.waitForTimeout(700);
    },
    close: () => context.close(),
  };
}
/** The letters alone: a button, a picture and a face stay. */
const WORDLESS = "* { -webkit-text-fill-color: transparent !important; text-shadow: none !important } .moods button > :first-child { -webkit-text-fill-color: currentColor !important }";
const STILL = { wide: { ...WIDE, size: WINDOW.wide }, phone: { ...PHONE, size: WINDOW.phone } };

async function places(browser) {
  const file = join(OUT, "grounds.json");
  const grounds = JSON.parse(readFileSync(file, { encoding: "utf8", flag: "a+" }) || "{}");
  for (const [layout, view] of Object.entries(STILL)) {
    const { page, wear, close } = await openStill(browser, "en", view);
    for (const place of PLACES.filter(({ id }) => wanted.includes(id))) {
      const { id } = place;
      await wear(place);
      await page.addStyleTag({ content: WORDLESS });
      const png = await shot(page);
      // The first one has its words, in every language (`first`).
      if (id !== FIRST) webp(png, `places/${id}-${layout}`, layout === "phone" ? 76 : 74);
      const [top, bottom] = await edges(page, png, [[0.2, 0.35, 0.5, 0.65, 0.8].map((x) => [x, 0.002]), [0.72, 0.77, 0.82, 0.87, 0.92].map((y) => [layout === "phone" ? 0.01 : 0.6815, y])]);
      grounds[id] = { ...grounds[id], [layout]: [top, bottom] };
      if (layout !== "wide") continue;
      // The round window of the strip: the middle of the scene.
      await page.addStyleTag({ content: ".hero .hi, .hero .corner { visibility: hidden }" });
      const box = await page.locator("main.pp .hero").boundingBox();
      const side = box.height * 0.86;
      webp(await shot(page, { clip: { x: box.x + box.width * (WINDOW_AT[id] ?? 0.55) - side / 2, y: box.y + box.height * 0.1, width: side, height: side } }), `places/${id}-window`, 78, "-resize", "192", "192");
    }
    await close();
  }
  writeFileSync(file, `${JSON.stringify(Object.fromEntries(PLACES.map(({ id }) => [id, grounds[id]])), null, 2)}\n`);
}

/** The place the page opens in, in every language: the first thing one sees, before any script. */
async function first(browser) {
  for (const lang of languages)
    for (const [layout, view] of Object.entries(STILL)) {
      const { page, wear, close } = await openStill(browser, lang, view);
      await wear(PLACES.find(({ id }) => id === FIRST));
      webp(await shot(page), `first/${lang}-${layout}`, layout === "phone" ? 76 : 72);
      await close();
    }
}
/** Where in the scene the window looks, from its left edge: at what names the place. */
const WINDOW_AT = { ann: 0.56, blossom: 0.5, halloween: 0.66, christmas: 0.56, mint: 0.68, lavender: 0.64, neon: 0.66, forest: 0.62, midnight: 0.64, nordic: 0.78, paper: 0.76, espresso: 0.76, olive: 0.62, oled: 0.78, dark: 0.66 };

/** The card of her own task, by its title in any language: the one that is in no other picture. */
async function own(browser, lang, view, suffix) {
  const places = {};
  for (const state of ["chip", "card"]) {
    const app = await openApp(browser, { base: o.base, lang, page: "calendar", hour: 9.4, own: state, ...view });
    await wear(app, "light");
    await app.waitForTimeout(1500);
    const card = app.getByRole("region").getByRole("button", { name: new RegExp(`^${WEEK_WORDS[lang].bath}`) }).first();
    const box = await card.boundingBox();
    webp(await shot(app, { clip: box }), `own-${state}${suffix}-${lang}`, 86);
    places[state] = [box.x / view.size[0], box.y / view.size[1], box.width / view.size[0], box.height / view.size[1]].map((share) => Number((share * 100).toFixed(3)));
    await app.context().close();
  }
  return places;
}

async function stills(browser) {
  const week = { wide: { size: [1280, 800], scale: 1.75 }, phone: { ...PHONE, size: [390, 620] } };
  const places = {};
  for (const lang of languages) {
    for (const [layout, view] of Object.entries(week)) places[layout] ??= await own(browser, lang, view, layout === "phone" ? "-phone" : "");
    if (lang !== languages[0]) for (const [layout, view] of Object.entries(week)) await own(browser, lang, view, layout === "phone" ? "-phone" : "");
    for (const [name, page, view] of [["week", "calendar", week.wide], ["week-phone", "calendar", week.phone], ["money", "money", PHONE]]) {
      const app = await openApp(browser, { base: o.base, lang, page, hour: 9.4, ...view });
      await wear(app, "light");
      await app.waitForTimeout(2000);
      webp(await shot(app), `${name}-${lang}`, 76);
      await app.context().close();
    }
  }
  writeFileSync(join(OUT, "own.json"), `${JSON.stringify(places, null, 2)}\n`);
}

/** The first screen of the page itself at the size of a preview, without its bar and its button: 1200 x 630. */
async function og(browser) {
  const out = join(dirname(dirname(dirname(OUT))), "public", "chill");
  mkdirSync(out, { recursive: true });
  for (const lang of languages) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, reducedMotion: "reduce" });
    await page.goto(`${o.base}/chill/${lang === "en" ? "" : `${lang}/`}`);
    await page.addStyleTag({
      content: `header, #hero .lp-text, #hero .lp-buy, #hero .lp-terms { display: none !important; }
        #hero { --device: 900px !important; padding-top: 40px !important; }
        #hero .lp-words::before { content: "Chill Planner"; font: 600 34px/1.3 var(--serif); letter-spacing: -0.02em; margin-bottom: 10px; }
        #hero .lp-words h1 { font-size: calc(92px * var(--fit)) !important; }
        #hero .lp-device { margin-top: 34px !important; }`,
    });
    await page.evaluate(() => document.fonts.ready);
    await page.locator("[data-hero][data-shown]").waitFor();
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(out, `og-${lang}.jpg`), type: "jpeg", quality: 78 });
    console.log(`og-${lang}.jpg ${(statSync(join(out, `og-${lang}.jpg`)).size / 1024).toFixed(0)} KB`);
    await page.close();
  }
}

const browser = await chromium.launch();
try {
  for (const job of jobs) await { places, first, stills, og }[job](browser);
} finally {
  await browser.close();
  rmSync(tmp, { recursive: true, force: true });
}
