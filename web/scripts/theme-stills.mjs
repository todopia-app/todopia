// Takes the pictures of the 3D mascots that Settings → Appearance shows until the live ones stand there
// (`src/lib/widgets/theme-stills/<theme>.webp`): each mascot at the moment the engine shows it,
// mounted as `widgets/theme-mascots.ts` mounts it, so the live one takes over with no jump. Run it again after a mascot's or its place's change, or for a new theme.
//
//   node scripts/theme-stills.mjs [theme ...] [--base http://localhost:5173]
//
// Needs a running Vite, a GPU and cwebp (`brew install webp`).
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const WEB = dirname(dirname(fileURLToPath(import.meta.url)));
const OUT = join(WEB, "src/lib/widgets/theme-stills");
const args = process.argv.slice(2);
const baseAt = args.indexOf("--base");
const BASE = baseAt >= 0 ? args[baseAt + 1] : "http://localhost:5173";
const only = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--base");
const catalog = readFileSync(join(WEB, "src/lib/ui/themes/catalog.ts"), "utf8");
const ids = [...catalog.matchAll(/\{\s*id: (?:"([a-z0-9-]+)"|DEFAULT_(LIGHT|DARK))/g)].map((m) => m[1] ?? m[2].toLowerCase());

/** The place in a tile and its canvas, CSS px (`ThemePicker.svelte`, `.theme-actor`). */
const SLOT = 68;
const CANVAS = 92;

mkdirSync(OUT, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), "theme-stills-"));
const browser = await chromium.launch({ channel: "chromium", args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
try {
  const page = await browser.newPage({ deviceScaleFactor: 2 });
  // The same picture each run: the mascots' own randomness from a fixed seed.
  await page.addInitScript(() => {
    let seed = 7;
    Math.random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  });
  await page.goto(`${BASE}/robots.txt`);
  for (const id of only.length ? only : ids) {
    const png = await page.evaluate(
      async ({ id, SLOT, CANVAS }) => {
        const m = await import("/src/lib/mascot/index.ts");
        await m.loadMascotTheme(id);
        const stage = m.createMascotStage();
        const slot = document.createElement("span");
        slot.style.cssText = `position: fixed; left: 40px; top: 40px; width: ${SLOT}px; height: ${SLOT}px`;
        document.head.insertAdjacentHTML("beforeend", `<style>canvas { position: absolute; inset: ${(SLOT - CANVAS) / 2}px; width: ${CANVAS}px; height: ${CANVAS}px }</style>`);
        document.body.append(slot);
        let mascot;
        const url = await new Promise((resolve) => {
          const shown = () => resolve(slot.querySelector("canvas").toDataURL("image/png"));
          mascot = m.mountMascot3D(slot, id, shown, { seat: stage.seat(), lowDetail: true, compact: true, fitHeight: SLOT, idleStopMs: 500 });
        });
        mascot.dispose();
        slot.remove();
        stage.dispose();
        return url.slice(url.indexOf(",") + 1);
      },
      { id, SLOT, CANVAS },
    );
    const file = join(tmp, `${id}.png`);
    const out = join(OUT, `${id}.webp`);
    writeFileSync(file, Buffer.from(png, "base64"));
    execFileSync("cwebp", ["-quiet", "-q", "86", "-alpha_q", "90", "-m", "6", file, "-o", out]);
    console.log(`${id}.webp ${(statSync(out).size / 1024).toFixed(1)} KB`);
  }
} finally {
  await browser.close();
  rmSync(tmp, { recursive: true, force: true });
}
