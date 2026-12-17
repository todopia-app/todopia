// Records the landing's pictures and loops from the live demo (`/app/demo`), so they follow the app when its design
// changes. Each run writes into `public/landing/`:
//
//   steps   one task through "Plan the week in five minutes": step-{lists,drag,done}-{light,dark}.{mp4,webp}
//   week    the six days from yesterday, sidebar hidden: life-week-{light,dark}.webp
//   themes  a task ticked off in six themes, each with its own moment: theme-<id>.{mp4,webp}
//   phone   the hero's phone picture, three days from today: week-phone-{light,dark}.webp
//   moments three tasks' editors for "A week that looks like your life": moment-{people,you,later}-{light,dark}.webp
//   features the little things, each a loop in its own light or dark theme: feature-<name>-{light,dark}.{mp4,webp}
//            (`features:move,undo:light` records some; `voice` runs on a dev stand: LANDING_STAND_DATABASE_URL, and
//            `--base` a Vite whose /api goes to that stand's server, its attachment store allowing the origin)
//   tour    the welcome tour's new cards, 16:9 loops in Default Light / Dark: tour-<name>-{light,dark}.{mp4,webp}
//           (`tour:weather:dark` records some; the weather is stubbed, `demoWeather`: the demo has no server)
//   og      the link preview (Open Graph), the headline beside the week: og.jpg (after `week`)
//
//   node scripts/landing-media.mjs [steps|week|themes|phone|moments|features|tour|og ...] [--base http://localhost:5173]
//
// Needs a running Vite (`make dev`, or `pnpm exec vite`), ffmpeg and cwebp (`brew install ffmpeg webp`). A loop is
// a run of 2x frames of one clip of the page (a CDP screencast only gives 1x), cut by the marks each step takes and
// encoded as a muted H.264 mp4; its `.webp` is the loop's last frame, shown instead with reduced motion. The now
// line is hidden (it moves with the clock) and the pointer is drawn into the page (screenshots have none), as the
// theme's own pointer where it has one.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const OUT = join(dirname(dirname(fileURLToPath(import.meta.url))), "public", "landing");
const args = process.argv.slice(2);
const baseAt = args.indexOf("--base");
const BASE = baseAt >= 0 ? args[baseAt + 1] : "http://localhost:5173";
const jobs = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--base");
const ALL = ["steps", "week", "themes", "phone", "moments", "features", "goals", "tour", "og"];
const run = jobs.length ? jobs : ALL;
const SCHEMES = ["light", "dark"];
/** The themes whose moments the landing shows, in its order. */
const THEMES = ["blossom", "christmas", "halloween", "paper", "forest", "midnight"];

/** "Wed 25 Nov": how the calendar names a day in its labels ("Select tasks on …"). */
const dayName = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
};

const ARROW = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="24" viewBox="0 0 20 24"><path d="M2 1.5v18.2l4.6-4.4 2.9 6.6 3.1-1.4-2.9-6.5h6.4z" fill="#111" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>`;

/**
 * Opens the demo in `theme` and prepares it for a capture: no now line, a drawn pointer. `setup(page)` runs before the
 * demo loads (routes), `permissions` are the page's (the tour's reminders: notifications).
 */
async function openDemo(browser, theme, viewport, { setup, permissions } = {}) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2, ...(permissions ? { permissions } : {}) });
  await setup?.(page);
  await page.goto(`${BASE}/app/demo#theme=${theme}`);
  await page.getByRole("region", { name: "Calendar" }).waitFor();
  await page.waitForTimeout(1200);
  await forCapture(page);
  return page;
}

/** Prepares a page for a capture: no now line (it moves with the clock), the pointer drawn into the page. */
async function forCapture(page) {
  await page.addStyleTag({
    content: `.now { display: none !important; }
      #cap-cursor { position: fixed; left: 0; top: 0; z-index: 2147483647; pointer-events: none; transform: translate(-200px, -200px); }
      #cap-cursor img, #cap-cursor svg { display: block; }`,
  });
  await page.evaluate((arrow) => {
    const c = document.createElement("div");
    c.id = "cap-cursor";
    document.body.append(c);
    let shown = "";
    // The theme's pointer where it has one (`cursor: url(…) x y, …`), else a plain arrow.
    window.addEventListener(
      "pointermove",
      (e) => {
        const at = document.elementFromPoint(e.clientX, e.clientY);
        const css = at ? getComputedStyle(at).cursor : "";
        const m = /url\("?([^")]+)"?\)\s*(\d+)?\s*(\d+)?/.exec(css);
        const key = m ? m[1] : "arrow";
        if (key !== shown) {
          shown = key;
          if (m) {
            const img = new Image();
            img.src = m[1];
            c.replaceChildren(img);
            c.dataset.hx = m[2] ?? "0";
            c.dataset.hy = m[3] ?? "0";
          } else {
            c.innerHTML = arrow;
            c.dataset.hx = "2";
            c.dataset.hy = "1";
          }
        }
        c.style.transform = `translate(${e.clientX - Number(c.dataset.hx)}px, ${e.clientY - Number(c.dataset.hy)}px)`;
      },
      true,
    );
  }, ARROW);
}

/** A pointer that glides (ease in-out) instead of jumping, so the loops read as a hand moving. */
function pointer(page, x, y) {
  const at = { x, y };
  return {
    at,
    async glide(tx, ty, ms = 600) {
      const n = Math.max(1, Math.round(ms / 16));
      const sx = at.x;
      const sy = at.y;
      for (let i = 1; i <= n; i++) {
        const t = i / n;
        const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
        await page.mouse.move(sx + (tx - sx) * e, sy + (ty - sy) * e);
        await page.waitForTimeout(16);
      }
      at.x = tx;
      at.y = ty;
    },
    async jump(tx, ty) {
      await page.mouse.move(tx, ty);
      at.x = tx;
      at.y = ty;
      await page.waitForTimeout(16);
    },
  };
}

/** Scrolls the grid by wheel until `loc`'s top is at `y` (client px). */
async function scrollTo(page, loc, y) {
  for (let i = 0; i < 20; i++) {
    const b = await loc.boundingBox();
    const dy = b.y - y;
    if (Math.abs(dy) < 3) return;
    await page.mouse.wheel(0, dy);
    await page.waitForTimeout(250);
  }
}

/** Scrolls the ribbon sideways by wheel until `loc`'s left is at `x` (client px), within half a column. */
async function scrollSideways(page, loc, x) {
  for (let i = 0; i < 20; i++) {
    const b = await loc.boundingBox();
    const dx = b.x - x;
    if (Math.abs(dx) < b.width / 2) return;
    await page.mouse.wheel(Math.sign(dx) * Math.min(Math.abs(dx), 160), 0);
    await page.waitForTimeout(450);
  }
}

/** Captures `cam` (CSS px) back to back at 2x while `body` runs; `mark(name)` stamps a cut point. */
async function record(page, cam, body) {
  const dir = mkdtempSync(join(tmpdir(), "landing-frames-"));
  const cdp = await page.context().newCDPSession(page);
  const frames = [];
  let on = true;
  const loop = (async () => {
    while (on) {
      const t0 = Date.now();
      const r = await cdp.send("Page.captureScreenshot", {
        format: "jpeg",
        quality: 94,
        clip: { ...cam, scale: 2 },
        optimizeForSpeed: true,
      });
      const file = join(dir, `${String(frames.length).padStart(5, "0")}.jpg`);
      writeFileSync(file, Buffer.from(r.data, "base64"));
      frames.push({ file, t: (t0 + Date.now()) / 2000 });
    }
  })();
  await page.waitForTimeout(300);
  const marks = {};
  try {
    await body((name) => (marks[name] = Date.now() / 1000));
  } finally {
    // Stopped on a failing step too, so its error is the one reported, not the closed page's.
    on = false;
    await loop;
  }
  return { dir, frames, marks };
}

/**
 * Writes the frames between `from` and `to` (seconds) as `<name>.mp4` and the last of them as `<name>.webp`, both at
 * most `width` px wide when given (a loop shown smaller than its capture needs no more); `crf` is x264's quality (higher: smaller).
 */
function encode({ dir, frames }, from, to, name, width, crf = 25) {
  const sel = frames.filter((f) => f.t >= from && f.t <= to);
  const list = join(dir, `${name}.txt`);
  let text = "";
  sel.forEach((f, i) => {
    text += `file '${f.file}'\nduration ${((sel[i + 1]?.t ?? to) - f.t).toFixed(4)}\n`;
  });
  text += `file '${sel.at(-1).file}'\n`;
  writeFileSync(list, text);
  const mp4 = join(OUT, `${name}.mp4`);
  const input = ["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", list];
  const scale = width ? `,scale='min(${width},iw)':-2` : "";
  const video = ["-vf", `fps=30${scale},crop=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p`, "-c:v", "libx264", "-preset", "veryslow"];
  const output = ["-crf", String(crf), "-tune", "animation", "-movflags", "+faststart", "-an", mp4];
  execFileSync("ffmpeg", [input, video, output].flat());
  const resize = width ? ["-resize", String(width), "0"] : [];
  execFileSync("cwebp", ["-quiet", "-q", "82", ...resize, sel.at(-1).file, "-o", join(OUT, `${name}.webp`)]);
  console.log(`${name}: ${(to - from).toFixed(1)} s`);
}

/** A still of `clip` (CSS px) at 2x, resized to `width` px, as `<name>.webp` (with its alpha where `transparent`). */
async function still(page, clip, name, width, transparent = false) {
  const dir = mkdtempSync(join(tmpdir(), "landing-still-"));
  const png = join(dir, "still.png");
  await page.screenshot({ path: png, clip, omitBackground: transparent });
  execFileSync("cwebp", ["-quiet", "-q", "80", "-resize", String(width), "0", png, "-o", join(OUT, `${name}.webp`)]);
  rmSync(dir, { recursive: true, force: true });
  console.log(`${name}.webp`);
}

// One task, "Buy Mom's gift", through the three steps, in one session: today's column beside the Inbox, the sidebar
// at its narrowest so both fit one frame of 400 × 375 (the steps' aspect).
async function steps(browser, scheme) {
  const page = await openDemo(browser, scheme, { width: 820, height: 440 });
  await page.getByRole("separator", { name: "Resize sidebar" }).focus();
  for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  const cal = page.getByRole("region", { name: "Calendar" });
  const calBox = await cal.boundingBox();
  const sideX = calBox.x + calBox.width;
  const today = page.getByRole("button", { name: new RegExp(`^Select tasks on ${dayName(0)}`) }).first();
  await page.mouse.move(300, 300);
  const tw = (await today.boundingBox()).width;
  await scrollSideways(page, today, sideX - tw);
  const tb = await today.boundingBox();
  const camX = Math.round(tb.x - 10);
  const cam = { x: camX, y: 44, width: 820 - camX, height: Math.round(((820 - camX) * 375) / 400) };
  const yoga = cal.getByRole("button", { name: /^Yoga, / }).first();
  await scrollTo(page, yoga, 258);
  const yb = await yoga.boundingBox();
  const p = pointer(page, cam.x - 70, cam.y + 200);
  await page.mouse.move(p.at.x, p.at.y);
  const rest = () => p.glide(cam.x - 70, cam.y + 200, 500);

  const rec = await record(page, cam, async (mark) => {
    mark("s1");
    await page.waitForTimeout(700);
    const add = await page.getByRole("button", { name: "Add task to Inbox" }).boundingBox();
    await p.glide(add.x + add.width / 2 - 30, add.y + add.height / 2, 700);
    await page.waitForTimeout(150);
    await page.mouse.click(p.at.x, p.at.y);
    await page.waitForTimeout(250);
    await page.keyboard.type("Buy Mom's gift", { delay: 75 });
    await page.waitForTimeout(350);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    await page.keyboard.press("Escape");
    await rest();
    await page.waitForTimeout(1300);
    mark("e1");

    mark("s2");
    await page.waitForTimeout(500);
    const rb = await page.getByText("Buy Mom's gift", { exact: true }).first().boundingBox();
    await p.glide(rb.x + 30, rb.y + rb.height / 2, 650);
    await page.waitForTimeout(200);
    await page.mouse.down();
    await page.waitForTimeout(120);
    // 8:15 PM, after Yoga. Past the ribbon's 40 px edge band in one frame, so the ribbon does not scroll sideways.
    const ty = yb.y + (yb.height + 1) * 1.25 + 14;
    await p.glide(sideX + 12, ty - 30, 700);
    await p.jump(sideX - 60, ty - 20);
    await p.glide(tb.x + tb.width / 2 - 10, ty, 550);
    await page.waitForTimeout(450);
    await page.mouse.up();
    await page.waitForTimeout(250);
    await rest();
    await page.waitForTimeout(1300);
    mark("e2");

    mark("s3");
    await page.waitForTimeout(600);
    for (const name of [/^Complete Yoga/, /^Complete Buy Mom's gift/]) {
      const b = await cal.getByRole("checkbox", { name }).first().boundingBox();
      await p.glide(b.x + b.width / 2, b.y + b.height / 2, 600);
      await page.waitForTimeout(150);
      await page.mouse.click(p.at.x, p.at.y);
      await page.waitForTimeout(900);
    }
    await rest();
    await page.waitForTimeout(1800);
    mark("e3");
  });
  const { marks } = rec;
  encode(rec, marks.s1, marks.e1, `step-lists-${scheme}`);
  encode(rec, marks.s2, marks.e2, `step-drag-${scheme}`);
  encode(rec, marks.s3, marks.e3, `step-done-${scheme}`);
  rmSync(rec.dir, { recursive: true, force: true });
  await page.close();
}

// Six days from yesterday, 9 AM to 9:30 PM, the sidebar hidden: every list's colour and the covers in one picture.
async function week(browser, scheme) {
  const page = await openDemo(browser, scheme, { width: 1280, height: 930 });
  await page.getByRole("button", { name: "Hide sidebar" }).click();
  await page.getByRole("button", { name: /^Calendar view/ }).click();
  await page.getByText("6 days view", { exact: true }).click();
  await page.keyboard.press("Escape");
  await page.mouse.move(640, 500);
  await page.waitForTimeout(600);
  const yesterday = page.getByRole("button", { name: new RegExp(`^Select tasks on ${dayName(-1)}`) }).first();
  const gutter = (await page.getByRole("button", { name: new RegExp(`^Select tasks on ${dayName(0)}`) }).first().boundingBox()).x;
  await scrollSideways(page, yesterday, gutter);
  const meeting = page.getByRole("button", { name: /^Weekly planning, / }).first();
  await scrollTo(page, meeting, 200);
  await page.mouse.move(5, 925);
  await page.waitForTimeout(500);
  await still(page, { x: 0, y: 44, width: 1280, height: 880 }, `life-week-${scheme}`, 2080);
  await page.close();
}

// A task ticked off in each theme: today and tomorrow from noon, with the day rings, the all-day lane and the covers,
// so the frame shows the theme's whole look; its pointer comes in, ticks Dentist, and the theme's moment plays.
async function themes(browser) {
  for (const id of THEMES) {
    const page = await openDemo(browser, id, { width: 1000, height: 640 });
    const cal = page.getByRole("region", { name: "Calendar" });
    const today = (await page.getByRole("button", { name: new RegExp(`^Select tasks on ${dayName(0)}`) }).first().boundingBox()).x;
    const cam = { x: Math.round(today) - 2, y: 44, width: 480, height: 360 };
    await page.mouse.move(400, 400);
    await scrollTo(page, cal.getByRole("button", { name: /^Dentist, / }).first(), cam.y + cam.height - 64);
    const check = await cal.getByRole("checkbox", { name: /^Complete Dentist/ }).first().boundingBox();
    const home = [cam.x + cam.width + 60, cam.y + cam.height - 30];
    const p = pointer(page, ...home);
    await page.mouse.move(...home);
    const rec = await record(page, cam, async (mark) => {
      mark("s");
      await page.waitForTimeout(700);
      await p.glide(check.x + check.width / 2, check.y + check.height / 2, 800);
      await page.waitForTimeout(200);
      await page.mouse.click(p.at.x, p.at.y);
      await page.waitForTimeout(500);
      await p.glide(...home, 600);
      await page.waitForTimeout(2000);
      mark("e");
    });
    encode(rec, rec.marks.s, rec.marks.e, `theme-${id}`);
    rmSync(rec.dir, { recursive: true, force: true });
    await page.close();
  }
}

/** The life moments ("Remember the people you love", …): a task's editor, opened from its card on the six-day week. */
const MOMENTS = [
  ["Mom's birthday", "moment-people"],
  ["Long walk", "moment-you"],
  ["Fix the kitchen tap", "moment-later"],
];

// Each moment is the task's own editor alone, on a transparent ground (its shadow kept), in one fixed frame so the three
// line up: the editor at its top, the cover photo loaded, the empty "Add subtask" row left out.
async function moments(browser, scheme) {
  const page = await openDemo(browser, scheme, { width: 1280, height: 930 });
  await page.getByRole("button", { name: "Hide sidebar" }).click();
  await page.getByRole("button", { name: /^Calendar view/ }).click();
  await page.getByText("6 days view", { exact: true }).click();
  await page.keyboard.press("Escape");
  await page.mouse.move(640, 500);
  await page.waitForTimeout(600);
  const cal = page.getByRole("region", { name: "Calendar" });
  const yesterday = page.getByRole("button", { name: new RegExp(`^Select tasks on ${dayName(-1)}`) }).first();
  const gutter = (await page.getByRole("button", { name: new RegExp(`^Select tasks on ${dayName(0)}`) }).first().boundingBox()).x;
  await scrollSideways(page, yesterday, gutter);
  for (const [title, name] of MOMENTS) {
    const card = cal.getByRole("button", { name: new RegExp(`^${title}, `) }).first();
    await scrollTo(page, card, 300);
    const b = await card.boundingBox();
    await page.mouse.click(b.x + b.width * 0.6, b.y + Math.min(b.height / 2, 10));
    const dialog = page.getByRole("dialog", { name: title });
    await dialog.waitFor();
    await page.mouse.move(1275, 925);
    await page.waitForFunction(() => [...document.querySelectorAll("[role=dialog] img")].every((i) => i.complete));
    await page.waitForTimeout(900);
    const css = await page.addStyleTag({
      content: `html, body { background: transparent !important; }
        body { visibility: hidden !important; }
        [role="dialog"] { visibility: visible !important; }`,
    });
    await dialog.evaluate((el) => {
      const add = el.querySelector('input[placeholder="Add subtask"]');
      if (add) add.parentElement.style.display = "none";
    });
    await page.waitForTimeout(200);
    const d = await dialog.boundingBox();
    const clip = { x: Math.round(d.x - 18), y: Math.round(d.y - 12), width: Math.round(d.width + 36), height: 400 };
    await still(page, clip, `${name}-${scheme}`, clip.width * 2, true);
    await css.evaluate((el) => el.remove());
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
  }
  await page.close();
}

/**
 * The keys a loop presses, drawn as keycaps at the foot of its frame (`cam`): a recording shows no keyboard, so a
 * keycap says why the screen changed. Styled by the app's own tokens, so each theme draws them in its colours.
 */
async function keycaps(page, cam) {
  await page.addStyleTag({
    content: `#cap-keys { position: fixed; z-index: 2147483646; pointer-events: none; display: flex; gap: 6px;
        transform: translateX(-50%); opacity: 0; transition: opacity 0.12s; }
      #cap-keys.on { opacity: 1; }
      #cap-keys kbd { min-width: 34px; height: 34px; padding: 0 10px; display: grid; place-items: center;
        font: 600 16px/1 var(--font-sans); color: var(--popover-foreground); background: var(--popover);
        border: 1px solid var(--border); border-bottom-width: 3px; border-radius: 8px; box-shadow: var(--shadow-md); }`,
  });
  await page.evaluate(({ x, y }) => {
    const k = document.createElement("div");
    k.id = "cap-keys";
    k.style.left = `${x}px`;
    k.style.top = `${y}px`;
    document.body.append(k);
  }, { x: cam.x + cam.width / 2, y: cam.y + cam.height - 58 });
  return {
    /** Shows `caps` (e.g. ["⌘", "Z"]) until `hide`. */
    show: (caps) =>
      page.evaluate((caps) => {
        const k = document.getElementById("cap-keys");
        k.replaceChildren(...caps.map((c) => Object.assign(document.createElement("kbd"), { textContent: c })));
        k.classList.add("on");
      }, caps),
    hide: () => page.evaluate(() => document.getElementById("cap-keys").classList.remove("on")),
    /** Shows `caps`, presses `key` a beat later (the cause before its effect), then takes the caps away. */
    async press(caps, key) {
      await this.show(caps);
      await page.waitForTimeout(350);
      await page.keyboard.press(key);
      await page.waitForTimeout(650);
      await this.hide();
    },
  };
}

/**
 * "Plans changed? Move it all" … "Remember why": the little things, each a loop of the demo in its own theme (owner
 * 2026-11-26: a theme per feature; a dark one for a visitor in dark mode, a light one in light mode), in the page's
 * order. No two alike side by side along its two columns: dark Midnight | OLED, Espresso | Christmas, Forest |
 * Halloween, Default Dark | Olive; light Mint | Nordic, Paper | Ann, Lavender | Mint, Default Light | Sakura (Paper and
 * Espresso are day and night of one look; Halloween's rings are pumpkins that light up as the subtasks are ticked).
 */
const FEATURES = {
  move: { dark: "midnight", light: "mint" },
  palette: { dark: "oled", light: "nordic" },
  undo: { dark: "espresso", light: "paper" },
  voice: { dark: "christmas", light: "ann" },
  backlog: { dark: "forest", light: "lavender" },
  subtasks: { dark: "halloween", light: "mint" },
  copy: { dark: "dark", light: "light" },
  motto: { dark: "olive", light: "blossom" },
};
/** The features' frame: the calendar's width at 1000 px (its hour gutter and three days), 4:3. */
const FEATURE_VIEWPORT = { width: 1000, height: 640 };
const FEATURE_CAM = { width: 680, height: 510 };

/** The demo ready for a feature: the days from `first` (an offset from today) in its three columns, `from` at the grid's top. */
async function featureDemo(browser, theme, first, from, viewport = FEATURE_VIEWPORT, options = {}) {
  const page = await openDemo(browser, theme, viewport, options);
  const cal = page.getByRole("region", { name: "Calendar" });
  await page.mouse.move(300, 400);
  const day = page.getByRole("button", { name: new RegExp(`^Select tasks on ${dayName(first)}`) }).first();
  await scrollSideways(page, day, 84);
  await scrollTo(page, cal.getByRole("button", { name: from }).first(), 190);
  await page.waitForTimeout(300);
  return { page, cal };
}

/** The demo's photo of Lisbon (its cover of "Book flights to Lisbon", Aayush Gupta on Unsplash), as a pasted picture. */
const LISBON_PHOTO =
  "https://images.unsplash.com/photo-1585208798174-6cedd86e019a?ixid=M3wxMTM3NDMwfDB8MXxzZWFyY2h8MXx8bGlzYm9ufGVufDF8MHx8fDE3OTU1MTUzODd8MA&ixlib=rb-4.1.0&w=400&q=85";

/**
 * A new account on a dev stand (a Go server with the attachment store, `--base` proxying to it), signed in by the
 * worker's `dev-session` cookie, in `theme`, with a microphone that answers with a tone. The stand's database:
 * `LANDING_STAND_DATABASE_URL`; the worker runs from `../server`.
 */
async function standPage(browser, theme, viewport) {
  const databaseUrl = process.env.LANDING_STAND_DATABASE_URL;
  if (!databaseUrl) throw new Error("voice needs a dev stand: set LANDING_STAND_DATABASE_URL (and --base on a Vite proxying to its server)");
  const email = `landing-media-${Date.now()}@todopia.test`;
  const out = execFileSync("go", ["run", "./cmd/worker", "dev-session", "--email", email], {
    cwd: resolve(dirname(fileURLToPath(import.meta.url)), "../../server"),
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", TP_ENV: "dev", DATABASE_URL: databaseUrl },
  });
  const { session } = JSON.parse(String(out).trim().split("\n").at(-1));
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, baseURL: BASE });
  await context.addCookies([{ name: "tp_session", value: session, url: BASE, httpOnly: true, sameSite: "Lax" }]);
  await context.addInitScript(() => {
    const getUserMedia = async () => {
      const audio = new AudioContext();
      const tone = audio.createOscillator();
      const out = audio.createMediaStreamDestination();
      tone.connect(out);
      tone.start();
      return out.stream;
    };
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true });
  });
  const page = await context.newPage();
  page.on("close", () => context.close().catch(() => {}));
  await page.goto("/app/");
  await page.locator("[data-testid=shell]").waitFor();
  await page.getByRole("complementary", { name: "Lists" }).getByRole("status").waitFor({ state: "detached" }).catch(() => {});
  await page.waitForTimeout(800);
  // The theme as a user picks it: ⌘K, its row.
  const title = { christmas: "Christmas", ann: "Ann" }[theme] ?? theme;
  await page.keyboard.press("Meta+k");
  await page.keyboard.type(`Theme: ${title}`);
  await page.waitForTimeout(400);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(800);
  await page.keyboard.press("Escape");
  return page;
}

/** Where a day column (an offset from today) stands: its left edge and width, in client px. */
async function column(page, offset) {
  const b = await page.getByRole("button", { name: new RegExp(`^Select tasks on ${dayName(offset)}`) }).first().boundingBox();
  return { x: b.x, w: b.width };
}

/** A card's box, by its title. */
const box = (cal, title) => cal.getByRole("button", { name: new RegExp(`^${title}, `) }).first().boundingBox();

const featureLoops = {
  // Select the afternoon with a Shift + drag band, drag the set to the next day.
  async move(browser, theme) {
    const { page, cal } = await featureDemo(browser, theme, 1, /^Long walk, /);
    const cam = { x: 0, y: 44, ...FEATURE_CAM };
    const keys = await keycaps(page, cam);
    const sat = await column(page, 2);
    const sun = await column(page, 3);
    const market = await box(cal, "Farmers market");
    const grandma = await box(cal, "Call grandma");
    const home = [cam.x + cam.width + 40, cam.y + cam.height - 40];
    const p = pointer(page, ...home);
    await page.mouse.move(...home);
    return {
      page,
      cam,
      async body() {
        await page.waitForTimeout(600);
        await p.glide(sat.x + sat.w - 12, market.y - 16, 650);
        await keys.show(["⇧ Shift"]);
        await page.keyboard.down("Shift");
        await page.waitForTimeout(250);
        await page.mouse.down();
        await p.glide(sat.x + 12, grandma.y + grandma.height + 18, 800);
        await page.mouse.up();
        await page.keyboard.up("Shift");
        await page.waitForTimeout(150);
        await keys.hide();
        await page.waitForTimeout(400);
        await p.glide(market.x + market.width / 2, market.y + market.height / 2, 450);
        await page.waitForTimeout(150);
        await page.mouse.down();
        await p.glide(sun.x + market.width / 2 + 2, market.y + market.height / 2, 750);
        await page.waitForTimeout(250);
        await page.mouse.up();
        await page.waitForTimeout(200);
        await p.glide(...home, 600);
        await page.waitForTimeout(1500);
      },
    };
  },

  // Hold ⌥ and drag Yoga: a copy lands on Saturday evening, the first stays.
  async copy(browser, theme) {
    const { page, cal } = await featureDemo(browser, theme, 0, /^Groceries, /);
    const cam = { x: 0, y: 44, ...FEATURE_CAM };
    const keys = await keycaps(page, cam);
    const sat = await column(page, 2);
    const yoga = await box(cal, "Yoga");
    const grandma = await box(cal, "Call grandma");
    const home = [cam.x + cam.width + 40, cam.y + cam.height - 40];
    const p = pointer(page, ...home);
    await page.mouse.move(...home);
    // Yoga's hour from the end of the call (5:30 PM) plus half an hour: 6 PM.
    const to = grandma.y + grandma.height + grandma.height + 1;
    return {
      page,
      cam,
      async body() {
        await page.waitForTimeout(600);
        await p.glide(yoga.x + yoga.width / 2, yoga.y + 12, 650);
        await keys.show(["⌥ Option"]);
        await page.keyboard.down("Alt");
        await page.waitForTimeout(300);
        await page.mouse.down();
        await p.glide(sat.x + yoga.width / 2 + 2, to + 12, 900);
        await page.waitForTimeout(250);
        await page.mouse.up();
        await page.keyboard.up("Alt");
        await page.waitForTimeout(150);
        await keys.hide();
        await p.glide(...home, 600);
        await page.waitForTimeout(1500);
      },
    };
  },

  // Delete the lunch from its menu, then ⌘Z brings it back.
  async undo(browser, theme) {
    const { page, cal } = await featureDemo(browser, theme, 0, /^Lunch with Anna, /);
    const cam = { x: 0, y: 44, ...FEATURE_CAM };
    const keys = await keycaps(page, cam);
    const lunch = await box(cal, "Lunch with Anna");
    const home = [cam.x + cam.width + 40, cam.y + cam.height - 40];
    const p = pointer(page, ...home);
    await page.mouse.move(...home);
    return {
      page,
      cam,
      async body() {
        await page.waitForTimeout(600);
        await p.glide(lunch.x + lunch.width * 0.6, lunch.y + lunch.height / 2, 650);
        await page.waitForTimeout(200);
        await page.mouse.click(p.at.x, p.at.y, { button: "right" });
        await page.waitForTimeout(500);
        const del = await page.getByRole("menuitem", { name: /^Delete task/ }).boundingBox();
        await p.glide(del.x + 40, del.y + del.height / 2, 600);
        await page.waitForTimeout(200);
        await page.mouse.click(p.at.x, p.at.y);
        await page.waitForTimeout(300);
        await p.glide(...home, 600);
        await page.waitForTimeout(600);
        await keys.press(["⌘", "Z"], "Meta+z");
        await page.waitForTimeout(1500);
      },
    };
  },

  // Open the report, ⌘K, "tomorrow", Enter: it moves to tomorrow.
  async palette(browser, theme) {
    const { page, cal } = await featureDemo(browser, theme, -1, /^Send the weekly report, /);
    const cam = { x: 160, y: 44, ...FEATURE_CAM };
    const keys = await keycaps(page, cam);
    const groceries = await box(cal, "Groceries");
    const home = [cam.x + cam.width - 60, cam.y + cam.height + 40];
    const p = pointer(page, ...home);
    await page.mouse.move(...home);
    return {
      page,
      cam,
      async body() {
        await page.waitForTimeout(600);
        await p.glide(groceries.x + groceries.width * 0.6, groceries.y + 10, 650);
        await page.waitForTimeout(200);
        await page.mouse.click(p.at.x, p.at.y);
        await page.waitForTimeout(500);
        await p.glide(...home, 500);
        await keys.show(["⌘", "K"]);
        await page.waitForTimeout(350);
        await page.keyboard.press("Meta+k");
        await page.waitForTimeout(250);
        await keys.hide();
        await page.waitForTimeout(250);
        await page.keyboard.type("tomorrow", { delay: 90 });
        await page.waitForTimeout(500);
        await keys.press(["↵"], "Enter");
        await page.waitForTimeout(500);
        await page.keyboard.press("Escape");
        await page.waitForTimeout(1600);
      },
    };
  },

  // The Lisbon trip to the backlog from its menu, then G B shows the backlog holding it.
  async backlog(browser, theme) {
    // 944 px: three days of 180 px, so the frame holds the last two and the whole sidebar.
    const { page } = await featureDemo(browser, theme, 0, /^Lunch with Anna, /, { width: 944, height: 640 });
    const fri = await column(page, 1);
    const cam = { x: Math.round(fri.x), y: 44, ...FEATURE_CAM };
    const keys = await keycaps(page, cam);
    const row = await page.getByText("Book flights to Lisbon", { exact: true }).first().boundingBox();
    const home = [cam.x + 120, cam.y + cam.height + 40];
    const p = pointer(page, ...home);
    await page.mouse.move(...home);
    return {
      page,
      cam,
      async body() {
        await page.waitForTimeout(600);
        await p.glide(row.x + 60, row.y + row.height / 2, 650);
        await page.waitForTimeout(200);
        await page.mouse.click(p.at.x, p.at.y, { button: "right" });
        await page.waitForTimeout(500);
        const item = await page.getByRole("menuitem", { name: /^Move to backlog/ }).boundingBox();
        await p.glide(item.x + 50, item.y + item.height / 2, 600);
        await page.waitForTimeout(200);
        await page.mouse.click(p.at.x, p.at.y);
        await page.waitForTimeout(300);
        await p.glide(...home, 600);
        await page.waitForTimeout(500);
        await keys.show(["G", "B"]);
        await page.waitForTimeout(350);
        await page.keyboard.press("g");
        await page.waitForTimeout(150);
        await page.keyboard.press("b");
        await page.waitForTimeout(650);
        await keys.hide();
        await page.waitForTimeout(1700);
      },
    };
  },

  // Say it, show it: a voice note recorded into the Lisbon trip's description, then its photo pasted in. Attachments
  // need the server (the demo has none), so this one runs on a dev stand (`standPage`).
  async voice(browser, theme) {
    // Taller than the others: the editor is a centred dialog that grows both ways as the note and the photo come in.
    const viewport = { width: 1000, height: 820 };
    const page = await standPage(browser, theme, viewport);
    await page.keyboard.press("c");
    const field = page.getByRole("complementary", { name: "Lists" }).getByRole("textbox", { name: "New task" });
    await field.waitFor();
    await page.keyboard.type("Book flights to Lisbon");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    const row = page.getByRole("complementary", { name: "Lists" }).getByRole("button", { name: "Book flights to Lisbon", exact: true }).first();
    await row.dblclick();
    const editor = page.locator("[role=dialog][aria-modal=true]");
    const text = editor.getByRole("textbox", { name: "Description" });
    await text.waitFor();
    await page.waitForTimeout(500);
    await forCapture(page);
    const d = await editor.boundingBox();
    // As wide as the editor with a margin, 4:3, on the screen's middle, where the dialog grows from.
    const width = Math.round(d.width + 48);
    const height = Math.round((width * 3) / 4);
    const cam = { x: Math.round(d.x - 24), y: Math.round((viewport.height - height) / 2), width, height };
    const keys = await keycaps(page, cam);
    const t = await text.boundingBox();
    const home = [cam.x + cam.width + 40, cam.y + cam.height - 60];
    const p = pointer(page, ...home);
    await page.mouse.move(...home);
    return {
      page,
      cam,
      async body() {
        await page.waitForTimeout(600);
        await p.glide(t.x + 40, t.y + 14, 650);
        await page.waitForTimeout(150);
        await page.mouse.click(p.at.x, p.at.y);
        await page.waitForTimeout(250);
        await page.keyboard.type("Window seat, early May.", { delay: 60 });
        await page.keyboard.press("Enter");
        await page.waitForTimeout(250);
        await page.keyboard.type("/voice", { delay: 110 });
        await page.waitForTimeout(450);
        await page.keyboard.press("Enter");
        const recorder = page.getByRole("group", { name: "Recording voice note" });
        await recorder.waitFor();
        await page.waitForTimeout(2600);
        const stop = await recorder.getByRole("button", { name: "Stop recording (Enter)" }).boundingBox();
        await p.glide(stop.x + stop.width / 2, stop.y + stop.height / 2, 500);
        await page.waitForTimeout(150);
        await page.mouse.click(p.at.x, p.at.y);
        await editor.locator(".att-file.att-audio").first().waitFor();
        await p.glide(...home, 600);
        await page.waitForTimeout(700);
        await keys.show(["⌘", "V"]);
        await page.waitForTimeout(350);
        await text.evaluate(async (node, src) => {
          const blob = await (await fetch(src)).blob();
          const dt = new DataTransfer();
          dt.items.add(new File([blob], "lisbon.jpg", { type: "image/jpeg" }));
          node.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, composed: true, clipboardData: dt }));
        }, LISBON_PHOTO);
        await editor.locator(".att-image img").first().waitFor();
        await page.waitForTimeout(500);
        await keys.hide();
        await page.waitForTimeout(2000);
      },
    };
  },

  // Small steps: Saturday's farmers market (days ahead, so the demo has not closed it) and its three subtasks ticked
  // in its editor, the card's ring fills, then the task itself is ticked off and the theme's moment plays.
  async subtasks(browser, theme) {
    // Saturday in the first column, so its editor opens to the right inside the frame.
    const { page, cal } = await featureDemo(browser, theme, 2, /^Farmers market, /);
    const cam = { x: 0, y: 44, ...FEATURE_CAM };
    const card = await box(cal, "Farmers market");
    const home = [cam.x + cam.width + 40, cam.y + cam.height - 40];
    const p = pointer(page, ...home);
    await page.mouse.move(...home);
    return {
      page,
      cam,
      async body() {
        await page.waitForTimeout(600);
        await p.glide(card.x + card.width * 0.6, card.y + 10, 650);
        await page.waitForTimeout(200);
        await page.mouse.click(p.at.x, p.at.y);
        await page.waitForTimeout(600);
        const editor = page.getByRole("dialog", { name: "Farmers market" });
        for (const name of [/Tomatoes/, /Basil/, /Sourdough/]) {
          const b = await editor.getByRole("checkbox", { name }).first().boundingBox();
          await p.glide(b.x + b.width / 2, b.y + b.height / 2, 550);
          await page.waitForTimeout(150);
          await page.mouse.click(p.at.x, p.at.y);
          await page.waitForTimeout(650);
        }
        await page.keyboard.press("Escape");
        await page.waitForTimeout(500);
        const check = await cal.getByRole("checkbox", { name: /^Complete Farmers market/ }).first().boundingBox();
        await p.glide(check.x + check.width / 2, check.y + check.height / 2, 600);
        await page.waitForTimeout(150);
        await page.mouse.click(p.at.x, p.at.y);
        await page.waitForTimeout(400);
        await p.glide(...home, 600);
        await page.waitForTimeout(1600);
      },
    };
  },

  // The top bar's motto rewritten in place.
  async motto(browser, theme) {
    const { page } = await featureDemo(browser, theme, 0, /^Lunch with Anna, /);
    // Closer than the others (480 × 360, still 4:3): the line is the subject.
    const line = await page.getByRole("button", { name: "Motto" }).boundingBox();
    const cam = { x: Math.round(line.x + line.width / 2 - 240), y: 0, width: 480, height: 360 };
    const home = [cam.x + cam.width / 2 + 60, cam.y + cam.height + 40];
    const p = pointer(page, ...home);
    await page.mouse.move(...home);
    return {
      page,
      cam,
      async body() {
        await page.waitForTimeout(600);
        await p.glide(line.x + line.width / 2, line.y + line.height / 2, 700);
        await page.waitForTimeout(200);
        await page.mouse.click(p.at.x, p.at.y);
        await page.waitForTimeout(300);
        await p.glide(...home, 500);
        await page.keyboard.type("Be home for dinner.", { delay: 85 });
        await page.waitForTimeout(400);
        await page.keyboard.press("Enter");
        await page.waitForTimeout(1800);
      },
    };
  },
};

// The little things (`FEATURES`), each its own short loop of the demo at the app's scale, in the scheme's theme.
async function features(browser, scheme, only) {
  for (const name of only.length ? only : Object.keys(FEATURES)) {
    const { page, cam, body } = await featureLoops[name](browser, FEATURES[name][scheme]);
    const rec = await record(page, cam, async (mark) => {
      mark("s");
      await body();
      mark("e");
    });
    // Two to a row, a loop is at most 524 px wide on the page: 1040 px is its 2x.
    encode(rec, rec.marks.s, rec.marks.e, `feature-${name}-${scheme}`, 1040);
    rmSync(rec.dir, { recursive: true, force: true });
    await page.close();
  }
}

/**
 * The welcome tour's frame (onboarding spec §3): 16:9, shown at 640 × 360 in the modal, so a clip is encoded at 1280 px
 * (its 2x). The calendar's width at 1120 px (its hour gutter and four days), so the app reads at 0.8 of its size.
 */
const TOUR_VIEWPORT = { width: 1120, height: 720 };
const TOUR_CAM = { width: 800, height: 450 };

/** A pointer's resting place right of `cam` (outside it), at `dy` from its top. */
const homeOf = (cam, dy = cam.height - 40) => [cam.x + cam.width + 40, cam.y + dy];

/** `YYYY-MM-DD` of a local date. */
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * The weather of the demo (it has no server): the demo's settings row with the weather on by day and hour in Lisbon in
 * °C (what `settings.weather` and the Weather section write, `server: true` commands the demo refuses), and the
 * forecast endpoint answered with a plausible ten days from today, in the page's (the machine's) zone. A day's sky is
 * its daytime sky. Hourly steps for five days, so every day in the frame has its marks (MET's are hourly for about 60 hours), then every 6 hours.
 */
async function demoWeather(page) {
  await page.route(/\/src\/app\/demo\/seed\.ts(\?|$)/, async (route) => {
    const res = await route.fetch();
    const from = `motto: "Small steps, every day.",`;
    const body = await res.text();
    if (!body.includes(from)) throw new Error("demoWeather: the demo seed's settings row moved; update the patch");
    const settings = `${from} weather: 3, weatherPlace: "Lisbon", weatherLat: 38.72, weatherLon: -9.14, temperatureUnit: 2,`;
    await route.fulfill({ response: res, body: body.replace(from, settings) });
  });
  const sky = ["partly_cloudy", "clear", "clear", "cloudy", "rain", "partly_cloudy", "clear", "clear", "cloudy", "partly_cloudy"];
  const highs = [15, 17, 18, 15, 13, 14, 16, 17, 15, 15];
  await page.route(/\/api\/weather\/forecast\?/, async (route) => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const hours = [];
    for (let h = 0; h < 240; h += h < 120 ? 1 : 6) {
      const at = new Date(start);
      at.setHours(h);
      const d = Math.min(9, Math.floor((at - start) / 86400e3));
      const hh = at.getHours();
      const day = hh >= 8 && hh < 18;
      // Coolest before dawn, warmest at 3 PM, 7 degrees between them.
      const temp = highs[d] - 7 + 7 * ((1 + Math.cos((2 * Math.PI * (hh - 15)) / 24)) / 2);
      const s = day ? sky[d] : sky[d] === "rain" ? "cloudy" : "clear";
      hours.push({ t: Math.floor(at.getTime() / 1000), sky: s, temp: Math.round(temp * 10) / 10, day });
    }
    const days = sky.map((s, d) => {
      const at = new Date(start);
      at.setDate(at.getDate() + d);
      const temps = hours.filter((x) => isoDay(new Date(x.t * 1000)) === isoDay(at)).map((x) => x.temp);
      return { date: isoDay(at), sky: s, max: Math.max(...temps), min: Math.min(...temps), precip: s === "rain" ? 4.2 : 0 };
    });
    await route.fulfill({ json: { days, hours, updated: Math.floor(Date.now() / 1000) }, headers: { "Cache-Control": "private, max-age=3600" } });
  });
}

/** Waits until every picture on the page has loaded (the covers come from Unsplash). */
const picturesLoaded = (page) => page.waitForFunction(() => [...document.images].every((i) => i.complete));

/** Zooms the time axis to `pxPerMin` (the default is 1) as a pinch does: ⌃ + wheel over the grid, until it is there. */
async function zoomTo(page, pxPerMin) {
  const now = () => page.evaluate(() => Number(document.querySelector('[style*="--px-per-min"]').style.getPropertyValue("--px-per-min")));
  for (let i = 0; i < 6; i++) {
    const at = await now();
    if (Math.abs(at - pxPerMin) / pxPerMin < 0.02) return;
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, Math.round(-120 * Math.log(pxPerMin / at)));
    await page.keyboard.up("Control");
    await page.waitForTimeout(400);
  }
}

const tourLoops = {
  // Tomorrow's dentist: its editor, the date panel, "+ Add reminder", 15 minutes before.
  async reminders(browser, theme) {
    // Notifications granted, as a user who turned reminders on has them: the section then shows no browser note.
    const { page, cal } = await featureDemo(browser, theme, 1, /^Focus time/, TOUR_VIEWPORT, { permissions: ["notifications"] });
    const card = await box(cal, "Dentist");
    const openEditor = async (click) => {
      await click(card.x + card.width * 0.6, card.y + 10);
      await page.getByRole("dialog", { name: "Dentist" }).waitFor();
    };
    const reminders = page.getByRole("region", { name: "Reminders" });
    // Once before the recording: the editor's and the date panel's chunks load, and the panel's place is measured.
    await openEditor((x, y) => page.mouse.click(x, y));
    await page.getByRole("button", { name: /^Schedule: / }).click();
    await reminders.waitFor();
    await page.waitForTimeout(500);
    const r = await reminders.boundingBox();
    // The tops of the panel's weeks (its month's rows of days).
    const rows = await page.getByRole("gridcell").evaluateAll((cells) => [...new Set(cells.map((c) => Math.round(c.getBoundingClientRect().top)))]);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
    // The panel's lower half (times, repeat, reminders) over the dentist's card; its calendar above may be cut.
    const want = Math.min(Math.max(r.y + r.height + 56 - TOUR_CAM.height, 0), card.y - 40);
    // The frame's top edge between two weeks of the panel's month, not through a row of days.
    const y = Math.round((rows.filter((t) => t >= want).sort((a, b) => a - b)[0] ?? want + 8) - 8);
    const cam = { x: 0, y, ...TOUR_CAM };
    const home = homeOf(cam);
    const p = pointer(page, ...home);
    await page.mouse.move(...home);
    const glideTo = async (loc, dx) => {
      const b = await loc.boundingBox();
      await p.glide(b.x + (dx ?? b.width / 2), b.y + b.height / 2, 480);
      await page.waitForTimeout(150);
      await page.mouse.click(p.at.x, p.at.y);
    };
    return {
      page,
      cam,
      async body() {
        await page.waitForTimeout(400);
        await p.glide(card.x + card.width * 0.6, card.y + 10, 550);
        await page.waitForTimeout(120);
        await openEditor((x, y) => page.mouse.click(x, y));
        await page.waitForTimeout(350);
        await glideTo(page.getByRole("button", { name: /^Schedule: / }), 40);
        await reminders.waitFor();
        await page.waitForTimeout(400);
        await glideTo(page.getByRole("button", { name: "+ Add reminder" }));
        await page.waitForTimeout(350);
        await glideTo(page.getByRole("menuitem", { name: "15 min before" }), 50);
        await page.waitForTimeout(1100);
        await p.glide(...home, 500);
        await page.keyboard.press("Escape");
        await page.waitForTimeout(200);
        await page.keyboard.press("Escape");
        await page.waitForTimeout(900);
      },
    };
  },

  // The week's covered cards; the long walk's editor opens with its photo.
  async covers(browser, theme) {
    const { page, cal } = await featureDemo(browser, theme, 1, /^Weekly sync/, TOUR_VIEWPORT);
    await zoomTo(page, 0.7);
    // Low enough that the editor opens above the card, whole inside the frame, the market's card under it.
    await scrollTo(page, cal.getByRole("button", { name: /^Long walk, / }).first(), 370);
    const walk = await box(cal, "Long walk");
    const market = await box(cal, "Farmers market");
    const cam = { x: 0, y: 44, ...TOUR_CAM };
    // Once before the recording, so the editor's photo is loaded when it opens.
    await page.mouse.click(walk.x + walk.width * 0.6, walk.y + 12);
    await page.getByRole("dialog", { name: "Long walk" }).waitFor();
    await picturesLoaded(page);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
    const home = homeOf(cam);
    const p = pointer(page, ...home);
    await page.mouse.move(...home);
    return {
      page,
      cam,
      async body() {
        await page.waitForTimeout(500);
        await p.glide(market.x + market.width * 0.55, market.y + market.height / 2, 550);
        await page.waitForTimeout(400);
        await p.glide(walk.x + walk.width * 0.6, walk.y + 12, 400);
        await page.waitForTimeout(120);
        await page.mouse.click(p.at.x, p.at.y);
        await page.waitForTimeout(250);
        await p.glide(...home, 500);
        await page.waitForTimeout(1500);
        await page.keyboard.press("Escape");
        await page.waitForTimeout(1000);
      },
    };
  },

  // The top bar's Theme window: themes tried on under the pointer, back to the first, closed.
  async themes(browser, theme) {
    // The sidebar hidden and the calendar as wide as the frame, so the window and the days around it fill it.
    // 864 × 486 (16:9) ends under the window's first row of dark themes.
    const cam = { x: 0, y: 0, width: 864, height: 486 };
    const { page } = await featureDemo(browser, theme, 1, /^Weekly sync/, { width: cam.width + 16, height: 720 });
    await page.getByRole("button", { name: "Hide sidebar" }).click();
    await page.waitForTimeout(400);
    const button = page.getByRole("button", { name: "Theme", exact: true });
    const win = page.getByRole("dialog", { name: "Theme" });
    const start = theme === "dark" ? "Default Dark" : "Default Light";
    // Neighbours along one row, from its right end: a glide crosses no other tile (a tile under the pointer tries its
    // theme on at once, so a long diagonal would flash every theme on its way).
    const tries = theme === "dark" ? ["Olive", "Espresso", "Midnight", start] : ["Mint", "Sakura", "Paper", start];
    const tile = (name) => win.getByRole("button", { name: new RegExp(`${name}$`) }).first();
    // Once before the recording: each theme's sheet and font load.
    await button.click();
    await win.waitFor();
    for (const name of tries) {
      await tile(name).hover();
      await page.waitForTimeout(700);
    }
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
    const home = [cam.x + cam.width / 2, cam.y + cam.height + 60];
    const p = pointer(page, ...home);
    await page.mouse.move(...home);
    return {
      page,
      cam,
      async body() {
        await page.waitForTimeout(500);
        const b = await button.boundingBox();
        await p.glide(b.x + b.width / 2, b.y + b.height / 2, 550);
        await page.waitForTimeout(120);
        await page.mouse.click(p.at.x, p.at.y);
        await win.waitFor();
        await page.waitForTimeout(300);
        // Down the window's right margin to the row's last tile, beside the tiles above it.
        const last = await tile(tries[0]).boundingBox();
        await p.glide(last.x + last.width + 7, last.y + last.height / 2 - 10, 450);
        for (const name of tries) {
          const t = await tile(name).boundingBox();
          await p.glide(t.x + t.width / 2, t.y + t.height / 2 - 10, 350);
          await page.waitForTimeout(650);
        }
        await page.keyboard.press("Escape");
        await page.waitForTimeout(150);
        await p.glide(...home, 450);
        await page.waitForTimeout(900);
      },
    };
  },

  // Google Calendar beside the tasks: E hides the demo's Work calendar's events, E shows them again.
  async import(browser, theme) {
    const { page, cal } = await featureDemo(browser, theme, 1, /^Weekly sync/, TOUR_VIEWPORT);
    await zoomTo(page, 0.8);
    await scrollTo(page, cal.getByRole("button", { name: /^Weekly sync, / }).first(), 172);
    // From the top bar, where the Calendars switch lives.
    const cam = { x: 0, y: 0, ...TOUR_CAM };
    const keys = await keycaps(page, cam);
    const home = homeOf(cam);
    const p = pointer(page, ...home);
    await page.mouse.move(...home);
    // The Calendars button pointed at first; the key does the rest.
    const layers = await page.getByRole("button", { name: "Calendars", exact: true }).boundingBox();
    return {
      page,
      cam,
      async body() {
        await page.waitForTimeout(600);
        await p.glide(layers.x + layers.width / 2, layers.y + layers.height / 2, 600);
        await page.waitForTimeout(500);
        await keys.press(["E"], "e");
        await page.waitForTimeout(700);
        await keys.press(["E"], "e");
        await page.waitForTimeout(300);
        await p.glide(...home, 550);
        await page.waitForTimeout(1300);
      },
    };
  },

  // The forecast on the calendar: a sky and the high on each day, the hours in the grid; the pointer reads two days.
  async weather(browser, theme) {
    const { page, cal } = await featureDemo(browser, theme, 1, /^Weekly sync/, TOUR_VIEWPORT, { setup: demoWeather });
    await zoomTo(page, 0.8);
    // From 7 AM: the morning's free hours carry the marks, the first before sunrise.
    await scrollTo(page, cal.getByRole("button", { name: /^Weekly sync, / }).first(), 280);
    await page.locator("[data-weather-hour]").first().waitFor();
    await page.waitForTimeout(600);
    const cam = { x: 0, y: 44, ...TOUR_CAM };
    const chip = (offset) => {
      const d = new Date();
      d.setDate(d.getDate() + offset);
      return page.locator(`[data-weather-day="${isoDay(d)}"]`).first();
    };
    const home = homeOf(cam);
    const p = pointer(page, ...home);
    await page.mouse.move(...home);
    return {
      page,
      cam,
      async body() {
        await page.waitForTimeout(700);
        for (const offset of [1, 3]) {
          const b = await chip(offset).boundingBox();
          await p.glide(b.x + b.width / 2, b.y + b.height / 2, 550);
          await page.waitForTimeout(1300);
        }
        await p.glide(...home, 550);
        await page.waitForTimeout(1300);
      },
    };
  },
};

// The welcome tour's new cards (`TOUR_CARDS` in `features/onboarding/cards.ts`), each a loop of the demo in the Default
// theme of the scheme (the tour's clips follow the scheme, not a theme), the themes loop trying others on.
async function tour(browser, scheme, only) {
  for (const name of only.length ? only : Object.keys(tourLoops)) {
    const { page, cam, body } = await tourLoops[name](browser, scheme);
    const rec = await record(page, cam, async (mark) => {
      mark("s");
      await body();
      mark("e");
    });
    // The themes loop repaints the whole frame at each try-on: a higher crf keeps it near the others' weight.
    encode(rec, rec.marks.s, rec.marks.e, `tour-${name}-${scheme}`, 1280, name === "themes" ? 31 : 25);
    rmSync(rec.dir, { recursive: true, force: true });
    await page.close();
  }
}

// The link preview (Open Graph, 1200 × 630): the headline beside the week, on the landing's own page so its font
// and colours are the landing's.
async function og(browser) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1, colorScheme: "light" });
  await page.goto(`${BASE}/`);
  await page.evaluate(() => {
    const el = document.createElement("div");
    el.id = "og";
    el.innerHTML = `
      <div style="position:fixed;inset:0;z-index:2147483647;background:var(--background);color:var(--foreground);overflow:hidden">
        <div style="position:absolute;left:64px;top:64px;width:460px">
          <div style="display:flex;align-items:center;gap:12px;font-weight:650;font-size:26px">
            <img src="/logo.webp" width="40" height="40" alt="" />todopia
          </div>
          <h1 style="margin-top:48px;font-size:62px"><span class="hero-quiet">Too busy?</span><br />Plan your week</h1>
          <p style="margin-top:28px;font-size:24px;color:var(--muted-foreground)">Free calendar-first planner</p>
        </div>
        <img src="/landing/life-week-light.webp" alt="" style="position:absolute;left:560px;top:64px;width:900px;border-radius:14px;border:1px solid var(--line)" />
      </div>`;
    document.body.append(el);
  });
  await page.waitForFunction(
    () => [...document.querySelectorAll("#og img")].every((i) => i.complete) && document.fonts.status === "loaded",
  );
  await page.waitForTimeout(300);
  const dir = mkdtempSync(join(tmpdir(), "landing-og-"));
  const png = join(dir, "og.png");
  await page.screenshot({ path: png });
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", png, "-q:v", "3", join(OUT, "og.jpg")]);
  rmSync(dir, { recursive: true, force: true });
  console.log("og.jpg");
  await page.close();
}

// The hero's picture on phones: today and the two days after it, from the morning.
async function phone(browser, scheme) {
  const page = await openDemo(browser, scheme, { width: 850, height: 720 });
  const cal = page.getByRole("region", { name: "Calendar" });
  await page.mouse.move(300, 400);
  await scrollTo(page, cal.getByRole("button", { name: /^Team meeting, / }).first(), 212);
  await page.mouse.move(845, 715);
  await page.waitForTimeout(500);
  await still(page, { x: 0, y: 44, width: 530, height: 660 }, `week-phone-${scheme}`, 1060);
  await page.close();
}

// Real Goals screen (`GoalPage.svelte`) in OLED dark / Default Light: open the goal, press L to log progress past a
// milestone, and capture the road animation and milestone celebration at 2x.
async function goals(browser, scheme) {
  const theme = scheme === "dark" ? "oled" : "light";
  const page = await openDemo(browser, theme, { width: 1220, height: 760 });
  await page.keyboard.press("Meta+k");
  await page.waitForTimeout(350);
  await page.keyboard.type("New goal");
  await page.waitForTimeout(350);
  await page.keyboard.press("Enter");

  const dialog = page.getByRole("dialog", { name: "New goal" });
  await dialog.waitFor();
  await dialog.getByLabel("What do you want to reach?").fill("50,000 YouTube subscribers");
  await dialog.getByLabel("Where you are now").fill("38500");
  await dialog.getByLabel("Target").fill("50000");

  await dialog.getByRole("button", { name: "Unit" }).click();
  await page.getByRole("textbox", { name: "Unit" }).fill("subscribers");
  await page.keyboard.press("Enter");

  await dialog.getByRole("button", { name: "Deadline" }).click();
  const in3 = new Date();
  in3.setMonth(in3.getMonth() + 3);
  await page.getByRole("dialog", { name: "Deadline" }).locator('input[type="date"]').fill(in3.toISOString().slice(0, 10));
  await page.keyboard.press("Escape");

  await dialog.getByRole("button", { name: "Started earlier?" }).click();
  const ago4 = new Date();
  ago4.setMonth(ago4.getMonth() - 4);
  const startPop = page.getByRole("dialog", { name: "Started earlier" });
  await startPop.locator('input[type="date"]').fill(ago4.toISOString().slice(0, 10));
  await startPop.locator('input[inputmode="decimal"]').fill("0");
  await page.keyboard.press("Escape");

  await dialog.getByRole("button", { name: "green", exact: true }).click();
  await dialog.getByRole("button", { name: "Create goal" }).click();

  const region = page.locator('[aria-labelledby="goal-page-title"]');
  await region.waitFor();

  // Add 3 real steps (1 completed) so the Steps panel reads like a real active goal.
  await region.getByRole("button", { name: "Add a step" }).click();
  const stepInput = region.getByRole("combobox", { name: "New step" });
  for (const title of ["Write launch script", "Film & edit demo video", "Publish & share on HN"]) {
    await stepInput.fill(title);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(120);
  }
  await page.keyboard.press("Escape");
  await region.getByRole("checkbox", { name: /Complete Write launch script/ }).click();
  await region.evaluate((el) => {
    el.scrollTop = 0;
  });
  await page.waitForTimeout(700);

  // Frame the entire GoalPage pane from its top (title, road, steps) cleanly.
  const box = await region.boundingBox();
  const cam = {
    x: Math.round(box.x),
    y: Math.round(box.y),
    width: Math.round(box.width),
    height: Math.min(Math.round(box.height), Math.round(box.width * 0.66)),
  };

  const p = pointer(page, cam.x + cam.width - 80, cam.y + cam.height - 60);
  await page.mouse.move(p.at.x, p.at.y);

  const rec = await record(page, cam, async (mark) => {
    mark("s");
    await page.waitForTimeout(1300);
    const logBtn = await region.getByRole("button", { name: /Log progress/ }).boundingBox();
    await p.glide(logBtn.x + logBtn.width / 2, logBtn.y + logBtn.height / 2, 550);
    await page.waitForTimeout(150);
    await page.mouse.click(p.at.x, p.at.y);
    const valInput = page.getByLabel("Value");
    await valInput.waitFor();
    await page.waitForTimeout(250);
    await valInput.selectText();
    await page.keyboard.type("41200", { delay: 90 });
    await page.waitForTimeout(350);
    await page.keyboard.press("Enter");
    await p.jump(-200, -200);
    // Let the road animate, the milestone celebration play (3.2 s), and auto-close cleanly onto the settled Goal page.
    await page.waitForTimeout(5800);
    mark("e");
  });

  encode(rec, rec.marks.s, rec.marks.e, `goals-${scheme}`, 1600, 22);
  rmSync(rec.dir, { recursive: true, force: true });
  await page.close();
}

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
// The tour runs in the full Chromium (new headless): the headless shell answers every Notification.permission with
// "denied", so its reminders section would say "Notifications are off in this browser".
let fullChromium;
const full = async () => (fullChromium ??= await chromium.launch({ channel: "chromium" }));
try {
  for (const job of run) {
    if (job === "steps") for (const s of SCHEMES) await steps(browser, s);
    else if (job === "week") for (const s of SCHEMES) await week(browser, s);
    else if (job === "themes") await themes(browser);
    else if (job === "phone") for (const s of SCHEMES) await phone(browser, s);
    else if (job === "moments") for (const s of SCHEMES) await moments(browser, s);
    else if (job.startsWith("features")) {
      const [, names, schemes] = job.split(":");
      for (const s of schemes ? schemes.split(",") : SCHEMES) await features(browser, s, names ? names.split(",") : []);
    }
    else if (job.startsWith("tour")) {
      const [, names, schemes] = job.split(":");
      for (const s of schemes ? schemes.split(",") : SCHEMES) await tour(await full(), s, names ? names.split(",") : []);
    }
    else if (job === "goals") for (const s of SCHEMES) await goals(browser, s);
    else if (job === "og") await og(browser);
    else throw new Error(`unknown job ${job}: ${ALL.join(" | ")}`);
  }
} finally {
  await browser.close();
  await fullChromium?.close();
}
