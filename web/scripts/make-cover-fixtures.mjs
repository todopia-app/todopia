// Generates the task-cover e2e fixtures: six 480 x 320 JPEGs and their catalogue, in
// `e2e/fixtures/covers/` (task cover spec §15, R9). No network and no new dependency: each photo is
// drawn into a canvas in Playwright's Chromium from a seeded generator (gradients, a few shapes, some
// dots) and screenshotted as a JPEG, so a rerun with the same Chromium writes the same files. The mean
// colour of each canvas becomes the cover's stored colour (`photos.json`: what the fake Unsplash serves
// and what the contrast test reads, with the focal point the portrait needs).
//
//   node scripts/make-cover-fixtures.mjs
//
// The six stand in for the prototype's specimens (docs/design/task-cover/prototype): a family at sunset,
// a night sky, bright clouds, a busy flower field, a portrait and a near-white photo, the worst case for
// the white title.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const OUT = join(dirname(dirname(fileURLToPath(import.meta.url))), "e2e", "fixtures", "covers");
const WIDTH = 480;
const HEIGHT = 320;
const QUALITY = 52;
const MAX_BYTES = 30 * 1024;

/** Each photo: its catalogue entry and the canvas script that draws it (`rnd` is a seeded generator). */
const PHOTOS = [
  {
    n: 1,
    alt: "a family on the beach at sunset by the sea",
    author: { name: "Ada Lovelace", username: "ada" },
    focus: { x: 50, y: 50 },
    draw: `
      const sky = ctx.createLinearGradient(0, 0, 0, H * 0.7);
      sky.addColorStop(0, "#2b2f77"); sky.addColorStop(0.45, "#b0467a"); sky.addColorStop(0.8, "#f08a4b"); sky.addColorStop(1, "#ffd08a");
      ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
      const sun = ctx.createRadialGradient(W * 0.62, H * 0.66, 4, W * 0.62, H * 0.66, 120);
      sun.addColorStop(0, "#fff3c4"); sun.addColorStop(0.25, "rgba(255,200,120,.8)"); sun.addColorStop(1, "rgba(255,160,90,0)");
      ctx.fillStyle = sun; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = "#3d2a4a"; ctx.fillRect(0, H * 0.7, W, H * 0.3);
      ctx.fillStyle = "#1c1426";
      for (const [x, h] of [[190, 62], [214, 40], [236, 48], [256, 30]]) { ctx.beginPath(); ctx.ellipse(x, H * 0.7 - h * 0.4, 7, h * 0.5, 0, 0, 7); ctx.fill(); ctx.fillRect(x - 5, H * 0.7 - h * 0.2, 10, h * 0.5); }
    `,
  },
  {
    n: 2,
    alt: "the night sky above the sea",
    author: { name: "Björn Östergren", username: "bjorn_o" },
    focus: { x: 50, y: 50 },
    draw: `
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, "#050816"); g.addColorStop(0.7, "#14224f"); g.addColorStop(1, "#2a3f7a");
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      for (let i = 0; i < 110; i++) { const r = rnd() * 1.4 + 0.3; ctx.fillStyle = "rgba(255,255,240," + (0.4 + rnd() * 0.6) + ")"; ctx.beginPath(); ctx.arc(rnd() * W, rnd() * H * 0.8, r, 0, 7); ctx.fill(); }
      ctx.fillStyle = "#f4efd8"; ctx.beginPath(); ctx.arc(W * 0.78, H * 0.22, 22, 0, 7); ctx.fill();
      ctx.fillStyle = "#0a1230"; ctx.fillRect(0, H * 0.86, W, H * 0.14);
    `,
  },
  {
    n: 3,
    alt: "bright clouds over the sea",
    author: { name: "Chloé Dupont", username: "chloe-d" },
    focus: { x: 50, y: 50 },
    draw: `
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, "#6aa3dc"); g.addColorStop(0.6, "#b9d3ea"); g.addColorStop(1, "#d8e6f3");
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      ctx.filter = "blur(10px)"; ctx.fillStyle = "rgba(255,255,255,.7)";
      for (let i = 0; i < 16; i++) { ctx.beginPath(); ctx.ellipse(rnd() * W, 20 + rnd() * (H - 40), 40 + rnd() * 60, 14 + rnd() * 22, 0, 0, 7); ctx.fill(); }
      ctx.filter = "none";
    `,
  },
  {
    n: 4,
    alt: "a field of wild flowers",
    author: { name: "Dmitri Volkov", username: "dvolkov" },
    focus: { x: 50, y: 50 },
    draw: `
      ctx.fillStyle = "#3f7d2e"; ctx.fillRect(0, 0, W, H);
      const colors = ["#e8478b", "#f6d34a", "#ffffff", "#b04ad8", "#f28a30", "#e03a3a"];
      for (let i = 0; i < 230; i++) { const x = rnd() * W, y = rnd() * H, r = 3 + rnd() * 7;
        ctx.fillStyle = colors[Math.floor(rnd() * colors.length)]; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
        ctx.fillStyle = "#f9e27a"; ctx.beginPath(); ctx.arc(x, y, r * 0.35, 0, 7); ctx.fill(); }
    `,
  },
  {
    n: 5,
    alt: "a portrait of a woman by the sea",
    author: { name: "Elena Rossi", username: "elena_r" },
    // The face sits in the upper part: the focal point the portrait specimen needs (spec 3.1).
    focus: { x: 50, y: 28 },
    draw: `
      const g = ctx.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, "#c9b8a4"); g.addColorStop(1, "#7f95a8");
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = "#3a4a5e"; ctx.beginPath(); ctx.ellipse(W / 2, H * 0.98, 150, 100, 0, 0, 7); ctx.fill();
      ctx.fillStyle = "#4a2f27"; ctx.beginPath(); ctx.ellipse(W / 2, H * 0.34, 62, 74, 0, 0, 7); ctx.fill();
      ctx.fillStyle = "#e0b48f"; ctx.beginPath(); ctx.ellipse(W / 2, H * 0.38, 46, 58, 0, 0, 7); ctx.fill();
      ctx.fillStyle = "#2b1c18"; ctx.beginPath(); ctx.arc(W / 2 - 17, H * 0.36, 4, 0, 7); ctx.fill(); ctx.beginPath(); ctx.arc(W / 2 + 17, H * 0.36, 4, 0, 7); ctx.fill();
    `,
  },
  {
    n: 6,
    alt: "white clouds and a pale sea",
    author: { name: "Frida Nilsson", username: "frida_n" },
    focus: { x: 50, y: 50 },
    // Near white (snow, overcast sky, a studio backdrop): the worst case for a white title (spec 3.1). The values
    // are those of such a photo, not tuned to a scrim; the contrast test also holds pure white (#fff) to 4.5:1.
    draw: `
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, "#fdfdfb"); g.addColorStop(1, "#f6f6f4");
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      ctx.filter = "blur(14px)"; ctx.fillStyle = "rgba(255,255,255,.3)";
      for (let i = 0; i < 9; i++) { ctx.beginPath(); ctx.ellipse(rnd() * W, rnd() * H, 50 + rnd() * 70, 16 + rnd() * 24, 0, 0, 7); ctx.fill(); }
      ctx.filter = "none";
    `,
  },
];

const hex = (n) => n.toString(16).padStart(2, "0");

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
  const catalogue = [];
  for (const p of PHOTOS) {
    await page.setContent(`<body style="margin:0;background:#000"><canvas id="c" width="${WIDTH}" height="${HEIGHT}" style="display:block"></canvas></body>`);
    const color = await page.evaluate(
      ([code, W, H, seed]) => {
        let a = seed;
        const rnd = () => ((a = (a + 0x6d2b79f5) | 0), (((t) => ((t = Math.imul(t ^ (t >>> 15), t | 1)), (t ^= t + Math.imul(t ^ (t >>> 7), t | 61)), ((t ^ (t >>> 14)) >>> 0) / 4294967296))(a)));
        const ctx = document.getElementById("c").getContext("2d", { willReadFrequently: true });
        new Function("ctx", "W", "H", "rnd", code)(ctx, W, H, rnd);
        // The mean colour: a 1 x 1 downscale of the canvas.
        const px = ctx.getImageData(0, 0, W, H).data;
        const sum = [0, 0, 0];
        for (let i = 0; i < px.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += px[i + k];
        return sum.map((s) => Math.round(s / (px.length / 4)));
      },
      [p.draw, WIDTH, HEIGHT, p.n * 7919],
    );
    const buf = await page.locator("#c").screenshot({ type: "jpeg", quality: QUALITY });
    if (buf.length > MAX_BYTES) throw new Error(`fixture-${p.n}.jpg is ${buf.length} bytes, over ${MAX_BYTES}`);
    writeFileSync(join(OUT, `fixture-${p.n}.jpg`), buf);
    catalogue.push({
      n: p.n,
      id: `fixture-${p.n}`,
      alt: p.alt,
      color: `#${color.map(hex).join("")}`,
      width: WIDTH,
      height: HEIGHT,
      focusX: p.focus.x,
      focusY: p.focus.y,
      authorName: p.author.name,
      authorUsername: p.author.username,
    });
    console.log(`fixture-${p.n}.jpg ${buf.length} bytes, colour ${catalogue.at(-1).color}`);
  }
  writeFileSync(join(OUT, "photos.json"), JSON.stringify(catalogue, null, 2) + "\n");
} finally {
  await browser.close();
}
