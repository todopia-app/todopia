// Records the landing's pictures and loops from the live demo (`/app/demo`), so they follow the app when its design
// changes. Each run writes into `public/landing/`:
//
//   themes  a task ticked off in six themes, each with its own moment: theme-<id>.{mp4,webp}
//   poster  the hero's demo as its first scene opens, shown until the app is there: demo-{light,dark}{,-phone}.webp
//   hero    the hero's 3D mascot at rest, its canvas's middle square on nothing, shown until it lives: mascot-{dark,light}.webp
//           (needs a GPU)
//   bar     the small 3D mascot of the demo's top bar in every theme, shown until the live one is there: bar-<theme>.webp
//           (needs a GPU; before `poster`, whose pictures show it)
//   moments three tasks' editors for "A week that looks like your life": moment-{people,you,later}-{light,dark}.webp
//   og      the link preview (Open Graph), the headline beside the mascot: og.jpg (needs a GPU: the mascot is 3D)
//
//   node scripts/landing-media.mjs [themes|hero|bar|poster|moments|og ...] [--base http://localhost:5173]
//
// Needs a running Vite (`make dev`, or `pnpm exec vite`), ffmpeg and cwebp (`brew install ffmpeg webp`). A loop is
// a run of 2x frames of one clip of the page (a CDP screencast only gives 1x), cut by the marks each step takes and
// encoded as a muted H.264 mp4; its `.webp` is the loop's last frame, shown instead with reduced motion. The now
// line is hidden (it moves with the clock) and the pointer is drawn into the page (screenshots have none), as the
// theme's own pointer where it has one.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const OUT = join(dirname(dirname(fileURLToPath(import.meta.url))), "public", "landing");
const args = process.argv.slice(2);
const baseAt = args.indexOf("--base");
const BASE = baseAt >= 0 ? args[baseAt + 1] : "http://localhost:5173";
const jobs = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--base");
const ALL = ["themes", "hero", "bar", "poster", "moments", "og"];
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
 * Opens the demo in `theme` and prepares it for a capture: no now line, a drawn pointer.
 */
async function openDemo(browser, theme, viewport) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2 });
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

// A task ticked off in each theme: today and tomorrow from noon, with the day rings, the all-day lane and the covers,
// so the frame shows the theme's whole look; its pointer comes in, ticks Dentist, and the theme's moment plays.
async function themes(browser) {
  for (const id of THEMES) {
    const page = await openDemo(browser, id, { width: 1000, height: 640 });
    const cal = page.getByRole("region", { name: "Calendar" });
    const today = (await page.getByRole("button", { name: new RegExp(`^Select tasks on ${dayName(0)}`) }).first().boundingBox()).x;
    const cam = { x: Math.round(today) - 2, y: 44, width: 480, height: 360 };
    await page.mouse.move(400, 400);
    await scrollTo(page, cal.getByRole("button", { name: /^Dentist \(finally\), / }).first(), cam.y + cam.height - 64);
    const check = await cal.getByRole("checkbox", { name: /^Complete Dentist \(finally\)/ }).first().boundingBox();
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
  ["Walk without my phone", "moment-you"],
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

// The landing's own 3D mascot drawn large on nothing, smiling at the pointer: a transparent png (base64), 700 × 600 at 2x.
async function bigMascot() {
  const browser = await chromium.launch({ channel: "chromium", args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 2, colorScheme: "dark" });
    await page.addInitScript(() => {
      const style = document.createElement("style");
      style.textContent = `.hero-mascot { width: 700px !important; height: 600px !important; max-width: none !important; }
        .hero-mascot-canvas { inset: 0 !important; width: 100% !important; height: 100% !important; }
        .hero-mascot-fallback, body::before, body::after, .hero::before, .hero::after { display: none !important; }
        html, body, main, .hero { background: transparent !important; }`;
      new MutationObserver((_, seen) => {
        if (!document.documentElement) return;
        seen.disconnect();
        document.documentElement.append(style);
      }).observe(document, { childList: true });
    });
    await page.goto(`${BASE}/`);
    await page.waitForSelector(".hero-mascot.is-ready");
    await page.mouse.move(760, 420);
    await page.waitForTimeout(900); // smiling, and still turned a little towards the headline
    return (await page.locator(".hero-mascot").screenshot({ omitBackground: true })).toString("base64");
  } finally {
    await browser.close();
  }
}

// The link preview (Open Graph, 1200 × 630), seen mostly about 350 px wide on a phone: so the headline and the mascot (a
// calendar itself), both big, and nothing else (owner 2026-12-20). On the landing's own page, so its font is the landing's.
async function og(browser) {
  const mascot = await bigMascot();
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1, colorScheme: "light" });
  await page.goto(`${BASE}/`);
  await page.evaluate((mascot) => {
    const el = document.createElement("div");
    el.id = "og";
    el.innerHTML = `
      <div style="position:fixed;inset:0;z-index:2147483647;overflow:hidden;color:#0c2317;background:linear-gradient(160deg,#c9f2d9,#8fd9ae)">
        <h1 style="position:absolute;left:64px;top:124px;margin:0;font-size:122px;font-weight:700;line-height:1.04;letter-spacing:-0.04em;white-space:nowrap">Plan your<br />life on a<br />calendar</h1>
        <img src="data:image/png;base64,${mascot}" alt="" style="position:absolute;left:510px;top:4px;width:770px;filter:drop-shadow(0 40px 50px rgb(10 70 40 / 0.35))" />
      </div>`;
    document.body.append(el);
  }, mascot);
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

// The hero's mascot at rest as its first frame draws it (`.hero-mascot-fallback`): the square in the middle of its canvas, as
// high as the canvas, on nothing.
async function hero() {
  const browser = await chromium.launch({ channel: "chromium", args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
  try {
    for (const scheme of SCHEMES) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: scheme });
      // Its first frames as a visitor's page draws them (a still mascot is posed a little otherwise): the page's frames stop a few
      // frames after it comes alive, the pointer far away.
      await page.addInitScript(() => {
        const raf = window.requestAnimationFrame.bind(window);
        let left = -1;
        window.requestAnimationFrame = (cb) => {
          if (left < 0 && document.querySelector(".hero-mascot.is-ready")) left = 3;
          if (left === 0) return 0;
          if (left > 0) left -= 1;
          return raf(cb);
        };
      });
      await page.goto(`${BASE}/`);
      await page.waitForSelector(".hero-mascot.is-ready");
      await page.addStyleTag({
        content: `*, *::before, *::after { visibility: hidden !important; background: none !important; }
          .hero-mascot > .hero-mascot-canvas { visibility: visible !important; transition: none !important; opacity: 1 !important; }`,
      });
      await page.waitForTimeout(600);
      const c = await page.locator(".hero-mascot > .hero-mascot-canvas").boundingBox();
      const clip = { x: c.x + (c.width - c.height) / 2, y: c.y, width: c.height, height: c.height };
      await still(page, clip, `mascot-${scheme}`, clip.width * 2, true);
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

// The demo's small mascot at rest, its whole canvas on nothing (`AppMascot`'s `still`).
async function bar() {
  const browser = await chromium.launch({ channel: "chromium", args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
  try {
    const ids = [...readFileSync(join(dirname(OUT), "..", "src/lib/ui/themes/catalog.ts"), "utf8").matchAll(/\{\s*id: (?:"([a-z0-9-]+)"|DEFAULT_(LIGHT|DARK))/g)].map((m) => m[1] ?? m[2].toLowerCase());
    for (const id of ids) {
      const page = await browser.newPage({ viewport: { width: 1200, height: 750 }, deviceScaleFactor: 3, reducedMotion: "reduce" });
      await page.goto(`${BASE}/app/demo#scene=plan&theme=${id}`);
      const canvas = page.locator("[data-mascot-stage].ready canvas");
      await canvas.waitFor();
      await page.addStyleTag({
        content: `*, *::before, *::after { visibility: hidden !important; background: none !important; }
          [data-mascot-stage] { position: fixed !important; left: 218.4px !important; top: 218.4px !important; } /* off the window's edge, the canvas on whole px */
          [data-mascot-stage] canvas { visibility: visible !important; transition: none !important; opacity: 1 !important; }`,
      });
      await page.waitForTimeout(600);
      await still(page, await canvas.boundingBox(), `bar-${id}`, 248, true);
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

// The hero's window until the app is there: the app's own window (`APP` in src/landing/features.ts) as the first scene opens,
// so the app comes in over its own picture. What the visitor's clock says is left out: the dates and the now line.
async function poster(browser, scheme) {
  const whole = { x: 0, y: 0, width: 1200, height: 750 };
  // The phone's is taken as a phone draws it: under a finger the checkboxes are larger, and the titles stand further in.
  for (const [name, width, touch] of [[`demo-${scheme}`, 2400, false], [`demo-${scheme}-phone`, 1488, true]]) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 750 }, deviceScaleFactor: 2, colorScheme: scheme, isMobile: touch, hasTouch: touch });
    await page.addInitScript(() => window.addEventListener("message", (e) => e.data?.ready && (document.documentElement.dataset.sceneReady = "")));
    // Early: by its line the calendar leaves out the hour nearest to now.
    await page.clock.setSystemTime(new Date().setHours(8, 0, 0, 0));
    await page.goto(`${BASE}/app/demo#scene=plan&theme=${scheme}`);
    await page.waitForSelector("html[data-scene-ready]", { state: "attached" });
    await page.addStyleTag({ content: '.now, .month, [aria-label^="Select tasks on "] { visibility: hidden !important; }' });
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(500);
    await still(page, whole, name, width); // the phone's: 744 px wide, at 2x
    await page.close();
  }
}

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
try {
  for (const job of run) {
    if (job === "themes") await themes(browser);
    else if (job === "hero") await hero();
    else if (job === "bar") await bar();
    else if (job === "poster") for (const s of SCHEMES) await poster(browser, s);
    else if (job === "moments") for (const s of SCHEMES) await moments(browser, s);
    else if (job === "og") await og(browser);
    else throw new Error(`unknown job ${job}: ${ALL.join(" | ")}`);
  }
} finally {
  await browser.close();
}
