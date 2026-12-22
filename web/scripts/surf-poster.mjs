// Takes the sign-in screens' splash from the game itself (`src/lib/surf/game.ts`): the frame its first ride begins at
// (`public/app/surf/poster-dark.webp`, `poster-light.webp`: the mascot has its own colours in each), where the water of that frame goes (`flow.png`, read by `public/app/surf/splash.js`) and
// the blurred thumbnail inside `app/index.html`. Run after the look of that moment changes, against a dev server
// (the tools it uses are not in a build), on a machine with a real GPU:
//   node scripts/surf-poster.mjs http://localhost:5173
// The thumbnail is part of an inline script, so its sha256 in both Caddyfiles changes: `src/app/theme-boot.test.ts` says to what.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const WEB = dirname(dirname(fileURLToPath(import.meta.url)));
const base = process.argv[2];
if (!base) throw new Error("usage: node scripts/surf-poster.mjs <dev server>");

const browser = await chromium.launch({ channel: "chromium", args: process.platform === "darwin" ? ["--use-angle=metal", "--enable-gpu"] : ["--enable-gpu"] });
// The form's panel is 32rem; what is left is 1.6 times as wide as high, the widest the picture is shown uncropped.
const take = async (/** @type {"dark" | "light"} */ colorScheme) => {
  const page = await browser.newPage({ viewport: { width: 2112, height: 1016 }, colorScheme });
  await page.route("**/api/auth/me", (r) => r.fulfill({ status: 401, json: { error: "unauthenticated" } }));
  await page.route("**/api/auth/providers", (r) => r.fulfill({ json: { providers: [] } }));
  await page.goto(`${base}/app/signin`);
  await page.getByTestId("surf-score").waitFor({ state: "attached", timeout: 30_000 });

  const out = await page.evaluate(async () => {
    const game = /** @type {any} */ (document.querySelector("[data-testid=surf-game]"));
    const canvas = (/** @type {number} */ w, /** @type {number} */ h) => Object.assign(document.createElement("canvas"), { width: w, height: h });
    game.still(16);
    const shot = new Image();
    shot.src = game.querySelector("canvas").toDataURL("image/png");
    const [W, H] = [120, 75];
    /** @type {number[]} */
    const flow = game.flow(W, H).out;
    await shot.decode();
    const picture = (/** @type {number} */ w, /** @type {number} */ h, /** @type {number} */ q) => {
      const c = canvas(w, h);
      const x = /** @type {CanvasRenderingContext2D} */ (c.getContext("2d"));
      x.imageSmoothingQuality = "high";
      x.drawImage(shot, 0, 0, w, h);
      return c.toDataURL("image/webp", q);
    };
    // Water, a cell in from its edge and softened, so that a crest does not drag the sky along; the rock at the right stands.
    const wet = (/** @type {number} */ i, /** @type {number} */ j) => {
      const [x, y] = [Math.min(W - 1, Math.max(0, i)), Math.min(H - 1, Math.max(0, j))];
      const [u, v] = [(x + 0.5) / W, (y + 0.5) / H];
      return flow[(y * W + x) * 3 + 2] && !(u > 0.865 && v > 0.44 && v < 0.61) ? 1 : 0;
    };
    const around = [-1, 0, 1].flatMap((a) => [-1, 0, 1].map((b) => [a, b]));
    const mask = canvas(W, H);
    const mx = /** @type {CanvasRenderingContext2D} */ (mask.getContext("2d"));
    const m = mx.createImageData(W, H);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const v = around.every(([a, b]) => wet(i + a, j + b)) ? 255 : 0;
      m.data.set([v, v, v, 255], (j * W + i) * 4);
    }
    mx.putImageData(m, 0, 0);
    const soft = canvas(W, H);
    const sx = /** @type {CanvasRenderingContext2D} */ (soft.getContext("2d"));
    sx.filter = "blur(1.4px)";
    sx.drawImage(mask, 0, 0);
    const d = sx.getImageData(0, 0, W, H);
    for (let k = 0; k < W * H; k++) {
      const [x, y] = [flow[k * 3], flow[k * 3 + 1]];
      const part = 127 / (Math.hypot(x, y) + 0.03);
      d.data.set([128 + x * part, 128 + y * part, d.data[k * 4], 255], k * 4);
    }
    mx.putImageData(d, 0, 0);
    return { poster: picture(1280, 804, 0.62), flow: mask.toDataURL("image/png"), thumbnail: picture(28, 18, 0.2) };
  });
  await page.close();
  return out;
};
const light = await take("light");
const dark = await take("dark");
await browser.close();

const bytes = (/** @type {string} */ url) => Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
writeFileSync(join(WEB, "public/app/surf/poster-light.webp"), bytes(light.poster));
writeFileSync(join(WEB, "public/app/surf/poster-dark.webp"), bytes(dark.poster));
// The water is the same in both, and the thumbnail too coarse to tell them apart.
writeFileSync(join(WEB, "public/app/surf/flow.png"), bytes(dark.flow));
const html = join(WEB, "app/index.html");
writeFileSync(html, readFileSync(html, "utf8").replace(/q\.src="data:image\/webp;base64,[^"]*"/, () => `q.src="${dark.thumbnail}"`));
console.log(`posters ${bytes(light.poster).length} B, ${bytes(dark.poster).length} B, flow ${bytes(dark.flow).length} B, thumbnail ${dark.thumbnail.length} characters`);
