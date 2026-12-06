// Screenshots the task-cover prototype in light and dark into docs/design/task-cover/.
// Run from web/ (where Playwright is installed): `cd web && node ../docs/design/task-cover/prototype/shoot.mjs`.
// Also writes the in-page contrast measurements to docs/design/task-cover/contrast.json and runs
// the zoom-frame experiment (perf.html) when PERF=1.
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(join(process.cwd(), "package.json"));
const { chromium } = require("playwright");
const here = dirname(fileURLToPath(import.meta.url));
const out = dirname(here);

const browser = await chromium.launch();
const contrast = {};
for (const theme of ["light", "dark"]) {
  const page = await browser.newPage({ viewport: { width: 1220, height: 900 }, deviceScaleFactor: 1, colorScheme: theme });
  await page.goto("file://" + join(here, "index.html"));
  await page.evaluate((t) => {
    document.documentElement.dataset.theme = t;
    document.getElementById("theme").textContent = "— " + t;
  }, theme);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  // Re-measure after the theme switch (the first run measured the default theme).
  await page.evaluate(() => { window.__ready = false; return run(); });
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  await page.waitForLoadState("networkidle");
  contrast[theme] = await page.evaluate(() => window.__contrast);
  await page.screenshot({ path: join(out, `treatments-${theme}.jpg`), fullPage: true, type: "jpeg", quality: 64 });
  // The chosen treatment at 2x, for detail.
  const page2 = await browser.newPage({ viewport: { width: 1220, height: 900 }, deviceScaleFactor: 2, colorScheme: theme });
  await page2.goto("file://" + join(here, "index.html"));
  await page2.evaluate((t) => { document.documentElement.dataset.theme = t; document.getElementById("theme").textContent = "— " + t; }, theme);
  await page2.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  await page2.evaluate(() => { window.__ready = false; return run(); });
  await page2.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  await page2.waitForLoadState("networkidle");
  await page2.locator('section[data-t="e"]').screenshot({ path: join(out, `chosen-${theme}.jpg`), type: "jpeg", quality: 70 });
  await page.close();
  await page2.close();
}
writeFileSync(join(out, "contrast.json"), JSON.stringify(contrast, null, 1) + "\n");

if (process.env.PERF === "1") {
  const results = {};
  for (const mode of ["none", "cover-some", "cover", "cover-wfit", "cover-blur"]) {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await page.goto("file://" + join(here, "perf.html") + "?mode=" + mode);
    await page.waitForLoadState("networkidle");
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
    const before = await metrics();
    results[mode] = await page.evaluate(() => window.zoomRun());
    const after = await metrics();
    // Main-thread time spent during the zoom (ms): style, layout, and all tasks.
    for (const k of ["RecalcStyleDuration", "LayoutDuration", "TaskDuration"]) results[mode][k + "Ms"] = +((after[k] - before[k]) * 1000).toFixed(1);
    await page.close();
  }
  writeFileSync(join(out, "perf.json"), JSON.stringify(results, null, 1) + "\n");
  console.log(JSON.stringify(results, null, 1));
}
await browser.close();
console.log(JSON.stringify(contrast, null, 1));
